import Link from "next/link";
import {
  ArrowRight,
  CalendarClock,
  Mail,
  Phone,
  Store,
  Trash2,
} from "lucide-react";

import { deleteVendor } from "./actions";
import { VendorDialog } from "./_components/vendor-dialog";
import { ToastedForm } from "@/components/forms/toasted-form";
import { db } from "@/lib/db/client";
import { fmtDateShort } from "@/lib/format-utils";
import { Badge } from "@/components/ui/badge";
import { DownloadMenu } from "@/components/download-menu";
import { fieldsSection, tableSection, type ExportDoc } from "@/lib/export/types";
import { Button } from "@/components/ui/button";
import { LedgerList, LedgerRow } from "@/components/ui/ledger-list";
import { SortControl } from "@/components/sort-control";
import { pickSort, type SortOption } from "@/lib/sort";
import {
  fmtMoney,
  num,
  paymentMethodLabel,
  type LedgerEntry,
  type PaymentMethod,
  type Vendor,
} from "@/lib/db/types";
import { requireModuleAccess } from "@/lib/auth/session";
import { moneyEventIds } from "@/lib/auth/event-scope";

export default async function VendorsPage({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string }>;
}) {
  const { sort: rawSort } = await searchParams;
  const viewer = await requireModuleAccess("vendors");
  const moneyEvents = await moneyEventIds(viewer);
  const supabase = db();
  const [{ data: vendors }, { data: ledger }] = await Promise.all([
    supabase
      .from("vendors")
      .select("id, name, default_category, contact_name, contact_email, contact_phone")
      .order("name"),
    (() => {
      // Promoters only see spend from their own events.
      const q = supabase
        .from("event_ledger")
        // The event is joined only so the line can be filtered by who owns it.
        .select("vendor_id, amount, event_id, received_at, payment_method, event:events!inner(created_by)")
        .not("vendor_id", "is", null);
      return moneyEvents ? q.in("event_id", moneyEvents) : q;
    })(),
  ]);

  const list = (vendors ?? []) as Pick<
    Vendor,
    "id" | "name" | "default_category" | "contact_name" | "contact_email" | "contact_phone"
  >[];
  type Bucket = {
    total: number;
    events: Set<string>;
    entries: number;
    lastPaid: string | null;
    methods: Map<PaymentMethod, number>;
  };
  const spendMap = new Map<string, Bucket>();
  for (const l of (ledger ?? []) as Pick<
    LedgerEntry,
    "vendor_id" | "amount" | "event_id" | "received_at" | "payment_method"
  >[]) {
    if (!l.vendor_id) continue;
    const bucket: Bucket =
      spendMap.get(l.vendor_id) ??
      {
        total: 0,
        events: new Set<string>(),
        entries: 0,
        lastPaid: null,
        methods: new Map<PaymentMethod, number>(),
      };
    const amt = num(l.amount);
    bucket.total += amt;
    bucket.events.add(l.event_id);
    bucket.entries += 1;
    if (l.received_at && (!bucket.lastPaid || l.received_at > bucket.lastPaid)) {
      bucket.lastPaid = l.received_at;
    }
    if (l.payment_method) {
      bucket.methods.set(
        l.payment_method,
        (bucket.methods.get(l.payment_method) ?? 0) + amt,
      );
    }
    spendMap.set(l.vendor_id, bucket);
  }

  const rows = list.map((v) => {
    const b = spendMap.get(v.id);
    const methodMix = [...(b?.methods ?? [])].sort((x, y) => y[1] - x[1]);
    return {
      vendor: v,
      total: b?.total ?? 0,
      eventCount: b?.events.size ?? 0,
      entryCount: b?.entries ?? 0,
      lastPaid: b?.lastPaid ?? null,
      dominantMethod: methodMix[0]?.[0] ?? null,
      methodMix,
    };
  });

  // The first is the default: biggest spend first, ties by name (the query order).
  const sorts: SortOption<(typeof rows)[number]>[] = [
    { key: "spend", label: "Total spend", value: (e) => e.total, desc: true },
    { key: "name", label: "Name", value: (e) => e.vendor.name },
    { key: "category", label: "Category", value: (e) => e.vendor.default_category },
    { key: "paid", label: "Last paid", value: (e) => e.lastPaid, desc: true },
    { key: "entries", label: "Entries", value: (e) => e.entryCount, desc: true },
    { key: "events", label: "Events", value: (e) => e.eventCount, desc: true },
  ];
  const sort = pickSort(rawSort, sorts);
  const enriched = sort.apply(rows);

  const totalSpend = enriched.reduce((s, e) => s + e.total, 0);

  // Spend comes from the ledger lines loaded above, which are already limited
  // to the events whose money this viewer may see.
  const exportDoc: ExportDoc = {
    title: "Vendors",
    filename: "vendors",
    sections: [
      ...fieldsSection(undefined, [
        ["Vendors", list.length],
        ["Total spend", fmtMoney(totalSpend)],
      ]),
      tableSection(
        undefined,
        enriched,
        {
          "Vendor": (e) => e.vendor.name,
          "Category": (e) => e.vendor.default_category,
          "Contact": (e) => e.vendor.contact_name,
          "Email": (e) => e.vendor.contact_email,
          "Phone": (e) => e.vendor.contact_phone,
          "Main payment method": (e) =>
            e.dominantMethod ? paymentMethodLabel(e.dominantMethod) : null,
          "Payment method mix": (e) =>
            e.methodMix.length > 1
              ? e.methodMix
                  .map(
                    ([m, amt]) =>
                      `${paymentMethodLabel(m)}: ${e.total > 0 ? Math.round((amt / e.total) * 100) : 0}%`,
                  )
                  .join(", ")
              : null,
          "Last paid": (e) => (e.lastPaid ? fmtDateShort(e.lastPaid) : ""),
          "Entries": (e) => e.entryCount,
          "Events": (e) => e.eventCount,
          "Total spend ($)": (e) => e.total,
        },
        "No vendors yet.",
      ),
    ],
  };

  return (
    <>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <Store className="h-6 w-6 text-muted-foreground" />
            <h1 className="font-heading text-3xl font-semibold tracking-tight">Vendors</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Cross-event registry — who you pay, how much, how often.
          </p>
        </div>
      </header>

      <LedgerList
        title="Vendors"
        count={list.length}
        icon={Store}
        action={
          <div className="flex items-center gap-2">
            <SortControl {...sort.control} />
            <DownloadMenu doc={exportDoc} />
            <VendorDialog />
          </div>
        }
        headerMeta={<>Total spend: {fmtMoney(totalSpend)}</>}
        empty="No vendors yet. Add one to start tagging expenses."
      >
        {enriched.map(
          ({
            vendor: v,
            total,
            eventCount,
            entryCount,
            lastPaid,
            dominantMethod,
            methodMix,
          }) => (
            <LedgerRow
              key={v.id}
              href={`/vendors/${v.id}`}
              title={v.name}
              badges={
                <>
                  {v.default_category && (
                    <Badge variant="outline" className="text-[10px] capitalize">
                      {v.default_category}
                    </Badge>
                  )}
                  {dominantMethod && (
                    <Badge variant="secondary" className="text-[10px]">
                      {paymentMethodLabel(dominantMethod)}
                    </Badge>
                  )}
                </>
              }
              meta={
                <>
                  {v.contact_name && <span>{v.contact_name}</span>}
                  {v.contact_email && (
                    <span className="inline-flex items-center gap-1">
                      <Mail className="h-3 w-3" />
                      {v.contact_email}
                    </span>
                  )}
                  {v.contact_phone && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="h-3 w-3" />
                      {v.contact_phone}
                    </span>
                  )}
                  {lastPaid && (
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="h-3 w-3" />
                      {fmtDateShort(lastPaid)}
                    </span>
                  )}
                </>
              }
              submeta={
                methodMix.length > 1 ? (
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {methodMix.map(([m, amt]) => {
                      const pct =
                        total > 0 ? Math.round((amt / total) * 100) : 0;
                      return (
                        <span key={m}>
                          {paymentMethodLabel(m)}: {pct}%
                        </span>
                      );
                    })}
                  </span>
                ) : undefined
              }
              amount={{
                value: fmtMoney(total),
                tone: "expense",
                showSign: true,
                subtext: (
                  <>
                    {entryCount} entr{entryCount === 1 ? "y" : "ies"} ·{" "}
                    {eventCount} event{eventCount === 1 ? "" : "s"}
                  </>
                ),
              }}
              actions={
                <>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    render={
                      <Link
                        href={`/vendors/${v.id}`}
                        aria-label="Open vendor"
                      >
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    }
                  />
                  <ToastedForm
                    action={deleteVendor} confirm="Delete this vendor? This can&apos;t be undone."
                    successMessage="Vendor deleted"
                  >
                    <input type="hidden" name="id" value={v.id} />
                    <Button
                      type="submit"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Delete vendor"
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </ToastedForm>
                </>
              }
            />
          ),
        )}
      </LedgerList>
    </>
  );
}
