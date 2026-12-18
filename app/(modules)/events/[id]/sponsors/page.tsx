import { ToastedForm } from "@/components/forms/toasted-form";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Handshake, Trash2, Wallet } from "lucide-react";

import {
  removeEventSponsor,
  toggleEventSponsorPaid,
} from "@/app/(modules)/sponsors/actions";
import { SponsorDialog } from "../_components/sponsor-dialog";
import { SponsorTargetEditor } from "../_components/sponsor-target-editor";
import { SponsorableItemActionButton } from "../_components/sponsorable-item-delete-button";
import { SponsorableItemDialog } from "../_components/sponsorable-item-dialog";
import { loadEventDetail, loadEventSponsorExtras } from "../_lib/event-detail";
import { eventDoc } from "../_lib/event-exports";
import { DownloadMenu } from "@/components/download-menu";
import { fieldsSection, tableSection, type ExportCell } from "@/lib/export/types";
import { db } from "@/lib/db/client";
import { getSessionUser, requireModuleAccess } from "@/lib/auth/session";
import { canSeeEventMoney } from "@/lib/auth/roles";
import { fmtDateShort } from "@/lib/format-utils";
import { pickSort, type SortOption } from "@/lib/sort";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SortControl } from "@/components/sort-control";
import {
  SPONSORABLE_ITEMS,
  SPONSOR_TIERS,
  fmtMoney,
  isBuiltInSponsorItem,
  num,
  sponsorTierLabel,
  sponsorableItemLabel,
  sponsorshipTotals,
  type EventSponsor,
  type EventSponsorableItem,
  type SponsorItemKey,
} from "@/lib/db/types";

function builtInHint(key: string): string | null {
  return SPONSORABLE_ITEMS.find((i) => i.value === key)?.hint ?? null;
}

// One-time backfill. New events are seeded on creation (Ring, Blue Corner,
// Red Corner). This runs only when the event has zero item rows at all —
// legacy events created before the seed pattern existed. Preserves any keys
// that already carry sponsor assignments so nothing orphans.
async function ensureBootstrap(
  eventId: string,
  overrides: EventSponsorableItem[],
  slots: EventSponsor[],
): Promise<EventSponsorableItem[]> {
  if (overrides.length > 0) return overrides;

  const wanted = new Set<string>(["ring", "blue_corner", "red_corner"]);
  for (const s of slots) wanted.add(s.item_type);

  const rows = Array.from(wanted).map((key, i) => ({
    event_id: eventId,
    key,
    label: isBuiltInSponsorItem(key) ? sponsorableItemLabel(key) : key,
    hint: null,
    sort_order: i,
  }));

  const { data: fresh } = await db()
    .from("event_sponsorable_items")
    .insert(rows)
    .select("*");

  return ((fresh ?? []) as EventSponsorableItem[]).sort(
    (a, b) => a.sort_order - b.sort_order,
  );
}

export default async function EventSponsorsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sort?: string }>;
}) {
  await requireModuleAccess("events");
  const { id } = await params;
  const sp = await searchParams;
  const [detail, extras, session] = await Promise.all([
    loadEventDetail(id),
    loadEventSponsorExtras(id),
    getSessionUser(),
  ]);
  if (!detail || !session || !canSeeEventMoney(detail.event, session)) notFound();

  const { event, sponsorSlots: slotList } = detail;
  const { sponsorTargets: targetList, sponsorRegistry: sponsorList } = extras;
  const overrides = await ensureBootstrap(
    id,
    extras.sponsorableItems,
    slotList,
  );

  const canSeeAmounts =
    (session?.isStaff ?? false) || session?.id === event.created_by;

  const sponsorMap = new Map(sponsorList.map((s) => [s.id, s.name]));
  const totals = sponsorshipTotals(slotList);

  // Sorts the sponsors inside each item; the items keep their own order.
  // Amount and paid date are only offered to people who can see them.
  const sorts: SortOption<EventSponsor>[] = [
    { key: "default", label: "Default order", value: () => 0 },
    { key: "sponsor", label: "Sponsor", value: (s) => sponsorMap.get(s.sponsor_id) },
    {
      key: "tier",
      label: "Tier",
      value: (s) => {
        const i = SPONSOR_TIERS.findIndex((t) => t.value === s.tier);
        return i === -1 ? null : i;
      },
    },
    ...(canSeeAmounts
      ? ([
          { key: "amount", label: "Amount", value: (s) => num(s.contract_value), desc: true },
          { key: "paid", label: "Date paid", value: (s) => s.paid_at, desc: true },
        ] satisfies SortOption<EventSponsor>[])
      : []),
    { key: "added", label: "Date added", value: (s) => s.created_at, desc: true },
  ];
  const sort = pickSort(sp.sort, sorts);

  const byItem = new Map<SponsorItemKey, EventSponsor[]>();
  for (const s of sort.apply(slotList)) {
    const list = byItem.get(s.item_type) ?? [];
    list.push(s);
    byItem.set(s.item_type, list);
  }

  const targetByItem = new Map<SponsorItemKey, number>();
  for (const t of targetList) {
    targetByItem.set(t.item_type, num(t.target_value));
  }

  const sections = overrides.map((o) => ({
    item: o.key,
    label: o.label,
    hint: o.hint ?? builtInHint(o.key),
    override: o,
    slots: byItem.get(o.key) ?? [],
  }));

  const goalTotal = sections.reduce(
    (acc, s) => acc + (targetByItem.get(s.item) ?? 0),
    0,
  );
  const goalRemaining = Math.round((goalTotal - totals.contracted) * 100) / 100;

  // Money columns and totals only go in the download for people who see
  // them on the page.
  type Section = (typeof sections)[number];
  type Assignment = { label: string; s: EventSponsor };
  const itemMoney: { [header: string]: (x: Section) => ExportCell } = canSeeAmounts
    ? {
        "Target": (x) => targetByItem.get(x.item) ?? 0,
        "Contracted": (x) => x.slots.reduce((acc, s) => acc + num(s.contract_value), 0),
      }
    : {};
  const assignmentMoney: { [header: string]: (x: Assignment) => ExportCell } = canSeeAmounts
    ? {
        "Amount": ({ s }) => num(s.contract_value),
        "Paid": ({ s }) => (s.paid_at ? fmtDateShort(s.paid_at.slice(0, 10)) : "Unpaid"),
      }
    : {};
  const sponsorsDoc = eventDoc(event, "Sponsors", [
    ...fieldsSection("Totals", [
      ["Assignments", totals.slotCount],
      ...(canSeeAmounts
        ? ([
            ["Fundraising goal", goalTotal],
            ["Contracted", totals.contracted],
            ...(goalTotal > 0
              ? ([[goalRemaining > 0 ? "To go" : "Over goal", Math.abs(goalRemaining)]] as [
                  string,
                  number,
                ][])
              : []),
            ["Paid", totals.paid],
            ["Outstanding", totals.outstanding],
          ] as [string, number][])
        : []),
    ]),
    tableSection<Section>("Sponsorable items", sections, {
      "Item": (x) => x.label,
      "Custom": (x) => !isBuiltInSponsorItem(x.item),
      "Sponsors": (x) => x.slots.length,
      "Details": (x) => x.hint,
      ...itemMoney,
    }),
    tableSection<Assignment>(
      "Sponsors",
      sections.flatMap((x) => x.slots.map((s) => ({ label: x.label, s }))),
      {
        "Item": (x) => x.label,
        "Tier": ({ s }) => sponsorTierLabel(s.tier),
        "Sponsor": ({ s }) => sponsorMap.get(s.sponsor_id) ?? "Unknown sponsor",
        ...assignmentMoney,
        "Notes": ({ s }) => s.notes,
      },
      "No sponsors assigned yet.",
    ),
  ]);

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <Handshake className="h-4 w-4" />
            Sponsorable items
          </div>
          <div className="flex items-center gap-2">
            <SortControl {...sort.control} />
            <DownloadMenu doc={sponsorsDoc} />
            {canSeeAmounts && <SponsorableItemDialog eventId={event.id} />}
          </div>
        </div>

        <div className="space-y-3">
          {sections.map((section) => {
            const { item, label, hint, slots, override } = section;
            const isCustom = !isBuiltInSponsorItem(item);
            const contracted = slots.reduce(
              (acc, s) => acc + num(s.contract_value),
              0,
            );
            const target = targetByItem.get(item) ?? 0;
            const delta = Math.round((contracted - target) * 100) / 100;
            const editablePayload = { key: item, label, hint };

            return (
              <Card key={item}>
                <CardHeader className="flex-row items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <span>{label}</span>
                      {isCustom && (
                        <Badge variant="outline" className="text-[10px] font-normal">
                          Custom
                        </Badge>
                      )}
                    </CardTitle>
                    <p className="text-xs text-muted-foreground">
                      {slots.length === 0
                        ? "Unassigned"
                        : `${slots.length} sponsor${slots.length === 1 ? "" : "s"}`}
                      {hint && ` · ${hint}`}
                    </p>
                    {canSeeAmounts && (
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                        <SponsorTargetEditor
                          eventId={event.id}
                          itemType={item}
                          currentTarget={target}
                        />
                        {target > 0 && (
                          <span
                            className={`font-mono ${
                              delta >= 0
                                ? "text-emerald-700 dark:text-emerald-300"
                                : "text-amber-700 dark:text-amber-300"
                            }`}
                          >
                            {fmtMoney(contracted)} / {fmtMoney(target)}
                            {delta === 0
                              ? " · on target"
                              : delta > 0
                                ? ` · +${fmtMoney(delta)} over`
                                : ` · ${fmtMoney(-delta)} short`}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {canSeeAmounts && (
                      <>
                        <SponsorableItemDialog
                          eventId={event.id}
                          existing={editablePayload}
                        />
                        <SponsorableItemActionButton
                          eventId={event.id}
                          itemId={override.id}
                          hasAssignments={slots.length > 0}
                        />
                      </>
                    )}
                    <SponsorDialog
                      eventId={event.id}
                      sponsors={sponsorList}
                      itemType={item}
                      itemLabel={label}
                    />
                  </div>
                </CardHeader>
                {slots.length > 0 && (
                  <CardContent className="pt-0">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b text-left text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            <th className="py-2 pr-3 font-medium">Tier</th>
                            <th className="py-2 pr-3 font-medium">Sponsor</th>
                            {canSeeAmounts && (
                              <th className="py-2 pr-3 text-right font-medium">
                                Amount
                              </th>
                            )}
                            {canSeeAmounts && (
                              <th className="py-2 pr-3 font-medium">Paid</th>
                            )}
                            <th className="py-2 pr-3 font-medium">Notes</th>
                            <th className="py-2 pl-3 text-right font-medium">
                              Actions
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                          {slots.map((s) => (
                            <tr key={s.id} className="align-middle">
                              <td className="py-2 pr-3">
                                <Badge variant="outline" className="capitalize">
                                  {sponsorTierLabel(s.tier)}
                                </Badge>
                              </td>
                              <td className="py-2 pr-3">
                                <Link
                                  href={`/sponsors/${s.sponsor_id}`}
                                  className="font-medium hover:underline"
                                >
                                  {sponsorMap.get(s.sponsor_id) ?? "Unknown sponsor"}
                                </Link>
                              </td>
                              {canSeeAmounts && (
                                <td className="py-2 pr-3 text-right font-mono tabular-nums">
                                  {fmtMoney(num(s.contract_value))}
                                </td>
                              )}
                              {canSeeAmounts && (
                                <td className="py-2 pr-3 text-xs text-muted-foreground">
                                  {s.paid_at ? fmtDateShort(s.paid_at.slice(0, 10)) : "Unpaid"}
                                </td>
                              )}
                              <td className="py-2 pr-3 text-xs italic text-muted-foreground/80">
                                {s.notes ? `“${s.notes}”` : "—"}
                              </td>
                              <td className="py-2 pl-3">
                                {canSeeAmounts ? (
                                  <div className="flex items-center justify-end gap-1">
                                    <SponsorDialog
                                      eventId={event.id}
                                      sponsors={sponsorList}
                                      existing={s}
                                    />
                                    <ToastedForm action={toggleEventSponsorPaid}>
                                      <input type="hidden" name="id" value={s.id} />
                                      <input
                                        type="hidden"
                                        name="event_id"
                                        value={event.id}
                                      />
                                      <Button
                                        type="submit"
                                        size="icon-sm"
                                        variant="ghost"
                                        aria-label={
                                          s.paid_at ? "Mark unpaid" : "Mark paid"
                                        }
                                        className="text-muted-foreground hover:text-foreground"
                                      >
                                        <Wallet className="h-3 w-3" />
                                      </Button>
                                    </ToastedForm>
                                    <ToastedForm action={removeEventSponsor} confirm="Remove this sponsor from the event? Its ledger entry is deleted too.">
                                      <input type="hidden" name="id" value={s.id} />
                                      <input
                                        type="hidden"
                                        name="event_id"
                                        value={event.id}
                                      />
                                      <Button
                                        type="submit"
                                        size="icon-sm"
                                        variant="ghost"
                                        aria-label="Remove"
                                        className="text-muted-foreground hover:text-destructive"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </Button>
                                    </ToastedForm>
                                  </div>
                                ) : (
                                  <span className="block text-right text-xs text-muted-foreground">
                                    Terms private
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                )}
              </Card>
            );
          })}
        </div>
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Totals</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <div className="grid grid-cols-2 gap-y-1">
              <span className="text-muted-foreground">Assignments</span>
              <span className="text-right font-mono">{totals.slotCount}</span>
              {canSeeAmounts ? (
                <>
                  <span className="text-muted-foreground">Fundraising goal</span>
                  <span className="text-right font-mono">
                    {fmtMoney(goalTotal)}
                  </span>
                  <span className="text-muted-foreground">Contracted</span>
                  <span className="text-right font-mono">
                    {fmtMoney(totals.contracted)}
                  </span>
                  {goalTotal > 0 && (
                    <>
                      <span className="text-muted-foreground">
                        {goalRemaining > 0 ? "To go" : "Over goal"}
                      </span>
                      <span
                        className={`text-right font-mono ${
                          goalRemaining > 0
                            ? "text-amber-700 dark:text-amber-300"
                            : "text-emerald-700 dark:text-emerald-300"
                        }`}
                      >
                        {fmtMoney(Math.abs(goalRemaining))}
                      </span>
                    </>
                  )}
                  <span className="col-span-2 my-1 border-t border-border/70" />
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
                </>
              ) : (
                <span className="col-span-2 text-xs text-muted-foreground">
                  $ terms visible to this event&apos;s promoter only.
                </span>
              )}
            </div>
            {canSeeAmounts && goalTotal === 0 && (
              <p className="mt-2 text-[11px] text-muted-foreground">
                Set a target on each item to track fundraising progress.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Registry</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {sponsorList.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No sponsors in the registry yet.{" "}
                <Link
                  href="/sponsors/new"
                  className="underline hover:text-foreground"
                >
                  Add one
                </Link>
                .
              </p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Sponsors available to assign.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {sponsorList.slice(0, 12).map((sp) => (
                    <Link
                      key={sp.id}
                      href={`/sponsors/${sp.id}`}
                      className="rounded-md border border-border bg-background px-2 py-0.5 text-xs text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                    >
                      {sp.name}
                    </Link>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
