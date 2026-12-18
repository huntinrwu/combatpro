import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronLeft, Clock, ListOrdered } from "lucide-react";

import { PrintButton } from "../_components/print-button";
import { fighterLabel, loadEventDetail } from "../_lib/event-detail";
import { eventDoc } from "../_lib/event-exports";
import { DownloadMenu } from "@/components/download-menu";
import { fieldsSection, tableSection } from "@/lib/export/types";
import { db } from "@/lib/db/client";
import { fmtDateLong as fmtEventDate } from "@/lib/format-utils";
import { OFFICIAL_ROLE_ORDER as OFFICIAL_ORDER } from "@/lib/ui-config";
import { Badge } from "@/components/ui/badge";
import { EVENT_ROLE_LABELS } from "@/lib/db/types";
import type { EventRole, Official, Ruleset } from "@/lib/db/types";
import { requireModuleAccess } from "@/lib/auth/session";

type ShowAssignment = {
  event_role: EventRole;
  official: Pick<Official, "full_name"> | null;
};

export default async function RunOfShowPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireModuleAccess("events");
  const { id } = await params;
  const supabase = db();

  const detail = await loadEventDetail(id);
  if (!detail) notFound();
  const { event, bouts, fighterMap, commission: commissionRow, sanctioningBody: bodyRow } =
    detail;

  const rulesetIds = Array.from(
    new Set(bouts.map((b) => b.ruleset_id).filter((x): x is string => Boolean(x))),
  );

  const [{ data: rulesets }, { data: assignments }] = await Promise.all([
    rulesetIds.length
      ? supabase.from("rulesets").select("id, name").in("id", rulesetIds)
      : Promise.resolve({ data: [] }),
    supabase
      .from("event_officials")
      .select("event_role, official:officials(full_name)")
      .eq("event_id", id)
      .order("created_at"),
  ]);

  const rulesetMap = new Map<string, Pick<Ruleset, "id" | "name">>();
  for (const r of (rulesets ?? []) as Pick<Ruleset, "id" | "name">[]) {
    rulesetMap.set(r.id, r);
  }

  const rosterByRole = new Map<EventRole, string[]>();
  for (const a of (assignments ?? []) as unknown as ShowAssignment[]) {
    const name = a.official?.full_name ?? "(unassigned)";
    const arr = rosterByRole.get(a.event_role) ?? [];
    arr.push(name);
    rosterByRole.set(a.event_role, arr);
  }
  const rosterRoles = [...rosterByRole.keys()].sort(
    (a, b) => (OFFICIAL_ORDER[a] ?? 99) - (OFFICIAL_ORDER[b] ?? 99),
  );

  const labelOf = (fighterId: string | null) =>
    fighterLabel(fighterId ? fighterMap.get(fighterId) : null);

  const runOfShowDoc = eventDoc(event, "Run of show", [
    ...fieldsSection(undefined, [
      ["Sanctioned by", bodyRow?.abbreviation],
      ["Regulator", commissionRow?.abbreviation],
    ]),
    ...fieldsSection(
      "Event officials",
      rosterRoles.map((role): [string, string] => [
        EVENT_ROLE_LABELS[role],
        rosterByRole.get(role)!.join(", "),
      ]),
    ),
    tableSection(
      "Bouts",
      bouts.map((b, idx) => ({ b, n: b.bout_order ?? idx + 1 })),
      {
        "Bout": ({ n }) => n,
        "Time": ({ b }) => b.scheduled_start_time,
        "Red corner": ({ b }) => labelOf(b.red_corner_fighter_id),
        "Blue corner": ({ b }) => labelOf(b.blue_corner_fighter_id),
        "Weight class": ({ b }) => b.weight_class,
        "Contract weight (lbs)": ({ b }) => b.contracted_weight_lbs,
        "Class": ({ b }) => (b.bout_class === "pro" ? "Pro" : "Amateur"),
        "Rounds": ({ b }) => `${b.rounds ?? "?"} x ${b.round_length_minutes ?? 3} min`,
        "Ruleset": ({ b }) => (b.ruleset_id ? rulesetMap.get(b.ruleset_id)?.name : null),
        "Status": ({ b }) => {
          const result =
            b.result === "red"
              ? "Red wins"
              : b.result === "blue"
                ? "Blue wins"
                : b.result === "draw"
                  ? "Draw"
                  : b.result === "no_contest"
                    ? "No contest"
                    : b.result === "exhibition"
                      ? "No winner"
                      : b.result;
          return (
            [
              event.current_bout_id === b.id ? "Live" : null,
              result && b.method ? `${result} · ${b.method.replace(/_/g, " ")}` : result,
            ]
              .filter(Boolean)
              .join(" · ") || "Upcoming"
          );
        },
      },
      "No bouts on this card yet.",
    ),
  ]);

  return (
    <>
      <div className="print:hidden">
        <Link
          href={`/events/${event.id}`}
          className="mb-3 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Back to event
        </Link>
      </div>

      <header className="mb-4 flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div>
          <p className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <ListOrdered className="h-3.5 w-3.5" />
            Run of show
          </p>
          <h1 className="mt-1 font-heading text-3xl font-semibold tracking-tight">
            {event.name}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {fmtEventDate(event.event_date)}
            {event.venue ? ` · ${event.venue}` : ""}
            {event.city ? `, ${event.city}` : ""}
            {event.state ? `, ${event.state}` : ""}
          </p>
          {(bodyRow || commissionRow) && (
            <p className="mt-1 text-xs text-muted-foreground">
              {bodyRow && (
                <>
                  Sanctioned by <span className="font-medium">{bodyRow.abbreviation}</span>
                </>
              )}
              {bodyRow && commissionRow && " · "}
              {commissionRow && (
                <>
                  Regulator{" "}
                  <span className="font-medium">{commissionRow.abbreviation}</span>
                </>
              )}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 print:hidden">
          <DownloadMenu doc={runOfShowDoc} />
          <PrintButton />
        </div>
      </header>

      {rosterRoles.length > 0 && (
        <section className="mb-4 rounded-lg border border-border bg-muted/20 px-4 py-3">
          <div className="mb-2 text-[11px] uppercase tracking-wider text-muted-foreground">
            Event officials
          </div>
          <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {rosterRoles.map((role) => (
              <li key={role} className="flex gap-2">
                <span className="min-w-28 text-muted-foreground">
                  {EVENT_ROLE_LABELS[role]}:
                </span>
                <span>{rosterByRole.get(role)!.join(", ")}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {bouts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          No bouts on this card yet.
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">#</th>
                <th className="px-3 py-2 font-medium">Time</th>
                <th className="px-3 py-2 font-medium">Matchup</th>
                <th className="px-3 py-2 font-medium">Class</th>
                <th className="px-3 py-2 font-medium">Rounds</th>
                <th className="px-3 py-2 font-medium">Ruleset</th>
                <th className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {bouts.map((b, idx) => {
                const isLive = event.current_bout_id === b.id;
                const isDone = Boolean(b.result);
                const ruleset = b.ruleset_id ? rulesetMap.get(b.ruleset_id) : null;
                return (
                  <tr
                    key={b.id}
                    className={
                      isLive
                        ? "bg-red-500/5"
                        : isDone
                          ? "text-muted-foreground"
                          : ""
                    }
                  >
                    <td className="px-3 py-2 align-top font-mono text-xs">
                      {b.bout_order ?? idx + 1}
                    </td>
                    <td className="px-3 py-2 align-top text-xs">
                      {b.scheduled_start_time ? (
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Clock className="h-3 w-3" />
                          {b.scheduled_start_time}
                        </span>
                      ) : (
                        <span className="text-muted-foreground/60">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 align-top">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-red-500" />
                        <span>{labelOf(b.red_corner_fighter_id)}</span>
                      </div>
                      <div className="ml-4 my-0.5 text-[10px] uppercase tracking-wider text-muted-foreground/70">
                        vs
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-blue-500" />
                        <span>{labelOf(b.blue_corner_fighter_id)}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2 align-top">
                      {b.weight_class ?? <span className="text-muted-foreground/60">—</span>}
                      {b.contracted_weight_lbs != null && (
                        <div className="text-[11px] text-muted-foreground">
                          {b.contracted_weight_lbs} lbs
                        </div>
                      )}
                      <div className="mt-0.5">
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {b.bout_class}
                        </Badge>
                      </div>
                    </td>
                    <td className="px-3 py-2 align-top text-xs">
                      {b.rounds ?? "—"} × {b.round_length_minutes ?? 3}m
                    </td>
                    <td className="px-3 py-2 align-top text-xs">
                      {ruleset ? (
                        ruleset.name
                      ) : (
                        <span className="text-muted-foreground/60">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 align-top text-xs">
                      {isLive && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-red-500/60 bg-red-500/10 px-2 py-0.5 font-semibold uppercase tracking-wider text-red-700 dark:text-red-300">
                          Live
                        </span>
                      )}
                      {isDone && (
                        <span>
                          {b.result === "red" && "Red wins"}
                          {b.result === "blue" && "Blue wins"}
                          {b.result === "draw" && "Draw"}
                          {b.result === "no_contest" && "NC"}
                          {b.result === "exhibition" && "No winner"}
                          {b.method && (
                            <span className="ml-1 text-muted-foreground">
                              · {b.method.replace(/_/g, " ")}
                            </span>
                          )}
                        </span>
                      )}
                      {!isLive && !isDone && (
                        <span className="text-muted-foreground/60">Upcoming</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-4 text-xs text-muted-foreground print:hidden">
        <ArrowLeft className="mr-1 inline h-3 w-3" />
        Tip: use <span className="font-mono">Cmd/Ctrl+P</span> to print this as a
        ringside cheat-sheet, or the Print button above.
      </p>
    </>
  );
}
