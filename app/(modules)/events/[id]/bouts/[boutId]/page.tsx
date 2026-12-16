import { ToastedForm } from "@/components/forms/toasted-form";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ClipboardCheck,
  DollarSign,
  FileText,
  Gavel,
  ShieldCheck,
  Users,
} from "lucide-react";

import { BoutActionBar } from "./_components/bout-action-bar";
import { BoutStatusAlerts } from "./_components/bout-status-alerts";
import { CheckinCorner } from "./_components/checkin-corner";
import { CornermenCard } from "./_components/cornermen-card";
import { DocumentsCard } from "./_components/documents-card";
import { PursesCard } from "./_components/purses-card";
import { ResultCard } from "./_components/result-card";
import { RulesetCard } from "./_components/ruleset-card";
import { ScorecardsSummary } from "./_components/scorecards-summary";
import { setBoutScoring } from "../../../actions";
import { loadEventDetail } from "../../_lib/event-detail";
import { db } from "@/lib/db/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { weightClassFor, weightClassMatch } from "@/lib/weight-classes";
import {
  BOUT_METHODS,
  DEFAULT_SCORING_MODE,
  EVENT_ROLE_LABELS,
  SCORING_MODES,
  fighterClearanceSummary,
  suggestResultFromScorecards,
  type BoutCornerman,
  type BoutDocument,
  type BoutScorecard,
  type ClearanceStatus,
  type EventOfficial,
  type EventRole,
  type FighterMedicalRecord,
  type Official,
  type Ruleset,
} from "@/lib/db/types";
import { requireModuleAccess } from "@/lib/auth/session";
import { canSeeEventMoney } from "@/lib/auth/roles";

type RosterRow = Pick<EventOfficial, "id" | "official_id" | "event_role"> & {
  official: Pick<Official, "full_name"> | null;
};

export default async function BoutDetailPage({
  params,
}: {
  params: Promise<{ id: string; boutId: string }>;
}) {
  const viewer = await requireModuleAccess("events");
  const { id: eventId, boutId } = await params;
  const supabase = db();

  // Finding the bout in the event's card also enforces bout ↔ event ownership.
  const detail = await loadEventDetail(eventId);
  const bout = detail?.bouts.find((b) => b.id === boutId);
  if (!detail || !bout) notFound();
  const { event } = detail;

  const fighterIds = [bout.red_corner_fighter_id, bout.blue_corner_fighter_id].filter(
    (x): x is string => Boolean(x),
  );

  const [
    { data: eventRoster },
    { data: scorecards },
    { data: documents },
    { data: cornermen },
    { data: allRulesets },
    { data: med },
  ] = await Promise.all([
    // Official names are embedded via event_officials.official_id → officials.
    supabase
      .from("event_officials")
      .select("id, official_id, event_role, official:officials(full_name)")
      .eq("event_id", eventId)
      .order("created_at"),
    supabase.from("bout_scorecards").select("*").eq("bout_id", boutId).order("round_number"),
    supabase.from("bout_documents").select("*").eq("bout_id", boutId),
    supabase.from("bout_cornermen").select("*").eq("bout_id", boutId).order("created_at"),
    supabase
      .from("rulesets")
      .select("id, name, sport, sanctioning_body_id, is_default")
      .order("name"),
    fighterIds.length
      ? supabase.from("fighter_medical_records").select("*").in("fighter_id", fighterIds)
      : Promise.resolve({ data: [] as FighterMedicalRecord[] }),
  ]);

  const rosterRows = (eventRoster ?? []) as unknown as RosterRow[];
  const rosterByRole = new Map<EventRole, { id: string; official_id: string; full_name: string }[]>();
  for (const r of rosterRows) {
    const arr = rosterByRole.get(r.event_role) ?? [];
    arr.push({
      id: r.id,
      official_id: r.official_id,
      full_name: r.official?.full_name ?? "Official",
    });
    rosterByRole.set(r.event_role, arr);
  }
  const judges = rosterByRole.get("judge") ?? [];
  // Show these roles at the top of the bout page. Judges are covered by the
  // scorecards card, so omit them here to avoid duplication.
  const officialsCardOrder: EventRole[] = [
    "referee",
    "head_official",
    "jury",
    "doctor",
    "timekeeper",
    "inspector",
  ];

  const rulesetList = (allRulesets ?? []) as Pick<
    Ruleset,
    "id" | "name" | "sport" | "sanctioning_body_id" | "is_default"
  >[];
  const currentRuleset = bout.ruleset_id
    ? rulesetList.find((r) => r.id === bout.ruleset_id) ?? null
    : null;

  const weightClassOk = weightClassMatch(bout.sport, bout.contracted_weight_lbs, bout.weight_class);
  const expectedWeightClass =
    bout.contracted_weight_lbs != null
      ? weightClassFor(bout.sport, bout.contracted_weight_lbs)
      : null;

  const boutChecks = detail.checksByBout.get(bout.id) ?? {};
  const boutPurses = detail.purses.filter((p) => p.bout_id === bout.id);

  // Fighter names + medical for header alerts
  const fighterMap = detail.fighterMap;
  const medicalByFighter = new Map<string, FighterMedicalRecord[]>();
  for (const m of (med ?? []) as FighterMedicalRecord[]) {
    const arr = medicalByFighter.get(m.fighter_id) ?? [];
    arr.push(m);
    medicalByFighter.set(m.fighter_id, arr);
  }
  const red = bout.red_corner_fighter_id ? fighterMap.get(bout.red_corner_fighter_id) ?? null : null;
  const blue = bout.blue_corner_fighter_id ? fighterMap.get(bout.blue_corner_fighter_id) ?? null : null;
  // Compute clearance as of fight night, not today — a bloodwork panel that
  // expires two weeks before the bout is disqualifying even if it's valid now.
  const asOfEventDate = `${event.event_date}T23:59:59`;
  // Events that don't require medicals show no clearance warnings or gate.
  const medicalsRequired = event.medicals_required !== false;
  const redClearance = medicalsRequired && bout.red_corner_fighter_id
    ? fighterClearanceSummary(
        medicalByFighter.get(bout.red_corner_fighter_id) ?? [],
        undefined,
        asOfEventDate,
      )
    : null;
  const blueClearance = medicalsRequired && bout.blue_corner_fighter_id
    ? fighterClearanceSummary(
        medicalByFighter.get(bout.blue_corner_fighter_id) ?? [],
        undefined,
        asOfEventDate,
      )
    : null;

  const isLive = event.current_bout_id === bout.id;
  const isDone = Boolean(bout.result);
  // A non-scoring bout (an exhibition, say) has no judges' scorecards.
  const scored = bout.scoring_mode !== "non_scoring";

  const worstMedical: ClearanceStatus =
    redClearance?.worstStatus === "expired" || blueClearance?.worstStatus === "expired"
      ? "expired"
      : redClearance?.worstStatus === "missing" || blueClearance?.worstStatus === "missing"
        ? "missing"
        : redClearance?.worstStatus === "expiring" || blueClearance?.worstStatus === "expiring"
          ? "expiring"
          : "active";

  const cards = (scorecards ?? []) as BoutScorecard[];
  const suggestion = suggestResultFromScorecards(cards);
  const totalRounds = bout.rounds ?? 10;
  const declaredMethodLabel =
    BOUT_METHODS.find((m) => m.value === bout.method)?.label ?? bout.method;
  const winnerName =
    bout.result === "red"
      ? red?.full_name ?? "Red corner"
      : bout.result === "blue"
        ? blue?.full_name ?? "Blue corner"
        : null;

  return (
    <>
      <header className="mb-6">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">
          <Link href={`/events/${event.id}`} className="hover:text-foreground">
            {event.name}
          </Link>
          {" · "}
          Bout {bout.bout_order ?? "—"}
        </p>
        <h1 className="mt-1 font-heading text-3xl font-semibold tracking-tight">
          {red?.full_name ?? "TBD"}
          <span className="mx-2 text-muted-foreground">vs</span>
          {blue?.full_name ?? "TBD"}
        </h1>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="capitalize">
            {bout.sport}
          </Badge>
          {bout.weight_class && <Badge variant="secondary">{bout.weight_class}</Badge>}
          {bout.rounds && (
            <Badge variant="outline">
              {bout.rounds} × {bout.round_length_minutes ?? 3}m
            </Badge>
          )}
          {bout.scoring_mode && (
            <Badge variant="outline">{bout.scoring_mode.replace(/_/g, " ")}</Badge>
          )}
          <Badge
            variant={bout.bout_class === "pro" ? "default" : "outline"}
            className="capitalize"
          >
            {bout.bout_class === "pro" ? "Pro" : "Amateur"}
          </Badge>
        </div>
      </header>

      <BoutStatusAlerts
        bout={bout}
        isLive={isLive}
        weightClassOk={weightClassOk}
        expectedWeightClass={expectedWeightClass}
        worstMedical={worstMedical}
        red={red}
        blue={blue}
        redClearance={redClearance}
        blueClearance={blueClearance}
      />

      <BoutActionBar
        bout={bout}
        eventId={event.id}
        isLive={isLive}
        isDone={isDone}
        judges={judges}
        scored={scored}
      />

      <RulesetCard
        boutId={bout.id}
        eventId={event.id}
        currentRulesetId={bout.ruleset_id}
        currentRuleset={currentRuleset}
        rulesetList={rulesetList}
      />

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4" />
            Officials
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              from event roster
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {rosterRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No officials on the event roster yet.{" "}
              <Link
                href={`/events/${event.id}/officials`}
                className="text-foreground underline"
              >
                Add officials on the Officials tab
              </Link>
              .
            </p>
          ) : (
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {officialsCardOrder.map((role) => {
                const list = rosterByRole.get(role) ?? [];
                if (list.length === 0) return null;
                return (
                  <div key={role}>
                    <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                      {EVENT_ROLE_LABELS[role]}
                      {list.length > 1 && (
                        <span className="ml-1 text-muted-foreground/70">
                          ({list.length})
                        </span>
                      )}
                    </dt>
                    <dd className="mt-0.5 text-sm">
                      {list.map((o) => o.full_name).join(", ")}
                    </dd>
                  </div>
                );
              })}
              {judges.length > 0 && (
                <div>
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                    {EVENT_ROLE_LABELS.judge}
                    <span className="ml-1 text-muted-foreground/70">
                      ({judges.length})
                    </span>
                  </dt>
                  <dd className="mt-0.5 text-sm">
                    {judges.map((j) => j.full_name).join(", ")}
                  </dd>
                </div>
              )}
            </dl>
          )}
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ClipboardCheck className="h-4 w-4" />
            Fighter check-in
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <CheckinCorner
            corner="red"
            fighter={red}
            check={boutChecks.red ?? null}
            contractedLbs={bout.contracted_weight_lbs}
            boutId={bout.id}
            eventId={event.id}
            clearance={redClearance}
            medicalsRequired={medicalsRequired}
          />
          <CheckinCorner
            corner="blue"
            fighter={blue}
            check={boutChecks.blue ?? null}
            contractedLbs={bout.contracted_weight_lbs}
            boutId={bout.id}
            eventId={event.id}
            clearance={blueClearance}
            medicalsRequired={medicalsRequired}
          />
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Gavel className="h-4 w-4" />
            Judges&apos; scorecards
            {scored && judges.length > 0 && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {judges.length} judge{judges.length === 1 ? "" : "s"}
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ToastedForm action={setBoutScoring} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="event_id" value={event.id} />
            <input type="hidden" name="bout_id" value={bout.id} />
            <label htmlFor="bout_scoring_mode" className="text-xs text-muted-foreground">
              Scoring for this bout
            </label>
            <NativeSelect
              id="bout_scoring_mode"
              name="scoring_mode"
              className="w-auto"
              defaultValue={bout.scoring_mode ?? event.scoring_mode ?? DEFAULT_SCORING_MODE}
            >
              {SCORING_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </NativeSelect>
            <Button type="submit" size="sm" variant="outline">
              Save
            </Button>
          </ToastedForm>
          {!scored ? (
            <p className="text-sm text-muted-foreground">
              This bout is not scored. No judges&apos; scorecards are kept for it.
            </p>
          ) : judges.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No judges on the event roster.{" "}
              <Link
                href={`/events/${event.id}/officials`}
                className="text-foreground underline"
              >
                Add judges on the Officials tab
              </Link>{" "}
              to enable live scoring.
            </p>
          ) : (
            <ScorecardsSummary
              boutId={bout.id}
              totalRounds={totalRounds}
              judges={judges}
              cards={cards}
            />
          )}
        </CardContent>
      </Card>

      <ResultCard
        bout={bout}
        eventId={event.id}
        red={red}
        blue={blue}
        totalRounds={totalRounds}
        suggestion={suggestion}
        declaredMethodLabel={declaredMethodLabel}
        winnerName={winnerName}
        noWinnerFirst={event.event_type === "smoker" || !scored}
      />

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileText className="h-4 w-4" />
            Sanctioning documents
          </CardTitle>
        </CardHeader>
        <CardContent>
          <DocumentsCard
            boutId={bout.id}
            eventId={event.id}
            documents={(documents ?? []) as BoutDocument[]}
            sanctioningBodyName={detail.sanctioningBody?.name ?? null}
            resultDeclared={isDone}
          />
        </CardContent>
      </Card>

      {canSeeEventMoney(event, viewer) && (
      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <DollarSign className="h-4 w-4" />
            Purses &amp; payouts
          </CardTitle>
        </CardHeader>
        <CardContent>
          <PursesCard
            boutId={bout.id}
            eventId={event.id}
            purses={boutPurses}
            red={red}
            blue={blue}
          />
        </CardContent>
      </Card>
      )}

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4" />
            Cornermen
          </CardTitle>
        </CardHeader>
        <CardContent>
          <CornermenCard
            boutId={bout.id}
            eventId={event.id}
            cornermen={(cornermen ?? []) as BoutCornerman[]}
          />
        </CardContent>
      </Card>

    </>
  );
}
