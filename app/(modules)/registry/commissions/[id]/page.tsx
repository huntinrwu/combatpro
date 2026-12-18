import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight, BookOpenText, Pencil, Plus, Star } from "lucide-react";

import { db } from "@/lib/db/client";
import { getSessionUser, requireModuleAccess } from "@/lib/auth/session";
import { canView } from "@/lib/auth/event-scope";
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
import { SortControl } from "@/components/sort-control";
import { pickSort, type SortOption } from "@/lib/sort";
import type { Commission, Ruleset } from "@/lib/db/types";

export default async function CommissionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sort?: string }>;
}) {
  const viewer = await requireModuleAccess("registry");
  const { id } = await params;
  if (!(await canView(viewer, "commission", id))) notFound();
  const sp = await searchParams;
  const supabase = db();

  const [session, { data: commission }, { data: rulesets }] = await Promise.all([
    getSessionUser(),
    supabase
      .from("commissions")
      .select("id, name, abbreviation, jurisdiction, state, website, notes")
      .eq("id", id)
      .maybeSingle<
        Pick<
          Commission,
          "id" | "name" | "abbreviation" | "jurisdiction" | "state" | "website" | "notes"
        >
      >(),
    supabase
      .from("rulesets")
      .select(
        "id, sport, name, is_default, rounds_championship, rounds_non_championship, round_length_minutes",
      )
      .eq("commission_id", id)
      .order("sport"),
  ]);
  if (!commission) notFound();

  const rules = (rulesets ?? []) as Pick<
    Ruleset,
    | "id"
    | "sport"
    | "name"
    | "is_default"
    | "rounds_championship"
    | "rounds_non_championship"
    | "round_length_minutes"
  >[];
  const ruleSorts: SortOption<(typeof rules)[number]>[] = [
    { key: "sport", label: "Sport", value: (r) => r.sport },
    { key: "name", label: "Name", value: (r) => r.name },
    {
      key: "rounds",
      label: "Rounds",
      value: (r) => r.rounds_championship ?? r.rounds_non_championship,
      desc: true,
    },
  ];
  const ruleSort = pickSort(sp.sort, ruleSorts);
  const ruleList = ruleSort.apply(rules);

  const exportDoc: ExportDoc = {
    title: `Commission report — ${commission.name}`,
    subtitle: [commission.abbreviation, commission.jurisdiction, commission.state]
      .filter(Boolean)
      .join(" · "),
    filename: `commission-report-${fileSlug(commission.name)}`,
    sections: [
      ...fieldsSection("Details", [
        ["Name", commission.name],
        ["Abbreviation", commission.abbreviation],
        ["Jurisdiction", commission.jurisdiction],
        ["State", commission.state],
        ["Website", commission.website],
      ]),
      ...textSection("Notes", commission.notes),
      tableSection(
        "Rulesets",
        ruleList,
        {
          "Sport": (r) => r.sport,
          "Ruleset": (r) => r.name,
          "Default": (r) => r.is_default,
          "Rounds": (r) => r.rounds_championship ?? r.rounds_non_championship,
          "Round length (min)": (r) => r.round_length_minutes,
        },
        "No rulesets yet for this commission.",
      ),
    ],
  };

  return (
    <>
      <Link
        href="/registry"
        className="mb-4 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3 w-3" />
        Registry
      </Link>

      <header className="mb-8 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="font-heading text-3xl font-semibold tracking-tight">
              {commission.name}
            </h1>
            <Badge variant="secondary">{commission.abbreviation}</Badge>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span>{commission.jurisdiction}</span>
            {commission.state && (
              <>
                <span>·</span>
                <span>{commission.state}</span>
              </>
            )}
            {commission.website && (
              <>
                <span>·</span>
                <a
                  href={commission.website}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 hover:text-foreground"
                >
                  site
                  <ArrowUpRight className="h-3 w-3" />
                </a>
              </>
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
                <Link href={`/registry/commissions/${commission.id}/edit`}>
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </Link>
              }
            />
          )}
        </div>
      </header>

      {commission.notes && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="text-base">Notes</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-wrap text-sm">{commission.notes}</p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <BookOpenText className="h-4 w-4" />
            Rulesets ({rules.length})
          </CardTitle>
          {rules.length > 1 && (
            <CardAction>
              <SortControl {...ruleSort.control} />
            </CardAction>
          )}
          {session?.isStaff && (
            <Button
              size="sm"
              render={
                <Link href={`/rules/new?commission=${commission.id}`}>
                  <Plus className="h-3.5 w-3.5" />
                  New ruleset
                </Link>
              }
            />
          )}
        </CardHeader>
        <CardContent>
          {rules.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No rulesets yet for this commission.
              {session?.isStaff && " Click New ruleset to add one."}
            </p>
          ) : (
            <ul className="divide-y divide-border/60 rounded-lg border border-border/70">
              {ruleList.map((r) => (
                <li key={r.id} className="flex items-center gap-3 p-3 text-sm hover:bg-muted/40">
                  <Badge variant="outline" className="capitalize">
                    {r.sport}
                  </Badge>
                  <Link href={`/rules/${r.id}`} className="min-w-0 flex-1 font-medium hover:underline">
                    {r.name}
                    {r.is_default && (
                      <Star className="ml-1 inline h-3 w-3 fill-amber-400 text-amber-400" />
                    )}
                  </Link>
                  <span className="text-xs text-muted-foreground">
                    {r.rounds_championship ?? r.rounds_non_championship ?? "—"}
                    {r.round_length_minutes != null && <> × {r.round_length_minutes}m</>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
