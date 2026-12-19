import Link from "next/link";

import { createBout, updateBout } from "../../../actions";
import type { EventDetail } from "../../_lib/event-detail";
import { db } from "@/lib/db/client";
import { ToastedForm } from "@/components/forms/toasted-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { WeightClassSelect } from "@/components/weight-class-select";
import { BOUT_CLASSES, DEFAULT_SCORING_MODE, SCORING_MODES, SPORTS } from "@/lib/db/types";
import type { Bout, Fighter, Ruleset } from "@/lib/db/types";

type PickerFighter = Pick<Fighter, "id" | "full_name" | "primary_sport">;

export type BoutPreselect = {
  red?: string;
  blue?: string;
  wc?: string;
  lbs?: string;
  cls?: string;
};

// The add-bout and edit-bout form. With `bout` it edits that bout; without,
// it adds one, optionally starting from a matchmaking pairing (`preselect`).
export async function BoutForm({
  detail,
  bout,
  preselect = {},
}: {
  detail: Pick<EventDetail, "event" | "bouts">;
  bout?: Bout;
  preselect?: BoutPreselect;
}) {
  const { event, bouts } = detail;
  const supabase = db();
  const [rosterRes, { data: rulesets }] = await Promise.all([
    supabase
      .from("event_fighters")
      .select("status, fighter:fighters(id, full_name, primary_sport)")
      .eq("event_id", event.id),
    supabase.from("rulesets").select("id, name, sport, sanctioning_body_id, is_default").order("name"),
  ]);

  // Bouts are built from the event's fighter roster. If the roster table is
  // not there yet (migration 0039 pending), fall back to the whole registry.
  const usingRoster = !rosterRes.error;
  let fighterList: PickerFighter[];
  if (usingRoster) {
    const onBout = [bout?.red_corner_fighter_id, bout?.blue_corner_fighter_id];
    fighterList = (
      (rosterRes.data ?? []) as unknown as { status: string; fighter: PickerFighter | null }[]
    )
      // A withdrawn fighter who is on this bout stays listed, so saving
      // something else doesn't quietly take them off it.
      .filter((r) => r.fighter && (r.status !== "withdrawn" || onBout.includes(r.fighter.id)))
      .map((r) => r.fighter!)
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
  } else {
    const { data: all } = await supabase
      .from("fighters")
      .select("id, full_name, primary_sport")
      .order("full_name");
    fighterList = (all ?? []) as PickerFighter[];
  }

  // fighter id -> the other bout they are already on, shown next to their name.
  const alreadyOn = new Map<string, number>();
  bouts.forEach((b, idx) => {
    if (b.id === bout?.id) return;
    const n = b.bout_order ?? idx + 1;
    if (b.red_corner_fighter_id) alreadyOn.set(b.red_corner_fighter_id, n);
    if (b.blue_corner_fighter_id) alreadyOn.set(b.blue_corner_fighter_id, n);
  });
  const optionLabel = (f: PickerFighter) =>
    `${f.full_name} (${f.primary_sport})${alreadyOn.has(f.id) ? ` — on bout ${alreadyOn.get(f.id)}` : ""}`;
  const pick = (raw: string | null | undefined) =>
    raw && fighterList.some((f) => f.id === raw) ? raw : "";
  const rulesetList = (rulesets ?? []) as Pick<
    Ruleset,
    "id" | "name" | "sport" | "sanctioning_body_id" | "is_default"
  >[];

  // Auto-pick a default: prefer (event's sanctioning body, event's primary sport, is_default),
  // else any (sport, body, is_default), else empty.
  const defaultRulesetId =
    rulesetList.find(
      (r) =>
        r.is_default &&
        r.sport === event.primary_sport &&
        r.sanctioning_body_id === event.sanctioning_body_id,
    )?.id ??
    rulesetList.find((r) => r.is_default && r.sport === event.primary_sport)?.id ??
    "__none__";

  // With a result declared, what went into the fighters' records is locked.
  const locked = Boolean(bout?.result);
  const backHref = bout ? `/events/${event.id}/bouts/${bout.id}` : `/events/${event.id}`;

  return (
    <ToastedForm action={bout ? updateBout : createBout} className="space-y-6">
      <input type="hidden" name="event_id" value={event.id} />
      {bout && <input type="hidden" name="bout_id" value={bout.id} />}

      {locked && (
        <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          This bout has a result, so its fighters, sport, class and weight class are locked: they
          are part of the fighters&apos; records. Clear the result on the bout page to change them.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Matchup</CardTitle>
        </CardHeader>
        <CardContent>
          <fieldset disabled={locked} className="grid gap-4 md:grid-cols-2">
            <FormField label="Red corner" htmlFor="red_corner_fighter_id">
              <NativeSelect
                id="red_corner_fighter_id"
                name="red_corner_fighter_id"
                defaultValue={pick(bout ? bout.red_corner_fighter_id : preselect.red)}
              >
                <option value="">TBD</option>
                {fighterList.map((f) => (
                  <option key={f.id} value={f.id}>
                    {optionLabel(f)}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Blue corner" htmlFor="blue_corner_fighter_id">
              <NativeSelect
                id="blue_corner_fighter_id"
                name="blue_corner_fighter_id"
                defaultValue={pick(bout ? bout.blue_corner_fighter_id : preselect.blue)}
              >
                <option value="">TBD</option>
                {fighterList.map((f) => (
                  <option key={f.id} value={f.id}>
                    {optionLabel(f)}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            {usingRoster && (
              <p className="text-xs text-muted-foreground md:col-span-2">
                {fighterList.length === 0
                  ? "No fighters on this event yet. "
                  : "Only fighters on this event's roster are listed. "}
                <Link
                  href={`/events/${event.id}/fighters`}
                  className="text-foreground underline underline-offset-2"
                >
                  Manage event fighters
                </Link>
              </p>
            )}
            {bout && !locked && (
              <p className="text-xs text-muted-foreground md:col-span-2">
                Changing the fighter in a corner clears that corner&apos;s check-in, cornermen and
                purse on this bout. Their weigh-in is kept.
              </p>
            )}
          </fieldset>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Rules</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <fieldset disabled={locked} className="contents">
            <FormField label="Sport" htmlFor="sport" required>
              <NativeSelect
                id="sport"
                name="sport"
                required
                defaultValue={bout?.sport ?? event.primary_sport}
              >
                {SPORTS.map((s) => (
                  <option key={s} value={s} className="capitalize">
                    {s}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Weight class" htmlFor="weight_class">
              <WeightClassSelect
                id="weight_class"
                name="weight_class"
                defaultValue={bout ? bout.weight_class : preselect.wc}
              />
            </FormField>
          </fieldset>
          <FormField label="Contracted weight (lbs)" htmlFor="contracted_weight_lbs">
            <Input
              id="contracted_weight_lbs"
              name="contracted_weight_lbs"
              type="number"
              step="0.5"
              min={0}
              defaultValue={
                bout
                  ? bout.contracted_weight_lbs ?? undefined
                  : preselect.lbs && Number.isFinite(Number(preselect.lbs))
                    ? preselect.lbs
                    : undefined
              }
            />
          </FormField>
          <FormField label="Rounds" htmlFor="rounds">
            <Input
              id="rounds"
              name="rounds"
              type="number"
              min={1}
              max={15}
              defaultValue={bout ? bout.rounds ?? undefined : 3}
            />
          </FormField>
          <FormField label="Round length (min)" htmlFor="round_length_minutes">
            <Input
              id="round_length_minutes"
              name="round_length_minutes"
              type="number"
              step="0.5"
              min={1}
              max={10}
              defaultValue={bout ? bout.round_length_minutes ?? undefined : 3}
            />
          </FormField>
          <FormField label="Bout order" htmlFor="bout_order">
            <Input
              id="bout_order"
              name="bout_order"
              type="number"
              min={1}
              defaultValue={bout?.bout_order ?? undefined}
            />
          </FormField>
          <FormField
            label="Scheduled start"
            htmlFor="scheduled_start_time"
            hint="Freeform — e.g. 7:30 PM. Shown on the run-of-show."
          >
            <Input
              id="scheduled_start_time"
              name="scheduled_start_time"
              placeholder="7:30 PM"
              defaultValue={bout?.scheduled_start_time ?? undefined}
            />
          </FormField>
          <fieldset disabled={locked} className="contents">
            <FormField label="Class" htmlFor="bout_class">
              <NativeSelect
                id="bout_class"
                name="bout_class"
                defaultValue={
                  bout
                    ? bout.bout_class
                    : preselect.cls === "pro" || preselect.cls === "amateur"
                      ? preselect.cls
                      : event.event_type === "smoker" || event.event_type === "amateur_card"
                        ? "amateur"
                        : "pro"
                }
              >
                {BOUT_CLASSES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </fieldset>
          <FormField
            label="Scoring mode"
            htmlFor="scoring_mode"
            className="md:col-span-3"
            hint="Set for the whole event. Change it here only for a one-off, such as an exhibition."
          >
            <NativeSelect
              id="scoring_mode"
              name="scoring_mode"
              defaultValue={
                (bout ? bout.scoring_mode : null) ?? event.scoring_mode ?? DEFAULT_SCORING_MODE
              }
            >
              {SCORING_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField
            label="Ruleset"
            htmlFor="ruleset_id"
            className="md:col-span-3"
            hint="Optional. Attaches a rule pack (gloves, wraps, KD rules) to the bout agreement PDF."
          >
            <NativeSelect
              id="ruleset_id"
              name="ruleset_id"
              defaultValue={bout ? bout.ruleset_id ?? "__none__" : defaultRulesetId}
            >
              <option value="__none__">— None —</option>
              {rulesetList.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.sport}
                  {r.is_default ? " · default" : ""})
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Notes</CardTitle>
        </CardHeader>
        <CardContent>
          <Textarea id="notes" name="notes" rows={3} defaultValue={bout?.notes ?? undefined} />
        </CardContent>
      </Card>

      <div className="flex items-center gap-2">
        <Button type="submit">{bout ? "Save changes" : "Add bout"}</Button>
        <Button variant="ghost" render={<Link href={backHref}>Cancel</Link>} />
      </div>
    </ToastedForm>
  );
}
