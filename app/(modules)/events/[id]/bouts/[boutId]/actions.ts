"use server";

import { notifyBoutResult } from "@/lib/notify";
import { UserError } from "@/lib/user-error";
import { revalidatePath } from "next/cache";

import { db, dbErr } from "@/lib/db/client";
import { orNull, toInt as toIntOrNull } from "@/lib/form-utils";
import { requireStaff } from "@/lib/auth/session";
import {
  computeRecordDeltas,
  fighterColumnFor,
  type Bout,
  type BoutClass,
  type BoutMethod,
  type BoutOutcome,
  type FighterRecordDelta,
  type FightOutcome,
} from "@/lib/db/types";

// Map a bout outcome (red/blue/draw/no_contest) to two per-fighter fight
// outcomes for the fight_records table.
function outcomesForFighters(
  bout: BoutOutcome,
): { red: FightOutcome; blue: FightOutcome } {
  if (bout === "red") return { red: "win", blue: "loss" };
  if (bout === "blue") return { red: "loss", blue: "win" };
  if (bout === "draw") return { red: "draw", blue: "draw" };
  if (bout === "exhibition") return { red: "exhibition", blue: "exhibition" };
  return { red: "no_contest", blue: "no_contest" };
}

async function syncFightRecordsForBout(bout_id: string) {
  const supabase = db();

  // Wipe any prior rows for this bout so re-declares stay in sync. The bout
  // read (with its event embedded) runs alongside — it doesn't touch
  // fight_records, and the insert below waits for both. The `!event_id` hint
  // is required: events.current_bout_id is a second bouts↔events FK.
  const [, { data: bout }] = await Promise.all([
    supabase.from("fight_records").delete().eq("bout_id", bout_id),
    supabase
      .from("bouts")
      .select(
        "id, sport, weight_class, bout_class, result, method, round_finished, time_finished, red_corner_fighter_id, blue_corner_fighter_id, event:events!event_id(event_date, name, city, state)",
      )
      .eq("id", bout_id)
      .maybeSingle<{
        id: string;
        sport: string;
        weight_class: string | null;
        bout_class: BoutClass;
        result: BoutOutcome | null;
        method: string | null;
        round_finished: number | null;
        time_finished: string | null;
        red_corner_fighter_id: string | null;
        blue_corner_fighter_id: string | null;
        event: { event_date: string; name: string; city: string | null; state: string | null } | null;
      }>(),
  ]);
  if (!bout || !bout.result) return;

  const event = bout.event;
  if (!event) return;

  const fighterIds = [bout.red_corner_fighter_id, bout.blue_corner_fighter_id].filter(
    (x): x is string => Boolean(x),
  );
  if (fighterIds.length === 0) return;

  const { data: fighters } = await supabase
    .from("fighters")
    .select("id, full_name")
    .in("id", fighterIds);
  const nameById = new Map<string, string>(
    ((fighters ?? []) as { id: string; full_name: string }[]).map((f) => [f.id, f.full_name]),
  );

  const outcomes = outcomesForFighters(bout.result);
  const location = [event.city, event.state].filter(Boolean).join(", ") || null;

  const rowFor = (fighter_id: string, opponent_id: string | null, result: FightOutcome) => ({
    fighter_id,
    opponent_fighter_id: opponent_id,
    opponent_name: opponent_id ? nameById.get(opponent_id) ?? "TBD" : "TBD",
    fight_date: event.event_date,
    result,
    method: bout.method,
    round_finished: bout.round_finished,
    time_finished: bout.time_finished,
    sport: bout.sport,
    weight_class: bout.weight_class,
    is_pro: bout.bout_class === "pro",
    confidence: "verified" as const,
    source_label: "CombatPro event",
    bout_id: bout.id,
    event_name: event.name,
    location,
  });

  const rows: ReturnType<typeof rowFor>[] = [];
  if (bout.red_corner_fighter_id) {
    rows.push(rowFor(bout.red_corner_fighter_id, bout.blue_corner_fighter_id, outcomes.red));
  }
  if (bout.blue_corner_fighter_id) {
    rows.push(rowFor(bout.blue_corner_fighter_id, bout.red_corner_fighter_id, outcomes.blue));
  }

  if (rows.length) {
    const { error } = await supabase.from("fight_records").insert(rows);
    if (error) dbErr(error);
  }
}

// Consolidate deltas per (fighter, column) and apply as +1 or -1 to the
// bout-class-specific fighter column. Reads current row, computes new,
// writes back — race-y under concurrent writes but fine for POC.
async function applyRecordDeltas(
  deltas: FighterRecordDelta[],
  bout_class: BoutClass,
  sign: 1 | -1,
) {
  if (deltas.length === 0) return;

  const supabase = db();
  const perFighter = new Map<string, Map<string, number>>();
  for (const d of deltas) {
    const col = fighterColumnFor(bout_class, d.column);
    const cols = perFighter.get(d.fighter_id) ?? new Map<string, number>();
    cols.set(col, (cols.get(col) ?? 0) + sign);
    perFighter.set(d.fighter_id, cols);
  }

  // At most two fighters (red + blue) — update them concurrently.
  await Promise.all(
    Array.from(perFighter, async ([fighter_id, cols]) => {
      const colNames = Array.from(cols.keys());
      const { data: fighter, error: readErr } = await supabase
        .from("fighters")
        .select(`id, ${colNames.join(", ")}`)
        .eq("id", fighter_id)
        .maybeSingle();
      if (readErr || !fighter) return;

      const update: Record<string, number> = {};
      for (const col of colNames) {
        const cur = Number(fighter[col as keyof typeof fighter] ?? 0);
        const delta = cols.get(col) ?? 0;
        update[col] = Math.max(0, cur + delta);
      }
      const { error: updErr } = await supabase
        .from("fighters")
        .update(update)
        .eq("id", fighter_id);
      if (updErr) dbErr(updErr);
    }),
  );
}

// Snapshot the current bout and reverse any previously-applied record deltas.
// Shared by declare (before re-applying) and clear.
async function reverseAppliedRecords(bout_id: string) {
  const { data: current, error: readErr } = await db()
    .from("bouts")
    .select(
      "id, red_corner_fighter_id, blue_corner_fighter_id, result, bout_class, records_applied",
    )
    .eq("id", bout_id)
    .maybeSingle<
      Pick<
        Bout,
        | "id"
        | "red_corner_fighter_id"
        | "blue_corner_fighter_id"
        | "result"
        | "bout_class"
        | "records_applied"
      >
    >();
  if (readErr) dbErr(readErr);
  if (!current) throw new UserError("bout not found");

  if (current.records_applied && current.result) {
    const oldDeltas = computeRecordDeltas(
      current.result as BoutOutcome,
      current.red_corner_fighter_id,
      current.blue_corner_fighter_id,
    );
    await applyRecordDeltas(oldDeltas, current.bout_class, -1);
  }
  return current;
}

function revalidateBout(
  event_id: string,
  bout_id: string,
  fighterIds: (string | null)[],
) {
  revalidatePath(`/events/${event_id}/bouts/${bout_id}`);
  revalidatePath(`/events/${event_id}`);
  for (const fid of fighterIds) {
    if (fid) revalidatePath(`/fighters/${fid}`);
  }
  revalidatePath("/fighters");
}

export async function declareBoutResult(formData: FormData) {
  const user = await requireStaff();
  const bout_id = formData.get("bout_id")?.toString();
  const event_id = formData.get("event_id")?.toString();
  const result = formData.get("result")?.toString() as BoutOutcome | undefined;
  // A bout with no winner has no method to pick; it is always "exhibition".
  const method: BoutMethod | undefined =
    result === "exhibition"
      ? "exhibition"
      : (formData.get("method")?.toString() as BoutMethod | undefined) || undefined;
  const bout_class =
    (formData.get("bout_class")?.toString() as BoutClass | undefined) ?? "pro";

  if (!bout_id || !event_id || !result || !method) {
    throw new UserError("bout, result, and method are required.");
  }
  if (method === "exhibition" && result !== "exhibition") {
    throw new UserError('"Exhibition" is only for a bout with no winner.');
  }

  const supabase = db();

  // Reverse a previously-applied result before writing the new one.
  const current = await reverseAppliedRecords(bout_id);

  const { error: updErr } = await supabase
    .from("bouts")
    .update({
      result,
      method,
      bout_class,
      round_finished: toIntOrNull(formData.get("round_finished")),
      time_finished: orNull(formData.get("time_finished")),
      // Only the full result form has a notes field; the quick forms
      // (finalize, apply suggestion) must not wipe existing notes.
      ...(formData.has("notes") ? { notes: orNull(formData.get("notes")) } : {}),
      records_applied: true,
    })
    .eq("id", bout_id);
  if (updErr) dbErr(updErr);

  const newDeltas = computeRecordDeltas(
    result,
    current.red_corner_fighter_id,
    current.blue_corner_fighter_id,
  );
  await applyRecordDeltas(newDeltas, bout_class, 1);

  await syncFightRecordsForBout(bout_id);
  notifyBoutResult(user.id, event_id, bout_id);

  revalidateBout(event_id, bout_id, [
    current.red_corner_fighter_id,
    current.blue_corner_fighter_id,
  ]);
}

export async function clearBoutResult(formData: FormData) {
  await requireStaff();
  const bout_id = formData.get("bout_id")?.toString();
  const event_id = formData.get("event_id")?.toString();

  if (!bout_id || !event_id) throw new UserError("bout is required.");

  const supabase = db();

  const current = await reverseAppliedRecords(bout_id);

  const { error: updErr } = await supabase
    .from("bouts")
    .update({
      result: null,
      method: null,
      round_finished: null,
      time_finished: null,
      records_applied: false,
    })
    .eq("id", bout_id);
  if (updErr) dbErr(updErr);

  // Reverting a bout also revokes the verified fight_record rows it produced.
  await supabase.from("fight_records").delete().eq("bout_id", bout_id);

  revalidateBout(event_id, bout_id, [
    current.red_corner_fighter_id,
    current.blue_corner_fighter_id,
  ]);
}
