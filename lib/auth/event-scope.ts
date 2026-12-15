import { cache } from "react";

import { db } from "@/lib/db/client";
import type { SessionUser } from "./session";

type Viewer = Pick<SessionUser, "id" | "isStaff" | "approvedRoles" | "personId">;

// Money pages (payments, cash flow, vendors): a promoter only sees the events
// they own. Being on someone else's card as a fighter never opens its books.
//
// Returns null when the user may see every event, or the user id that
// events.created_by must equal.
export function eventOwnerScope(
  user: Pick<SessionUser, "id" | "isStaff" | "approvedRoles">,
): string | null {
  if (user.isStaff) return null;
  const roles = user.approvedRoles;
  if (!roles.includes("promoter")) return null;
  if (roles.includes("commission") || roles.includes("sanctioning_body")) return null;
  return user.id;
}

const ids = (rows: unknown, key: string): string[] =>
  ((rows ?? []) as Record<string, string | null>[])
    .map((r) => r[key])
    .filter((x): x is string => Boolean(x));

// Every event this account is tied to: ones they run, ones they or their
// gym's fighters are on (roster or bout), and ones they officiate.
// Cached per request, since several queries on a page ask for it.
const assignedEventIds = cache(
  async (userId: string, personId: string | null): Promise<string[]> => {
    const supabase = db();
    const none = Promise.resolve({ data: [] as unknown[] });
    const [owned, ownFighters, ownOfficials, gymGrants] = await Promise.all([
      supabase.from("events").select("id").eq("created_by", userId),
      personId ? supabase.from("fighters").select("id").eq("person_id", personId) : none,
      personId ? supabase.from("officials").select("id").eq("person_id", personId) : none,
      supabase
        .from("user_role_grants")
        .select("gym_id")
        .eq("user_id", userId)
        .eq("status", "approved")
        .in("role", ["coach", "gym_owner"])
        .not("gym_id", "is", null),
    ]);

    const gymIds = ids(gymGrants.data, "gym_id");
    const { data: gymFighters } = gymIds.length
      ? await supabase.from("fighters").select("id").in("gym_id", gymIds)
      : { data: [] };

    const fighterIds = [...new Set([...ids(ownFighters.data, "id"), ...ids(gymFighters, "id")])];
    const officialIds = ids(ownOfficials.data, "id");
    const list = fighterIds.join(",");

    const [roster, bouts, officiating] = await Promise.all([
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
    ]);

    return [
      ...new Set([
        ...ids(owned.data, "id"),
        ...ids(roster.data, "event_id"),
        ...ids(bouts.data, "event_id"),
        ...ids(officiating.data, "event_id"),
      ]),
    ];
  },
);

// The events a user may see: null for all of them (staff, and regulators —
// commission and sanctioning body), otherwise only the ones they are
// assigned to. An empty list means none.
export async function visibleEventIds(user: Viewer): Promise<string[] | null> {
  if (user.isStaff) return null;
  const roles = user.approvedRoles;
  if (roles.includes("commission") || roles.includes("sanctioning_body")) return null;
  return assignedEventIds(user.id, user.personId);
}

export async function canViewEvent(eventId: string, user: Viewer): Promise<boolean> {
  const visible = await visibleEventIds(user);
  return visible === null || visible.includes(eventId);
}
