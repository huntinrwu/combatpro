import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  CircleAlert,
  Gavel,
  Pencil,
  ShieldCheck,
  Trophy,
  Users,
} from "lucide-react";

import { db } from "@/lib/db/client";
import { fmtDateShortWithDay as fmtEventDate } from "@/lib/format-utils";
import { getSessionUser, requireModuleAccess } from "@/lib/auth/session";
import { canView, visibleEventIds } from "@/lib/auth/event-scope";
import { PromotionReviewButtons } from "../_components/promotion-review-buttons";
import { Badge } from "@/components/ui/badge";
import { DownloadMenu } from "@/components/download-menu";
import { fileSlug } from "@/app/api/_lib/slug";
import {
  fieldsSection,
  tableSection,
  textSection,
  type ExportDoc,
} from "@/lib/export/types";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IconSummaryTile as SummaryTile } from "@/components/summary-tile";
import { SortControl } from "@/components/sort-control";
import { pickSort, type SortOption } from "@/lib/sort";
import type {
  Bout,
  EventOfficial,
  EventRow,
  Fighter,
  Official,
  Promotion,
} from "@/lib/db/types";

type PromoEvent = Pick<
  EventRow,
  "id" | "name" | "status" | "event_date" | "venue" | "city" | "state"
>;

export default async function PromotionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sort?: string; sort2?: string; sort3?: string; sort4?: string }>;
}) {
  const viewer = await requireModuleAccess("promotions");
  const visible = await visibleEventIds(viewer);
  const { id } = await params;
  if (!(await canView(viewer, "promotion", id))) notFound();
  const sp = await searchParams;
  const supabase = db();

  // Session, promotion and its events are independent — fetch together.
  const [session, { data: promo }, { data: rawEvents }] = await Promise.all([
    getSessionUser(),
    supabase
      .from("promotions")
      .select("*")
      .eq("id", id)
      .maybeSingle<Promotion>(),
    (() => {
      const q = supabase
        .from("events")
        .select("id, name, status, event_date, venue, city, state")
        .eq("promotion_id", id)
        .order("event_date", { ascending: false });
      return visible ? q.in("id", visible) : q;
    })(),
  ]);
  if (!promo) notFound();

  const events = (rawEvents ?? []) as PromoEvent[];
  const eventIds = events.map((e) => e.id);

  // Bouts and official assignments both key off the event ids only.
  const [{ data: rawBouts }, { data: rawAssigns }] = await Promise.all([
    eventIds.length
      ? supabase
          .from("bouts")
          .select("red_corner_fighter_id, blue_corner_fighter_id, result, method")
          .in("event_id", eventIds)
      : Promise.resolve({ data: [] }),
    eventIds.length
      ? supabase.from("event_officials").select("official_id").in("event_id", eventIds)
      : Promise.resolve({ data: [] }),
  ]);
  const bouts = (rawBouts ?? []) as Pick<
    Bout,
    "red_corner_fighter_id" | "blue_corner_fighter_id" | "result" | "method"
  >[];
  const assigns = (rawAssigns ?? []) as Pick<EventOfficial, "official_id">[];

  const fighterIds = Array.from(
    new Set(
      bouts
        .flatMap((b) => [b.red_corner_fighter_id, b.blue_corner_fighter_id])
        .filter((x): x is string => Boolean(x)),
    ),
  );
  const officialIds = Array.from(new Set(assigns.map((a) => a.official_id)));

  const [{ data: rawFighters }, { data: rawOfficials }] = await Promise.all([
    fighterIds.length
      ? supabase
          .from("fighters")
          .select("id, full_name, nickname, primary_sport, pro_wins, pro_losses, pro_draws")
          .in("id", fighterIds)
      : Promise.resolve({ data: [] }),
    officialIds.length
      ? supabase
          .from("officials")
          .select("id, full_name, roles")
          .in("id", officialIds)
      : Promise.resolve({ data: [] }),
  ]);

  const fighters = (rawFighters ?? []) as Pick<
    Fighter,
    "id" | "full_name" | "nickname" | "primary_sport" | "pro_wins" | "pro_losses" | "pro_draws"
  >[];
  const officials = (rawOfficials ?? []) as Pick<Official, "id" | "full_name" | "roles">[];

  // ── Rollups ────────────────────────────────────────────────────────────
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = events.filter(
    (e) => e.event_date >= today && e.status !== "canceled" && e.status !== "complete",
  );
  const past = events.filter((e) => e.event_date < today || e.status === "complete");

  const totalBouts = bouts.length;
  const declaredBouts = bouts.filter((b) => b.result).length;
  const koCount = bouts.filter(
    (b) => b.method === "ko" || b.method === "tko",
  ).length;

  // Fighter appearance counts (deduped)
  const appearanceCount = new Map<string, number>();
  for (const b of bouts) {
    for (const fid of [b.red_corner_fighter_id, b.blue_corner_fighter_id]) {
      if (!fid) continue;
      appearanceCount.set(fid, (appearanceCount.get(fid) ?? 0) + 1);
    }
  }
  const fighterRoster = fighters
    .map((f) => ({ fighter: f, count: appearanceCount.get(f.id) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.fighter.full_name.localeCompare(b.fighter.full_name));

  // Official assignment counts (deduped)
  const officialCount = new Map<string, number>();
  for (const a of assigns) {
    officialCount.set(a.official_id, (officialCount.get(a.official_id) ?? 0) + 1);
  }
  const officialRoster = officials
    .map((o) => ({ official: o, count: officialCount.get(o.id) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.official.full_name.localeCompare(b.official.full_name));

  // Both event lists come from the query newest first.
  const eventSorts: SortOption<PromoEvent>[] = [
    { key: "date", label: "Date", value: (e) => e.event_date, desc: true },
    { key: "name", label: "Name", value: (e) => e.name },
    { key: "status", label: "Status", value: (e) => e.status },
    { key: "city", label: "City", value: (e) => e.city },
  ];
  const upcomingSort = pickSort(sp.sort, eventSorts);
  const upcomingList = upcomingSort.apply(upcoming);
  const pastSort = pickSort(sp.sort2, eventSorts);
  const pastList = pastSort.apply(past);

  // The two rosters are already most appearances first with names A–Z on
  // ties, so sorting by the count again changes nothing: that is the default.
  const fighterSorts: SortOption<(typeof fighterRoster)[number]>[] = [
    { key: "bouts", label: "Bouts", value: (r) => r.count, desc: true },
    { key: "name", label: "Name", value: (r) => r.fighter.full_name },
    { key: "sport", label: "Sport", value: (r) => r.fighter.primary_sport },
    { key: "wins", label: "Pro wins", value: (r) => r.fighter.pro_wins, desc: true },
  ];
  const fighterSort = pickSort(sp.sort3, fighterSorts);
  const fighterList = fighterSort.apply(fighterRoster);

  const officialSorts: SortOption<(typeof officialRoster)[number]>[] = [
    { key: "roles", label: "Assignments", value: (r) => r.count, desc: true },
    { key: "name", label: "Name", value: (r) => r.official.full_name },
  ];
  const officialSort = pickSort(sp.sort4, officialSorts);
  const officialList = officialSort.apply(officialRoster);

  const isPending = promo.status === "pending";
  const isRejected = promo.status === "rejected";

  // The same blocks as the page, cut to the same lengths the lists are.
  const eventColumns = {
    "Event": (e: PromoEvent) => e.name,
    "Status": (e: PromoEvent) => e.status,
    "Date": (e: PromoEvent) => fmtEventDate(e.event_date),
    "Venue": (e: PromoEvent) => e.venue,
    "City": (e: PromoEvent) => e.city,
    "State": (e: PromoEvent) => e.state,
  };
  const exportDoc: ExportDoc = {
    title: `Promotion report — ${promo.name}`,
    subtitle: [promo.abbreviation, [promo.city, promo.home_state].filter(Boolean).join(", ")]
      .filter(Boolean)
      .join(" · "),
    filename: `promotion-report-${fileSlug(promo.name)}`,
    sections: [
      ...fieldsSection("Details", [
        ["Name", promo.name],
        ["Abbreviation", promo.abbreviation],
        ["Status", isPending ? "Pending review" : isRejected ? "Rejected" : null],
        ["Scope", promo.scope],
        ["Sports", promo.sports.join(", ")],
        ["City", promo.city],
        ["State", promo.home_state],
        ["Established", promo.founded_year],
        ["Website", promo.website],
        ["On CombatPro", promo.tenant_org_id ? true : null],
      ]),
      ...fieldsSection("Summary", [
        ["Events hosted", events.length],
        ["Upcoming events", upcoming.length],
        ["Past events", past.length],
        ["Bouts booked", totalBouts],
        ["Bouts declared", declaredBouts],
        ["Bouts pending", totalBouts - declaredBouts],
        ["KO/TKO finishes", koCount],
        ["Fighters on cards", fighterRoster.length],
        ["Officials assigned", officialRoster.length],
      ]),
      tableSection(
        "Upcoming events",
        upcomingList,
        eventColumns,
        "No upcoming events on this promotion.",
      ),
      ...(past.length > 0
        ? [tableSection("Recent events", pastList.slice(0, 12), eventColumns)]
        : []),
      tableSection(
        "Fighter roster",
        fighterList.slice(0, 30),
        {
          "Fighter": (r) => r.fighter.full_name,
          "Nickname": (r) => r.fighter.nickname,
          "Sport": (r) => r.fighter.primary_sport,
          "Pro record (W-L-D)": (r) =>
            `${r.fighter.pro_wins}-${r.fighter.pro_losses}-${r.fighter.pro_draws}`,
          "Bouts": (r) => r.count,
        },
        "No fighters have appeared on this promotion yet.",
      ),
      tableSection(
        "Officials",
        officialList.slice(0, 20),
        {
          "Official": (r) => r.official.full_name,
          "Roles": (r) => r.official.roles.join(", "),
          "Assignments": (r) => r.count,
        },
        "No officials have been added to any event roster here.",
      ),
      ...fieldsSection("Contact", [
        ["Contact", promo.contact_name],
        ["Email", promo.contact_email],
        ["Phone", promo.contact_phone],
      ]),
      ...textSection("Notes", promo.notes),
    ],
  };

  return (
    <>
      <div>
        <Link
          href="/promotions"
          className="mb-3 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          All promotions
        </Link>
      </div>

      <header className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-baseline gap-3 font-heading text-3xl font-semibold tracking-tight">
            {promo.abbreviation && <span className="font-mono">{promo.abbreviation}</span>}
            <span className={promo.abbreviation ? "text-xl font-normal text-muted-foreground" : ""}>
              {promo.name}
            </span>
            {isPending && (
              <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-300">
                <CircleAlert className="h-3 w-3" />
                Pending review
              </Badge>
            )}
            {isRejected && (
              <Badge variant="outline" className="border-red-500/50 text-red-700 dark:text-red-300">
                Rejected
              </Badge>
            )}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Badge variant="outline" className="capitalize">
              {promo.scope}
            </Badge>
            {promo.sports.map((s) => (
              <Badge key={s} variant="secondary" className="capitalize">
                {s}
              </Badge>
            ))}
            {(promo.city || promo.home_state) && (
              <span>· {[promo.city, promo.home_state].filter(Boolean).join(", ")}</span>
            )}
            {promo.founded_year && <span>· est. {promo.founded_year}</span>}
            {promo.website && (
              <a
                href={promo.website}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 underline-offset-2 hover:underline"
              >
                site <ArrowUpRight className="h-3 w-3" />
              </a>
            )}
            {promo.tenant_org_id && (
              <Badge
                variant="outline"
                className="border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
              >
                <ShieldCheck className="h-3 w-3" />
                On CombatPro
              </Badge>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <DownloadMenu doc={exportDoc} />
          {session?.isStaff && isPending && (
            <PromotionReviewButtons id={promo.id} iconClassName="h-3.5 w-3.5" />
          )}
          {session?.isStaff && (
            <Button
              size="sm"
              variant="outline"
              render={
                <Link href={`/promotions/${promo.id}/edit`}>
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
          label="Events hosted"
          value={String(events.length)}
          hint={`${upcoming.length} upcoming · ${past.length} past`}
        />
        <SummaryTile
          Icon={Trophy}
          label="Bouts booked"
          value={String(totalBouts)}
          hint={`${declaredBouts} declared · ${totalBouts - declaredBouts} pending`}
        />
        <SummaryTile
          Icon={Users}
          label="Fighters on cards"
          value={String(fighterRoster.length)}
          hint="Distinct fighters that have appeared"
        />
        <SummaryTile
          Icon={Gavel}
          label="Officials assigned"
          value={String(officialRoster.length)}
          hint={`${koCount} KO/TKO finishes`}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarClock className="h-4 w-4" />
                Upcoming events
              </CardTitle>
              {upcoming.length > 1 && (
                <CardAction>
                  <SortControl {...upcomingSort.control} />
                </CardAction>
              )}
            </CardHeader>
            <CardContent>
              {upcoming.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No upcoming events on this promotion.
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {upcomingList.map((e) => (
                    <EventLine key={e.id} event={e} />
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {past.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Trophy className="h-4 w-4" />
                  Recent events
                </CardTitle>
                {past.length > 1 && (
                  <CardAction>
                    <SortControl {...pastSort.control} paramName="sort2" />
                  </CardAction>
                )}
              </CardHeader>
              <CardContent>
                <ul className="divide-y divide-border/60">
                  {pastList.slice(0, 12).map((e) => (
                    <EventLine key={e.id} event={e} />
                  ))}
                </ul>
                {past.length > 12 && (
                  <div className="mt-2 text-xs text-muted-foreground">
                    {/* "older" is only true while the list is newest first */}
                    +{past.length - 12} {pastSort.param ? "more" : "older"} events not shown
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Users className="h-4 w-4" />
                Fighter roster ({fighterRoster.length})
              </CardTitle>
              {fighterRoster.length > 1 && (
                <CardAction>
                  <SortControl {...fighterSort.control} paramName="sort3" />
                </CardAction>
              )}
            </CardHeader>
            <CardContent>
              {fighterRoster.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No fighters have appeared on this promotion yet.
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {fighterList.slice(0, 30).map(({ fighter, count }) => (
                    <li key={fighter.id} className="py-2">
                      <Link
                        href={`/fighters/${fighter.id}`}
                        className="flex items-start justify-between gap-2 rounded-md px-1 py-0.5 hover:bg-muted/40"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">
                            {fighter.full_name}
                            {fighter.nickname && (
                              <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                &quot;{fighter.nickname}&quot;
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {fighter.primary_sport} · {fighter.pro_wins}-
                            {fighter.pro_losses}-{fighter.pro_draws}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">
                          {count} bout{count === 1 ? "" : "s"}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {fighterRoster.length > 30 && (
                <div className="mt-2 text-xs text-muted-foreground">
                  +{fighterRoster.length - 30} more not shown
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Gavel className="h-4 w-4" />
                Officials ({officialRoster.length})
              </CardTitle>
              {officialRoster.length > 1 && (
                <CardAction>
                  <SortControl {...officialSort.control} paramName="sort4" />
                </CardAction>
              )}
            </CardHeader>
            <CardContent>
              {officialRoster.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No officials have been added to any event roster here.
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {officialList.slice(0, 20).map(({ official, count }) => (
                    <li key={official.id} className="py-2">
                      <Link
                        href={`/officials/${official.id}`}
                        className="flex items-start justify-between gap-2 rounded-md px-1 py-0.5 hover:bg-muted/40"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">
                            {official.full_name}
                          </div>
                          <div className="text-[11px] capitalize text-muted-foreground">
                            {official.roles.join(", ") || "—"}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">
                          {count} role{count === 1 ? "" : "s"}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {(promo.contact_name || promo.contact_email || promo.contact_phone || promo.notes) && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Contact &amp; notes</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                {promo.contact_name && (
                  <div>
                    <span className="text-xs uppercase tracking-wide text-muted-foreground">
                      Contact
                    </span>{" "}
                    {promo.contact_name}
                  </div>
                )}
                {promo.contact_email && (
                  <div>
                    <a
                      href={`mailto:${promo.contact_email}`}
                      className="text-primary hover:underline"
                    >
                      {promo.contact_email}
                    </a>
                  </div>
                )}
                {promo.contact_phone && <div>{promo.contact_phone}</div>}
                {promo.notes && (
                  <div className="mt-2 whitespace-pre-wrap text-xs text-muted-foreground">
                    {promo.notes}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function EventLine({ event }: { event: PromoEvent }) {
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
            {event.venue && ` · ${event.venue}`}
            {(event.city || event.state) && (
              <> · {[event.city, event.state].filter(Boolean).join(", ")}</>
            )}
          </div>
        </div>
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}
