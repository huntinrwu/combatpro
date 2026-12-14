import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { cache } from "react";
import { headers } from "next/headers";
import QRCode from "qrcode";
import {
  CalendarDays,
  Clock,
  ExternalLink,
  Handshake,
  MapPin,
  ShieldCheck,
} from "lucide-react";

import { AddToCalendar } from "./_components/add-to-calendar";
import { ShareButton } from "./_components/share-button";
import { PosterLightbox } from "./_components/poster-lightbox";
import { RealtimeRefresher } from "./_components/realtime-refresher";
import { db } from "@/lib/db/client";
import { fmtDateLong } from "@/lib/format-utils";
import { fmtClock, parsePublicInfo } from "@/lib/public-info";
import { googleCalendarUrl } from "@/lib/event-calendar";
import { Badge } from "@/components/ui/badge";
import { RichText } from "@/components/rich-text";
import {
  SPONSOR_TIERS,
  sponsorTierLabel,
  type Bout,
  type Corner,
  type EventRow,
  type EventSponsor,
  type Fighter,
  type SanctioningBody,
  type Sponsor,
  type SponsorTier,
} from "@/lib/db/types";
import { Logo } from "@/components/logo";
import { streamPageUrl } from "@/lib/stream";

// cache()d so generateMetadata and the page share one query per request.
const loadEvent = cache(async (slug: string) => {
  const supabase = db();
  const { data: event } = await supabase
    .from("events")
    .select(
      "id, name, event_date, venue, city, state, status, primary_sport, promoter, sanctioning_body_id, current_bout_id",
    )
    .eq("slug", slug)
    .in("status", ["scheduled", "complete"])
    .maybeSingle<
      Pick<
        EventRow,
        | "id"
        | "name"
        | "event_date"
        | "venue"
        | "city"
        | "state"
        | "status"
        | "primary_sport"
        | "promoter"
        | "sanctioning_body_id"
        | "current_bout_id"
      >
    >();
  return event;
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const event = await loadEvent(slug);
  if (!event) {
    return { title: "Event not found — CombatPro" };
  }
  const where = [event.venue, event.city, event.state]
    .filter(Boolean)
    .join(", ");
  const description = `${new Date(`${event.event_date}T00:00:00`).toLocaleDateString(
    "en-US",
    { month: "long", day: "numeric", year: "numeric" },
  )}${where ? ` · ${where}` : ""}`;

  // What shows when the link is shared: social apps and messaging apps build
  // their preview card from these, with the event poster as the picture.
  const [h, { data: poster }] = await Promise.all([
    headers(),
    db()
      .from("event_files")
      .select("id")
      .eq("event_id", event.id)
      .eq("category", "poster")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>(),
  ]);
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const origin = host ? `${h.get("x-forwarded-proto") ?? "https"}://${host}` : null;
  const pageUrl = origin ? `${origin}/e/${slug}` : undefined;
  const image = origin && poster ? `${origin}/e/${slug}/poster/${poster.id}` : undefined;

  return {
    title: `${event.name} — CombatPro`,
    description,
    openGraph: {
      type: "website",
      title: event.name,
      description,
      url: pageUrl,
      siteName: "CombatPro",
      images: image ? [{ url: image, alt: `${event.name} poster` }] : undefined,
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title: event.name,
      description,
      images: image ? [image] : undefined,
    },
  };
}

type BoutWithFighters = Pick<
  Bout,
  | "id"
  | "bout_order"
  | "scheduled_start_time"
  | "sport"
  | "weight_class"
  | "rounds"
  | "round_length_minutes"
  | "bout_class"
  | "result"
  | "method"
  | "round_finished"
  | "time_finished"
> & {
  red: Pick<Fighter, "full_name"> | null;
  blue: Pick<Fighter, "full_name"> | null;
};

export default async function PublicEventPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = db();

  const event = await loadEvent(slug);
  if (!event) notFound();

  // Fighter and sponsor names are embedded so the whole page is one round trip
  // after the event lookup.
  const [{ data: rawBouts }, sbRes, { data: sponsorSlots }, { data: rawPosters }, regRes, infoRes, liveStreamRes] = await Promise.all([
    supabase
      .from("bouts")
      .select(
        "id, bout_order, scheduled_start_time, sport, weight_class, rounds, round_length_minutes, bout_class, result, method, round_finished, time_finished, red:fighters!red_corner_fighter_id(full_name), blue:fighters!blue_corner_fighter_id(full_name)",
      )
      .eq("event_id", event.id)
      .order("bout_order", { ascending: true, nullsFirst: false }),
    event.sanctioning_body_id
      ? supabase
          .from("sanctioning_bodies")
          .select("name, abbreviation, website")
          .eq("id", event.sanctioning_body_id)
          .maybeSingle<Pick<SanctioningBody, "name" | "abbreviation" | "website">>()
      : Promise.resolve({ data: null }),
    supabase
      .from("event_sponsors")
      .select("tier, sponsor:sponsors(name)")
      .eq("event_id", event.id),
    // Newest first: the latest upload is the main poster.
    supabase
      .from("event_files")
      .select("id, filename")
      .eq("event_id", event.id)
      .eq("category", "poster")
      .order("created_at", { ascending: false }),
    // Kept out of the main event query so a missing column can't take the
    // whole public page down.
    supabase
      .from("events")
      .select("registration_open, public_roster, public_bouts")
      .eq("id", event.id)
      .maybeSingle<{ registration_open: boolean; public_roster: boolean; public_bouts: boolean }>(),
    // What the promoter wrote for this page. Its own query for the same reason.
    supabase.from("events").select("public_info").eq("id", event.id).maybeSingle<{
      public_info: unknown;
    }>(),
    // Is this event streaming right now?
    supabase
      .from("streams")
      .select("id")
      .eq("event_id", event.id)
      .eq("is_live", true)
      .maybeSingle<{ id: string }>(),
  ]);
  // While the event is streaming, the page links to its stream page.
  const streamUrl = liveStreamRes.data ? streamPageUrl({ id: event.id, slug }) : null;
  const streamQr = streamUrl
    ? await QRCode.toString(streamUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M" }).catch(
        () => null,
      )
    : null;
  const registrationOpen =
    event.status === "scheduled" && regRes.data?.registration_open === true;
  // What the promoter lets the public see. If the setting can't be read,
  // stay on the private side.
  const showBouts = regRes.data?.public_bouts === true;
  const showLineup = showBouts || regRes.data?.public_roster === true;
  const info = parsePublicInfo(infoRes.data?.public_info);
  const doors = fmtClock(info.doors);
  const start = fmtClock(info.start);
  // A full address (it has a ZIP code, or already names the city or state) is
  // shown as typed; a bare street address gets the event's city and state.
  const addressIsFull =
    !!info.address &&
    (/\b\d{5}\b/.test(info.address) ||
      [event.city, event.state].some(
        (part) => part && info.address!.toLowerCase().includes(part.toLowerCase()),
      ));
  const place = addressIsFull
    ? info.address
    : [info.address, event.city, event.state].filter(Boolean).join(", ");
  // A search link, so it opens whichever maps app the visitor uses.
  const mapUrl = info.address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        [event.venue, info.address, event.city, event.state].filter(Boolean).join(", "),
      )}`
    : null;
  const hasDetails = Boolean(
    doors || start || info.address || info.admission || info.ticketUrl || info.about,
  );
  const posters = ((rawPosters ?? []) as { id: string; filename: string }[]).map((p) => ({
    ...p,
    src: `/e/${slug}/poster/${p.id}`,
  }));

  const enriched = showBouts ? ((rawBouts ?? []) as unknown as BoutWithFighters[]) : [];

  const slotList = (sponsorSlots ?? []) as unknown as {
    tier: EventSponsor["tier"];
    sponsor: Pick<Sponsor, "name"> | null;
  }[];

  const sponsorsByTier = new Map<SponsorTier, string[]>();
  for (const s of slotList) {
    const list = sponsorsByTier.get(s.tier) ?? [];
    const name = s.sponsor?.name;
    if (name) list.push(name);
    sponsorsByTier.set(s.tier, list);
  }
  const orderedTiers = SPONSOR_TIERS
    .map((t) => t.value)
    .filter((t) => (sponsorsByTier.get(t) ?? []).length > 0);
  const topBillingSponsors: string[] = (() => {
    for (const tier of ["title", "presenting"] as SponsorTier[]) {
      const names = sponsorsByTier.get(tier) ?? [];
      if (names.length > 0) return names;
    }
    return [];
  })();

  const sb = sbRes.data;

  const declared = enriched.filter((b) => b.result).length;

  // QR code for the fighters-and-matchups page, built from the address this
  // page was reached on so it works on any domain.
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const lineupPath = `/e/${slug}/lineup`;
  // A ready-made Google Calendar entry; the calendar file is its own route.
  const googleUrl = googleCalendarUrl({
    id: event.id,
    name: event.name,
    date: event.event_date,
    venue: event.venue,
    city: event.city,
    state: event.state,
    info,
    url: host ? `${h.get("x-forwarded-proto") ?? "https"}://${host}/e/${slug}` : `/e/${slug}`,
  });
  const lineupQr = host
    ? await QRCode.toString(
        `${h.get("x-forwarded-proto") ?? "https"}://${host}${lineupPath}`,
        { type: "svg", margin: 1, errorCorrectionLevel: "M" },
      ).catch(() => null)
    : null;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border/60 bg-neutral-950 text-white">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2.5 font-heading text-sm tracking-wide">
            <Logo size={24} />
            <span>CombatPro</span>
          </Link>
          <div className="flex items-center gap-3 text-white/50">
            <RealtimeRefresher eventId={event.id} slug={slug} streaming={streamUrl !== null} />
            <span className="hidden text-[10px] uppercase tracking-widest sm:inline">
              Public event page
            </span>
          </div>
        </div>
      </header>

      <section className="relative border-b border-border/60 bg-neutral-950 text-white">
        <div
          className="pointer-events-none absolute inset-0 opacity-40"
          style={{
            background:
              "radial-gradient(ellipse at 20% 30%, rgba(220,38,38,0.35), transparent 50%), radial-gradient(ellipse at 80% 70%, rgba(30,64,175,0.4), transparent 55%)",
          }}
        />
        <div className="relative mx-auto flex w-full max-w-5xl flex-col gap-8 px-6 py-8 md:flex-row md:items-center md:py-12">
          <div className="min-w-0 flex-1">
          {topBillingSponsors.length > 0 && (
            <p className="mb-3 text-xs uppercase tracking-[0.35em] text-white/70">
              Presented by {topBillingSponsors.join(" · ")}
            </p>
          )}
          <h1 className="font-heading text-4xl font-semibold tracking-tight sm:text-6xl">
            {event.name}
          </h1>
          <div className="mt-4 flex flex-wrap items-center gap-4 text-sm text-white/80">
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="h-4 w-4" />
              {fmtDateLong(event.event_date)}
            </span>
            {(event.venue || event.city || event.state) && (
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-4 w-4" />
                {[event.venue, event.city, event.state].filter(Boolean).join(", ")}
              </span>
            )}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-white/25 bg-white/5 px-2.5 py-1 text-xs capitalize">
              {event.primary_sport}
            </span>
            {streamUrl ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-red-400/50 bg-red-500/15 px-2.5 py-1 text-xs uppercase tracking-wider text-red-100">
                Live now
              </span>
            ) : event.status === "complete" ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 text-xs uppercase tracking-wider text-emerald-200">
                Results in
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-white/25 bg-white/5 px-2.5 py-1 text-xs uppercase tracking-wider">
                Upcoming
              </span>
            )}
            {sb && (
              <span className="inline-flex items-center gap-1 rounded-full border border-white/25 bg-white/5 px-2.5 py-1 text-xs">
                <ShieldCheck className="h-3 w-3" />
                {sb.abbreviation}
              </span>
            )}
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            {streamUrl && (
              <a
                href={streamUrl}
                target="_blank"
                rel="noopener"
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-red-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-red-500"
              >
                <span className="relative inline-flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-70" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
                </span>
                Watch live
              </a>
            )}
            {registrationOpen && (
              <Link
                href={`/e/${slug}/register`}
                className="inline-flex h-10 items-center rounded-lg bg-white px-5 text-sm font-semibold text-neutral-950 transition-colors hover:bg-white/90"
              >
                Register for event
              </Link>
            )}
            <ShareButton
              path={`/e/${slug}`}
              title={event.name}
              text={[fmtDateLong(event.event_date), event.venue, event.city, event.state]
                .filter(Boolean)
                .join(", ")}
              variant="dark"
            />
          </div>
          </div>
          {posters.length > 0 && (
            <div className="w-full shrink-0 md:w-72">
              <PosterLightbox
                src={posters[0].src}
                alt={`${event.name} poster`}
                className="w-full"
                imgClassName="w-full rounded-lg border border-white/15 shadow-2xl"
              />
              {posters.length > 1 && (
                <div className="mt-3 flex gap-2">
                  {posters.slice(1, 5).map((p) => (
                    <PosterLightbox
                      key={p.id}
                      src={p.src}
                      alt={`${event.name} poster`}
                      className="w-1/4"
                      imgClassName="aspect-[3/4] w-full rounded border border-white/15 object-cover"
                      lazy
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8 md:py-10 [&>*:last-child]:mb-0">
        {streamUrl && (
          <section className="mb-10">
            <div className="flex flex-col items-center gap-5 rounded-lg border border-red-500/40 bg-red-500/5 p-5 sm:flex-row">
              {streamQr && (
                <a href={streamUrl} target="_blank" rel="noopener" aria-label="Watch the live stream" className="shrink-0">
                  {/* SVG produced by the qrcode library from our own URL. */}
                  <div
                    className="h-36 w-36 rounded-md bg-white p-1"
                    dangerouslySetInnerHTML={{ __html: streamQr }}
                  />
                </a>
              )}
              <div className="text-center sm:text-left">
                <h2 className="font-heading text-lg font-semibold tracking-tight">
                  This event is live
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Scan the code or tap the link to watch the stream, with the fight card and
                  chat alongside.
                </p>
                <a
                  href={streamUrl}
                  target="_blank"
                  rel="noopener"
                  className="mt-3 inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4"
                >
                  Watch live
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </section>
        )}
        {(info.description || hasDetails) && (
          // Laptop: the write-up on the left, the practical details beside it.
          // Phone: details first, since they are short and what people look for.
          <div
            className={`mb-10 grid gap-8 ${
              info.description && hasDetails ? "lg:grid-cols-3" : ""
            }`}
          >
            {info.description && (
              <section className={hasDetails ? "order-2 lg:order-1 lg:col-span-2" : ""}>
                <h2 className="mb-3 font-heading text-lg font-semibold tracking-tight">
                  About this event
                </h2>
                <RichText text={info.description} skipHeading="About this event" />
              </section>
            )}

            {hasDetails && (
              <section className={info.description ? "order-1 lg:order-2" : ""}>
                <h2 className="mb-3 font-heading text-lg font-semibold tracking-tight">
                  Event details
                </h2>
                <div className="rounded-lg border border-border/60 bg-muted/20 p-5">
                  <dl
                    className={`grid gap-5 text-sm ${
                      // Beside the write-up the details stack; alone they sit in a row.
                      info.description ? "" : "sm:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]"
                    }`}
                  >
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                        When
                      </dt>
                      <dd className="mt-1 space-y-0.5">
                        <div>{fmtDateLong(event.event_date)}</div>
                        {doors && <div>Doors open {doors}</div>}
                        {start && <div>Fights start {start}</div>}
                        {event.status === "scheduled" && (
                          <AddToCalendar googleUrl={googleUrl} icsUrl={`/e/${slug}/calendar`} />
                        )}
                      </dd>
                    </div>
                    {(info.address || event.venue) && (
                      <div>
                        <dt className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                          Where
                        </dt>
                        <dd className="mt-1 space-y-0.5">
                          {event.venue && <div>{event.venue}</div>}
                          {place && <div>{place}</div>}
                          {mapUrl && (
                            <a
                              href={mapUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 py-1 text-xs text-muted-foreground underline hover:text-foreground"
                            >
                              <MapPin className="h-3 w-3" />
                              Open in Maps
                            </a>
                          )}
                        </dd>
                      </div>
                    )}
                    {(info.admission || info.ticketUrl) && (
                      <div>
                        <dt className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                          Admission
                        </dt>
                        <dd className="mt-1 space-y-2">
                          {info.admission && <div>{info.admission}</div>}
                          {info.ticketUrl && (
                            <a
                              href={info.ticketUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-4 text-sm font-medium hover:bg-muted"
                            >
                              Get tickets
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </dd>
                      </div>
                    )}
                  </dl>
                  {info.about && (
                    <div className="mt-5 border-t border-border/60 pt-4">
                      <div className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                        Notes
                      </div>
                      <RichText text={info.about} className="mt-1" />
                    </div>
                  )}
                </div>
              </section>
            )}
          </div>
        )}
        {showBouts && (
        <section className="mb-10">
          <div className="mb-4 flex items-baseline justify-between gap-3">
            <h2 className="font-heading text-lg font-semibold tracking-tight">
              Fight card
            </h2>
            <span className="text-xs text-muted-foreground">
              {enriched.length} bouts
              {declared > 0 && ` · ${declared} result${declared === 1 ? "" : "s"} in`}
            </span>
          </div>
          {enriched.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              Card TBD — bouts will appear here as they&apos;re announced.
            </div>
          ) : (
            <ol className="space-y-3">
              {enriched.map((b, idx) => (
                <li key={b.id}>
                  <BoutCard bout={b} idx={idx} isLive={event.current_bout_id === b.id} />
                </li>
              ))}
            </ol>
          )}
        </section>
        )}

        {orderedTiers.length > 0 && (
          <section className="mb-10">
            <div className="mb-4 flex items-baseline gap-3">
              <h2 className="font-heading text-lg font-semibold tracking-tight">
                Presented by
              </h2>
              <Handshake className="h-4 w-4 text-muted-foreground" />
            </div>
            <div className="space-y-3 rounded-lg border border-border/60 bg-muted/20 p-5">
              {orderedTiers.map((tier) => {
                const names = sponsorsByTier.get(tier) ?? [];
                return (
                  <div key={tier} className="flex items-baseline gap-4">
                    <span className="w-24 shrink-0 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                      {sponsorTierLabel(tier)}
                    </span>
                    <span className="text-sm">{names.join(" · ")}</span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {(sb || event.promoter) && (
          <section className="mb-10">
            <h2 className="mb-4 font-heading text-lg font-semibold tracking-tight">
              Sanctioning
            </h2>
            <div className="grid gap-4 rounded-lg border border-border/60 bg-muted/20 p-5 sm:grid-cols-2 text-sm">
              {sb && (
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                    Sanctioning body
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    {sb.abbreviation} — {sb.name}
                    {sb.website && (
                      <a
                        href={sb.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-muted-foreground hover:text-foreground"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              )}
              {event.promoter && (
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                    Promoter
                  </div>
                  <div className="mt-1">{event.promoter}</div>
                </div>
              )}
            </div>
          </section>
        )}
        {showLineup && (
        <section className="mb-2">
          <div className="flex flex-col items-center gap-5 rounded-lg border border-border/60 bg-muted/20 p-5 sm:flex-row">
            {lineupQr && (
              <Link href={lineupPath} aria-label="Fighters and tentative matchups" className="shrink-0">
                {/* SVG produced by the qrcode library from our own URL. */}
                <div
                  className="h-36 w-36 rounded-md bg-white p-1"
                  dangerouslySetInnerHTML={{ __html: lineupQr }}
                />
              </Link>
            )}
            <div className="text-center sm:text-left">
              <h2 className="font-heading text-lg font-semibold tracking-tight">
                {showBouts ? "Fighters & tentative matchups" : "Registered fighters"}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {showBouts
                  ? "Scan the code or tap the link to see who is registered and the current brackets, updated live."
                  : "Scan the code or tap the link to see who is registered, updated live."}
              </p>
              <Link
                href={lineupPath}
                className="mt-3 inline-flex h-9 items-center rounded-lg border border-border bg-background px-4 text-sm font-medium hover:bg-muted"
              >
                {showBouts ? "View fighters and matchups" : "View fighters"}
              </Link>
              {showBouts && (
                <p className="mt-3 text-xs text-muted-foreground">
                  Brackets are temporary and are not guaranteed on the day of the event.
                </p>
              )}
            </div>
          </div>
        </section>
        )}
      </main>

      <footer className="border-t border-border/60 bg-muted/20">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-6 py-4 text-xs text-muted-foreground">
          <span>Powered by CombatPro</span>
          <span>Event ID · {event.id.slice(0, 8)}</span>
        </div>
      </footer>
    </div>
  );
}

function BoutCard({
  bout,
  idx,
  isLive,
}: {
  bout: BoutWithFighters;
  idx: number;
  isLive: boolean;
}) {
  const winner: Corner | null =
    bout.result === "red" ? "red" : bout.result === "blue" ? "blue" : null;
  return (
    <div className="rounded-lg border border-border/70 bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-2 font-mono">
          Bout {bout.bout_order ?? idx + 1}
          {bout.scheduled_start_time && (
            <span className="flex items-center gap-1 font-sans">
              <Clock className="h-3 w-3" />
              {bout.scheduled_start_time}
            </span>
          )}
          {isLive && (
            <span className="inline-flex items-center gap-1 rounded-full border border-red-500/60 bg-red-500/10 px-1.5 py-0.5 font-sans text-[10px] font-semibold uppercase tracking-wider text-red-700 dark:text-red-300">
              <span className="relative inline-flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-70" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-red-600" />
              </span>
              Live
            </span>
          )}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="capitalize">
            {bout.sport}
          </Badge>
          {bout.weight_class && <Badge variant="secondary">{bout.weight_class}</Badge>}
          {bout.rounds && (
            <Badge variant="outline">
              {bout.rounds} × {bout.round_length_minutes ?? 3}m
            </Badge>
          )}
          {bout.bout_class === "amateur" && (
            <Badge variant="outline" className="text-[10px]">
              Amateur
            </Badge>
          )}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-sm">
        <PublicCorner
          corner="red"
          name={bout.red?.full_name ?? "TBD"}
          winner={winner === "red"}
        />
        <span className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
          vs
        </span>
        <PublicCorner
          corner="blue"
          name={bout.blue?.full_name ?? "TBD"}
          winner={winner === "blue"}
          align="right"
        />
      </div>
      {bout.result && (
        <p className="mt-3 border-t border-border/50 pt-2 text-xs text-muted-foreground">
          {bout.result === "red" && (
            <>
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                {bout.red?.full_name ?? "Red"}
              </span>{" "}
              def. {bout.blue?.full_name ?? "Blue"}
            </>
          )}
          {bout.result === "blue" && (
            <>
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                {bout.blue?.full_name ?? "Blue"}
              </span>{" "}
              def. {bout.red?.full_name ?? "Red"}
            </>
          )}
          {bout.result === "draw" && "Draw"}
          {bout.result === "no_contest" && "No contest"}
          {bout.result === "exhibition" && "Exhibition, no winner"}
          {bout.method && ` · via ${bout.method.replace(/_/g, " ")}`}
          {bout.round_finished && ` · R${bout.round_finished}`}
          {bout.time_finished && ` (${bout.time_finished})`}
        </p>
      )}
    </div>
  );
}

function PublicCorner({
  corner,
  name,
  winner,
  align = "left",
}: {
  corner: Corner;
  name: string;
  winner: boolean;
  align?: "left" | "right";
}) {
  const dot = corner === "red" ? "bg-red-500" : "bg-blue-500";
  return (
    <div
      className={`flex items-center gap-2 ${
        align === "right" ? "flex-row-reverse text-right" : ""
      }`}
    >
      <span className={`h-2.5 w-2.5 rounded-full ${dot}`} />
      <span
        className={`font-medium ${
          winner ? "text-emerald-700 dark:text-emerald-400" : ""
        }`}
      >
        {name}
        {winner && <span className="ml-1 text-xs">✓</span>}
      </span>
    </div>
  );
}
