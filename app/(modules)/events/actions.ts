"use server";

import { notifyBoutMade, notifyBoutOff, notifyEventEdited } from "@/lib/notify";
import { parseBoard } from "@/lib/matchmaking";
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
  type Bout,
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

// The bout fields the add and edit forms share.
function boutFieldsFrom(formData: FormData, sport: string) {
  const contracted_weight_lbs = toNum(formData.get("contracted_weight_lbs"));
  const submittedWeightClass = orNull(formData.get("weight_class"));
  const weight_class =
    submittedWeightClass ??
    (contracted_weight_lbs != null ? weightClassFor(sport, contracted_weight_lbs) : null);

  const fields = {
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

  if (fields.red_corner_fighter_id && fields.red_corner_fighter_id === fields.blue_corner_fighter_id) {
    throw new UserError("Red and blue corner cannot be the same fighter.");
  }
  return fields;
}

// Anyone matched on the card belongs on the event roster, and a fighter who
// has already weighed in keeps that weigh-in on the bout. Best-effort: a
// roster hiccup must not undo a bout that was just saved.
async function putCornersOnRoster(event_id: string, fighterIds: (string | null)[]) {
  const corners = fighterIds.filter((v): v is string => Boolean(v));
  if (corners.length === 0) return;
  const { error } = await db().from("event_fighters").upsert(
    corners.map((fighter_id) => ({ event_id, fighter_id })),
    { onConflict: "event_id,fighter_id", ignoreDuplicates: true },
  );
  if (error) console.error("[event_fighters]", error.code, error.message);
  await copyWeighInsToBouts(event_id, corners);
}

function revalidateCard(event_id: string) {
  revalidatePath(`/events/${event_id}`);
  revalidatePath(`/events/${event_id}/matchmaking`);
}

export async function createBout(formData: FormData) {
  const { user } = await requireEventEditor(formData.get("event_id")?.toString() ?? "");
  const event_id = formData.get("event_id")?.toString();
  const sport = formData.get("sport")?.toString().trim();

  if (!event_id || !sport) {
    throw new UserError("Event and sport are required.");
  }

  const payload = { event_id, ...boutFieldsFrom(formData, sport) };
  const { error } = await db().from("bouts").insert(payload);

  if (error) dbErr(error);
  notifyBoutMade(user.id, event_id, payload.red_corner_fighter_id, payload.blue_corner_fighter_id);
  await putCornersOnRoster(event_id, [payload.red_corner_fighter_id, payload.blue_corner_fighter_id]);

  revalidateCard(event_id);
  redirect(`/events/${event_id}`);
}

type BoutCornersRow = Pick<
  Bout,
  | "id"
  | "sport"
  | "weight_class"
  | "bout_class"
  | "red_corner_fighter_id"
  | "blue_corner_fighter_id"
  | "result"
>;

async function loadBoutCorners(event_id: string, bout_id: string): Promise<BoutCornersRow> {
  const { data } = await db()
    .from("bouts")
    .select("id, sport, weight_class, bout_class, red_corner_fighter_id, blue_corner_fighter_id, result")
    .eq("id", bout_id)
    .eq("event_id", event_id)
    .maybeSingle<BoutCornersRow>();
  if (!data) throw new UserError("Bout not found.");
  return data;
}

// Change a bout after it has been made. Once a result is declared, the
// fighters, sport, class and weight class are locked (they are in the
// fighters' records); everything else can still be changed.
export async function updateBout(formData: FormData) {
  const event_id = formData.get("event_id")?.toString() ?? "";
  const bout_id = formData.get("bout_id")?.toString() ?? "";
  const { user } = await requireEventEditor(event_id);
  if (!bout_id) throw new UserError("Bout is required.");

  const supabase = db();
  const existing = await loadBoutCorners(event_id, bout_id);
  const locked = Boolean(existing.result);
  const sport = locked ? existing.sport : formData.get("sport")?.toString().trim();
  if (!sport) throw new UserError("Sport is required.");

  const fields = boutFieldsFrom(formData, sport);
  const payload = locked
    ? {
        ...fields,
        weight_class: existing.weight_class,
        bout_class: existing.bout_class,
        red_corner_fighter_id: existing.red_corner_fighter_id,
        blue_corner_fighter_id: existing.blue_corner_fighter_id,
      }
    : fields;

  // A corner with a different fighter in it starts clean: the check-in,
  // cornermen and purse there belonged to the fighter who left.
  const changed = (["red", "blue"] as const).filter(
    (c) => existing[`${c}_corner_fighter_id`] !== payload[`${c}_corner_fighter_id`],
  );
  if (changed.length > 0) {
    const [{ data: cards }, { data: paid }] = await Promise.all([
      supabase.from("bout_scorecards").select("id").eq("bout_id", bout_id).limit(1),
      supabase
        .from("bout_purses")
        .select("corner")
        .eq("bout_id", bout_id)
        .in("corner", changed)
        .not("paid_at", "is", null)
        .limit(1),
    ]);
    if (cards && cards.length > 0) {
      throw new UserError("Judges have already scored this bout, so its fighters can't be changed.");
    }
    if (paid && paid.length > 0) {
      throw new UserError("That corner's purse is marked paid. Unmark it before changing the fighter.");
    }
  }

  const { error } = await supabase
    .from("bouts")
    .update(payload)
    .eq("id", bout_id)
    .eq("event_id", event_id);
  if (error) dbErr(error);

  if (changed.length > 0) {
    await Promise.all(
      ["bout_fighter_checks", "bout_cornermen", "bout_purses"].map((table) =>
        supabase.from(table).delete().eq("bout_id", bout_id).in("corner", changed),
      ),
    );
    await putCornersOnRoster(event_id, [payload.red_corner_fighter_id, payload.blue_corner_fighter_id]);

    const now = [payload.red_corner_fighter_id, payload.blue_corner_fighter_id];
    notifyBoutOff(
      user.id,
      event_id,
      (["red", "blue"] as const)
        .filter((c) => !now.includes(existing[`${c}_corner_fighter_id`]))
        .map((c) => ({
          fighterId: existing[`${c}_corner_fighter_id`],
          opponentId: existing[`${c === "red" ? "blue" : "red"}_corner_fighter_id`],
        })),
    );
    // Not when the same two only swapped corners.
    const before = [existing.red_corner_fighter_id, existing.blue_corner_fighter_id];
    if (now.some((id) => id && !before.includes(id))) {
      notifyBoutMade(user.id, event_id, now[0], now[1]);
    }
  }

  revalidateCard(event_id);
  revalidatePath(`/events/${event_id}/bouts/${bout_id}`);
  redirect(`/events/${event_id}/bouts/${bout_id}`);
}

// Undo a bout: take it off the card and put both fighters back on the
// matchmaking board, still paired, so they can be matched again. Everything
// recorded on the bout itself goes with it. The fighters' weigh-ins stay:
// those live on the roster.
export async function recallBout(formData: FormData) {
  const event_id = formData.get("event_id")?.toString() ?? "";
  const bout_id = formData.get("bout_id")?.toString() ?? "";
  const { user } = await requireEventEditor(event_id);
  if (!bout_id) throw new UserError("Bout is required.");

  const supabase = db();
  const bout = await loadBoutCorners(event_id, bout_id);
  const [{ data: event }, { data: paid }] = await Promise.all([
    supabase
      .from("events")
      .select("current_bout_id, matchmaking")
      .eq("id", event_id)
      .maybeSingle<{ current_bout_id: string | null; matchmaking: unknown }>(),
    supabase
      .from("bout_purses")
      .select("corner")
      .eq("bout_id", bout_id)
      .not("paid_at", "is", null)
      .limit(1),
  ]);
  if (bout.result) {
    throw new UserError("This bout has a result. Clear the result before recalling it.");
  }
  if (event?.current_bout_id === bout_id) {
    throw new UserError("This bout is live. Clear live before recalling it.");
  }
  if (paid && paid.length > 0) {
    throw new UserError("A purse on this bout is marked paid. Unmark it before recalling the bout.");
  }

  const { error } = await supabase.from("bouts").delete().eq("id", bout_id).eq("event_id", event_id);
  if (error) dbErr(error);

  // Back on a saved board as a pairing. Without a saved board the two simply
  // show up among the fighters who need an opponent.
  const corners = [bout.red_corner_fighter_id, bout.blue_corner_fighter_id];
  const mm =
    event?.matchmaking && typeof event.matchmaking === "object"
      ? (event.matchmaking as Record<string, unknown>)
      : {};
  const board = parseBoard(mm.board);
  if (board && corners.every(Boolean)) {
    const { data: entries } = await supabase
      .from("event_fighters")
      .select("id, fighter_id")
      .eq("event_id", event_id)
      .in("fighter_id", corners as string[]);
    const entryOf = (fighterId: string | null) =>
      ((entries ?? []) as { id: string; fighter_id: string }[]).find((e) => e.fighter_id === fighterId)?.id;
    const red = entryOf(corners[0]);
    const blue = entryOf(corners[1]);
    if (red && blue) {
      const keep = (id: string | null) => (id === red || id === blue ? null : id);
      const { error: boardErr } = await supabase
        .from("events")
        .update({
          matchmaking: {
            ...mm,
            board: {
              ...board,
              pairs: [
                [red, blue],
                ...board.pairs.map((p) => [keep(p[0]), keep(p[1])]).filter((p) => p[0] || p[1]),
              ],
              bench: board.bench.filter((id) => id !== red && id !== blue),
            },
          },
        })
        .eq("id", event_id);
      if (boardErr) console.error("[recall board]", boardErr.code, boardErr.message);
    }
  }

  notifyBoutOff(user.id, event_id, [
    { fighterId: corners[0], opponentId: corners[1] },
    { fighterId: corners[1], opponentId: corners[0] },
  ]);

  revalidateCard(event_id);
  revalidatePath(`/events/${event_id}/run-of-show`);
  redirect(`/events/${event_id}/matchmaking`);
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
