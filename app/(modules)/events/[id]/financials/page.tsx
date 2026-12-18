import { BadgeCheck, DollarSign, Download, LineChart } from "lucide-react";

import { notFound } from "next/navigation";

import { FinancialsCard } from "../_components/financials-card";
import { FinancialsExportButton } from "../_components/financials-export-button";
import { loadEventDetail } from "../_lib/event-detail";
import { eventDoc } from "../_lib/event-exports";
import { DownloadMenu } from "@/components/download-menu";
import { fieldsSection, tableSection } from "@/lib/export/types";
import { fmtDateShort } from "@/lib/format-utils";
import { db } from "@/lib/db/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SortControl } from "@/components/sort-control";
import { pickSort, type SortOption } from "@/lib/sort";
import {
  computeEventPnL,
  fmtMoney,
  ledgerCategoryLabel,
  num,
  paymentMethodLabel,
  purseBreakdown,
  type LedgerEntry,
  type Vendor,
} from "@/lib/db/types";
import { requireModuleAccess } from "@/lib/auth/session";
import { canSeeEventMoney } from "@/lib/auth/roles";

export default async function EventFinancialsTabPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sort?: string }>;
}) {
  const viewer = await requireModuleAccess("events");
  const { id } = await params;
  const sp = await searchParams;
  const [detail, { data: vendors }] = await Promise.all([
    loadEventDetail(id),
    db().from("vendors").select("id, name").order("name"),
  ]);
  if (!detail || !canSeeEventMoney(detail.event, viewer)) notFound();
  const { event, bouts, purses: allPurseRows, ledger: entries } = detail;

  let payoutGross = 0;
  let payoutNet = 0;
  let paidCorners = 0;
  for (const p of allPurseRows) {
    const b = purseBreakdown(p);
    payoutGross += b.gross;
    payoutNet += b.net;
    if (p.paid_at) paidCorners++;
  }
  const totalCorners = bouts.length * 2;

  const pnl = computeEventPnL(entries, payoutNet);

  // One sort for both the revenue and the expense list. The first is the
  // default: oldest entry first, as loaded.
  const vendorNames = new Map(
    ((vendors ?? []) as Pick<Vendor, "id" | "name">[]).map((v) => [v.id, v.name]),
  );
  const sorts: SortOption<LedgerEntry>[] = [
    { key: "added", label: "Date added", value: (e) => e.created_at },
    { key: "name", label: "Name", value: (e) => e.label },
    { key: "category", label: "Category", value: (e) => ledgerCategoryLabel(e) },
    { key: "vendor", label: "Vendor", value: (e) => (e.vendor_id ? vendorNames.get(e.vendor_id) : null) },
    { key: "amount", label: "Amount", value: (e) => num(e.amount), desc: true },
    { key: "paid", label: "Date paid", value: (e) => e.received_at, desc: true },
  ];
  const sort = pickSort(sp.sort, sorts);

  // Everyone who reaches this page sees all of it, so the download is the
  // whole page: both ledgers in the order picked, then the two summaries.
  const sortedEntries = sort.apply(entries);
  const ledgerSection = (type: LedgerEntry["entry_type"]) => {
    const isRevenue = type === "revenue";
    return tableSection(
      isRevenue ? "Revenue" : "Expenses",
      sortedEntries.filter((e) => e.entry_type === type),
      {
        "Name": (e) => e.label,
        "Category": (e) => ledgerCategoryLabel(e),
        "Subcategory": (e) => e.subcategory,
        "Payment method": (e) => paymentMethodLabel(e.payment_method),
        "Vendor": (e) => (e.vendor_id ? vendorNames.get(e.vendor_id) : null),
        [isRevenue ? "Received" : "Paid"]: (e) =>
          e.received_at ? fmtDateShort(e.received_at) : null,
        "Reference": (e) => e.reference,
        "Notes": (e) => e.notes,
        "Amount": (e) => num(e.amount),
      },
      `No ${isRevenue ? "revenue" : "expense"} entries yet.`,
    );
  };
  const financialsDoc = eventDoc(event, "Financials", [
    ...fieldsSection("Event P&L", [
      ["Revenue", pnl.revenue],
      ["Expenses", pnl.expenses],
      ["Fighter purses (net)", pnl.purses],
      ["Net", pnl.net],
    ]),
    ...fieldsSection("Payouts", [
      ["Gross purses", payoutGross],
      ["Net to fighters", payoutNet],
      ["Paid", `${paidCorners} of ${totalCorners} corners`],
    ]),
    ledgerSection("revenue"),
    ledgerSection("expense"),
  ]);

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <LineChart className="h-4 w-4" />
            Revenue &amp; expenses
          </div>
          <div className="flex items-center gap-2">
            <SortControl {...sort.control} />
            <FinancialsExportButton eventId={id} />
            <DownloadMenu doc={financialsDoc} />
          </div>
        </div>

        <FinancialsCard
          eventId={id}
          entries={sortedEntries}
          vendors={(vendors ?? []) as Pick<Vendor, "id" | "name">[]}
        />
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <LineChart className="h-4 w-4" />
              Event P&amp;L
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <div className="grid grid-cols-2 gap-y-1">
              <span className="text-muted-foreground">Revenue</span>
              <span className="text-right font-mono text-emerald-700 dark:text-emerald-300">
                +{fmtMoney(pnl.revenue)}
              </span>
              <span className="text-muted-foreground">Expenses</span>
              <span className="text-right font-mono text-red-700 dark:text-red-300">
                −{fmtMoney(pnl.expenses)}
              </span>
              <span className="text-muted-foreground">Fighter purses (net)</span>
              <span className="text-right font-mono text-red-700 dark:text-red-300">
                −{fmtMoney(pnl.purses)}
              </span>
              <span className="col-span-2 my-1 border-t border-border/70" />
              <span className="font-semibold">Net</span>
              <span
                className={`text-right font-mono text-lg font-semibold ${
                  pnl.net >= 0
                    ? "text-emerald-700 dark:text-emerald-300"
                    : "text-red-700 dark:text-red-300"
                }`}
              >
                {pnl.net >= 0 ? "" : "−"}
                {fmtMoney(Math.abs(pnl.net))}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <DollarSign className="h-4 w-4" />
              Payouts
            </CardTitle>
            {allPurseRows.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                render={
                  <a
                    href={`/api/events/${id}/payouts`}
                    target="_blank"
                    rel="noopener"
                  >
                    <Download className="h-3.5 w-3.5" />
                    PDF
                  </a>
                }
              />
            )}
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-y-1">
              <span className="text-muted-foreground">Gross purses</span>
              <span className="text-right font-mono">{fmtMoney(payoutGross)}</span>
              <span className="text-muted-foreground">Net to fighters</span>
              <span className="text-right font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                {fmtMoney(payoutNet)}
              </span>
              <span className="text-muted-foreground">Paid</span>
              <span className="text-right font-mono">
                <BadgeCheck className="mr-1 inline h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                {paidCorners} / {totalCorners} corners
              </span>
            </div>
            {allPurseRows.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No purses entered yet — open a bout to set purses per corner.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
