import { ToastedForm } from "@/components/forms/toasted-form";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Tv } from "lucide-react";

import { submitScorecard } from "./actions";
import { loadScoringBout, type ScoringJudge } from "./load-scoring-bout";
import { db } from "@/lib/db/client";
import { fileSlug } from "@/app/api/_lib/slug";
import { DownloadMenu } from "@/components/download-menu";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { tableSection, type ExportDoc } from "@/lib/export/types";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { BoutScorecard } from "@/lib/db/types";
import { requireApprovedUser } from "@/lib/auth/session";

const SCORE_OPTIONS = [10, 9, 8, 7, 6];

function judgeTotalsFor(rows: BoutScorecard[]): { red: number; blue: number } {
  return rows.reduce(
    (acc, r) => ({ red: acc.red + r.red_score, blue: acc.blue + r.blue_score }),
    { red: 0, blue: 0 },
  );
}

export default async function JudgeScoringPage({
  params,
  searchParams,
}: {
  params: Promise<{ boutId: string }>;
  searchParams: Promise<{ judge?: string; round?: string }>;
}) {
  await requireApprovedUser();
  const { boutId } = await params;
  const { judge: judgeParam, round: roundParam } = await searchParams;

  // The requested judge's cards are fetched alongside the bout; they're only
  // used once judgeParam is confirmed to be on the roster.
  const [bout, { data: myCards }] = await Promise.all([
    loadScoringBout(boutId),
    judgeParam
      ? db()
          .from("bout_scorecards")
          .select("*")
          .eq("bout_id", boutId)
          .eq("judge_official_id", judgeParam)
          .order("round_number")
      : Promise.resolve({ data: [] as BoutScorecard[] }),
  ]);

  if (!bout) notFound();
  if (!bout.scored) return <NotScored />;

  const { judges } = bout;
  const judgeIds = judges.map((j) => j.id);

  // Judge picker if none selected
  const activeJudgeId = judgeParam && judgeIds.includes(judgeParam) ? judgeParam : null;

  if (!activeJudgeId) {
    return <JudgePicker boutId={boutId} judges={judges} />;
  }

  const judgeName = judges.find((j) => j.id === activeJudgeId)?.full_name ?? "Judge";

  const cards = (myCards ?? []) as BoutScorecard[];
  const totalRounds = bout.rounds ?? 10;
  const scoredRounds = new Set(cards.map((c) => c.round_number));
  const nextRound = (() => {
    for (let i = 1; i <= totalRounds; i++) {
      if (!scoredRounds.has(i)) return i;
    }
    return totalRounds; // all scored — allow re-scoring last
  })();
  const activeRound = roundParam ? Number.parseInt(roundParam, 10) || nextRound : nextRound;
  const existingCard = cards.find((c) => c.round_number === activeRound);
  const totals = judgeTotalsFor(cards);

  // This judge's own card as tabled below, with the totals as the last row.
  const redLabel = bout.redName ?? "Red";
  const blueLabel = bout.blueName ?? "Blue";
  const scorecardDoc: ExportDoc = {
    title: `Scorecard — ${redLabel} vs ${blueLabel}`,
    subtitle: `Judge: ${judgeName} · ${cards.length} of ${totalRounds} rounds scored`,
    filename: `scorecard-${fileSlug(`${redLabel} vs ${blueLabel}`)}-${fileSlug(judgeName)}`,
    sections: [
      tableSection(
        undefined,
        [
          ...cards.map((c) => ({
            round: String(c.round_number),
            red: c.red_score,
            blue: c.blue_score,
            kdRed: c.knockdowns_red as number | null,
            kdBlue: c.knockdowns_blue as number | null,
          })),
          { round: "Total", red: totals.red, blue: totals.blue, kdRed: null, kdBlue: null },
        ],
        {
          "Round": (r) => r.round,
          [`Red (${redLabel})`]: (r) => r.red,
          [`Blue (${blueLabel})`]: (r) => r.blue,
          "Knockdowns red": (r) => r.kdRed,
          "Knockdowns blue": (r) => r.kdBlue,
        },
      ),
    ],
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6">
      <div className="mb-3 flex items-center justify-between text-xs text-muted-foreground">
        <Link
          href={`/events/${bout.eventId}/bouts/${boutId}`}
          className="inline-flex items-center gap-1 hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Bout detail
        </Link>
        <Link
          href={`/scoring/${boutId}/display`}
          className="inline-flex items-center gap-1 hover:text-foreground"
          target="_blank"
        >
          <Tv className="h-3.5 w-3.5" />
          Open display
        </Link>
      </div>

      <header className="mb-4">
        <div className="text-xs uppercase tracking-wide text-muted-foreground">
          Scoring as {judgeName}
        </div>
        <h1 className="font-heading text-xl font-semibold tracking-tight sm:text-2xl">
          <span className="block text-red-600 sm:inline">
            {bout.redName ?? "Red"}
          </span>
          <span className="mx-2 hidden text-muted-foreground sm:inline">vs</span>
          <span className="block text-blue-600 sm:inline">
            {bout.blueName ?? "Blue"}
          </span>
        </h1>
        <div className="mt-1 text-sm text-muted-foreground">
          Round {activeRound} of {totalRounds}
          {" · "}Running: <span className="font-mono text-foreground">
            {totals.red}–{totals.blue}
          </span>
        </div>
      </header>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="text-base">
            Score round {activeRound}
            {existingCard && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                (already submitted — will overwrite)
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ToastedForm action={submitScorecard} className="space-y-4">
            <input type="hidden" name="bout_id" value={boutId} />
            <input type="hidden" name="judge_official_id" value={activeJudgeId} />
            <input type="hidden" name="round_number" value={activeRound} />

            <div className="grid gap-4 sm:grid-cols-2">
              <CornerBlock
                corner="red"
                fighterName={bout.redName ?? "Red corner"}
                defaultScore={existingCard?.red_score ?? 10}
                defaultKds={existingCard?.knockdowns_red ?? 0}
                scoreName="red_score"
                kdName="knockdowns_red"
              />
              <CornerBlock
                corner="blue"
                fighterName={bout.blueName ?? "Blue corner"}
                defaultScore={existingCard?.blue_score ?? 10}
                defaultKds={existingCard?.knockdowns_blue ?? 0}
                scoreName="blue_score"
                kdName="knockdowns_blue"
              />
            </div>

            <div>
              <label
                htmlFor="notes"
                className="mb-1.5 block text-xs font-medium text-muted-foreground"
              >
                Notes (optional)
              </label>
              <Textarea
                id="notes"
                name="notes"
                rows={2}
                defaultValue={existingCard?.notes ?? ""}
                placeholder='e.g. "Deducted 1 pt from red for low blow."'
              />
            </div>

            <Button type="submit" className="w-full" size="lg">
              Submit round {activeRound}
            </Button>
          </ToastedForm>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your scorecard</CardTitle>
          {cards.length > 0 && (
            <CardAction>
              <DownloadMenu doc={scorecardDoc} />
            </CardAction>
          )}
        </CardHeader>
        <CardContent>
          {cards.length === 0 ? (
            <p className="text-sm text-muted-foreground">No rounds scored yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="py-1.5">Round</th>
                  <th className="py-1.5">Red</th>
                  <th className="py-1.5">Blue</th>
                  <th className="py-1.5">KD (R/B)</th>
                  <th className="py-1.5"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {cards.map((c) => (
                  <tr key={c.id}>
                    <td className="py-1.5 font-mono">{c.round_number}</td>
                    <td className="py-1.5 font-mono text-red-600">{c.red_score}</td>
                    <td className="py-1.5 font-mono text-blue-600">{c.blue_score}</td>
                    <td className="py-1.5 font-mono text-muted-foreground">
                      {c.knockdowns_red}/{c.knockdowns_blue}
                    </td>
                    <td className="py-1.5 text-right">
                      <Link
                        href={`/scoring/${boutId}?judge=${activeJudgeId}&round=${c.round_number}`}
                        className="inline-block min-h-[36px] rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      >
                        edit
                      </Link>
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-foreground/40">
                  <td className="py-1.5 text-xs uppercase tracking-wide">Totals</td>
                  <td className="py-1.5 font-mono font-semibold text-red-600">
                    {totals.red}
                  </td>
                  <td className="py-1.5 font-mono font-semibold text-blue-600">
                    {totals.blue}
                  </td>
                  <td colSpan={2} />
                </tr>
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function CornerBlock({
  corner,
  fighterName,
  defaultScore,
  defaultKds,
  scoreName,
  kdName,
}: {
  corner: "red" | "blue";
  fighterName: string;
  defaultScore: number;
  defaultKds: number;
  scoreName: string;
  kdName: string;
}) {
  const isRed = corner === "red";
  return (
    <div
      className={`rounded-lg border p-4 ${
        isRed
          ? "border-red-500/30 bg-red-500/5"
          : "border-blue-500/30 bg-blue-500/5"
      }`}
    >
      <div
        className={`mb-2 text-xs font-medium uppercase tracking-wide ${
          isRed ? "text-red-700 dark:text-red-400" : "text-blue-700 dark:text-blue-400"
        }`}
      >
        {corner} corner
      </div>
      <div className="mb-3 font-heading text-lg font-medium">{fighterName}</div>

      <label className="mb-1 block text-xs font-medium text-muted-foreground">
        Score
      </label>
      <NativeSelect
        name={scoreName}
        defaultValue={String(defaultScore)}
        className="h-11 text-base"
      >
        {SCORE_OPTIONS.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </NativeSelect>

      <label className="mt-3 mb-1 block text-xs font-medium text-muted-foreground">
        Knockdowns
      </label>
      <NativeSelect
        name={kdName}
        defaultValue={String(defaultKds)}
        className="h-11 text-base"
      >
        {[0, 1, 2, 3].map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

function NotScored() {
  return (
    <div className="mx-auto w-full max-w-md px-4 py-16 text-center">
      <h1 className="font-heading text-2xl font-semibold">This bout is not scored</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        It is set to non-scoring, so there are no scorecards to fill in.
      </p>
    </div>
  );
}

function JudgePicker({
  boutId,
  judges,
}: {
  boutId: string;
  judges: ScoringJudge[];
}) {
  if (judges.length === 0) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-16 text-center">
        <h1 className="font-heading text-2xl font-semibold">No judges on roster</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Add judges to the event roster on the Officials tab before scoring.
        </p>
      </div>
    );
  }
  return (
    <div className="mx-auto w-full max-w-md px-4 py-12">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">
        Pick your judge seat
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Tap your name to start scoring.
      </p>
      <ul className="mt-6 space-y-2">
        {judges.map((j, idx) => (
          <li key={j.id}>
            <Link
              href={`/scoring/${boutId}?judge=${j.id}`}
              className="flex items-center justify-between rounded-lg border border-border p-4 hover:border-foreground/40 hover:bg-muted/40"
            >
              <div>
                <div className="text-xs uppercase tracking-wide text-muted-foreground">
                  Judge {idx + 1}
                </div>
                <div className="font-medium">{j.full_name}</div>
              </div>
              <span className="text-muted-foreground">→</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
