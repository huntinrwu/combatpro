import Link from "next/link";
import { BadgeCheck, CalendarDays, DollarSign, Download, LineChart, Store } from "lucide-react";

import { db } from "@/lib/db/client";
import { fmtDateShort as fmtEventDate } from "@/lib/format-utils";
import { EVENT_STATUS_VARIANT as STATUS_VARIANT } from "@/lib/ui-config";
import { Badge } from "@/components/ui/badge";
import { DownloadMenu } from "@/components/download-menu";
import { fieldsSection, tableSection, type ExportDoc } from "@/lib/export/types";
import { Button } from "@/components/ui/button";
import { LedgerList, LedgerRow } from "@/components/ui/ledger-list";
import { SortControl } from "@/components/sort-control";
import { SummaryTile } from "@/components/summary-tile";
import {
  computeEventPnL,
  fmtMoney,
  purseBreakdown,
  type BoutPurse,
  type EventRow,
  type LedgerEntry,
} from "@/lib/db/types";
import { pickSort, type SortOption } from "@/lib/sort";
import { requireModuleAccess } from "@/lib/auth/session";
import { moneyEventIds } from "@/lib/auth/event-scope";

// The lib helpers are typed against the full rows but only read these columns.
type PurseRow = Pick<
  BoutPurse,
  | "bout_id"
  | "gross_purse"
  | "manager_pct"
  | "sanctioning_fee"
  | "tax_withholding"
  | "other_deductions"
  | "paid_at"
>;
type LedgerRowData = Pick<LedgerEntry, "event_id" | "entry_type" | "amount">;

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string }>;
}) {
  const viewer = await requireModuleAccess("payments");
  const sp = await searchParams;
  const moneyEvents = await moneyEventIds(viewer);
  const supabase = db();
  const [{ data: events }, { data: bouts }, { data: purses }, { data: ledger }] =
    await Promise.all([
      (() => {
        const q = supabase
          .from("events")
          .select("id, name, status, event_date, venue")
          .order("event_date", { ascending: false });
        // Promoters only see money for the events they created. Rows below are
        // keyed by event, so anything outside this list is never shown or summed.
        return moneyEvents ? q.in("id", moneyEvents) : q;
      })(),
      (() => {
        const q = supabase.from("bouts").select("id, event_id");
        return moneyEvents ? q.in("event_id", moneyEvents) : q;
      })(),
      // Only the columns purseBreakdown / computeEventPnL read.
      (() => {
        const cols =
          "bout_id, gross_purse, manager_pct, sanctioning_fee, tax_withholding, other_deductions, paid_at";
        return moneyEvents
          ? supabase
              .from("bout_purses")
              .select(`${cols}, bouts!inner(event_id)`)
              .in("bouts.event_id", moneyEvents)
          : supabase.from("bout_purses").select(cols);
      })(),
      (() => {
        const q = supabase.from("event_ledger").select("event_id, entry_type, amount");
        return moneyEvents ? q.in("event_id", moneyEvents) : q;
      })(),
    ]);

  // bout_id → event_id, and event_id → bout count (corners = bouts × 2)
  const boutToEvent = new Map<string, string>();
  const eventBoutCounts = new Map<string, number>();
  for (const b of (bouts ?? []) as { id: string; event_id: string }[]) {
    boutToEvent.set(b.id, b.event_id);
    eventBoutCounts.set(b.event_id, (eventBoutCounts.get(b.event_id) ?? 0) + 1);
  }
  // event_id → purses
  const eventPurses = new Map<string, PurseRow[]>();
  for (const p of (purses ?? []) as PurseRow[]) {
    const eventId = boutToEvent.get(p.bout_id);
    if (!eventId) continue;
    const arr = eventPurses.get(eventId) ?? [];
    arr.push(p);
    eventPurses.set(eventId, arr);
  }

  const ledgerByEvent = new Map<string, LedgerRowData[]>();
  for (const l of (ledger ?? []) as LedgerRowData[]) {
    const arr = ledgerByEvent.get(l.event_id) ?? [];
    arr.push(l);
    ledgerByEvent.set(l.event_id, arr);
  }

  const eventRows = (
    (events ?? []) as Pick<EventRow, "id" | "name" | "status" | "event_date" | "venue">[]
  ).map((e) => {
    const ps = eventPurses.get(e.id) ?? [];
    let gross = 0;
    let net = 0;
    let paid = 0;
    for (const p of ps) {
      const b = purseBreakdown(p as BoutPurse);
      gross += b.gross;
      net += b.net;
      if (p.paid_at) paid++;
    }
    const totalCorners = (eventBoutCounts.get(e.id) ?? 0) * 2;
    const pnl = computeEventPnL((ledgerByEvent.get(e.id) ?? []) as LedgerEntry[], net);
    return {
      event: e,
      gross,
      net,
      paid,
      totalCorners,
      purseCount: ps.length,
      pnl,
    };
  });

  // The first is the default: newest event first, as the query returns them.
  const sorts: SortOption<(typeof eventRows)[number]>[] = [
    { key: "date", label: "Date", value: (r) => r.event.event_date, desc: true },
    { key: "name", label: "Name", value: (r) => r.event.name },
    { key: "status", label: "Status", value: (r) => r.event.status },
    { key: "net", label: "Net P&L", value: (r) => r.pnl.net, desc: true },
    { key: "revenue", label: "Revenue", value: (r) => r.pnl.revenue, desc: true },
    {
      key: "costs",
      label: "Costs",
      value: (r) => r.pnl.expenses + r.pnl.purses,
      desc: true,
    },
    { key: "paid", label: "Corners paid", value: (r) => r.paid, desc: true },
  ];
  const sort = pickSort(sp.sort, sorts);
  const rows = sort.apply(eventRows);

  // Totals
  let sumGross = 0;
  let sumNet = 0;
  let sumPaid = 0;
  let sumCorners = 0;
  let sumRevenue = 0;
  let sumExpenses = 0;
  let sumPnL = 0;
  for (const r of rows) {
    sumGross += r.gross;
    sumNet += r.net;
    sumPaid += r.paid;
    sumCorners += r.totalCorners;
    sumRevenue += r.pnl.revenue;
    sumExpenses += r.pnl.expenses;
    sumPnL += r.pnl.net;
  }

  // Every row and total here is already limited to the events whose money
  // this viewer may see (the queries above are scoped by moneyEventIds).
  const signedMoney = (n: number) => `${n < 0 ? "−" : ""}${fmtMoney(Math.abs(n))}`;
  const exportDoc: ExportDoc = {
    title: "Payments",
    subtitle: "Per-event payout ledger",
    filename: "payments",
    sections: [
      ...fieldsSection("Totals", [
        ["Revenue", fmtMoney(sumRevenue)],
        ["Expenses", fmtMoney(sumExpenses)],
        ["Fighter payouts (net)", fmtMoney(sumNet)],
        ["Net P&L", signedMoney(sumPnL)],
        ["Gross purses", fmtMoney(sumGross)],
        ["Corners paid", `${sumPaid} / ${sumCorners}`],
      ]),
      tableSection(
        "Events",
        rows,
        {
          "Event": (r) => r.event.name,
          "Status": (r) => r.event.status,
          "Date": (r) => fmtEventDate(r.event.event_date),
          "Venue": (r) => r.event.venue,
          "Revenue ($)": (r) => r.pnl.revenue,
          "Costs ($)": (r) => r.pnl.expenses + r.pnl.purses,
          "Net P&L ($)": (r) => r.pnl.net,
          "Corners paid": (r) => r.paid,
          "Corners": (r) => r.totalCorners,
          "Purses set": (r) => r.purseCount,
        },
        "No events yet.",
      ),
    ],
  };

  return (
    <>
      <header className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <DollarSign className="h-6 w-6 text-muted-foreground" />
            <h1 className="font-heading text-3xl font-semibold tracking-tight">Payments</h1>
          </div>
          <div className="flex items-center gap-2">
            <DownloadMenu doc={exportDoc} />
            <Button
              size="sm"
              variant="outline"
              render={
                <Link href="/payments/cashflow">
                  <LineChart className="h-3.5 w-3.5" />
                  Cash flow
                </Link>
              }
            />
            <Button
              size="sm"
              variant="outline"
              render={
                <Link href="/vendors">
                  <Store className="h-3.5 w-3.5" />
                  Vendors
                </Link>
              }
            />
          </div>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Per-event payout ledger. Set purses on each bout, mark paid, download the payout PDF.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <SummaryTile label="Revenue" value={fmtMoney(sumRevenue)} valueClassName="text-emerald-700 dark:text-emerald-300" />
          <SummaryTile label="Expenses" value={fmtMoney(sumExpenses)} valueClassName="text-red-700 dark:text-red-300" />
          <SummaryTile
            label="Fighter payouts (net)"
            value={fmtMoney(sumNet)}
            valueClassName="text-red-700 dark:text-red-300"
          />
          <SummaryTile
            label="Net P&amp;L"
            value={`${sumPnL < 0 ? "−" : ""}${fmtMoney(Math.abs(sumPnL))}`}
            valueClassName={sumPnL >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}
          />
        </div>
        <div className="mt-2 text-xs text-muted-foreground">
          Gross purses: {fmtMoney(sumGross)} · Corners paid: {sumPaid} / {sumCorners}
        </div>
      </header>

      <LedgerList
        title="Events"
        count={rows.length}
        icon={CalendarDays}
        action={<SortControl {...sort.control} />}
        empty="No events yet."
      >
        {rows.map((r) => (
          <LedgerRow
            key={r.event.id}
            href={`/events/${r.event.id}`}
            title={r.event.name}
            badges={
              <Badge
                variant={STATUS_VARIANT[r.event.status] ?? "outline"}
                className="capitalize"
              >
                {r.event.status}
              </Badge>
            }
            meta={
              <>
                <span>{fmtEventDate(r.event.event_date)}</span>
                {r.event.venue && <span>{r.event.venue}</span>}
              </>
            }
            amount={{
              value: `${r.pnl.net < 0 ? "−" : ""}${fmtMoney(Math.abs(r.pnl.net))}`,
              tone: r.pnl.net >= 0 ? "revenue" : "expense",
              subtext: (
                <div className="flex flex-col items-end">
                  <span className="font-mono text-emerald-700 dark:text-emerald-300">
                    +{fmtMoney(r.pnl.revenue)}
                  </span>
                  <span className="font-mono text-red-700 dark:text-red-300">
                    −{fmtMoney(r.pnl.expenses + r.pnl.purses)}
                  </span>
                </div>
              ),
            }}
            status={
              <>
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <BadgeCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                  {r.paid} / {r.totalCorners}
                </span>
                <span className="text-muted-foreground/70">
                  {r.purseCount} purse{r.purseCount === 1 ? "" : "s"} set
                </span>
              </>
            }
            actions={
              r.purseCount > 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  render={
                    <a
                      href={`/api/events/${r.event.id}/payouts`}
                      target="_blank"
                      rel="noopener"
                    >
                      <Download className="h-3.5 w-3.5" />
                      PDF
                    </a>
                  }
                />
              ) : undefined
            }
          />
        ))}
      </LedgerList>
    </>
  );
}
