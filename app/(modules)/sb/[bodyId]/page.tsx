import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertCircle,
  ArrowUpRight,
  BookOpenText,
  CalendarDays,
  ChevronLeft,
  ClipboardList,
  DollarSign,
  FileWarning,
  HeartPulse,
  Pencil,
  Plus,
  ShieldCheck,
  Star,
  Trophy,
  Users,
} from "lucide-react";

import { db } from "@/lib/db/client";
import { fmtDateShortWithDay as fmtEventDate } from "@/lib/format-utils";
import { getSessionUser, requireModuleAccess } from "@/lib/auth/session";
import { canView, visibleEventIds } from "@/lib/auth/event-scope";
import { Badge } from "@/components/ui/badge";
import { DownloadMenu } from "@/components/download-menu";
import { fileSlug } from "@/app/api/_lib/slug";
import { fieldsSection, tableSection, type ExportDoc } from "@/lib/export/types";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IconSummaryTile as SummaryTile } from "@/components/summary-tile";
import { SortControl } from "@/components/sort-control";
import { pickSort, type SortOption } from "@/lib/sort";
import {
  fighterClearanceSummary,
  fmtMoney,
  num,
  type Bout,
  type BoutDocument,
  type BoutPurse,
  type EventRow,
  type Fighter,
  type FighterMedicalRecord,
  type Official,
  type OfficialSanctioningBody,
  type Ruleset,
  type SanctioningBody,
} from "@/lib/db/types";

type SbEvent = Pick<
  EventRow,
  "id" | "name" | "status" | "event_date" | "city" | "state" | "promoter"
>;
type SbBout = Pick<
  Bout,
  "id" | "event_id" | "red_corner_fighter_id" | "blue_corner_fighter_id" | "result" | "bout_order"
>;

type SbBody = Pick<
  SanctioningBody,
  "id" | "abbreviation" | "name" | "scope" | "sports" | "headquarters" | "website" | "contact_email"
>;

// Worst medical status first.
const MEDICAL_STATUS_RANK: Record<string, number> = {
  expired: 3,
  missing: 2,
  expiring: 1,
  active: 0,
};

export default async function SbDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ bodyId: string }>;
  searchParams: Promise<{
    sort?: string;
    sort2?: string;
    sort3?: string;
    sort4?: string;
    sort5?: string;
  }>;
}) {
  const viewer = await requireModuleAccess("sb");
  const { bodyId } = await params;
  if (!(await canView(viewer, "sanctioning_body", bodyId))) notFound();
  // Only the body's events this person may see (staff: all of them).
  const visibleEvents = await visibleEventIds(viewer);
  const sp = await searchParams;
  const supabase = db();

  // None of these depend on each other — fetch the body alongside its
  // events/rules/official links instead of waterfalling on the body lookup.
  const [
    session,
    { data: body },
    { data: rawEvents },
    { data: rawRules },
    { data: rawOfficialLinks },
  ] = await Promise.all([
    getSessionUser(),
    supabase
      .from("sanctioning_bodies")
      .select("id, abbreviation, name, scope, sports, headquarters, website, contact_email")
      .eq("id", bodyId)
      .maybeSingle<SbBody>(),
    (() => {
      const query = supabase
        .from("events")
        .select("id, name, status, event_date, city, state, promoter")
        .eq("sanctioning_body_id", bodyId)
        .order("event_date", { ascending: false });
      return visibleEvents ? query.in("id", visibleEvents) : query;
    })(),
    supabase
      .from("rulesets")
      .select("id, sport, name, is_default")
      .eq("sanctioning_body_id", bodyId)
      .order("sport"),
    supabase
      .from("official_sanctioning_bodies")
      .select("id, official_id, status, level")
      .eq("sanctioning_body_id", bodyId),
  ]);

  if (!body) notFound();

  const bodyRules = (rawRules ?? []) as Pick<Ruleset, "id" | "sport" | "name" | "is_default">[];
  const officialLinks = (rawOfficialLinks ?? []) as Pick<
    OfficialSanctioningBody,
    "id" | "official_id" | "status" | "level"
  >[];
  const linkedOfficialIds = officialLinks.map((l) => l.official_id);

  const events = (rawEvents ?? []) as SbEvent[];
  const eventIds = events.map((e) => e.id);
  const today = new Date().toISOString().slice(0, 10);

  const upcomingEvents = events
    .filter(
      (e) =>
        e.event_date >= today && e.status !== "complete" && e.status !== "canceled",
    )
    .sort((a, b) => a.event_date.localeCompare(b.event_date));
  const pastEvents = events.filter(
    (e) => e.event_date < today || e.status === "complete",
  );

  // Officials only depend on the links, so load them alongside the bouts.
  const [{ data: rawBouts }, { data: rawLinkedOfficials }] = await Promise.all([
    eventIds.length
      ? supabase
          .from("bouts")
          .select("id, event_id, red_corner_fighter_id, blue_corner_fighter_id, result, bout_order")
          .in("event_id", eventIds)
      : Promise.resolve({ data: [] }),
    linkedOfficialIds.length
      ? supabase
          .from("officials")
          .select("id, full_name, home_state")
          .in("id", linkedOfficialIds)
      : Promise.resolve({ data: [] }),
  ]);
  const officialLookup = new Map(
    ((rawLinkedOfficials ?? []) as Pick<Official, "id" | "full_name" | "home_state">[]).map(
      (o) => [o.id, o],
    ),
  );

  const bouts = (rawBouts ?? []) as SbBout[];
  const boutIds = bouts.map((b) => b.id);

  const fighterIds = Array.from(
    new Set(
      bouts
        .flatMap((b) => [b.red_corner_fighter_id, b.blue_corner_fighter_id])
        .filter((x): x is string => Boolean(x)),
    ),
  );

  const [
    { data: rawDocs },
    { data: rawPurses },
    { data: rawFighters },
    { data: rawMedicals },
  ] = await Promise.all([
    boutIds.length
      ? supabase.from("bout_documents").select("bout_id, kind").in("bout_id", boutIds)
      : Promise.resolve({ data: [] }),
    boutIds.length
      ? supabase.from("bout_purses").select("sanctioning_fee, paid_at").in("bout_id", boutIds)
      : Promise.resolve({ data: [] }),
    fighterIds.length
      ? supabase
          .from("fighters")
          .select("id, full_name, primary_sport, pro_wins, pro_losses, pro_draws")
          .in("id", fighterIds)
      : Promise.resolve({ data: [] }),
    // fighterClearanceSummary only reads fighter_id/kind/issued_on/expires_on.
    fighterIds.length
      ? supabase
          .from("fighter_medical_records")
          .select("fighter_id, kind, issued_on, expires_on")
          .in("fighter_id", fighterIds)
      : Promise.resolve({ data: [] }),
  ]);

  const docs = (rawDocs ?? []) as Pick<BoutDocument, "bout_id" | "kind">[];
  const purses = (rawPurses ?? []) as Pick<BoutPurse, "sanctioning_fee" | "paid_at">[];
  const fighters = (rawFighters ?? []) as Pick<
    Fighter,
    "id" | "full_name" | "primary_sport" | "pro_wins" | "pro_losses" | "pro_draws"
  >[];
  const medicals = (rawMedicals ?? []) as FighterMedicalRecord[];

  const eventById = new Map(events.map((e) => [e.id, e]));
  const boutsByEvent = new Map<string, SbBout[]>();
  for (const b of bouts) {
    const arr = boutsByEvent.get(b.event_id) ?? [];
    arr.push(b);
    boutsByEvent.set(b.event_id, arr);
  }
  const fighterById = new Map(fighters.map((f) => [f.id, f]));

  const docsByBout = new Map<string, { agreement?: boolean; report?: boolean }>();
  for (const d of docs) {
    const entry = docsByBout.get(d.bout_id) ?? {};
    if (d.kind === "bout_agreement") entry.agreement = true;
    else if (d.kind === "fight_report") entry.report = true;
    docsByBout.set(d.bout_id, entry);
  }

  const medsByFighter = new Map<string, FighterMedicalRecord[]>();
  for (const m of medicals) {
    const arr = medsByFighter.get(m.fighter_id) ?? [];
    arr.push(m);
    medsByFighter.set(m.fighter_id, arr);
  }

  // ── Summary metrics ────────────────────────────────────────────────────
  const totalBouts = bouts.length;
  const declaredBouts = bouts.filter((b) => b.result).length;

  // Docs pending: for upcoming (non-canceled) bouts we need an agreement;
  // for declared bouts we need a fight report.
  const upcomingEventIds = new Set(upcomingEvents.map((e) => e.id));
  const missingAgreements = bouts.filter(
    (b) => upcomingEventIds.has(b.event_id) && !docsByBout.get(b.id)?.agreement,
  );
  const missingReports = bouts.filter(
    (b) => b.result && !docsByBout.get(b.id)?.report,
  );
  const docsPending = missingAgreements.length + missingReports.length;

  let feesTotal = 0;
  let feesPaid = 0;
  for (const p of purses) {
    const fee = num(p.sanctioning_fee);
    feesTotal += fee;
    if (p.paid_at) feesPaid += fee;
  }

  // ── Fighter pool w/ medical roll-up ───────────────────────────────────
  const asOfEventDates = new Map<string, string>();
  // Pick the soonest upcoming event date per fighter (if any) so medical
  // is judged against the next fight; fall back to today.
  for (const b of bouts) {
    const evt = eventById.get(b.event_id);
    if (!evt) continue;
    if (evt.status === "complete" || evt.status === "canceled") continue;
    if (evt.event_date < today) continue;
    for (const fid of [b.red_corner_fighter_id, b.blue_corner_fighter_id]) {
      if (!fid) continue;
      const existing = asOfEventDates.get(fid);
      if (!existing || evt.event_date < existing) {
        asOfEventDates.set(fid, evt.event_date);
      }
    }
  }

  const fighterRows = fighters
    .map((f) => {
      const nextEventDate = asOfEventDates.get(f.id);
      const asOf = nextEventDate ?? today;
      const summary = fighterClearanceSummary(
        medsByFighter.get(f.id) ?? [],
        undefined,
        `${asOf}T23:59:59`,
      );
      return { fighter: f, summary, nextEventDate };
    })
    .sort((a, b) => {
      const d =
        MEDICAL_STATUS_RANK[b.summary.worstStatus] - MEDICAL_STATUS_RANK[a.summary.worstStatus];
      if (d !== 0) return d;
      // Then by nearest upcoming event date
      const ad = a.nextEventDate ?? "9999-12-31";
      const bd = b.nextEventDate ?? "9999-12-31";
      return ad.localeCompare(bd);
    });

  const cardSize = (e: SbEvent) => (boutsByEvent.get(e.id) ?? []).length;
  // Upcoming runs soonest first, past runs newest first.
  const upcomingSorts: SortOption<SbEvent>[] = [
    { key: "date", label: "Date", value: (e) => e.event_date },
    { key: "name", label: "Name", value: (e) => e.name },
    { key: "status", label: "Status", value: (e) => e.status },
    { key: "promoter", label: "Promoter", value: (e) => e.promoter },
    { key: "bouts", label: "Bouts", value: cardSize, desc: true },
  ];
  const upcomingSort = pickSort(sp.sort, upcomingSorts);
  const upcomingList = upcomingSort.apply(upcomingEvents);

  const pastSorts: SortOption<SbEvent>[] = [
    { ...upcomingSorts[0]!, desc: true },
    ...upcomingSorts.slice(1),
  ];
  const pastSort = pickSort(sp.sort2, pastSorts);
  const pastList = pastSort.apply(pastEvents);

  // Already worst medical status first (soonest next event breaking ties), so
  // sorting by status again changes nothing: that is the default.
  const poolSorts: SortOption<(typeof fighterRows)[number]>[] = [
    {
      key: "medical",
      label: "Medical status",
      value: (r) => MEDICAL_STATUS_RANK[r.summary.worstStatus],
      desc: true,
    },
    { key: "name", label: "Name", value: (r) => r.fighter.full_name },
    { key: "next", label: "Next event", value: (r) => r.nextEventDate },
    { key: "sport", label: "Sport", value: (r) => r.fighter.primary_sport },
  ];
  const poolSort = pickSort(sp.sort3, poolSorts);
  const poolList = poolSort.apply(fighterRows);

  const officialRows = officialLinks
    .map((l) => ({ link: l, official: officialLookup.get(l.official_id) }))
    .sort((a, b) => {
      const an = a.official?.full_name ?? "";
      const bn = b.official?.full_name ?? "";
      return an.localeCompare(bn);
    });
  const officialSorts: SortOption<(typeof officialRows)[number]>[] = [
    // A link whose official is missing has no name. The single space keeps it
    // at the top, where it was, instead of dropping to the end as a blank.
    { key: "name", label: "Name", value: (r) => r.official?.full_name ?? " " },
    { key: "status", label: "Status", value: (r) => r.link.status },
    { key: "level", label: "Level", value: (r) => r.link.level },
    { key: "state", label: "Home state", value: (r) => r.official?.home_state },
  ];
  const officialSort = pickSort(sp.sort4, officialSorts);
  const officialList = officialSort.apply(officialRows);

  const ruleSorts: SortOption<(typeof bodyRules)[number]>[] = [
    { key: "sport", label: "Sport", value: (r) => r.sport },
    { key: "name", label: "Name", value: (r) => r.name },
  ];
  const ruleSort = pickSort(sp.sort5, ruleSorts);
  const ruleList = ruleSort.apply(bodyRules);

  // One section per block on the page, in the order each is sorted on screen.
  const eventColumns = {
    "Event": (e: SbEvent) => e.name,
    "Status": (e: SbEvent) => e.status,
    "Date": (e: SbEvent) => fmtEventDate(e.event_date),
    "City": (e: SbEvent) => e.city,
    "State": (e: SbEvent) => e.state,
    "Promoter": (e: SbEvent) => e.promoter,
    "Bouts": cardSize,
  };
  const cornerName = (fid: string | null) =>
    (fid ? fighterById.get(fid)?.full_name : null) ?? "TBD";
  const docColumns = {
    "Bout": (b: SbBout) => b.bout_order,
    "Red corner": (b: SbBout) => cornerName(b.red_corner_fighter_id),
    "Blue corner": (b: SbBout) => cornerName(b.blue_corner_fighter_id),
    "Event": (b: SbBout) => eventById.get(b.event_id)?.name,
    "Event date": (b: SbBout) => {
      const evt = eventById.get(b.event_id);
      return evt ? fmtEventDate(evt.event_date) : "";
    },
  };
  const exportDoc: ExportDoc = {
    title: `Sanctioning body report — ${body.abbreviation}`,
    subtitle: body.name,
    filename: `sanctioning-body-report-${fileSlug(body.abbreviation || body.name)}`,
    sections: [
      ...fieldsSection("Details", [
        ["Abbreviation", body.abbreviation],
        ["Name", body.name],
        ["Scope", body.scope],
        ["Sports", body.sports.join(", ")],
        ["Headquarters", body.headquarters],
        ["Website", body.website],
        ["Contact email", body.contact_email],
      ]),
      ...fieldsSection("Summary", [
        ["Upcoming events", upcomingEvents.length],
        ["Past events", pastEvents.length],
        ["Sanctioned bouts", totalBouts],
        ["Bouts declared", declaredBouts],
        ["Bouts pending", totalBouts - declaredBouts],
        ["Docs pending", docsPending],
        ["Missing bout agreements", missingAgreements.length],
        ["Missing fight reports", missingReports.length],
        ["Sanctioning fees paid", fmtMoney(feesPaid)],
        ["Sanctioning fees total", fmtMoney(feesTotal)],
      ]),
      tableSection(
        "Upcoming sanctioned events",
        upcomingList,
        eventColumns,
        "No upcoming events on your calendar.",
      ),
      ...(docsPending === 0
        ? []
        : [
            ...(missingAgreements.length > 0
              ? [tableSection("Missing bout agreements", missingAgreements, docColumns)]
              : []),
            ...(missingReports.length > 0
              ? [tableSection("Missing fight reports", missingReports, docColumns)]
              : []),
          ]),
      ...(pastEvents.length > 0
        ? [tableSection("Recent events", pastList.slice(0, 8), eventColumns)]
        : []),
      tableSection(
        "Fighter pool",
        poolList,
        {
          "Fighter": (r) => r.fighter.full_name,
          "Sport": (r) => r.fighter.primary_sport,
          "Pro record (W-L-D)": (r) =>
            `${r.fighter.pro_wins}-${r.fighter.pro_losses}-${r.fighter.pro_draws}`,
          "Next event": (r) => (r.nextEventDate ? fmtEventDate(r.nextEventDate) : ""),
          "Medical status": (r) =>
            r.summary.worstStatus in MEDICAL_STATUS_RANK ? r.summary.worstStatus : "active",
        },
        "No fighters on our cards yet.",
      ),
      tableSection(
        "Officials",
        officialList,
        {
          "Official": (r) => r.official?.full_name ?? "Unknown official",
          "Home state": (r) => r.official?.home_state,
          "Status": (r) => r.link.status,
          "Level": (r) => r.link.level,
        },
        "No officials linked yet.",
      ),
      tableSection(
        "Rulesets",
        ruleList,
        {
          "Sport": (r) => r.sport,
          "Ruleset": (r) => r.name,
          "Default": (r) => r.is_default,
        },
        "No rulesets yet.",
      ),
    ],
  };

  return (
    <>
      <div>
        <Link
          href="/sb"
          className="mb-3 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          All sanctioning bodies
        </Link>
      </div>

      <header className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5" />
            Sanctioning body view
          </p>
          <h1 className="mt-1 flex items-baseline gap-3 font-heading text-3xl font-semibold tracking-tight">
            <span className="font-mono">{body.abbreviation}</span>
            <span className="text-xl font-normal text-muted-foreground">
              {body.name}
            </span>
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Badge variant="outline" className="capitalize">
              {body.scope}
            </Badge>
            {body.sports.map((s) => (
              <Badge key={s} variant="secondary" className="capitalize">
                {s}
              </Badge>
            ))}
            {body.headquarters && <span>· HQ {body.headquarters}</span>}
            {body.website && (
              <a
                href={body.website}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 underline-offset-2 hover:underline"
              >
                site <ArrowUpRight className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <DownloadMenu doc={exportDoc} />
          {session?.isStaff && (
            <Button
              size="sm"
              variant="outline"
              render={
                <Link href={`/sb/${body.id}/edit`}>
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </Link>
              }
            />
          )}
        </div>
      </header>

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryTile
          Icon={CalendarDays}
          label="Upcoming events"
          value={String(upcomingEvents.length)}
          hint={`${pastEvents.length} past`}
        />
        <SummaryTile
          Icon={Trophy}
          label="Sanctioned bouts"
          value={String(totalBouts)}
          hint={`${declaredBouts} declared · ${totalBouts - declaredBouts} pending`}
        />
        <SummaryTile
          Icon={FileWarning}
          label="Docs pending"
          value={String(docsPending)}
          hint={`${missingAgreements.length} agreements · ${missingReports.length} reports`}
          tone={docsPending > 0 ? "warn" : "ok"}
        />
        <SummaryTile
          Icon={DollarSign}
          label="Sanctioning fees"
          value={fmtMoney(feesPaid)}
          hint={`of ${fmtMoney(feesTotal)} total`}
          tone={feesTotal > 0 && feesPaid < feesTotal ? "warn" : "ok"}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarDays className="h-4 w-4" />
                Upcoming sanctioned events
              </CardTitle>
              {upcomingEvents.length > 1 && (
                <CardAction>
                  <SortControl {...upcomingSort.control} />
                </CardAction>
              )}
            </CardHeader>
            <CardContent>
              {upcomingEvents.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No upcoming events on your calendar.
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {upcomingList.map((e) => (
                    <EventRowLine
                      key={e.id}
                      event={e}
                      cardSize={(boutsByEvent.get(e.id) ?? []).length}
                    />
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ClipboardList className="h-4 w-4" />
                Documents queue
              </CardTitle>
            </CardHeader>
            <CardContent>
              {docsPending === 0 ? (
                <p className="text-sm text-muted-foreground">
                  All documents up to date. 🎉
                </p>
              ) : (
                <div className="space-y-4">
                  {missingAgreements.length > 0 && (
                    <div>
                      <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Missing bout agreements ({missingAgreements.length})
                      </div>
                      <ul className="divide-y divide-border/60">
                        {missingAgreements.map((b) => (
                          <DocRow
                            key={`agr-${b.id}`}
                            bout={b}
                            event={eventById.get(b.event_id)}
                            fighters={fighterById}
                            kind="agreement"
                          />
                        ))}
                      </ul>
                    </div>
                  )}
                  {missingReports.length > 0 && (
                    <div>
                      <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Missing fight reports ({missingReports.length})
                      </div>
                      <ul className="divide-y divide-border/60">
                        {missingReports.map((b) => (
                          <DocRow
                            key={`rpt-${b.id}`}
                            bout={b}
                            event={eventById.get(b.event_id)}
                            fighters={fighterById}
                            kind="report"
                          />
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {pastEvents.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Trophy className="h-4 w-4" />
                  Recent events
                </CardTitle>
                {pastEvents.length > 1 && (
                  <CardAction>
                    <SortControl {...pastSort.control} paramName="sort2" />
                  </CardAction>
                )}
              </CardHeader>
              <CardContent>
                <ul className="divide-y divide-border/60">
                  {pastList.slice(0, 8).map((e) => (
                    <EventRowLine
                      key={e.id}
                      event={e}
                      cardSize={(boutsByEvent.get(e.id) ?? []).length}
                    />
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Users className="h-4 w-4" />
                Fighter pool
              </CardTitle>
              {fighterRows.length > 1 && (
                <CardAction>
                  <SortControl {...poolSort.control} paramName="sort3" />
                </CardAction>
              )}
            </CardHeader>
            <CardContent>
              {fighterRows.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No fighters on our cards yet.
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {poolList.map(({ fighter, summary, nextEventDate }) => (
                    <li key={fighter.id} className="py-2">
                      <Link
                        href={`/fighters/${fighter.id}#medical`}
                        className="flex items-start justify-between gap-2 rounded-md px-1 py-0.5 hover:bg-muted/40"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">
                            {fighter.full_name}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {fighter.primary_sport} · {fighter.pro_wins}-
                            {fighter.pro_losses}-{fighter.pro_draws}
                            {nextEventDate && (
                              <>
                                {" · next "}
                                {fmtEventDate(nextEventDate)}
                              </>
                            )}
                          </div>
                        </div>
                        <MedicalPill status={summary.worstStatus} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Users className="h-4 w-4" />
                Officials ({officialLinks.length})
              </CardTitle>
              {officialLinks.length > 1 && (
                <CardAction>
                  <SortControl {...officialSort.control} paramName="sort4" />
                </CardAction>
              )}
            </CardHeader>
            <CardContent>
              {officialLinks.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No officials linked yet. Add one from an official&rsquo;s detail
                  page.
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {officialList.map(({ link, official: o }) => {
                      const statusTone =
                        link.status === "active"
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : link.status === "suspended"
                            ? "bg-red-500/10 text-red-700 dark:text-red-300"
                            : "bg-muted text-muted-foreground";
                      return (
                        <li key={link.id} className="py-2">
                          <Link
                            href={o ? `/officials/${o.id}` : "/officials"}
                            className="flex items-center gap-2 rounded-md px-1 py-0.5 hover:bg-muted/40"
                          >
                            <span className="min-w-0 flex-1 truncate text-sm">
                              {o?.full_name ?? "Unknown official"}
                              {o?.home_state && (
                                <span className="ml-1 text-xs text-muted-foreground">
                                  · {o.home_state}
                                </span>
                              )}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wide ${statusTone}`}
                            >
                              {link.status}
                            </span>
                            {link.level && (
                              <Badge variant="outline" className="text-[10px]">
                                {link.level}
                              </Badge>
                            )}
                          </Link>
                        </li>
                      );
                    })}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-base">
                <BookOpenText className="h-4 w-4" />
                Rulesets ({bodyRules.length})
              </CardTitle>
              {bodyRules.length > 1 && (
                <CardAction>
                  <SortControl {...ruleSort.control} paramName="sort5" />
                </CardAction>
              )}
              {session?.isStaff && (
                <Button
                  size="sm"
                  variant="outline"
                  render={
                    <Link href={`/rules/new?sb=${body.id}`}>
                      <Plus className="h-3 w-3" />
                      New
                    </Link>
                  }
                />
              )}
            </CardHeader>
            <CardContent>
              {bodyRules.length === 0 ? (
                <p className="text-sm text-muted-foreground">No rulesets yet.</p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {ruleList.map((r) => (
                    <li key={r.id} className="py-2">
                      <Link
                        href={`/rules/${r.id}`}
                        className="flex items-center gap-2 rounded-md px-1 py-0.5 hover:bg-muted/40"
                      >
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {r.sport}
                        </Badge>
                        <span className="min-w-0 flex-1 truncate text-sm">
                          {r.name}
                          {r.is_default && (
                            <Star className="ml-1 inline h-3 w-3 fill-amber-400 text-amber-400" />
                          )}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {body.contact_email && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Contact</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <a
                  href={`mailto:${body.contact_email}`}
                  className="text-primary hover:underline"
                >
                  {body.contact_email}
                </a>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function EventRowLine({
  event,
  cardSize,
}: {
  event: SbEvent;
  cardSize: number;
}) {
  return (
    <li>
      <Link
        href={`/events/${event.id}`}
        className="flex items-center justify-between gap-3 rounded-md px-1.5 py-2 hover:bg-muted/40"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">{event.name}</span>
            <Badge variant="outline" className="text-[10px] capitalize">
              {event.status}
            </Badge>
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {fmtEventDate(event.event_date)}
            {event.city ? ` · ${event.city}` : ""}
            {event.state ? `, ${event.state}` : ""}
            {event.promoter ? ` · ${event.promoter}` : ""}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="font-mono">{cardSize} bouts</span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </div>
      </Link>
    </li>
  );
}

function DocRow({
  bout,
  event,
  fighters,
  kind,
}: {
  bout: SbBout;
  event: SbEvent | undefined;
  fighters: Map<string, Pick<Fighter, "id" | "full_name">>;
  kind: "agreement" | "report";
}) {
  const red = bout.red_corner_fighter_id
    ? fighters.get(bout.red_corner_fighter_id)?.full_name ?? "TBD"
    : "TBD";
  const blue = bout.blue_corner_fighter_id
    ? fighters.get(bout.blue_corner_fighter_id)?.full_name ?? "TBD"
    : "TBD";
  return (
    <li>
      <Link
        href={`/events/${bout.event_id}/bouts/${bout.id}`}
        className="flex items-center justify-between gap-3 rounded-md px-1.5 py-2 hover:bg-muted/40"
      >
        <div className="min-w-0">
          <div className="text-sm">
            <span className="font-mono text-xs text-muted-foreground">
              #{bout.bout_order ?? "?"}
            </span>{" "}
            <span className="font-medium">{red}</span>
            <span className="text-muted-foreground"> vs </span>
            <span className="font-medium">{blue}</span>
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {event?.name ?? "—"}
            {event ? ` · ${fmtEventDate(event.event_date)}` : ""}
          </div>
        </div>
        <Badge
          variant={kind === "agreement" ? "outline" : "destructive"}
          className="shrink-0 text-[10px]"
        >
          {kind === "agreement" ? "Draft & file" : "File report"}
        </Badge>
      </Link>
    </li>
  );
}

const MEDICAL_PILL_CLASS: Record<string, string> = {
  expired: "bg-red-500/10 text-red-700 dark:text-red-300",
  missing: "bg-muted text-muted-foreground",
  expiring: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  active: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
};

function MedicalPill({ status }: { status: string }) {
  // Anything unrecognised renders as "active", same as before.
  const label = status in MEDICAL_PILL_CLASS ? status : "active";
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${MEDICAL_PILL_CLASS[label]}`}
    >
      {status === "active" ? (
        <HeartPulse className="h-3 w-3" />
      ) : (
        <AlertCircle className="h-3 w-3" />
      )}
      {label}
    </span>
  );
}
