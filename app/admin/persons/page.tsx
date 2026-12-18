import Form from "next/form";
import Link from "next/link";
import { GitMerge, UserCircle, Archive, Pencil } from "lucide-react";

import { mergePersonsByNumber } from "./actions";
import { DownloadMenu } from "@/components/download-menu";
import { ToastedForm } from "@/components/forms/toasted-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SortControl } from "@/components/sort-control";
import { Input } from "@/components/ui/input";
import { createAdminClient } from "@/lib/supabase/server";
import { fmtPersonNo, parsePersonNo } from "@/lib/format-utils";
import { pickSort, type SortOption } from "@/lib/sort";
import { tableSection, type ExportDoc } from "@/lib/export/types";
import type { Person } from "@/lib/db/types";
import { requireStaff } from "@/lib/auth/session";

type PersonRow = Pick<
  Person,
  | "id"
  | "person_no"
  | "full_name"
  | "email"
  | "auth_user_id"
  | "merged_into_person_id"
>;

type Counts = {
  fighter: number;
  official: number;
  promotion: number;
};

export default async function PersonsAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; show_merged?: string; sort?: string }>;
}) {
  await requireStaff();
  const { q: qParam, show_merged, sort: sortParam } = await searchParams;
  const q = (qParam ?? "").trim();
  const includeMerged = show_merged === "1";
  const admin = createAdminClient();

  let query = admin
    .from("persons")
    .select(
      "id, person_no, full_name, email, auth_user_id, merged_into_person_id",
    )
    .order("person_no", { ascending: true })
    .limit(200);

  if (!includeMerged) {
    query = query.is("merged_into_person_id", null);
  }

  if (q.length > 0) {
    const asNumber = parsePersonNo(q);
    const patterns = [`full_name.ilike.%${q}%`, `email.ilike.%${q}%`];
    if (asNumber != null) patterns.push(`person_no.eq.${asNumber}`);
    query = query.or(patterns.join(","));
  }

  const { data: persons } = await query;
  const fetched = (persons ?? []) as PersonRow[];
  const personIds = fetched.map((r) => r.id);
  const mergedTargetIds = Array.from(
    new Set(fetched.map((r) => r.merged_into_person_id).filter((x): x is string => Boolean(x))),
  );

  // Look up the CP-number of any target we merged into so we can render the
  // "→ CP-10042" hint on tombstoned rows. Runs alongside the role counts.
  const [{ data: targets }, { data: fighters }, { data: officials }, { data: promotions }] =
    await Promise.all([
      mergedTargetIds.length
        ? admin.from("persons").select("id, person_no").in("id", mergedTargetIds)
        : Promise.resolve({ data: [] }),
      personIds.length
        ? admin.from("fighters").select("person_id").in("person_id", personIds)
        : Promise.resolve({ data: [] }),
      personIds.length
        ? admin.from("officials").select("person_id").in("person_id", personIds)
        : Promise.resolve({ data: [] }),
      personIds.length
        ? admin
            .from("promotions")
            .select("contact_person_id")
            .in("contact_person_id", personIds)
        : Promise.resolve({ data: [] }),
    ]);

  const targetLookup = new Map<string, number>();
  for (const t of (targets ?? []) as { id: string; person_no: number }[]) {
    targetLookup.set(t.id, t.person_no);
  }

  const counts = new Map<string, Counts>();
  for (const r of fetched) {
    counts.set(r.id, { fighter: 0, official: 0, promotion: 0 });
  }
  for (const f of (fighters ?? []) as { person_id: string }[]) {
    const c = counts.get(f.person_id);
    if (c) c.fighter++;
  }
  for (const o of (officials ?? []) as { person_id: string }[]) {
    const c = counts.get(o.person_id);
    if (c) c.official++;
  }
  for (const p of (promotions ?? []) as { contact_person_id: string }[]) {
    const c = counts.get(p.contact_person_id);
    if (c) c.promotion++;
  }

  // The first is the default: lowest CP-number first, as the query returns
  // them. Sorting reorders the rows already loaded (the query stops at 200).
  const sorts: SortOption<PersonRow>[] = [
    { key: "number", label: "ID", value: (p) => p.person_no },
    { key: "name", label: "Name", value: (p) => p.full_name },
    { key: "email", label: "Email", value: (p) => p.email },
    {
      key: "roles",
      label: "Roles",
      value: (p) => {
        const c = counts.get(p.id);
        return c ? c.fighter + c.official + c.promotion : 0;
      },
      desc: true,
    },
    { key: "account", label: "Has account", value: (p) => Boolean(p.auth_user_id), desc: true },
  ];
  const sort = pickSort(sortParam, sorts);
  const rows = sort.apply(fetched);

  const listTitle = q
    ? `Results for "${q}"`
    : includeMerged
      ? "All persons (incl. merged)"
      : "All persons";
  // The rows on screen, in the order shown (the query stops at 200).
  const personsDoc: ExportDoc = {
    title: "People",
    subtitle: `${listTitle} · ${rows.length} shown`,
    filename: "people",
    sections: [
      tableSection(
        undefined,
        rows,
        {
          "ID": (p) => fmtPersonNo(p.person_no),
          "Name": (p) => p.full_name,
          "Email": (p) => p.email,
          "Merged into": (p) => {
            if (!p.merged_into_person_id) return null;
            const no = targetLookup.get(p.merged_into_person_id);
            return no != null ? fmtPersonNo(no) : "Merged";
          },
          "Has account": (p) => Boolean(p.auth_user_id),
          "Fighter records": (p) => counts.get(p.id)?.fighter ?? 0,
          "Official records": (p) => counts.get(p.id)?.official ?? 0,
          "Promotion contact for": (p) => counts.get(p.id)?.promotion ?? 0,
        },
        "No matches.",
      ),
    ],
  };

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-heading text-xl font-semibold tracking-tight">
            People
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Every human on the platform has one entry here. Person numbers start
            at CP-10000 and are permanent — merged rows become tombstones so the
            original number is never reused.
          </p>
        </div>
      </div>

      <Form className="mb-4 flex flex-wrap items-center gap-2" action="/admin/persons">
        <Input
          type="search"
          name="q"
          placeholder="Search by name, email, or CP-number"
          defaultValue={q}
          className="flex-1 min-w-[220px]"
        />
        {includeMerged && <input type="hidden" name="show_merged" value="1" />}
        {sort.param && <input type="hidden" name="sort" value={sort.param} />}
        <a
          href={includeMerged ? `?${q ? `q=${encodeURIComponent(q)}` : ""}` : `?show_merged=1${q ? `&q=${encodeURIComponent(q)}` : ""}`}
          className="rounded-md border border-border/60 px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        >
          {includeMerged ? "Hide merged" : "Show merged"}
        </a>
      </Form>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <GitMerge className="h-4 w-4" />
            Merge two persons
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">
            Enter the CP-number of both records. The <strong>target</strong>{" "}
            keeps its number and inherits every fighter/official/promotion/account
            link from the source. The <strong>source</strong> row is tombstoned
            (kept for lookup, marked as merged) — its CP-number is preserved and
            never reused.
          </p>
          <ToastedForm
            action={mergePersonsByNumber}
            successMessage="Merged"
            resetOnSuccess
            className="flex flex-wrap items-end gap-3"
          >
            <div className="flex-1 min-w-[160px]">
              <label htmlFor="source_no" className="mb-1 block text-xs font-medium text-muted-foreground">
                Source (tombstoned)
              </label>
              <Input
                id="source_no"
                name="source_no"
                placeholder="CP-10042"
                required
              />
            </div>
            <div className="flex-1 min-w-[160px]">
              <label htmlFor="target_no" className="mb-1 block text-xs font-medium text-muted-foreground">
                Target (kept)
              </label>
              <Input
                id="target_no"
                name="target_no"
                placeholder="CP-10007"
                required
              />
            </div>
            <Button type="submit" size="sm" variant="destructive">
              <GitMerge className="h-3.5 w-3.5" />
              Merge
            </Button>
          </ToastedForm>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {listTitle}
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {rows.length} shown
            </span>
          </CardTitle>
          <CardAction className="flex items-center gap-2">
            <DownloadMenu doc={personsDoc} />
            <SortControl {...sort.control} />
          </CardAction>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No matches.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="py-2 pr-3">ID</th>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Roles</th>
                    <th className="py-2 pr-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((p) => {
                    const c = counts.get(p.id) ?? { fighter: 0, official: 0, promotion: 0 };
                    const isMerged = Boolean(p.merged_into_person_id);
                    const mergedIntoNo = p.merged_into_person_id
                      ? targetLookup.get(p.merged_into_person_id)
                      : null;
                    return (
                      <tr key={p.id} className={isMerged ? "opacity-60" : ""}>
                        <td className="py-2 pr-3">
                          <span className="font-mono text-xs">
                            {fmtPersonNo(p.person_no)}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-medium">
                          {p.full_name}
                          {isMerged && mergedIntoNo != null && (
                            <span className="ml-2 text-xs font-normal text-muted-foreground">
                              → {fmtPersonNo(mergedIntoNo)}
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-xs text-muted-foreground">
                          {p.email ?? "—"}
                        </td>
                        <td className="py-2 pr-3">
                          <div className="flex flex-wrap gap-1">
                            {isMerged && (
                              <Badge variant="outline" className="gap-1 text-[10px]">
                                <Archive className="h-3 w-3" />
                                Merged
                              </Badge>
                            )}
                            {p.auth_user_id && (
                              <Badge variant="secondary" className="gap-1 text-[10px]">
                                <UserCircle className="h-3 w-3" />
                                Account
                              </Badge>
                            )}
                            {c.fighter > 0 && (
                              <Badge variant="outline" className="text-[10px]">
                                Fighter × {c.fighter}
                              </Badge>
                            )}
                            {c.official > 0 && (
                              <Badge variant="outline" className="text-[10px]">
                                Official × {c.official}
                              </Badge>
                            )}
                            {c.promotion > 0 && (
                              <Badge variant="outline" className="text-[10px]">
                                Promotion contact × {c.promotion}
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="py-2 pr-3 text-right">
                          <Link
                            href={`/admin/persons/${p.id}`}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
