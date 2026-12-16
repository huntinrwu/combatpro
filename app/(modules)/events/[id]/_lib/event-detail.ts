import { cache } from "react";

import { db } from "@/lib/db/client";
import { canViewEvent } from "@/lib/auth/event-scope";
import { getSessionUser } from "@/lib/auth/session";
import type {
  Bout,
  BoutFighterCheck,
  BoutPurse,
  Commission,
  EventRow,
  EventSponsor,
  EventSponsorableItem,
  EventSponsorTarget,
  Fighter,
  LedgerEntry,
  SanctioningBody,
  Sponsor,
} from "@/lib/db/types";

// Fighter fields the card views render. Gym name is embedded via
// fighters.gym_id → gyms.
export type EventFighter = Pick<Fighter, "id" | "full_name" | "gym" | "gym_id"> & {
  gym_ref: { name: string } | null;
};

// Everything the event layout + its child tabs share. Loaded once per request
// via React's cache() — the layout and any child page can call
// loadEventDetail(id) and share the same in-memory result. Cuts the "layout
// fetches X, child page re-fetches X" waste on every event detail page load.
export type EventCommission = Pick<
  Commission,
  "id" | "abbreviation" | "name" | "jurisdiction" | "website"
>;
export type EventSanctioningBody = Pick<
  SanctioningBody,
  "id" | "abbreviation" | "name" | "scope" | "website"
>;

export type EventDetail = {
  event: EventRow;
  commission: EventCommission | null;
  sanctioningBody: EventSanctioningBody | null;
  bouts: Bout[];
  fighterMap: Map<string, EventFighter>;
  checks: BoutFighterCheck[];
  checksByBout: Map<string, Partial<Record<"red" | "blue", BoutFighterCheck>>>;
  purses: BoutPurse[];
  ledger: LedgerEntry[];
  sponsorSlots: EventSponsor[];
};

// "Name (Gym)" for print sheets; a registry gym wins over the free-text one.
export function fighterLabel(f: EventFighter | null | undefined): string {
  if (!f) return "TBD";
  const gym = f.gym_id ? f.gym_ref?.name : f.gym;
  return gym ? `${f.full_name} (${gym})` : f.full_name;
}

export type EventCore = Pick<EventDetail, "event" | "commission" | "sanctioningBody">;

// Just the event, for tabs that need nothing else (Files, Regulatory,
// Officials, Edit). Every event page loads through here, so this is also
// where people are kept to the events they are assigned to: any other simply
// doesn't exist for them. The access check runs alongside the read.
export const loadEvent = cache(async (id: string): Promise<EventCore | null> => {
  const [allowed, { data: eventRow }] = await Promise.all([
    getSessionUser().then((viewer) => (viewer ? canViewEvent(id, viewer) : false)),
    // Commission + sanctioning body ride along via events.commission_id and
    // events.sanctioning_body_id (single FKs, so no embed hint needed).
    db()
      .from("events")
      .select(
        "*, commission:commissions(id, abbreviation, name, jurisdiction, website), sanctioning_body:sanctioning_bodies(id, abbreviation, name, scope, website)",
      )
      .eq("id", id)
      .maybeSingle<
        EventRow & {
          commission: EventCommission | null;
          sanctioning_body: EventSanctioningBody | null;
        }
      >(),
  ]);
  if (!eventRow || !allowed) return null;
  const { commission, sanctioning_body: sanctioningBody, ...event } = eventRow;
  return { event, commission, sanctioningBody };
});

const FIGHTER_EMBED = "id, full_name, gym, gym_id, gym_ref:gyms(name)";

// The event plus its whole card and money, in one round trip: fighters ride
// along on the bouts, and checks and purses are picked out through their bout.
export const loadEventDetail = cache(async (id: string): Promise<EventDetail | null> => {
  const supabase = db();

  const [core, { data: bouts }, { data: ledger }, { data: sponsorSlots }, { data: checks }, { data: purses }] =
    await Promise.all([
      loadEvent(id),
      supabase
        .from("bouts")
        .select(
          `*, red:fighters!red_corner_fighter_id(${FIGHTER_EMBED}), blue:fighters!blue_corner_fighter_id(${FIGHTER_EMBED})`,
        )
        .eq("event_id", id)
        .order("bout_order", { ascending: true, nullsFirst: false }),
      supabase.from("event_ledger").select("*").eq("event_id", id).order("created_at"),
      supabase.from("event_sponsors").select("*").eq("event_id", id),
      supabase
        .from("bout_fighter_checks")
        .select("*, bouts!inner(event_id)")
        .eq("bouts.event_id", id),
      supabase.from("bout_purses").select("*, bouts!inner(event_id)").eq("bouts.event_id", id),
    ]);
  if (!core) return null;

  // Take the embedded rows back off, so everything downstream gets plain
  // table rows as before.
  const fighters: EventFighter[] = [];
  const boutList = (
    (bouts ?? []) as unknown as (Bout & { red: EventFighter | null; blue: EventFighter | null })[]
  ).map(({ red, blue, ...bout }) => {
    if (red) fighters.push(red);
    if (blue) fighters.push(blue);
    return bout as Bout;
  });
  const unbout = <T,>(rows: unknown): T[] =>
    ((rows ?? []) as (T & { bouts?: unknown })[]).map((row) => {
      delete row.bouts;
      return row as T;
    });

  const fighterMap = new Map<string, EventFighter>();
  for (const f of fighters) fighterMap.set(f.id, f);

  const checkList = unbout<BoutFighterCheck>(checks);
  const checksByBout = new Map<
    string,
    Partial<Record<"red" | "blue", BoutFighterCheck>>
  >();
  for (const c of checkList) {
    const entry = checksByBout.get(c.bout_id) ?? {};
    entry[c.corner] = c;
    checksByBout.set(c.bout_id, entry);
  }

  return {
    ...core,
    bouts: boutList,
    fighterMap,
    checks: checkList,
    checksByBout,
    purses: unbout<BoutPurse>(purses),
    ledger: (ledger ?? []) as LedgerEntry[],
    sponsorSlots: (sponsorSlots ?? []) as EventSponsor[],
  };
});

// Sponsors-tab-only data. Kept out of loadEventDetail so the layout (which
// renders on every tab) doesn't pull the whole sponsor registry each time.
export type EventSponsorExtras = {
  sponsorTargets: EventSponsorTarget[];
  sponsorableItems: EventSponsorableItem[];
  sponsorRegistry: Pick<Sponsor, "id" | "name">[];
};

export async function loadEventSponsorExtras(id: string): Promise<EventSponsorExtras> {
  const supabase = db();
  const [{ data: sponsorTargets }, { data: sponsorableItems }, { data: sponsorRegistry }] =
    await Promise.all([
      supabase.from("event_sponsor_targets").select("*").eq("event_id", id),
      supabase
        .from("event_sponsorable_items")
        .select("*")
        .eq("event_id", id)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase.from("sponsors").select("id, name").order("name"),
    ]);

  return {
    sponsorTargets: (sponsorTargets ?? []) as EventSponsorTarget[],
    sponsorableItems: (sponsorableItems ?? []) as EventSponsorableItem[],
    sponsorRegistry: (sponsorRegistry ?? []) as Pick<Sponsor, "id" | "name">[],
  };
}
