import Link from "next/link";
import { notFound } from "next/navigation";
import { ListChecks, Settings2, Swords } from "lucide-react";

import { BoutManageButtons } from "../bouts/_components/bout-manage-buttons";

import { saveMatchmakingSettings } from "../fighters/actions";
import { loadEventDetail } from "../_lib/event-detail";
import { MatchBoard } from "./_components/match-board";
import { ShareLineupCard } from "../_components/share-lineup-card";
import { db } from "@/lib/db/client";
import { getSessionUser, requireModuleAccess } from "@/lib/auth/session";
import { canEditEvent } from "@/lib/auth/roles";
import { parseBoard, parseMatchmaking, totalFights, totalWins, type Candidate } from "@/lib/matchmaking";
import { weightClassesForSport } from "@/lib/weight-classes";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DownloadMenu } from "@/components/download-menu";
import { fieldsSection, tableSection } from "@/lib/export/types";
import { boutResultText, eventDoc, fightCardDoc, fightCardSection } from "../_lib/event-exports";
import { FormField } from "@/components/form-field";
import { ToastedForm } from "@/components/forms/toasted-form";
import { Input } from "@/components/ui/input";
import { ageFromDob } from "@/lib/format-utils";
import { num, type EventRosterEntry, type Fighter, type Gym } from "@/lib/db/types";

type RosterFighter = Pick<
  Fighter,
  | "id"
  | "full_name"
  | "date_of_birth"
  | "gender"
  | "pro_wins"
  | "pro_losses"
  | "pro_draws"
  | "am_wins"
  | "am_losses"
  | "am_draws"
  | "exhibitions"
  | "gym"
  | "gym_id"
  | "notes"
> & { gym_ref: Pick<Gym, "name"> | null };

type RosterRow = Pick<
  EventRosterEntry,
  "id" | "fighter_id" | "status" | "weight_class" | "competing_as" | "target_weight_lbs" | "notes"
> & { weigh_in_lbs: number | string | null; fighter: RosterFighter | null };

const ROSTER_SELECT =
  "id, fighter_id, status, weight_class, competing_as, target_weight_lbs, weigh_in_lbs, notes, fighter:fighters(id, full_name, date_of_birth, gender, pro_wins, pro_losses, pro_draws, am_wins, am_losses, am_draws, exhibitions, gym, gym_id, notes, gym_ref:gyms(name))";

export default async function EventMatchmakingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireModuleAccess("events");
  const { id } = await params;
  const [detail, session, rosterRes] = await Promise.all([
    loadEventDetail(id),
    getSessionUser(),
    db().from("event_fighters").select(ROSTER_SELECT).eq("event_id", id),
  ]);
  if (!detail) notFound();
  const { event, bouts } = detail;
  const canEdit = session ? canEditEvent(event, session) : false;

  if (rosterRes.error) {
    console.error("[matchmaking]", rosterRes.error.code, rosterRes.error.message);
    return (
      <Card collapsible={false}>
        <CardContent className="text-sm text-muted-foreground">
          Matchmaking isn&apos;t available yet. The latest database migration (
          <code>0041_event_weight_class_matchmaking.sql</code>) needs to be applied.
        </CardContent>
      </Card>
    );
  }

  const settings = parseMatchmaking(event.matchmaking);

  const onCard = new Set<string>();
  for (const b of bouts) {
    if (b.red_corner_fighter_id) onCard.add(b.red_corner_fighter_id);
    if (b.blue_corner_fighter_id) onCard.add(b.blue_corner_fighter_id);
  }

  // Top of a weight class in pounds, so fighters with only a class still sort by weight.
  const classes = weightClassesForSport(event.primary_sport) ?? [];
  const classTop = (name: string | null): number | null => {
    const wc = name ? classes.find((c) => c.name.toLowerCase() === name.toLowerCase()) : null;
    return wc ? (Number.isFinite(wc.upper_lbs) ? wc.upper_lbs : 400) : null;
  };

  const active: Candidate[] = ((rosterRes.data ?? []) as unknown as RosterRow[])
    .filter((r) => r.status !== "withdrawn" && r.fighter)
    .map((r) => {
      const f = r.fighter!;
      // Once they have weighed in, the official weight replaces the target
      // everywhere on the board: what is shown, and what pairings go by.
      const weighedIn = r.weigh_in_lbs != null;
      const target = weighedIn
        ? num(r.weigh_in_lbs!)
        : r.target_weight_lbs != null
          ? num(r.target_weight_lbs)
          : null;
      return {
        id: r.id,
        fighterId: r.fighter_id,
        name: f.full_name,
        gym: (f.gym_id ? f.gym_ref?.name : f.gym) ?? null,
        competingAs: r.competing_as ?? "amateur",
        weightClass: r.weight_class,
        targetWeightLbs: target,
        weighedIn,
        fights: totalFights(f),
        wins: totalWins(f),
        age: ageFromDob(f.date_of_birth),
        gender: f.gender,
        sortLbs: target ?? classTop(r.weight_class),
        note: r.notes,
        fighterNote: f.notes,
      };
    });

  const available = active.filter((c) => !onCard.has(c.fighterId));
  const name = (fighterId: string | null) =>
    (fighterId ? detail.fighterMap.get(fighterId)?.full_name : null) ?? "TBD";

  const openFighters = [...available].sort(
    (a, b) => (a.sortLbs ?? Infinity) - (b.sortLbs ?? Infinity) || a.name.localeCompare(b.name),
  );
  const openFightersSection = (title?: string) =>
    tableSection(
      title,
      openFighters,
      {
        "Fighter": (c) => c.name,
        "Gym": (c) => c.gym,
        "Competing as": (c) => (c.competingAs === "pro" ? "Pro" : "Amateur"),
        "Gender": (c) => c.gender,
        "Age": (c) => c.age,
        "Weight class": (c) => c.weightClass,
        "Weight (lbs)": (c) => c.targetWeightLbs,
        "Weighed in": (c) => Boolean(c.weighedIn),
        "Fights": (c) => c.fights,
        "Wins": (c) => c.wins,
        "Event note": (c) => c.note,
        "Fighter note": (c) => c.fighterNote,
      },
      "Everyone on the roster has a bout.",
    );
  const downloads = [
    {
      label: "Fighters needing an opponent",
      doc: eventDoc(event, "Needs an opponent", [openFightersSection()]),
    },
    {
      label: "Full matchmaking sheet",
      doc: eventDoc(event, "Matchmaking", [
        ...fieldsSection("Rules for this event", [
          ["Max weight difference (lbs)", settings.maxWeightGapLbs],
          ["Max experience difference (fights)", settings.maxFightGap],
          ["Pro vs amateur allowed", settings.allowProAm],
          ["Same-gym teammates allowed", settings.allowSameGym],
        ]),
        openFightersSection("Needs an opponent"),
        fightCardSection(detail, "Fight card"),
      ]),
    },
    { label: "Fight card", doc: fightCardDoc(detail) },
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card collapsible={false}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Swords className="h-4 w-4" />
                Matchups ({available.length} need an opponent)
              </CardTitle>
              <CardAction>
                <DownloadMenu docs={downloads} />
              </CardAction>
            </CardHeader>
            <CardContent>
              <MatchBoard
                // A recalled bout comes back as a pairing on the saved board:
                // start the board again from it.
                key={bouts.map((b) => b.id).join()}
                eventId={event.id}
                candidates={available}
                settings={settings}
                canEdit={canEdit}
                savedBoard={parseBoard((event.matchmaking as { board?: unknown } | null)?.board)}
              />
            </CardContent>
          </Card>

          <Card collapsible={false} className="mt-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ListChecks className="h-4 w-4" />
                Bouts made ({bouts.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {bouts.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No bouts yet. Press Create bout on a pairing above and it shows up here, where
                  you can open it, edit it, or recall it to match the fighters again.
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {bouts.map((b, i) => {
                    const red = name(b.red_corner_fighter_id);
                    const blue = name(b.blue_corner_fighter_id);
                    const result = boutResultText(b, red, blue);
                    return (
                      <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                        <Link
                          href={`/events/${event.id}/bouts/${b.id}`}
                          className="min-w-0 flex-1 hover:underline"
                        >
                          <div className="truncate text-sm font-medium">
                            <span className="mr-2 font-mono text-xs text-muted-foreground">
                              {b.bout_order ?? i + 1}
                            </span>
                            {red} <span className="text-muted-foreground">vs</span> {blue}
                          </div>
                          <div className="truncate text-xs text-muted-foreground">
                            {[
                              b.weight_class,
                              b.contracted_weight_lbs != null ? `${b.contracted_weight_lbs} lbs` : null,
                              b.bout_class === "pro" ? "Pro" : "Amateur",
                              b.rounds ? `${b.rounds} × ${b.round_length_minutes ?? 3}m` : null,
                              b.scheduled_start_time,
                              event.current_bout_id === b.id ? "Live" : null,
                              result || null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </Link>
                        {canEdit && (
                          <div className="flex items-center gap-2">
                            <BoutManageButtons
                              eventId={event.id}
                              boutId={b.id}
                              matchup={`${red} vs ${blue}`}
                              hasResult={Boolean(b.result)}
                            />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
        <Card collapsible={false} className="h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Settings2 className="h-4 w-4" />
              Rules for this event
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ToastedForm
              action={saveMatchmakingSettings}
              successMessage="Rules saved"
              className="space-y-3"
            >
              <input type="hidden" name="event_id" value={event.id} />
              <FormField
                label="Max weight difference (lbs)"
                htmlFor="mm_weight"
                hint="Between the two fighters' target weights."
              >
                <Input
                  id="mm_weight"
                  name="maxWeightGapLbs"
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  required
                  disabled={!canEdit}
                  defaultValue={settings.maxWeightGapLbs}
                />
              </FormField>
              <FormField
                label="Max experience difference (fights)"
                htmlFor="mm_fights"
                hint="Total fights, pro and amateur combined."
              >
                <Input
                  id="mm_fights"
                  name="maxFightGap"
                  type="number"
                  min={0}
                  max={200}
                  step="1"
                  required
                  disabled={!canEdit}
                  defaultValue={settings.maxFightGap}
                />
              </FormField>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  name="allowProAm"
                  className="mt-1"
                  disabled={!canEdit}
                  defaultChecked={settings.allowProAm}
                />
                <span>
                  Allow pro vs amateur
                  <span className="block text-xs text-muted-foreground">
                    Only when they are within the experience limit above.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  name="allowSameGym"
                  className="mt-1"
                  disabled={!canEdit}
                  defaultChecked={settings.allowSameGym}
                />
                <span>Allow teammates from the same gym</span>
              </label>
              {canEdit && (
                <Button type="submit" size="sm">
                  Save rules
                </Button>
              )}
              <p className="text-xs text-muted-foreground">
                Pairings outside these rules are flagged, not blocked. You decide.
              </p>
            </ToastedForm>
          </CardContent>
        </Card>
          {event.slug && (event.status === "scheduled" || event.status === "complete") && (
            <ShareLineupCard
              slug={event.slug}
              eventId={event.id}
              publicRoster={event.public_roster !== false}
              publicBouts={event.public_bouts !== false}
            />
          )}
        </div>
      </div>
    </div>
  );
}
