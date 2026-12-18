import { ToastedForm } from "@/components/forms/toasted-form";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink, Handshake, Lock } from "lucide-react";

import { updateSponsor } from "../actions";
import { db } from "@/lib/db/client";
import { fmtDateShort as fmtEventDate } from "@/lib/format-utils";
import { getSessionUser, requireModuleAccess } from "@/lib/auth/session";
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
import { FormField } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { MediaField } from "@/components/forms/media-field";
import { SortControl } from "@/components/sort-control";
import { pickSort, type SortOption } from "@/lib/sort";
import { Textarea } from "@/components/ui/textarea";
import {
  SPONSOR_TIERS,
  compareSponsorTier,
  fmtMoney,
  num,
  sponsorTierLabel,
  sponsorableItemLabel,
  type EventRow,
  type EventSponsor,
  type Sponsor,
} from "@/lib/db/types";

type SlotRow = Pick<
  EventSponsor,
  "id" | "event_id" | "item_type" | "slot_label" | "tier" | "contract_value" | "paid_at"
>;

function SponsorDetailRow({
  label,
  value,
}: {
  label: string;
  value: string | null;
}) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-0.5">{value ?? <em className="text-muted-foreground">—</em>}</div>
    </div>
  );
}

export default async function SponsorDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sort?: string }>;
}) {
  await requireModuleAccess("sponsors");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = db();

  const [session, { data: sponsor }, { data: slots }] = await Promise.all([
    getSessionUser(),
    supabase
      .from("sponsors")
      .select("*")
      .eq("id", id)
      .maybeSingle<Sponsor>(),
    supabase
      .from("event_sponsors")
      .select("id, event_id, item_type, slot_label, tier, contract_value, paid_at")
      .eq("sponsor_id", id),
  ]);
  if (!sponsor) notFound();

  const slotList = (slots ?? []) as SlotRow[];

  const eventIds = Array.from(new Set(slotList.map((s) => s.event_id)));
  const eventMap = new Map<
    string,
    Pick<EventRow, "id" | "name" | "event_date" | "created_by">
  >();
  if (eventIds.length) {
    const { data: events } = await supabase
      .from("events")
      .select("id, name, event_date, created_by")
      .in("id", eventIds);
    for (const e of (events ?? []) as Pick<
      EventRow,
      "id" | "name" | "event_date" | "created_by"
    >[]) {
      eventMap.set(e.id, e);
    }
  }

  // Privacy: $ terms visible per-event only to the promoter that created that
  // event (or staff). Aggregated totals sum only rows the viewer can see.
  const isStaff = session?.isStaff ?? false;
  const viewerId = session?.id ?? null;
  const canSeeSlot = (slot: SlotRow): boolean => {
    if (isStaff) return true;
    if (!viewerId) return false;
    return eventMap.get(slot.event_id)?.created_by === viewerId;
  };

  let visibleContracted = 0;
  let visiblePaid = 0;
  let visibleSlotCount = 0;
  for (const s of slotList) {
    if (!canSeeSlot(s)) continue;
    const v = num(s.contract_value);
    visibleContracted += v;
    if (s.paid_at) visiblePaid += v;
    visibleSlotCount++;
  }
  const totals = {
    contracted: Math.round(visibleContracted * 100) / 100,
    paid: Math.round(visiblePaid * 100) / 100,
    outstanding:
      Math.round((visibleContracted - visiblePaid) * 100) / 100,
    slotCount: visibleSlotCount,
  };

  const sortedSlots = [...slotList].sort((a, b) => {
    const ea = eventMap.get(a.event_id);
    const eb = eventMap.get(b.event_id);
    if (ea && eb) return eb.event_date.localeCompare(ea.event_date);
    return compareSponsorTier(a.tier, b.tier);
  });

  const slotSorts: SortOption<SlotRow>[] = [
    { key: "default", label: "Default order", value: () => 0 },
    { key: "date", label: "Event date", value: (s) => eventMap.get(s.event_id)?.event_date, desc: true },
    { key: "event", label: "Event", value: (s) => eventMap.get(s.event_id)?.name },
    { key: "tier", label: "Tier", value: (s) => SPONSOR_TIERS.findIndex((t) => t.value === s.tier) },
    // Money the viewer can't see must not show through the order either, so
    // private rows count as blank and go last.
    {
      key: "amount",
      label: "Amount",
      value: (s) => (canSeeSlot(s) ? num(s.contract_value) : null),
      desc: true,
    },
    {
      key: "paid",
      label: "Payment status",
      value: (s) => (canSeeSlot(s) ? (s.paid_at ? "Paid" : "Due") : null),
    },
  ];
  const slotSort = pickSort(sp.sort, slotSorts);
  const slotRows = slotSort.apply(sortedSlots);

  // Deal amounts and payment status only for rows the viewer may see; the
  // rest say "Private", as on screen. Totals are the already-filtered ones.
  const exportDoc: ExportDoc = {
    title: `Sponsor report — ${sponsor.name}`,
    filename: `sponsor-report-${fileSlug(sponsor.name)}`,
    sections: [
      ...fieldsSection("Details", [
        ["Sponsor name", sponsor.name],
        ["Website", sponsor.website],
        ["Contact name", sponsor.contact_name],
        ["Contact email", sponsor.contact_email],
        ["Contact phone", sponsor.contact_phone],
      ]),
      ...textSection("Notes", sponsor.notes),
      ...fieldsSection("Totals", [
        ["Events sponsored", eventIds.length],
        ["Assignments", slotList.length],
        ["Contracted", fmtMoney(totals.contracted)],
        ["Paid", fmtMoney(totals.paid)],
        ["Outstanding", fmtMoney(totals.outstanding)],
        [
          "Amounts cover",
          isStaff
            ? "All events (staff)"
            : `${totals.slotCount} of ${slotList.length} assignments on events you promote`,
        ],
      ]),
      tableSection(
        "Event history",
        slotRows,
        {
          "Event": (s) => eventMap.get(s.event_id)?.name ?? "Deleted event",
          "Event date": (s) => {
            const evt = eventMap.get(s.event_id);
            return evt ? fmtEventDate(evt.event_date) : "";
          },
          "Tier": (s) => sponsorTierLabel(s.tier),
          "Item": (s) =>
            s.item_type === "custom" && s.slot_label
              ? s.slot_label
              : sponsorableItemLabel(s.item_type),
          "Contract value ($)": (s) => (canSeeSlot(s) ? num(s.contract_value) : null),
          "Payment status": (s) => (canSeeSlot(s) ? (s.paid_at ? "Paid" : "Due") : "Private"),
        },
        "Not attached to any events yet.",
      ),
    ],
  };

  return (
    <>
      <Link
        href="/sponsors"
        className="mb-4 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3 w-3" />
        All sponsors
      </Link>

      <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <Handshake className="h-3.5 w-3.5" />
            Sponsor
          </p>
          <h1 className="mt-1 font-heading text-3xl font-semibold tracking-tight">
            {sponsor.name}
          </h1>
          {sponsor.website && (
            <a
              href={sponsor.website}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="h-3 w-3" />
              {sponsor.website}
            </a>
          )}
        </div>
        <DownloadMenu doc={exportDoc} />
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          {isStaff ? (
            <ToastedForm action={updateSponsor} className="space-y-6">
              <input type="hidden" name="id" value={sponsor.id} />
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Details</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-4 md:grid-cols-2">
                  <FormField label="Sponsor name" htmlFor="name" required>
                    <Input id="name" name="name" required defaultValue={sponsor.name} />
                  </FormField>
                  <FormField label="Website" htmlFor="website">
                    <Input id="website" name="website" type="url" defaultValue={sponsor.website ?? ""} />
                  </FormField>
                  <FormField label="Logo" htmlFor="logo_url" className="md:col-span-2">
                    <MediaField
                      id="logo_url"
                      name="logo_url"
                      kind="sponsor-logo"
                      defaultValue={sponsor.logo_url}
                    />
                  </FormField>
                  <FormField label="Contact name" htmlFor="contact_name">
                    <Input id="contact_name" name="contact_name" defaultValue={sponsor.contact_name ?? ""} />
                  </FormField>
                  <FormField label="Contact email" htmlFor="contact_email">
                    <Input id="contact_email" name="contact_email" type="email" defaultValue={sponsor.contact_email ?? ""} />
                  </FormField>
                  <FormField label="Contact phone" htmlFor="contact_phone">
                    <Input id="contact_phone" name="contact_phone" type="tel" defaultValue={sponsor.contact_phone ?? ""} />
                  </FormField>
                  <FormField label="Notes" htmlFor="notes" className="md:col-span-2">
                    <Textarea id="notes" name="notes" rows={3} defaultValue={sponsor.notes ?? ""} />
                  </FormField>
                </CardContent>
              </Card>
              <div>
                <Button type="submit">Save changes</Button>
              </div>
            </ToastedForm>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Details</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 text-sm md:grid-cols-2">
                <SponsorDetailRow label="Website" value={sponsor.website} />
                <SponsorDetailRow label="Contact name" value={sponsor.contact_name} />
                <SponsorDetailRow label="Contact email" value={sponsor.contact_email} />
                <SponsorDetailRow label="Contact phone" value={sponsor.contact_phone} />
                {sponsor.notes && (
                  <div className="md:col-span-2">
                    <div className="text-xs uppercase tracking-wide text-muted-foreground">Notes</div>
                    <p className="mt-1 whitespace-pre-wrap">{sponsor.notes}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Event history</CardTitle>
              {sortedSlots.length > 1 && (
                <CardAction>
                  <SortControl {...slotSort.control} />
                </CardAction>
              )}
            </CardHeader>
            <CardContent>
              {sortedSlots.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Not attached to any events yet. Add from{" "}
                  <span className="font-mono text-xs">Event → Sponsors</span>.
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {slotRows.map((s) => {
                    const evt = eventMap.get(s.event_id);
                    const visible = canSeeSlot(s);
                    const itemLabel =
                      s.item_type === "custom" && s.slot_label
                        ? s.slot_label
                        : sponsorableItemLabel(s.item_type);
                    return (
                      <li
                        key={s.id}
                        className="flex items-center gap-3 py-2 text-sm"
                      >
                        <Badge variant="outline">{sponsorTierLabel(s.tier)}</Badge>
                        <div className="min-w-0 flex-1">
                          {evt ? (
                            <Link
                              href={`/events/${evt.id}/sponsors`}
                              className="font-medium hover:underline"
                            >
                              {evt.name}
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">Deleted event</span>
                          )}
                          {evt && (
                            <span className="ml-2 text-xs text-muted-foreground">
                              {fmtEventDate(evt.event_date)}
                            </span>
                          )}
                          <div className="text-xs text-muted-foreground">
                            {itemLabel}
                          </div>
                        </div>
                        {visible ? (
                          <>
                            <span className="font-mono text-xs">
                              {fmtMoney(num(s.contract_value))}
                            </span>
                            {s.paid_at ? (
                              <Badge className="text-[10px]">Paid</Badge>
                            ) : (
                              <Badge variant="secondary" className="text-[10px]">
                                Due
                              </Badge>
                            )}
                          </>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <Lock className="h-3 w-3" />
                            Private
                          </span>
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
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Totals</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <div className="grid grid-cols-2 gap-y-1">
                <span className="text-muted-foreground">Events sponsored</span>
                <span className="text-right font-mono">{eventIds.length}</span>
                <span className="text-muted-foreground">Assignments</span>
                <span className="text-right font-mono">{slotList.length}</span>
                <span className="col-span-2 my-1 border-t border-border/70" />
                <span className="text-muted-foreground">Contracted</span>
                <span className="text-right font-mono">
                  {fmtMoney(totals.contracted)}
                </span>
                <span className="text-muted-foreground">Paid</span>
                <span className="text-right font-mono text-emerald-700 dark:text-emerald-300">
                  {fmtMoney(totals.paid)}
                </span>
                <span className="text-muted-foreground">Outstanding</span>
                <span
                  className={`text-right font-mono ${
                    totals.outstanding > 0 ? "text-amber-700 dark:text-amber-300" : ""
                  }`}
                >
                  {fmtMoney(totals.outstanding)}
                </span>
              </div>
              <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
                <Lock className="h-3 w-3" />
                {isStaff
                  ? "You see all events (staff)."
                  : `From ${totals.slotCount} of ${slotList.length} assignments on events you promote.`}
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
