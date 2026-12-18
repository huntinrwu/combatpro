"use server";

import {
  notifyRosterAdded,
  notifyRosterRemoved,
  notifyRosterStatus,
  notifyWeighIn,
} from "@/lib/notify";
import { UserError } from "@/lib/user-error";
import { revalidatePath } from "next/cache";

import { db, dbErr } from "@/lib/db/client";
import { syncFighterWeightClass } from "@/lib/db/fighter-weight-class";
import { setRosterWeighIn } from "@/lib/db/roster-weigh-in";
import { requireEventEditor, type EditableEvent } from "../_lib/require-editor";
import { idOrNull, orNull, toNum } from "@/lib/form-utils";
import {
  defaultCompetingAs,
  parseBoard,
  parseMatchmaking,
  type MatchmakingSettings,
} from "@/lib/matchmaking";
import { weightClassFor } from "@/lib/weight-classes";
import {
  EVENT_FIGHTER_STATUSES,
  GENDERS,
  SPORTS,
  type BoutClass,
  type EventFighterStatus,
  type EventRegistration,
  type Fighter,
} from "@/lib/db/types";

function parseStatus(raw: FormDataEntryValue | null): EventFighterStatus {
  const status = EVENT_FIGHTER_STATUSES.find((s) => s === raw);
  if (!status) throw new UserError("Invalid status.");
  return status;
}

function parseTargetWeight(raw: FormDataEntryValue | null): number | null {
  const n = toNum(raw);
  if (n == null) return null;
  if (n < 60 || n > 500) throw new UserError("Target weight must be between 60 and 500 lbs.");
  return n;
}

// The event type settles pro vs amateur when it can; otherwise go by whether
// the fighter has ever fought pro. Always overridable per roster entry.
function competingAsFor(
  event: EditableEvent,
  fighter: Parameters<typeof defaultCompetingAs>[0],
): BoutClass {
  if (event.event_type === "pro_card") return "pro";
  if (event.event_type === "amateur_card" || event.event_type === "smoker") return "amateur";
  return defaultCompetingAs(fighter);
}

function done(eventId: string) {
  revalidatePath(`/events/${eventId}/fighters`);
  revalidatePath(`/events/${eventId}/matchmaking`);
}

// Add one or more registry fighters to the event roster. Fighters already on
// the roster are left as they are. Weight class is left blank on purpose: it
// is set for this event, not copied from the last one.
export async function addEventFighters(formData: FormData) {
  const event_id = orNull(formData.get("event_id"));
  if (!event_id) throw new UserError("Missing event.");
  const { user, event } = await requireEventEditor(event_id);

  const fighterIds = [
    ...new Set(formData.getAll("fighter_id").map((v) => v.toString()).filter(Boolean)),
  ];
  if (fighterIds.length === 0) throw new UserError("Pick at least one fighter.");
  const status = parseStatus(formData.get("status") ?? "confirmed");

  const supabase = db();
  const { data: fighters } = await supabase
    .from("fighters")
    .select("id, pro_wins, pro_losses, pro_draws, am_wins, am_losses, am_draws")
    .in("id", fighterIds);

  const rows = (
    (fighters ?? []) as Pick<
      Fighter,
      "id" | "pro_wins" | "pro_losses" | "pro_draws" | "am_wins" | "am_losses" | "am_draws"
    >[]
  ).map((f) => ({
    event_id,
    fighter_id: f.id,
    status,
    competing_as: competingAsFor(event, f),
    added_by: user.id,
  }));
  if (rows.length === 0) throw new UserError("Those fighters no longer exist.");

  // Only the rows that were really added come back, so nobody already on the
  // roster is told again.
  const { data: added, error } = await supabase
    .from("event_fighters")
    .upsert(rows, { onConflict: "event_id,fighter_id", ignoreDuplicates: true })
    .select("fighter_id");
  if (error) dbErr(error);
  notifyRosterAdded(
    user.id,
    event_id,
    ((added ?? []) as { fighter_id: string }[]).map((r) => r.fighter_id),
  );
  done(event_id);
}

// Create a bare-bones fighter in the registry and put them on this event in
// one step. The rest of the profile is filled in from the fighter page.
export async function createAndAddFighter(formData: FormData) {
  const event_id = orNull(formData.get("event_id"));
  if (!event_id) throw new UserError("Missing event.");
  const { user, event } = await requireEventEditor(event_id);

  const full_name = orNull(formData.get("full_name"));
  const primary_sport = SPORTS.find((s) => s === formData.get("primary_sport"));
  if (!full_name || !primary_sport) throw new UserError("Name and sport are required.");

  const target_weight_lbs = parseTargetWeight(formData.get("target_weight_lbs"));
  const weight_class =
    orNull(formData.get("weight_class")) ??
    (target_weight_lbs != null ? weightClassFor(event.primary_sport, target_weight_lbs) : null);

  const supabase = db();
  const { data: fighter, error } = await supabase
    .from("fighters")
    .insert({
      full_name,
      primary_sport,
      weight_class,
      gym_id: idOrNull(formData.get("gym_id")),
      gender: GENDERS.find((g) => g === formData.get("gender")) ?? null,
      date_of_birth: orNull(formData.get("date_of_birth")),
    })
    .select("id")
    .single<{ id: string }>();
  if (error) dbErr(error);

  const { error: rosterErr } = await supabase.from("event_fighters").insert({
    event_id,
    fighter_id: fighter!.id,
    status: "confirmed",
    target_weight_lbs,
    weight_class,
    competing_as: event.event_type === "pro_card" ? "pro" : "amateur",
    added_by: user.id,
  });
  if (rosterErr) dbErr(rosterErr);

  done(event_id);
  revalidatePath("/fighters");
}

export async function updateEventFighter(formData: FormData) {
  const event_id = orNull(formData.get("event_id"));
  const entry_id = orNull(formData.get("entry_id"));
  if (!event_id || !entry_id) throw new UserError("Missing fields.");
  const { user, event } = await requireEventEditor(event_id);

  const target_weight_lbs = parseTargetWeight(formData.get("target_weight_lbs"));
  // A class picked by hand wins; otherwise it follows the target weight.
  const weight_class =
    orNull(formData.get("weight_class")) ??
    (target_weight_lbs != null ? weightClassFor(event.primary_sport, target_weight_lbs) : null);
  const competing_as = formData.get("competing_as") === "pro" ? "pro" : "amateur";
  const status = parseStatus(formData.get("status"));

  const { data: before } = await db()
    .from("event_fighters")
    .select("status")
    .eq("id", entry_id)
    .eq("event_id", event_id)
    .maybeSingle<{ status: EventFighterStatus }>();

  const { data, error } = await db()
    .from("event_fighters")
    .update({
      status,
      target_weight_lbs,
      weight_class,
      competing_as,
      notes: orNull(formData.get("notes")),
    })
    .eq("id", entry_id)
    .eq("event_id", event_id)
    .select("fighter_id")
    .maybeSingle<{ fighter_id: string }>();
  if (error) dbErr(error);

  if (data) {
    if (before && before.status !== status) {
      notifyRosterStatus(user.id, event_id, data.fighter_id, status);
    }
    await syncFighterWeightClass(data.fighter_id);
    revalidatePath(`/fighters/${data.fighter_id}`);
  }
  done(event_id);
}

// Save a fighter's two notes from the matchmaking board:
//  - eventNote: about them on this event only (the roster entry's note, also
//    edited on the Fighters tab);
//  - fighterNote: about the fighter in general, shown on every event. Left
//    out when it wasn't changed, so it is never overwritten by accident.
// Whoever runs the event may write both, but only for fighters on its roster.
export async function saveFighterNotes(
  eventId: string,
  entryId: string,
  notes: { eventNote: string; fighterNote?: string },
) {
  if (!eventId || !entryId) throw new UserError("Missing fields.");
  await requireEventEditor(eventId);
  const clean = (v: string) => v.trim().slice(0, 1000) || null;

  const supabase = db();
  const { data: entry, error } = await supabase
    .from("event_fighters")
    .update({ notes: clean(notes.eventNote) })
    .eq("id", entryId)
    .eq("event_id", eventId)
    .select("fighter_id")
    .maybeSingle<{ fighter_id: string }>();
  if (error) dbErr(error);
  if (!entry) throw new UserError("That fighter is no longer on this event.");

  if (typeof notes.fighterNote === "string") {
    const { error: fighterErr } = await supabase
      .from("fighters")
      .update({ notes: clean(notes.fighterNote) })
      .eq("id", entry.fighter_id);
    if (fighterErr) dbErr(fighterErr);
  }
  revalidatePath(`/fighters/${entry.fighter_id}`);
  done(eventId);
}

// Removing is only allowed while the fighter is not on a bout; otherwise mark
// them withdrawn (or take them off the bout first) so the card stays honest.
export async function removeEventFighter(formData: FormData) {
  const event_id = orNull(formData.get("event_id"));
  const entry_id = orNull(formData.get("entry_id"));
  if (!event_id || !entry_id) throw new UserError("Missing fields.");
  const { user } = await requireEventEditor(event_id);

  const supabase = db();
  const { data: entry } = await supabase
    .from("event_fighters")
    .select("fighter_id")
    .eq("id", entry_id)
    .eq("event_id", event_id)
    .maybeSingle<{ fighter_id: string }>();
  if (!entry) return;

  const { data: onCard } = await supabase
    .from("bouts")
    .select("id")
    .eq("event_id", event_id)
    .or(
      `red_corner_fighter_id.eq.${entry.fighter_id},blue_corner_fighter_id.eq.${entry.fighter_id}`,
    )
    .limit(1);
  if (onCard && onCard.length > 0) {
    throw new UserError("This fighter is on a bout. Mark them withdrawn, or change the bout first.");
  }

  const { error } = await supabase
    .from("event_fighters")
    .delete()
    .eq("id", entry_id)
    .eq("event_id", event_id);
  if (error) dbErr(error);

  notifyRosterRemoved(user.id, event_id, entry.fighter_id);
  await syncFighterWeightClass(entry.fighter_id);
  done(event_id);
}

// Per-event matchmaking rules.
export async function saveMatchmakingSettings(formData: FormData) {
  const event_id = orNull(formData.get("event_id"));
  if (!event_id) throw new UserError("Missing event.");
  await requireEventEditor(event_id);

  const maxWeightGapLbs = toNum(formData.get("maxWeightGapLbs"));
  const maxFightGap = toNum(formData.get("maxFightGap"));
  if (maxWeightGapLbs == null || maxWeightGapLbs < 0 || maxWeightGapLbs > 100) {
    throw new UserError("Weight gap must be between 0 and 100 lbs.");
  }
  if (maxFightGap == null || maxFightGap < 0 || maxFightGap > 200) {
    throw new UserError("Experience gap must be between 0 and 200 fights.");
  }

  const settings: MatchmakingSettings = parseMatchmaking({
    maxWeightGapLbs,
    maxFightGap: Math.round(maxFightGap),
    allowProAm: formData.get("allowProAm") === "on",
    allowSameGym: formData.get("allowSameGym") === "on",
  });

  await writeMatchmaking(event_id, settings);
  revalidatePath(`/events/${event_id}/matchmaking`);
}

// events.matchmaking holds both the rules and the saved board; each is
// written without disturbing the other.
async function writeMatchmaking(eventId: string, patch: Record<string, unknown>) {
  const supabase = db();
  const { data } = await supabase
    .from("events")
    .select("matchmaking")
    .eq("id", eventId)
    .maybeSingle<{ matchmaking: unknown }>();
  const current =
    data?.matchmaking && typeof data.matchmaking === "object" ? data.matchmaking : {};
  const { error } = await supabase
    .from("events")
    .update({ matchmaking: { ...current, ...patch } })
    .eq("id", eventId);
  if (error) dbErr(error);
}

// Save the matchmaking board. Its pairings appear on the public lineup page.
export async function saveMatchBoard(eventId: string, board: unknown) {
  if (!eventId) throw new UserError("Missing event.");
  await requireEventEditor(eventId);
  const parsed = parseBoard(board);
  if (!parsed) throw new UserError("Invalid board.");
  await writeMatchmaking(eventId, { board: parsed });
}

// ── Public sign-ups ────────────────────────────────────────────────────────

// Turn a public sign-up into a roster entry. With `fighter_id` it adds that
// existing registry fighter; without, it creates a new fighter from the name.
export async function acceptRegistration(formData: FormData) {
  const event_id = orNull(formData.get("event_id"));
  const registration_id = orNull(formData.get("registration_id"));
  if (!event_id || !registration_id) throw new UserError("Missing fields.");
  const { user, event } = await requireEventEditor(event_id);

  const supabase = db();
  const { data: reg } = await supabase
    .from("event_registrations")
    // Every column, so this still works before additional_info (0054) exists.
    .select("*")
    .eq("id", registration_id)
    .eq("event_id", event_id)
    .maybeSingle<
      Pick<
        EventRegistration,
        | "full_name"
        | "status"
        | "email"
        | "phone"
        | "gym_name"
        | "weight_class"
        | "wins"
        | "losses"
        | "draws"
        | "gender"
        | "date_of_birth"
        | "additional_info"
      >
    >();
  if (!reg) throw new UserError("That sign-up no longer exists.");
  if (reg.status !== "pending") return;

  let fighter_id = orNull(formData.get("fighter_id"));
  let competing_as: BoutClass;
  if (fighter_id) {
    const { data: fighter } = await supabase
      .from("fighters")
      .select("pro_wins, pro_losses, pro_draws, am_wins, am_losses, am_draws")
      .eq("id", fighter_id)
      .maybeSingle<Parameters<typeof defaultCompetingAs>[0]>();
    if (!fighter) throw new UserError("That fighter no longer exists.");
    competing_as = competingAsFor(event, fighter);
  } else {
    competing_as = event.event_type === "pro_card" ? "pro" : "amateur";
    // Link to a registry gym when the name they typed matches one exactly;
    // otherwise keep what they typed as free text.
    let gym_id: string | null = null;
    if (reg.gym_name) {
      const { data: gym } = await supabase
        .from("gyms")
        .select("id")
        .ilike("name", reg.gym_name.replace(/[%_\\]/g, "\\$&"))
        .limit(1)
        .maybeSingle<{ id: string }>();
      gym_id = gym?.id ?? null;
    }
    // Their stated record goes on the side they're competing as here.
    const prefix = competing_as === "pro" ? "pro" : "am";
    const { data: created, error } = await supabase
      .from("fighters")
      .insert({
        full_name: reg.full_name,
        primary_sport: event.primary_sport,
        weight_class: reg.weight_class,
        contact_email: reg.email,
        contact_phone: reg.phone,
        gender: reg.gender,
        date_of_birth: reg.date_of_birth,
        gym_id,
        gym: gym_id ? null : reg.gym_name,
        [`${prefix}_wins`]: reg.wins ?? 0,
        [`${prefix}_losses`]: reg.losses ?? 0,
        [`${prefix}_draws`]: reg.draws ?? 0,
      })
      .select("id")
      .single<{ id: string }>();
    if (error) dbErr(error);
    fighter_id = created!.id;
    revalidatePath("/fighters");
  }

  const { data: added, error: rosterErr } = await supabase
    .from("event_fighters")
    .upsert(
      [
        {
          event_id,
          fighter_id,
          status: "pending",
          competing_as,
          // What they asked to fight at; staff confirm or change it on the roster.
          weight_class: reg.weight_class,
          added_by: user.id,
        },
      ],
      { onConflict: "event_id,fighter_id", ignoreDuplicates: true },
    )
    .select("fighter_id");
  if (rosterErr) dbErr(rosterErr);
  if (added?.length) notifyRosterAdded(user.id, event_id, [fighter_id]);

  // What they told us at sign-up becomes the note for this event, unless
  // staff have already written one.
  if (reg.additional_info) {
    const { error: noteErr } = await supabase
      .from("event_fighters")
      .update({ notes: reg.additional_info })
      .eq("event_id", event_id)
      .eq("fighter_id", fighter_id)
      .is("notes", null);
    if (noteErr) dbErr(noteErr);
  }

  const { error } = await supabase
    .from("event_registrations")
    .update({ status: "added", fighter_id })
    .eq("id", registration_id);
  if (error) dbErr(error);
  done(event_id);
}

export async function dismissRegistration(formData: FormData) {
  const event_id = orNull(formData.get("event_id"));
  const registration_id = orNull(formData.get("registration_id"));
  if (!event_id || !registration_id) throw new UserError("Missing fields.");
  await requireEventEditor(event_id);

  const { error } = await db()
    .from("event_registrations")
    .update({ status: "dismissed" })
    .eq("id", registration_id)
    .eq("event_id", event_id);
  if (error) dbErr(error);
  done(event_id);
}

// Open or close the public "Register for event" button for this event.
export async function setRegistrationOpen(formData: FormData) {
  const event_id = orNull(formData.get("event_id"));
  if (!event_id) throw new UserError("Missing event.");
  await requireEventEditor(event_id);

  const { error } = await db()
    .from("events")
    .update({ registration_open: formData.get("open") === "1" })
    .eq("id", event_id);
  if (error) dbErr(error);
  done(event_id);
}

// ── Weigh-ins ──────────────────────────────────────────────────────────────

// Record a roster fighter's weigh-in for the event. Leave the weight out
// (`clear`) to remove it.
async function writeWeighIn(formData: FormData, clear: boolean) {
  const event_id = orNull(formData.get("event_id"));
  const fighter_id = orNull(formData.get("fighter_id"));
  if (!event_id || !fighter_id) throw new UserError("Missing fields.");
  const { user } = await requireEventEditor(event_id);

  const lbs = clear ? null : toNum(formData.get("weigh_in_lbs"));
  if (!clear) {
    if (lbs == null) throw new UserError("Weight is required.");
    if (lbs <= 0 || lbs > 600) throw new UserError("Weight looks wrong.");
  }
  const saved = await setRosterWeighIn(event_id, fighter_id, {
    weigh_in_lbs: lbs,
    weigh_in_at: clear ? null : new Date().toISOString(),
    weigh_in_notes: clear ? null : orNull(formData.get("weigh_in_notes")),
  });
  if (!saved) throw new UserError("That fighter is no longer on this event.");
  if (lbs != null) notifyWeighIn(user.id, event_id, { fighterId: fighter_id }, lbs);
  revalidatePath(`/events/${event_id}`, "layout");
}

export async function recordRosterWeighIn(formData: FormData) {
  await writeWeighIn(formData, false);
}

export async function clearRosterWeighIn(formData: FormData) {
  await writeWeighIn(formData, true);
}
