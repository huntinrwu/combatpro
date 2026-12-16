import { cache } from "react";

import { db } from "@/lib/db/client";
import { loadAssignments, type AssignmentKind } from "./assignments";
import type { SessionUser } from "./session";

type Viewer = Pick<SessionUser, "id" | "isStaff" | "approvedRoles" | "personId">;

const ids = (rows: unknown, key: string): string[] =>
  ((rows ?? []) as Record<string, string | null>[])
    .map((r) => r[key])
    .filter((x): x is string => Boolean(x));

const uniq = (...lists: string[][]) => [...new Set(lists.flat())];

const isRegulator = (roles: readonly string[]) =>
  roles.includes("commission") || roles.includes("sanctioning_body");

// The events one account is tied to, worked out once per request.
//   events: ones they run, fight on, officiate, have gym fighters on, that
//           belong to a promotion they are assigned to, or (commission and
//           sanctioning-body staff) that their body regulates
//   owned:  the events they run themselves
const loadScope = cache(
  async (userId: string, personId: string | null, regulator: boolean) => {
    const supabase = db();
    const none = Promise.resolve({ data: [] as unknown[] });
    const assignedP = loadAssignments(userId);
    const gymGrantsP = supabase
      .from("user_role_grants")
      .select("gym_id")
      .eq("user_id", userId)
      .eq("status", "approved")
      .in("role", ["coach", "gym_owner"])
      .not("gym_id", "is", null)
      // A real promise: it is awaited in two places, and the query builder
      // would otherwise send the request once for each.
      .then((r) => r);
    // The fighters of their gyms need the gym list first; chained here so it
    // runs alongside everything else instead of after it.
    const gymFightersP = Promise.all([assignedP, gymGrantsP]).then(
      async ([a, g]): Promise<{ data: unknown }> => {
        const teamGyms = uniq(a.gym, ids(g.data, "gym_id"));
        return teamGyms.length
          ? await supabase.from("fighters").select("id").in("gym_id", teamGyms)
          : { data: [] };
      },
    );
    const [assigned, owned, ownFighters, ownOfficials, gymGrants, { data: gymFighters }] = await Promise.all([
      assignedP,
      supabase.from("events").select("id").eq("created_by", userId),
      personId
        ? supabase.from("fighters").select("id, gym_id").eq("person_id", personId)
        : none,
      personId ? supabase.from("officials").select("id").eq("person_id", personId) : none,
      gymGrantsP,
      gymFightersP,
    ]);

    const ownGyms = uniq(
      assigned.gym,
      ids(gymGrants.data, "gym_id"),
      ids(ownFighters.data, "gym_id"),
    );

    const fighterIds = uniq(ids(ownFighters.data, "id"), ids(gymFighters, "id"));
    const officialIds = ids(ownOfficials.data, "id");
    const list = fighterIds.join(",");
    const promotions = assigned.promotion;
    const commissions = regulator ? assigned.commission : [];
    const bodies = regulator ? assigned.sanctioning_body : [];

    const [roster, bouts, officiating, byPromotion, byCommission, byBody] = await Promise.all([
      fighterIds.length
        ? supabase.from("event_fighters").select("event_id").in("fighter_id", fighterIds)
        : none,
      fighterIds.length
        ? supabase
            .from("bouts")
            .select("event_id")
            .or(`red_corner_fighter_id.in.(${list}),blue_corner_fighter_id.in.(${list})`)
        : none,
      officialIds.length
        ? supabase.from("event_officials").select("event_id").in("official_id", officialIds)
        : none,
      promotions.length
        ? supabase.from("events").select("id").in("promotion_id", promotions)
        : none,
      commissions.length
        ? supabase.from("events").select("id").in("commission_id", commissions)
        : none,
      bodies.length
        ? supabase.from("events").select("id").in("sanctioning_body_id", bodies)
        : none,
    ]);

    const ownedIds = ids(owned.data, "id");
    const events = uniq(
      ownedIds,
      ids(roster.data, "event_id"),
      ids(bouts.data, "event_id"),
      ids(officiating.data, "event_id"),
      ids(byPromotion.data, "id"),
      ids(byCommission.data, "id"),
      ids(byBody.data, "id"),
    );

    return { events, owned: ownedIds, ownGyms, assigned };
  },
);

// The promotions, gyms, commissions and sanctioning bodies one account may
// see: what they are assigned to, plus what their events bring along (each
// event's promotion and regulators, and the gyms of the fighters on it). Only
// the pages that list those things pay for this.
const loadEntityScope = cache(
  async (userId: string, personId: string | null, regulator: boolean) => {
    const supabase = db();
    const { events, ownGyms, assigned } = await loadScope(userId, personId, regulator);
    const [{ data: eventRows }, { data: cardRows }] = events.length
      ? await Promise.all([
          supabase
            .from("events")
            .select("promotion_id, commission_id, sanctioning_body_id")
            .in("id", events),
          supabase
            .from("event_fighters")
            .select("fighter:fighters(gym_id)")
            .in("event_id", events),
        ])
      : [{ data: [] }, { data: [] }];
    const cardGyms = ((cardRows ?? []) as unknown as { fighter: { gym_id: string | null } | null }[])
      .map((r) => r.fighter?.gym_id)
      .filter((x): x is string => Boolean(x));

    return {
      promotion: uniq(assigned.promotion, ids(eventRows, "promotion_id")),
      gym: uniq(ownGyms, cardGyms),
      commission: uniq(assigned.commission, ids(eventRows, "commission_id")),
      sanctioning_body: uniq(assigned.sanctioning_body, ids(eventRows, "sanctioning_body_id")),
    };
  },
);

const scopeOf = (user: Viewer) =>
  loadScope(user.id, user.personId, isRegulator(user.approvedRoles));

// The events a user may see: null for all of them (staff), otherwise only
// the ones they are assigned to. An empty list means none.
export async function visibleEventIds(user: Viewer): Promise<string[] | null> {
  if (user.isStaff) return null;
  return (await scopeOf(user)).events;
}

export async function canViewEvent(eventId: string, user: Viewer): Promise<boolean> {
  const visible = await visibleEventIds(user);
  return visible === null || visible.includes(eventId);
}

// The promotions, gyms, commissions or sanctioning bodies a user may see:
// null for all (staff), otherwise the ones they are assigned to plus the
// ones tied to their events.
export async function visibleIds(user: Viewer, kind: AssignmentKind): Promise<string[] | null> {
  if (user.isStaff) return null;
  const scope = await loadEntityScope(user.id, user.personId, isRegulator(user.approvedRoles));
  return scope[kind];
}

export async function canView(user: Viewer, kind: AssignmentKind, id: string): Promise<boolean> {
  const visible = await visibleIds(user, kind);
  return visible === null || visible.includes(id);
}

// Money pages (payments, cash flow, vendors): null for all events (staff).
// A promoter gets the events they own, since being on someone else's card
// never opens its books; regulators get the events they regulate.
export async function moneyEventIds(user: Viewer): Promise<string[] | null> {
  if (user.isStaff) return null;
  if (isRegulator(user.approvedRoles)) return visibleEventIds(user);
  return (await scopeOf(user)).owned;
}
