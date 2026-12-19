import { after } from "next/server";

import { db } from "@/lib/db/client";
import { ROLE_LABELS, type PlatformRole } from "@/lib/auth/roles";
import { ASSIGNMENT_TABLES, type AssignmentKind } from "@/lib/auth/assignments";
import {
  EVENT_FIGHTER_STATUS_LABELS,
  EVENT_ROLE_LABELS,
  type EventFighterStatus,
  type EventRole,
} from "@/lib/db/types";
import { fmtDateShort } from "@/lib/format-utils";

// Bell notifications. Every "something happened to you" message in the app is
// written here, so the wording lives in one place (and the email step, when it
// comes, has one place to hook into).
//
// Rules that apply to all of them:
//  - nobody is told about something they did themselves;
//  - one person gets one notification per thing, however many ways they are
//    tied to it (a coach who is also the fighter hears it as the fighter);
//  - sending runs after the response, and a failure never breaks the action
//    that caused it.

type Note = {
  kind: string;
  title: string;
  body?: string | null;
  href?: string | null;
  eventId?: string | null;
  // Set for things that repeat (sign-ups): while the last one is still
  // unread, the next folds into it with this title instead of adding a line.
  many?: (count: number) => string;
};

type Actor = string | null | undefined;

// ── Plumbing ───────────────────────────────────────────────────────────────

function later(label: string, work: () => Promise<void>) {
  after(async () => {
    try {
      await work();
    } catch (err) {
      console.error(`[notify:${label}]`, err);
    }
  });
}

const uniq = <T,>(list: T[]) => [...new Set(list)];

function names(list: string[]): string {
  if (list.length <= 1) return list[0] ?? "";
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  if (list.length === 3) return `${list[0]}, ${list[1]} and ${list[2]}`;
  return `${list[0]}, ${list[1]} and ${list.length - 2} others`;
}

// Write notifications: at most one per person, never to whoever did it.
async function deliver(to: Map<string, Note>, actor: Actor) {
  if (actor) to.delete(actor);
  if (to.size === 0) return;
  const supabase = db();
  const inserts: Record<string, unknown>[] = [];

  for (const [user_id, note] of to) {
    if (note.many) {
      let q = supabase
        .from("notifications")
        .select("id, count")
        .eq("user_id", user_id)
        .eq("kind", note.kind)
        .is("read_at", null);
      q = note.eventId ? q.eq("event_id", note.eventId) : q.is("event_id", null);
      const { data: open } = await q.limit(1).maybeSingle<{ id: string; count: number }>();
      if (open) {
        const count = open.count + 1;
        await supabase
          .from("notifications")
          .update({
            count,
            title: note.many(count),
            body: note.body ?? null,
            created_at: new Date().toISOString(),
            emailed_at: null,
          })
          .eq("id", open.id);
        continue;
      }
    }
    inserts.push({
      user_id,
      kind: note.kind,
      title: note.title,
      body: note.body ?? null,
      href: note.href ?? null,
      event_id: note.eventId ?? null,
      actor_id: actor ?? null,
    });
  }

  if (inserts.length > 0) {
    const { error } = await supabase.from("notifications").insert(inserts);
    if (error) console.error("[notify]", error.code, error.message);
  }
}

const toUsers = (userIds: (string | null | undefined)[], note: Note) =>
  new Map(uniq(userIds.filter((x): x is string => Boolean(x))).map((id) => [id, note]));

// Add `more` without replacing what someone is already getting.
function merge(into: Map<string, Note>, more: Map<string, Note>) {
  for (const [id, note] of more) if (!into.has(id)) into.set(id, note);
  return into;
}

// ── Who to tell ────────────────────────────────────────────────────────────

type EventInfo = {
  id: string;
  name: string;
  event_date: string;
  created_by: string | null;
  promotion_id: string | null;
  href: string;
};

async function eventInfo(eventId: string): Promise<EventInfo | null> {
  const { data } = await db()
    .from("events")
    .select("id, name, event_date, created_by, promotion_id")
    .eq("id", eventId)
    .maybeSingle<Omit<EventInfo, "href">>();
  return data ? { ...data, href: `/events/${data.id}` } : null;
}

// The accounts behind people records (fighters and officials share persons).
async function accountsOf(personIds: (string | null)[]): Promise<Map<string, string[]>> {
  const ids = uniq(personIds.filter((x): x is string => Boolean(x)));
  const out = new Map<string, string[]>();
  if (ids.length === 0) return out;
  const { data } = await db().from("profiles").select("id, person_id").in("person_id", ids);
  for (const p of (data ?? []) as { id: string; person_id: string }[]) {
    out.set(p.person_id, [...(out.get(p.person_id) ?? []), p.id]);
  }
  return out;
}

// The coaches and owners of each gym.
async function gymTeams(gymIds: (string | null)[]): Promise<Map<string, string[]>> {
  const ids = uniq(gymIds.filter((x): x is string => Boolean(x)));
  const out = new Map<string, string[]>();
  if (ids.length === 0) return out;
  const supabase = db();
  const [assigned, granted] = await Promise.all([
    supabase.from("user_assignments").select("user_id, target_id").eq("kind", "gym").in("target_id", ids),
    supabase
      .from("user_role_grants")
      .select("user_id, gym_id")
      .eq("status", "approved")
      .in("role", ["coach", "gym_owner"])
      .in("gym_id", ids),
  ]);
  const add = (gym: string, user: string) =>
    out.set(gym, uniq([...(out.get(gym) ?? []), user]));
  for (const r of (assigned.data ?? []) as { user_id: string; target_id: string }[]) {
    add(r.target_id, r.user_id);
  }
  for (const r of (granted.data ?? []) as { user_id: string; gym_id: string }[]) {
    add(r.gym_id, r.user_id);
  }
  return out;
}

type FighterLite = { id: string; full_name: string; person_id: string | null; gym_id: string | null };

async function loadFighters(fighterIds: (string | null | undefined)[]): Promise<FighterLite[]> {
  const ids = uniq(fighterIds.filter((x): x is string => Boolean(x)));
  if (ids.length === 0) return [];
  const { data } = await db()
    .from("fighters")
    .select("id, full_name, person_id, gym_id")
    .in("id", ids);
  return (data ?? []) as FighterLite[];
}

// Fighters hear `self`; their coaches and gym owners hear `team`, once, with
// all of their fighters it covers named together.
async function forFighters(
  fighters: FighterLite[],
  self: (fighter: FighterLite) => Note,
  team: ((fighterNames: string[]) => Note) | null,
): Promise<Map<string, Note>> {
  const out = new Map<string, Note>();
  if (fighters.length === 0) return out;
  const [accounts, teams] = await Promise.all([
    accountsOf(fighters.map((f) => f.person_id)),
    team ? gymTeams(fighters.map((f) => f.gym_id)) : new Map<string, string[]>(),
  ]);
  for (const f of fighters) {
    for (const user of (f.person_id && accounts.get(f.person_id)) || []) out.set(user, self(f));
  }
  if (team) {
    const perUser = new Map<string, string[]>();
    for (const f of fighters) {
      for (const user of (f.gym_id && teams.get(f.gym_id)) || []) {
        if (out.has(user)) continue;
        perUser.set(user, [...(perUser.get(user) ?? []), f.full_name]);
      }
    }
    for (const [user, list] of perUser) out.set(user, team(list));
  }
  return out;
}

async function officialAccounts(officialIds: string[]): Promise<string[]> {
  if (officialIds.length === 0) return [];
  const { data } = await db().from("officials").select("person_id").in("id", officialIds);
  const accounts = await accountsOf(
    ((data ?? []) as { person_id: string | null }[]).map((o) => o.person_id),
  );
  return [...accounts.values()].flat();
}

// Whoever runs the event: its owner, and the accounts assigned to its promotion.
async function eventManagers(event: EventInfo): Promise<string[]> {
  const out = event.created_by ? [event.created_by] : [];
  if (event.promotion_id) {
    const { data } = await db()
      .from("user_assignments")
      .select("user_id")
      .eq("kind", "promotion")
      .eq("target_id", event.promotion_id);
    out.push(...((data ?? []) as { user_id: string }[]).map((r) => r.user_id));
  }
  return uniq(out);
}

async function admins(): Promise<string[]> {
  const { data } = await db().from("profiles").select("id").eq("is_admin", true);
  return ((data ?? []) as { id: string }[]).map((p) => p.id);
}

async function staff(): Promise<string[]> {
  const { data } = await db().from("profiles").select("id").or("is_admin.eq.true,is_staff.eq.true");
  return ((data ?? []) as { id: string }[]).map((p) => p.id);
}

// ── Event roster ───────────────────────────────────────────────────────────

export function notifyRosterAdded(actor: Actor, eventId: string, fighterIds: string[]) {
  if (fighterIds.length === 0) return;
  later("roster-added", async () => {
    const [event, fighters] = await Promise.all([eventInfo(eventId), loadFighters(fighterIds)]);
    if (!event) return;
    const base = { kind: "roster_added", href: event.href, eventId, body: fmtDateShort(event.event_date) };
    await deliver(
      await forFighters(
        fighters,
        () => ({ ...base, title: `You've been added to ${event.name}` }),
        (who) => ({ ...base, title: `${names(who)} ${who.length === 1 ? "was" : "were"} added to ${event.name}` }),
      ),
      actor,
    );
  });
}

export function notifyRosterRemoved(actor: Actor, eventId: string, fighterId: string) {
  later("roster-removed", async () => {
    const [event, fighters] = await Promise.all([eventInfo(eventId), loadFighters([fighterId])]);
    if (!event) return;
    const base = { kind: "roster_removed", href: event.href, eventId };
    await deliver(
      await forFighters(
        fighters,
        () => ({ ...base, title: `You've been taken off ${event.name}` }),
        (who) => ({ ...base, title: `${names(who)} was taken off ${event.name}` }),
      ),
      actor,
    );
  });
}

export function notifyRosterStatus(
  actor: Actor,
  eventId: string,
  fighterId: string,
  status: EventFighterStatus,
) {
  later("roster-status", async () => {
    const [event, fighters] = await Promise.all([eventInfo(eventId), loadFighters([fighterId])]);
    if (!event) return;
    const label = EVENT_FIGHTER_STATUS_LABELS[status].toLowerCase();
    const base = { kind: "roster_status", href: event.href, eventId };
    await deliver(
      await forFighters(
        fighters,
        () => ({ ...base, title: `You're now ${label} for ${event.name}` }),
        (who) => ({ ...base, title: `${names(who)} is now ${label} for ${event.name}` }),
      ),
      actor,
    );
  });
}

// ── Bouts ──────────────────────────────────────────────────────────────────

export function notifyBoutMade(
  actor: Actor,
  eventId: string,
  redId: string | null,
  blueId: string | null,
) {
  if (!redId && !blueId) return;
  later("bout-made", async () => {
    const [event, fighters] = await Promise.all([eventInfo(eventId), loadFighters([redId, blueId])]);
    if (!event) return;
    const opponentOf = (f: FighterLite) => fighters.find((o) => o.id !== f.id)?.full_name ?? null;
    const to = new Map<string, Note>();
    // One fighter at a time, so each side's team is told who they are facing.
    for (const f of fighters) {
      const vs = opponentOf(f);
      const base = { kind: "bout_made", href: event.href, eventId, body: fmtDateShort(event.event_date) };
      merge(
        to,
        await forFighters(
          [f],
          () => ({
            ...base,
            title: vs
              ? `You've been matched to fight ${vs} at ${event.name}`
              : `You've been put on a bout at ${event.name}`,
          }),
          () => ({
            ...base,
            title: vs
              ? `${f.full_name} has been matched to fight ${vs} at ${event.name}`
              : `${f.full_name} has been put on a bout at ${event.name}`,
          }),
        ),
      );
    }
    await deliver(to, actor);
  });
}

// A bout was recalled, or a fighter was taken off one. Each entry is a
// fighter who lost their bout and who they were going to fight.
export function notifyBoutOff(
  actor: Actor,
  eventId: string,
  off: { fighterId: string | null; opponentId: string | null }[],
) {
  const pairs = off.filter((p): p is { fighterId: string; opponentId: string | null } =>
    Boolean(p.fighterId),
  );
  if (pairs.length === 0) return;
  later("bout-off", async () => {
    const [event, fighters] = await Promise.all([
      eventInfo(eventId),
      loadFighters(pairs.flatMap((p) => [p.fighterId, p.opponentId])),
    ]);
    if (!event) return;
    const byId = new Map(fighters.map((f) => [f.id, f]));
    const to = new Map<string, Note>();
    for (const p of pairs) {
      const f = byId.get(p.fighterId);
      if (!f) continue;
      const vs = p.opponentId ? byId.get(p.opponentId)?.full_name ?? null : null;
      const against = vs ? ` against ${vs}` : "";
      const base = { kind: "bout_off", href: event.href, eventId, body: fmtDateShort(event.event_date) };
      merge(
        to,
        await forFighters(
          [f],
          () => ({ ...base, title: `Your bout${against} at ${event.name} has been called off` }),
          () => ({
            ...base,
            title: `${f.full_name}'s bout${against} at ${event.name} has been called off`,
          }),
        ),
      );
    }
    await deliver(to, actor);
  });
}

const RESULT_PHRASE: Record<string, string> = {
  draw: "ended in a draw",
  no_contest: "was ruled a no contest",
  exhibition: "is recorded as an exhibition",
};

export function notifyBoutResult(actor: Actor, eventId: string, boutId: string) {
  later("bout-result", async () => {
    const supabase = db();
    const [event, { data: bout }] = await Promise.all([
      eventInfo(eventId),
      supabase
        .from("bouts")
        .select("result, method, red_corner_fighter_id, blue_corner_fighter_id")
        .eq("id", boutId)
        .maybeSingle<{
          result: string | null;
          method: string | null;
          red_corner_fighter_id: string | null;
          blue_corner_fighter_id: string | null;
        }>(),
    ]);
    if (!event || !bout?.result) return;
    const fighters = await loadFighters([bout.red_corner_fighter_id, bout.blue_corner_fighter_id]);
    const winnerId =
      bout.result === "red"
        ? bout.red_corner_fighter_id
        : bout.result === "blue"
          ? bout.blue_corner_fighter_id
          : null;
    const href = `/events/${eventId}/bouts/${boutId}`;
    const to = new Map<string, Note>();
    for (const f of fighters) {
      const vs = fighters.find((o) => o.id !== f.id)?.full_name ?? "your opponent";
      const outcome = winnerId
        ? winnerId === f.id
          ? "win"
          : "loss"
        : (RESULT_PHRASE[bout.result] ?? "has a result");
      const base = { kind: "bout_result", href, eventId, body: event.name };
      merge(
        to,
        await forFighters(
          [f],
          () => ({
            ...base,
            title: winnerId
              ? `Result posted: your ${outcome} against ${vs}`
              : `Result posted: your bout with ${vs} ${outcome}`,
          }),
          () => ({
            ...base,
            title: winnerId
              ? `Result posted: ${f.full_name}'s ${outcome} against ${vs}`
              : `Result posted: ${f.full_name}'s bout with ${vs} ${outcome}`,
          }),
        ),
      );
    }
    await deliver(to, actor);
  });
}

export function notifyPursePaid(actor: Actor, eventId: string, boutId: string, corner: string) {
  later("purse-paid", async () => {
    const [event, { data: bout }] = await Promise.all([
      eventInfo(eventId),
      db()
        .from("bouts")
        .select("red_corner_fighter_id, blue_corner_fighter_id")
        .eq("id", boutId)
        .maybeSingle<{ red_corner_fighter_id: string | null; blue_corner_fighter_id: string | null }>(),
    ]);
    if (!event || !bout) return;
    const fighterId = corner === "red" ? bout.red_corner_fighter_id : bout.blue_corner_fighter_id;
    const fighters = await loadFighters([fighterId]);
    await deliver(
      await forFighters(
        fighters,
        () => ({
          kind: "purse_paid",
          title: `Your purse for ${event.name} has been marked paid`,
          href: event.href,
          eventId,
        }),
        null,
      ),
      actor,
    );
  });
}

// ── Officials ──────────────────────────────────────────────────────────────

export function notifyOfficialAssigned(
  actor: Actor,
  eventId: string,
  officialId: string,
  role: EventRole,
  assigned: boolean,
) {
  later("official", async () => {
    const [event, users] = await Promise.all([eventInfo(eventId), officialAccounts([officialId])]);
    if (!event) return;
    const label = EVENT_ROLE_LABELS[role].toLowerCase();
    await deliver(
      toUsers(
        users,
        assigned
          ? {
              kind: "official_assigned",
              title: `You've been assigned to ${event.name} as ${label}`,
              body: fmtDateShort(event.event_date),
              href: event.href,
              eventId,
            }
          : {
              kind: "official_unassigned",
              title: `You're no longer ${label} for ${event.name}`,
              href: event.href,
              eventId,
            },
      ),
      actor,
    );
  });
}

// ── Sign-ups ───────────────────────────────────────────────────────────────

// Someone filled in the public "register for event" form.
export function notifySignup(eventId: string, fighterName: string) {
  later("signup", async () => {
    const event = await eventInfo(eventId);
    if (!event) return;
    await deliver(
      toUsers(await eventManagers(event), {
        kind: "signup",
        title: `${fighterName} has signed up for ${event.name}`,
        many: (n) => `${n} fighters have signed up for ${event.name}`,
        href: `${event.href}/fighters`,
        eventId,
      }),
      null,
    );
  });
}

// ── The event itself ───────────────────────────────────────────────────────

// Everyone with a place on the event: fighters, their teams, officials, and
// the people running it.
async function everyoneOn(event: EventInfo, note: Note): Promise<Map<string, Note>> {
  const supabase = db();
  const [roster, officials, managers] = await Promise.all([
    supabase.from("event_fighters").select("fighter_id, status").eq("event_id", event.id),
    supabase.from("event_officials").select("official_id").eq("event_id", event.id),
    eventManagers(event),
  ]);
  const fighterIds = ((roster.data ?? []) as { fighter_id: string; status: string }[])
    .filter((r) => r.status !== "withdrawn")
    .map((r) => r.fighter_id);
  const officialIds = ((officials.data ?? []) as { official_id: string }[]).map((r) => r.official_id);
  const [fighters, officialUsers] = await Promise.all([
    loadFighters(fighterIds),
    officialAccounts(officialIds),
  ]);
  const to = await forFighters(fighters, () => note, () => note);
  merge(to, toUsers(officialUsers, note));
  merge(to, toUsers(managers, note));
  return to;
}

type EventBefore = {
  event_date: string;
  venue: string | null;
  city: string | null;
  status: string;
  created_by: string | null;
};

// Called after an event is edited. Tells people only about changes that
// affect them: a new date, a new place, a cancellation, or a new owner.
export function notifyEventEdited(actor: Actor, eventId: string, before: EventBefore) {
  later("event-edited", async () => {
    const event = await eventInfo(eventId);
    if (!event) return;
    const { data: now } = await db()
      .from("events")
      .select("event_date, venue, city, status, created_by")
      .eq("id", eventId)
      .maybeSingle<EventBefore>();
    if (!now) return;

    if (now.created_by && now.created_by !== before.created_by) {
      await deliver(
        toUsers([now.created_by], {
          kind: "event_owner",
          title: `You've been put in charge of ${event.name}`,
          body: fmtDateShort(event.event_date),
          href: event.href,
          eventId,
        }),
        actor,
      );
    }

    // Nobody outside the organisers knows about a draft yet.
    if (before.status === "draft" && now.status === "draft") return;

    let note: Note | null = null;
    if (now.status === "canceled" && before.status !== "canceled") {
      note = { kind: "event_canceled", title: `${event.name} has been canceled`, href: event.href, eventId };
    } else if (now.event_date !== before.event_date) {
      note = {
        kind: "event_moved",
        title: `${event.name} has moved to ${fmtDateShort(now.event_date)}`,
        body: `It was ${fmtDateShort(before.event_date)}`,
        href: event.href,
        eventId,
      };
    } else if (now.venue !== before.venue || now.city !== before.city) {
      const place = [now.venue, now.city].filter(Boolean).join(", ");
      note = {
        kind: "event_venue",
        title: place
          ? `${event.name} is now at ${place}`
          : `The venue for ${event.name} has changed`,
        href: event.href,
        eventId,
      };
    }
    if (note) await deliver(await everyoneOn(event, note), actor);
  });
}

export function notifyEventStatus(actor: Actor, eventId: string, status: string) {
  if (status !== "canceled" && status !== "complete") return;
  later("event-status", async () => {
    const event = await eventInfo(eventId);
    if (!event) return;
    await deliver(
      await everyoneOn(event, {
        kind: `event_${status}`,
        title:
          status === "canceled"
            ? `${event.name} has been canceled`
            : `${event.name} is complete. Results are final.`,
        href: event.href,
        eventId,
      }),
      actor,
    );
  });
}

// ── Accounts and access ────────────────────────────────────────────────────

export function notifyAccessRequested(userId: string, fullName: string, roles: PlatformRole[]) {
  later("access-requested", async () => {
    const asked = names(roles.map((r) => ROLE_LABELS[r]));
    await deliver(
      toUsers(await admins(), {
        kind: "access_requested",
        title: `${fullName} asked for access as ${asked}`,
        many: (n) => `${n} people are waiting for access`,
        href: "/admin/access-requests",
      }),
      userId,
    );
  });
}

export function notifyAccessDecision(actor: Actor, grantId: string) {
  later("access-decision", async () => {
    const { data: grant } = await db()
      .from("user_role_grants")
      .select("user_id, role, status")
      .eq("id", grantId)
      .maybeSingle<{ user_id: string; role: PlatformRole; status: string }>();
    if (!grant) return;
    const role = ROLE_LABELS[grant.role] ?? grant.role;
    await deliver(
      toUsers(
        [grant.user_id],
        grant.status === "approved"
          ? { kind: "access_approved", title: `You now have access as ${role}`, href: "/" }
          : { kind: "access_rejected", title: `Your request for ${role} access was not approved`, href: "/me" },
      ),
      actor,
    );
  });
}

const ASSIGNMENT_HREF: Record<AssignmentKind, (id: string) => string> = {
  promotion: (id) => `/promotions/${id}`,
  gym: (id) => `/gyms/${id}`,
  commission: () => "/registry",
  sanctioning_body: (id) => `/sb/${id}`,
};

export function notifyAssignment(
  actor: Actor,
  userId: string,
  kind: AssignmentKind,
  targetId: string,
  assigned: boolean,
) {
  later("assignment", async () => {
    const { table, label } = ASSIGNMENT_TABLES[kind];
    const { data } = await db().from(table).select(label).eq("id", targetId).maybeSingle();
    const name = (data as Record<string, string> | null)?.[label];
    if (!name) return;
    await deliver(
      toUsers(
        [userId],
        assigned
          ? {
              kind: "assigned",
              title: `You've been assigned to ${name}`,
              href: ASSIGNMENT_HREF[kind](targetId),
            }
          : { kind: "unassigned", title: `You're no longer assigned to ${name}` },
      ),
      actor,
    );
  });
}

// A gym or promotion someone submitted was reviewed.
export function notifySubmissionDecision(
  actor: Actor,
  table: "gyms" | "promotions",
  id: string,
  approved: boolean,
) {
  later("submission", async () => {
    const { data } = await db()
      .from(table)
      .select("name, submitted_by")
      .eq("id", id)
      .maybeSingle<{ name: string; submitted_by: string | null }>();
    if (!data?.submitted_by) return;
    await deliver(
      toUsers([data.submitted_by], {
        kind: approved ? "submission_approved" : "submission_rejected",
        title: approved ? `${data.name} has been approved` : `${data.name} was not approved`,
        href: approved ? `/${table}/${id}` : null,
      }),
      actor,
    );
  });
}

// Something new is waiting for staff to review.
export function notifyStaffReview(actor: Actor, what: string, name: string, href: string) {
  later("review", async () => {
    await deliver(
      toUsers(await staff(), {
        kind: `review_${what}`,
        title: `${name} is waiting for review`,
        many: (n) => `${n} ${what}s are waiting for review`,
        href,
      }),
      actor,
    );
  });
}

// ── Weigh-ins and clearances ───────────────────────────────────────────────

type CheckTarget = { fighterId: string } | { boutId: string; corner: string };

async function fighterOf(target: CheckTarget): Promise<FighterLite[]> {
  if ("fighterId" in target) return loadFighters([target.fighterId]);
  const { data: bout } = await db()
    .from("bouts")
    .select("red_corner_fighter_id, blue_corner_fighter_id")
    .eq("id", target.boutId)
    .maybeSingle<{ red_corner_fighter_id: string | null; blue_corner_fighter_id: string | null }>();
  return loadFighters([
    target.corner === "red" ? bout?.red_corner_fighter_id : bout?.blue_corner_fighter_id,
  ]);
}

// One message to a fighter and their gym about something on an event.
function fighterNews(
  label: string,
  actor: Actor,
  eventId: string,
  target: CheckTarget,
  write: (who: string | null, event: EventInfo) => Omit<Note, "eventId">,
) {
  later(label, async () => {
    const [event, fighters] = await Promise.all([eventInfo(eventId), fighterOf(target)]);
    if (!event) return;
    await deliver(
      await forFighters(
        fighters,
        () => ({ ...write(null, event), eventId }),
        (who) => ({ ...write(names(who), event), eventId }),
      ),
      actor,
    );
  });
}

export function notifyWeighIn(actor: Actor, eventId: string, target: CheckTarget, lbs: number) {
  fighterNews("weigh-in", actor, eventId, target, (who, event) => ({
    kind: "weigh_in",
    title: who
      ? `${who} weighed in at ${lbs} lbs for ${event.name}`
      : `Your weigh-in for ${event.name} is recorded: ${lbs} lbs`,
    href: event.href,
  }));
}

export function notifyMedicalClearance(
  actor: Actor,
  eventId: string,
  target: CheckTarget,
  cleared: boolean,
) {
  fighterNews("medical-clearance", actor, eventId, target, (who, event) => ({
    kind: cleared ? "medical_cleared" : "medical_uncleared",
    title: cleared
      ? `${who ? `${who} has` : "You've"} been medically cleared for ${event.name}`
      : `${who ? `${who}'s` : "Your"} medical clearance for ${event.name} was withdrawn`,
    href: event.href,
  }));
}

export function notifyClearedToFight(
  actor: Actor,
  eventId: string,
  target: CheckTarget,
  cleared: boolean,
) {
  fighterNews("cleared-to-fight", actor, eventId, target, (who, event) => ({
    kind: cleared ? "fight_cleared" : "fight_uncleared",
    title: cleared
      ? `${who ? `${who} is` : "You're"} cleared to fight at ${event.name}`
      : `${who ? `${who} is` : "You're"} no longer cleared to fight at ${event.name}`,
    href: event.href,
  }));
}

// A medical (physical, blood work, ...) was added to a fighter's profile.
export function notifyMedicalRecord(actor: Actor, fighterId: string, kindLabel: string, expiresOn: string) {
  later("medical-record", async () => {
    const base = {
      kind: "medical_record",
      href: `/fighters/${fighterId}`,
      body: `Valid until ${fmtDateShort(expiresOn)}`,
    };
    await deliver(
      await forFighters(
        await loadFighters([fighterId]),
        () => ({ ...base, title: `${kindLabel} was added to your medicals` }),
        (who) => ({ ...base, title: `${kindLabel} was added to ${names(who)}'s medicals` }),
      ),
      actor,
    );
  });
}

// ── Fight records ──────────────────────────────────────────────────────────

// Staff reviewed fights on a fighter's record. `opponents` are the fights
// that just became verified (or disputed).
export function notifyFightRecordsReviewed(
  actor: Actor,
  fighterId: string,
  outcome: "verified" | "disputed",
  opponents: string[],
  alsoTell: (string | null)[] = [],
) {
  if (opponents.length === 0) return;
  later("fight-records", async () => {
    const fighters = await loadFighters([fighterId]);
    const name = fighters[0]?.full_name;
    if (!name) return;
    const verb = outcome === "verified" ? "been verified" : "been marked disputed";
    const base = { kind: `record_${outcome}`, href: `/fighters/${fighterId}` };
    const title = (whose: string) =>
      opponents.length === 1
        ? `${whose} fight against ${opponents[0]} has ${verb}`
        : `${opponents.length} fights on ${whose === "Your" ? "your" : whose} record have ${verb}`;
    const to = await forFighters(
      fighters,
      () => ({ ...base, title: title("Your") }),
      () => ({ ...base, title: title(`${name}'s`) }),
    );
    // Whoever reported the fight hears too.
    merge(to, toUsers(alsoTell, { ...base, title: title(`${name}'s`) }));
    await deliver(to, actor);
  });
}

// Someone reported a fight for staff to check.
export function notifyFightRecordSubmitted(actor: Actor, fighterId: string, opponent: string) {
  later("fight-record-submitted", async () => {
    const fighters = await loadFighters([fighterId]);
    const name = fighters[0]?.full_name ?? "A fighter";
    const href = `/fighters/${fighterId}`;
    // The fighter (when someone else reported it for them) and their gym.
    const to = await forFighters(
      fighters,
      () => ({ kind: "record_reported", title: `A fight against ${opponent} was added to your record`, body: "Waiting for staff to verify", href }),
      null,
    );
    merge(
      to,
      toUsers(await staff(), {
        kind: "review_record",
        title: `${name} vs ${opponent} is waiting to be verified`,
        many: (n) => `${n} reported fights are waiting to be verified`,
        href,
      }),
    );
    await deliver(to, actor);
  });
}

// ── Medical staff ──────────────────────────────────────────────────────────

// Medical staff have no accounts, so the people running the event are told.
export function notifyMedicalStaff(
  actor: Actor,
  eventId: string,
  fullName: string,
  role: string,
  added: boolean,
) {
  later("medical-staff", async () => {
    const event = await eventInfo(eventId);
    if (!event) return;
    await deliver(
      toUsers(await eventManagers(event), {
        kind: added ? "medical_staff_added" : "medical_staff_removed",
        title: added
          ? `${fullName} was added to ${event.name} as ${role}`
          : `${fullName} (${role}) was taken off ${event.name}`,
        href: `${event.href}/officials`,
        eventId,
      }),
      actor,
    );
  });
}
