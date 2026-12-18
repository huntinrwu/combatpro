"use server";

import { notifyBoutMade, notifyEventEdited } from "@/lib/notify";
import { UserError } from "@/lib/user-error";
import { copyWeighInsToBouts } from "@/lib/db/roster-weigh-in";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db, dbErr } from "@/lib/db/client";
import { idOrNull, orNull, toInt, toNum } from "@/lib/form-utils";
import { requireEventCreator, requireUser } from "@/lib/auth/session";
import { requireEventEditor } from "./[id]/_lib/require-editor";
import { canEditEvent } from "@/lib/auth/roles";
import {
  EVENT_TYPES,
  makeEventSlug,
  type BoutClass,
  type EventRow,
  type EventStatus,
  DEFAULT_SCORING_MODE,
  parseScoringMode,
} from "@/lib/db/types";
import { weightClassFor } from "@/lib/weight-classes";
import { publicInfoFromForm } from "@/lib/public-info";

function withoutScoring<T extends { scoring_mode?: unknown }>(row: T): Omit<T, "scoring_mode"> {
  const rest: Partial<T> = { ...row };
  delete rest.scoring_mode;
  return rest as Omit<T, "scoring_mode">;
}

// Shared create/update field parsing. Throws on missing required fields.
function eventFieldsFrom(formData: FormData) {
  const name = formData.get("name")?.toString().trim();
  const event_date = formData.get("event_date")?.toString();
  const primary_sport = formData.get("primary_sport")?.toString().trim();
  const event_type = EVENT_TYPES.find((t) => t === formData.get("event_type"));
  if (!name || !event_date || !primary_sport || !event_type) {
    throw new UserError("Name, date, sport, and type of event are required.");
  }

  return {
    name,
    event_date,
    primary_sport,
    event_type,
    venue: orNull(formData.get("venue")),
    city: orNull(formData.get("city")),
    state: orNull(formData.get("state")),
    country: orNull(formData.get("country")) ?? "US",
    promoter: orNull(formData.get("promoter")),
    promotion_id: idOrNull(formData.get("promotion_id")),
    commission_id: orNull(formData.get("commission_id")),
    sanctioning_body_id: orNull(formData.get("sanctioning_body_id")),
    medicals_required: formData.get("medicals_required") === "on",
    public_roster: formData.get("public_roster") === "on",
    public_bouts: formData.get("public_bouts") === "on",
    public_info: publicInfoFromForm(formData),
    status: (formData.get("status")?.toString() as EventStatus) || "draft",
    notes: orNull(formData.get("notes")),
    scoring_mode: parseScoringMode(formData.get("scoring_mode")) ?? DEFAULT_SCORING_MODE,
  };
}

// True when a write failed only because events.scoring_mode isn't there yet
// (migration 0055 pending). The write is then repeated without it, so events
// can still be created and edited in the meantime.
function scoringColumnMissing(error: { code?: string; message?: string } | null): boolean {
  return Boolean(
    error &&
      (error.code === "PGRST204" || error.code === "42703") &&
      error.message?.includes("scoring_mode"),
  );
}

export async function createEvent(formData: FormData) {
  const user = await requireEventCreator();
  const fields = eventFieldsFrom(formData);
  // Staff can create an event on a promoter's behalf.
  const owner = user.isStaff ? formData.get("created_by")?.toString() : "";
  const payload = { ...fields, created_by: owner || user.id };

  let { data, error } = await db().from("events").insert(payload).select("id").single();
  if (scoringColumnMissing(error)) {
    const rest = withoutScoring(payload);
    ({ data, error } = await db().from("events").insert(rest).select("id").single());
  }

  if (error || !data) dbErr(error ?? { message: "Event was not created." });

  // Slug depends on the DB-assigned id, so patch it after insert.
  // Seed the 3 starter sponsorable items alongside — every event begins with
  // Ring, Blue Corner, Red Corner. The promoter adds/removes anything else.
  const supabase = db();
  const slug = makeEventSlug(fields.name, fields.event_date, data.id);
  await Promise.all([
    supabase.from("events").update({ slug }).eq("id", data.id),
    supabase.from("event_sponsorable_items").insert([
      { event_id: data.id, key: "ring", label: "The Ring / Cage", hint: null, sort_order: 0 },
      { event_id: data.id, key: "blue_corner", label: "Blue Corner", hint: null, sort_order: 1 },
      { event_id: data.id, key: "red_corner", label: "Red Corner", hint: null, sort_order: 2 },
    ]),
  ]);

  // Staff set it up for a promoter: let the promoter know it is theirs.
  if (payload.created_by !== user.id) {
    notifyEventEdited(user.id, data.id, { ...fields, created_by: null });
  }
  revalidatePath("/events");
  redirect(`/events/${data.id}`);
}

export async function updateEvent(formData: FormData) {
  const user = await requireUser();
  const id = formData.get("id")?.toString();
  if (!id) throw new UserError("Missing event id.");

  const { data: existing } = await db()
    .from("events")
    // Every column, so this still works before scoring_mode (0055) exists.
    .select("*")
    .eq("id", id)
    .maybeSingle<
      Pick<EventRow, "created_by" | "scoring_mode" | "event_date" | "venue" | "city" | "status">
    >();
  if (!existing) throw new UserError("Event not found.");
  if (!canEditEvent(existing, user)) throw new UserError("Not authorized to edit this event.");

  const fields = eventFieldsFrom(formData);
  // Staff can hand the event to a promoter account ("" keeps it with them).
  const owner = user.isStaff && formData.has("created_by")
    ? { created_by: formData.get("created_by")?.toString() || user.id }
    : {};
  const payload = {
    ...fields,
    ...owner,
    slug: makeEventSlug(fields.name, fields.event_date, id),
  };

  let { error } = await db().from("events").update(payload).eq("id", id);
  const scoringSaved = !scoringColumnMissing(error);
  if (!scoringSaved) {
    const rest = withoutScoring(payload);
    ({ error } = await db().from("events").update(rest).eq("id", id));
  }
  if (error) dbErr(error);

  // The event's scoring changed: bring its bouts along. Bouts that were set
  // to something else on purpose (an exhibition) keep their own, and so do
  // bouts that already have a result.
  const before = existing.scoring_mode ?? DEFAULT_SCORING_MODE;
  if (scoringSaved && before !== fields.scoring_mode) {
    const { error: boutsError } = await db()
      .from("bouts")
      .update({ scoring_mode: fields.scoring_mode })
      .eq("event_id", id)
      .is("result", null)
      .or(`scoring_mode.eq.${before},scoring_mode.is.null`);
    if (boutsError) dbErr(boutsError);
  }

  notifyEventEdited(user.id, id, existing);
  revalidatePath(`/events/${id}`);
  revalidatePath("/events");
  redirect(`/events/${id}`);
}

// Change how one bout is scored, e.g. an exhibition on a scored card.
export async function setBoutScoring(formData: FormData) {
  const event_id = formData.get("event_id")?.toString() ?? "";
  const bout_id = formData.get("bout_id")?.toString() ?? "";
  await requireEventEditor(event_id);
  const scoring_mode = parseScoringMode(formData.get("scoring_mode"));
  if (!bout_id || !scoring_mode) throw new UserError("Bout and scoring are required.");

  const { error } = await db()
    .from("bouts")
    .update({ scoring_mode })
    .eq("id", bout_id)
    .eq("event_id", event_id);
  if (error) dbErr(error);

  revalidatePath(`/events/${event_id}/bouts/${bout_id}`);
  revalidatePath(`/events/${event_id}`);
  revalidatePath(`/scoring/${bout_id}`);
  revalidatePath(`/scoring/${bout_id}/display`);
}

export async function createBout(formData: FormData) {
  const { user } = await requireEventEditor(formData.get("event_id")?.toString() ?? "");
  const event_id = formData.get("event_id")?.toString();
  const sport = formData.get("sport")?.toString().trim();

  if (!event_id || !sport) {
    throw new UserError("Event and sport are required.");
  }

  const contracted_weight_lbs = toNum(formData.get("contracted_weight_lbs"));
  const submittedWeightClass = orNull(formData.get("weight_class"));
  const weight_class =
    submittedWeightClass ??
    (contracted_weight_lbs != null ? weightClassFor(sport, contracted_weight_lbs) : null);

  const payload = {
    event_id,
    sport,
    bout_order: toInt(formData.get("bout_order")),
    weight_class,
    contracted_weight_lbs,
    rounds: toInt(formData.get("rounds")),
    round_length_minutes: toNum(formData.get("round_length_minutes")),
    scoring_mode: parseScoringMode(formData.get("scoring_mode")),
    bout_class:
      (formData.get("bout_class")?.toString() as BoutClass | undefined) ?? "pro",
    red_corner_fighter_id: orNull(formData.get("red_corner_fighter_id")),
    blue_corner_fighter_id: orNull(formData.get("blue_corner_fighter_id")),
    scheduled_start_time: orNull(formData.get("scheduled_start_time")),
    ruleset_id: idOrNull(formData.get("ruleset_id")),
    notes: orNull(formData.get("notes")),
  };

  if (
    payload.red_corner_fighter_id &&
    payload.red_corner_fighter_id === payload.blue_corner_fighter_id
  ) {
    throw new UserError("Red and blue corner cannot be the same fighter.");
  }

  const supabase = db();
  const { error } = await supabase.from("bouts").insert(payload);

  if (error) dbErr(error);
  notifyBoutMade(user.id, event_id, payload.red_corner_fighter_id, payload.blue_corner_fighter_id);

  // Anyone matched on the card belongs on the event roster. Best-effort: a
  // roster hiccup must not undo a bout that was just created.
  const corners = [payload.red_corner_fighter_id, payload.blue_corner_fighter_id].filter(
    (v): v is string => Boolean(v),
  );
  if (corners.length > 0) {
    const { error: rosterErr } = await supabase.from("event_fighters").upsert(
      corners.map((fighter_id) => ({ event_id, fighter_id })),
      { onConflict: "event_id,fighter_id", ignoreDuplicates: true },
    );
    if (rosterErr) console.error("[event_fighters]", rosterErr.code, rosterErr.message);
    // A fighter who has already weighed in keeps that weigh-in on the new bout.
    await copyWeighInsToBouts(event_id, corners);
  }

  revalidatePath(`/events/${event_id}`);
  redirect(`/events/${event_id}`);
}

export async function setCurrentBout(formData: FormData) {
  await requireEventEditor(formData.get("event_id")?.toString() ?? "");
  const event_id = formData.get("event_id")?.toString();
  const bout_id = formData.get("bout_id")?.toString();
  if (!event_id || !bout_id) throw new UserError("event_id and bout_id required.");

  const { error } = await db()
    .from("events")
    .update({ current_bout_id: bout_id })
    .eq("id", event_id);
  if (error) dbErr(error);

  revalidatePath(`/events/${event_id}`);
  revalidatePath(`/events/${event_id}/bouts/${bout_id}`);
  revalidatePath(`/events/${event_id}/run-of-show`);
}

export async function clearCurrentBout(formData: FormData) {
  await requireEventEditor(formData.get("event_id")?.toString() ?? "");
  const event_id = formData.get("event_id")?.toString();
  if (!event_id) throw new UserError("event_id required.");

  const { error } = await db()
    .from("events")
    .update({ current_bout_id: null })
    .eq("id", event_id);
  if (error) dbErr(error);

  revalidatePath(`/events/${event_id}`);
  revalidatePath(`/events/${event_id}/run-of-show`);
}

// End the current bout and jump to the next bout on the card that hasn't
// declared a result yet. If no such bout exists, clears the pointer instead.
export async function advanceToNextBout(formData: FormData) {
  await requireEventEditor(formData.get("event_id")?.toString() ?? "");
  const event_id = formData.get("event_id")?.toString();
  const current_bout_id = formData.get("current_bout_id")?.toString();
  if (!event_id) throw new UserError("event_id required.");

  const supabase = db();
  const { data: bouts } = await supabase
    .from("bouts")
    .select("id, result")
    .eq("event_id", event_id)
    .order("bout_order", { ascending: true, nullsFirst: false });

  const list = (bouts ?? []) as { id: string; result: string | null }[];
  const currentIdx = current_bout_id ? list.findIndex((b) => b.id === current_bout_id) : -1;
  const searchFrom = currentIdx >= 0 ? currentIdx + 1 : 0;
  const next = list.slice(searchFrom).find((b) => !b.result);

  const { error } = await supabase
    .from("events")
    .update({ current_bout_id: next?.id ?? null })
    .eq("id", event_id);
  if (error) dbErr(error);

  revalidatePath(`/events/${event_id}`);
  revalidatePath(`/events/${event_id}/run-of-show`);
  if (current_bout_id) revalidatePath(`/events/${event_id}/bouts/${current_bout_id}`);
  if (next?.id) revalidatePath(`/events/${event_id}/bouts/${next.id}`);
}
