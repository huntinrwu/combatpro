import { ToastedForm } from "@/components/forms/toasted-form";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpenText,
  ClipboardList,
  Download,
  FileText,
  Star,
  Trash2,
  Upload,
} from "lucide-react";

import { deleteRuleset, uploadNewPdfVersion } from "../actions";
import { signedRulesetPdfUrls } from "../_lib/pdf-urls";
import { db } from "@/lib/db/client";
import { fmtDateShortWithDay as fmtEventDate } from "@/lib/format-utils";
import { getSessionUser, requireModuleAccess } from "@/lib/auth/session";
import { Badge } from "@/components/ui/badge";
import { DownloadMenu } from "@/components/download-menu";
import { fileSlug } from "@/app/api/_lib/slug";
import { fmtDateTime } from "@/lib/format-utils";
import {
  fieldsSection,
  tableSection,
  textSection,
  type ExportDoc,
} from "@/lib/export/types";
import { DetailRow } from "@/components/detail-row";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type {
  Bout,
  Commission,
  EventRow,
  Fighter,
  Ruleset,
  RulesetPdfVersion,
  SanctioningBody,
} from "@/lib/db/types";

// Bout with its event and both corners embedded (all to-one: object or null).
type RulesetBoutRow = Pick<Bout, "id" | "event_id" | "bout_order"> & {
  event: Pick<EventRow, "id" | "name" | "event_date"> | null;
  red: Pick<Fighter, "full_name"> | null;
  blue: Pick<Fighter, "full_name"> | null;
};

function YesNo({ v }: { v: boolean }) {
  return (
    <Badge
      variant="outline"
      className={
        v
          ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
          : "border-border/60 text-muted-foreground"
      }
    >
      {v ? "Yes" : "No"}
    </Badge>
  );
}

function fmtSize(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default async function RulesetDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireModuleAccess("rules");
  const { id } = await params;
  const supabase = db();

  const [session, { data: ruleset }, { data: usedBy }, { data: versions }] = await Promise.all([
    getSessionUser(),
    supabase
      .from("rulesets")
      .select(
        "*, sanctioning_body:sanctioning_bodies(id, name, abbreviation), commission:commissions(id, name, abbreviation)",
      )
      .eq("id", id)
      .maybeSingle<
        Ruleset & {
          sanctioning_body: Pick<SanctioningBody, "id" | "name" | "abbreviation"> | null;
          commission: Pick<Commission, "id" | "name" | "abbreviation"> | null;
        }
      >(),
    // bouts link to events twice (event_id + events.current_bout_id) and to
    // fighters twice (red + blue corner), so every embed names its FK.
    supabase
      .from("bouts")
      .select(
        "id, event_id, bout_order, event:events!bouts_event_id_fkey(id, name, event_date), red:fighters!red_corner_fighter_id(full_name), blue:fighters!blue_corner_fighter_id(full_name)",
      )
      .eq("ruleset_id", id),
    supabase
      .from("ruleset_pdf_versions")
      // Everything except extracted_json — the parsed blob is never rendered here.
      .select(
        "id, storage_path, original_filename, file_size_bytes, uploaded_at, extraction_error, is_current",
      )
      .eq("ruleset_id", id)
      .order("uploaded_at", { ascending: false }),
  ]);
  if (!ruleset) notFound();

  const versionList = (versions ?? []) as Pick<
    RulesetPdfVersion,
    | "id"
    | "storage_path"
    | "original_filename"
    | "file_size_bytes"
    | "uploaded_at"
    | "extraction_error"
    | "is_current"
  >[];
  const currentVersion = versionList.find((v) => v.is_current) ?? null;
  const historyVersions = versionList.filter((v) => !v.is_current);

  const boutList = (usedBy ?? []) as unknown as RulesetBoutRow[];
  const sb = ruleset.sanctioning_body;
  const comm = ruleset.commission;

  // Signed PDF URLs (current first, then history), batched into one storage call.
  const pdfUrls = await signedRulesetPdfUrls(
    [...(currentVersion ? [currentVersion] : []), ...historyVersions].map((v) => v.storage_path),
  );

  const currentPdfUrl = currentVersion ? pdfUrls[0] : null;
  const historyUrls = currentVersion ? pdfUrls.slice(1) : pdfUrls;

  // The ruleset as the page lays it out. The PDFs themselves are not part of
  // it: the page links to those separately.
  const exportDoc: ExportDoc = {
    title: `Ruleset — ${ruleset.name}`,
    subtitle: [
      ruleset.sport,
      comm ? `Commission: ${comm.abbreviation} — ${comm.name}` : null,
      sb ? `Body: ${sb.abbreviation} — ${sb.name}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
    filename: `ruleset-${fileSlug(ruleset.name)}`,
    sections: [
      ...fieldsSection("Details", [
        ["Name", ruleset.name],
        ["Default", ruleset.is_default ? true : null],
        ["Sport", ruleset.sport],
        ["Commission", comm ? `${comm.abbreviation} — ${comm.name}` : null],
        ["Sanctioning body", sb ? `${sb.abbreviation} — ${sb.name}` : null],
        ["Used by bouts", boutList.length],
      ]),
      ...fieldsSection("Current PDF", [
        ["File", currentVersion ? (currentVersion.original_filename ?? "ruleset.pdf") : null],
        ["Uploaded", currentVersion ? fmtDateTime(currentVersion.uploaded_at) : null],
        ["Size", currentVersion ? fmtSize(currentVersion.file_size_bytes) : null],
        ["Extraction error", currentVersion?.extraction_error],
      ]),
      ...fieldsSection("Rounds & scoring", [
        ["Championship rounds", ruleset.rounds_championship],
        ["Non-championship rounds", ruleset.rounds_non_championship],
        ["Round length (min)", ruleset.round_length_minutes],
        ["Rest (sec)", ruleset.rest_length_seconds],
        ["Scoring", ruleset.scoring_mode?.replace(/_/g, " ")],
        ["Weight allowance (lbs)", ruleset.weight_allowance_lbs],
      ]),
      ...fieldsSection("Rules toggles", [
        ["Three-knockdown rule", ruleset.three_knockdown_rule],
        ["Standing 8-count", ruleset.standing_eight_count],
        ["Open scoring", ruleset.open_scoring],
      ]),
      ...textSection("Gloves", ruleset.glove_specs),
      ...textSection("Wraps", ruleset.wraps_spec),
      ...textSection("Protective gear", ruleset.protective_gear),
      ...textSection("Notes", ruleset.notes),
      ...(historyVersions.length > 0
        ? [
            tableSection("Version history", historyVersions, {
              "File": (v) => v.original_filename ?? "ruleset.pdf",
              "Uploaded": (v) => fmtDateTime(v.uploaded_at),
              "Size": (v) => fmtSize(v.file_size_bytes),
              "Extraction failed": (v) => Boolean(v.extraction_error),
            }),
          ]
        : []),
      tableSection(
        "Bouts using this ruleset",
        boutList,
        {
          "Red corner": (b) => b.red?.full_name ?? "TBD",
          "Blue corner": (b) => b.blue?.full_name ?? "TBD",
          "Event": (b) => b.event?.name ?? "(missing event)",
          "Event date": (b) => (b.event ? fmtEventDate(b.event.event_date) : ""),
          "Bout": (b) => b.bout_order,
        },
        "No bouts linked yet.",
      ),
    ],
  };

  const backHref = comm
    ? `/registry/commissions/${comm.id}`
    : sb
      ? `/sb/${sb.id}`
      : "/registry";

  return (
    <>
      <Link
        href={backHref}
        className="mb-4 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3 w-3" />
        Back
      </Link>

      <header className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="font-heading text-3xl font-semibold tracking-tight">
              {ruleset.name}
            </h1>
            {ruleset.is_default && (
              <Badge variant="secondary">
                <Star className="mr-1 h-3 w-3 fill-amber-400 text-amber-400" />
                Default
              </Badge>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <Badge variant="outline" className="capitalize">
              {ruleset.sport}
            </Badge>
            {comm && (
              <>
                <span>
                  Commission:{" "}
                  <Link href={`/registry/commissions/${comm.id}`} className="hover:underline">
                    {comm.abbreviation} — {comm.name}
                  </Link>
                </span>
              </>
            )}
            {sb && (
              <>
                {comm && <span>·</span>}
                <span>
                  Body:{" "}
                  <Link href={`/sb/${sb.id}`} className="hover:underline">
                    {sb.abbreviation} — {sb.name}
                  </Link>
                </span>
              </>
            )}
            <span>·</span>
            <span>
              Used by {boutList.length} bout{boutList.length === 1 ? "" : "s"}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <DownloadMenu doc={exportDoc} />
          {session?.isStaff && (
            <ToastedForm action={deleteRuleset} confirm="Delete this ruleset and its files? This can&apos;t be undone.">
              <input type="hidden" name="id" value={ruleset.id} />
              <Button type="submit" variant="ghost" size="sm">
                <Trash2 className="h-3.5 w-3.5" />
                Delete ruleset
              </Button>
            </ToastedForm>
          )}
        </div>
      </header>

      {currentVersion?.extraction_error && (
        <div className="mb-6 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="font-medium">PDF extraction failed</div>
            <p className="mt-0.5 text-xs">
              The PDF is stored but Claude could not parse structured fields. Details:{" "}
              <span className="font-mono">{currentVersion.extraction_error}</span>
            </p>
          </div>
        </div>
      )}

      <Card className="mb-6">
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <FileText className="h-4 w-4" />
            Current PDF
          </CardTitle>
          {currentPdfUrl && (
            <Button
              size="sm"
              variant="outline"
              render={
                <a href={currentPdfUrl} target="_blank" rel="noopener">
                  <Download className="h-3 w-3" />
                  Open PDF
                </a>
              }
            />
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {currentVersion ? (
            <div className="text-sm">
              <div className="font-medium">
                {currentVersion.original_filename ?? "ruleset.pdf"}
              </div>
              <div className="text-xs text-muted-foreground">
                Uploaded {new Date(currentVersion.uploaded_at).toLocaleString()}
                {currentVersion.file_size_bytes
                  ? ` · ${fmtSize(currentVersion.file_size_bytes)}`
                  : ""}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No PDF on file yet. Upload one below.
            </p>
          )}
          {session?.isStaff && (
            <ToastedForm
              action={uploadNewPdfVersion}
              className="flex flex-wrap items-end gap-2 rounded-md border border-dashed border-border/60 bg-muted/20 p-3"
            >
              <input type="hidden" name="ruleset_id" value={ruleset.id} />
              <div className="min-w-0 flex-1">
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Upload new PDF
                </label>
                <Input name="pdf" type="file" accept="application/pdf" required />
              </div>
              <Button type="submit">
                <Upload className="h-3.5 w-3.5" />
                Replace &amp; re-parse
              </Button>
            </ToastedForm>
          )}
        </CardContent>
      </Card>

      <p className="mb-3 text-xs text-muted-foreground">
        Fields below are auto-extracted from the current PDF. Read-only —
        {session?.isStaff
          ? " upload a new PDF to update."
          : " ask staff to upload a new version to update."}
      </p>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Rounds &amp; scoring</CardTitle>
          </CardHeader>
          <CardContent>
            <DetailRow label="Championship rounds" value={ruleset.rounds_championship} />
            <DetailRow label="Non-championship rounds" value={ruleset.rounds_non_championship} />
            <DetailRow
              label="Round length"
              value={
                ruleset.round_length_minutes != null
                  ? `${ruleset.round_length_minutes} min`
                  : null
              }
            />
            <DetailRow
              label="Rest"
              value={
                ruleset.rest_length_seconds != null
                  ? `${ruleset.rest_length_seconds} sec`
                  : null
              }
            />
            <DetailRow
              label="Scoring"
              value={ruleset.scoring_mode?.replace(/_/g, " ") ?? null}
            />
            <DetailRow
              label="Weight allowance"
              value={
                ruleset.weight_allowance_lbs != null
                  ? `${ruleset.weight_allowance_lbs} lbs`
                  : null
              }
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Rules toggles</CardTitle>
          </CardHeader>
          <CardContent>
            <DetailRow
              label="Three-knockdown rule"
              value={<YesNo v={ruleset.three_knockdown_rule} />}
            />
            <DetailRow
              label="Standing 8-count"
              value={<YesNo v={ruleset.standing_eight_count} />}
            />
            <DetailRow label="Open scoring" value={<YesNo v={ruleset.open_scoring} />} />
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <BookOpenText className="h-4 w-4" />
            Equipment &amp; notes
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div>
            <div className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">
              Gloves
            </div>
            {ruleset.glove_specs ? (
              <p className="whitespace-pre-wrap">{ruleset.glove_specs}</p>
            ) : (
              <em className="text-muted-foreground">—</em>
            )}
          </div>
          <div>
            <div className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">
              Wraps
            </div>
            {ruleset.wraps_spec ? (
              <p className="whitespace-pre-wrap">{ruleset.wraps_spec}</p>
            ) : (
              <em className="text-muted-foreground">—</em>
            )}
          </div>
          <div>
            <div className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">
              Protective gear
            </div>
            {ruleset.protective_gear ? (
              <p className="whitespace-pre-wrap">{ruleset.protective_gear}</p>
            ) : (
              <em className="text-muted-foreground">—</em>
            )}
          </div>
          {ruleset.notes && (
            <div>
              <div className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">
                Notes
              </div>
              <p className="whitespace-pre-wrap">{ruleset.notes}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {historyVersions.length > 0 && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ClipboardList className="h-4 w-4" />
              Version history ({historyVersions.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border/60 rounded-lg border border-border/70">
              {historyVersions.map((v, i) => (
                <li key={v.id} className="flex items-center gap-3 p-3 text-sm">
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">
                      {v.original_filename ?? "ruleset.pdf"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Uploaded {new Date(v.uploaded_at).toLocaleString()}
                      {v.file_size_bytes ? ` · ${fmtSize(v.file_size_bytes)}` : ""}
                      {v.extraction_error && " · extraction failed"}
                    </div>
                  </div>
                  {historyUrls[i] && (
                    <Button
                      size="sm"
                      variant="ghost"
                      render={
                        <a href={historyUrls[i]!} target="_blank" rel="noopener">
                          <Download className="h-3 w-3" />
                          Download
                        </a>
                      }
                    />
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ClipboardList className="h-4 w-4" />
            Bouts using this ruleset ({boutList.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {boutList.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No bouts linked yet. Assign this ruleset from any bout&apos;s detail page.
            </p>
          ) : (
            <ul className="divide-y divide-border/60 rounded-lg border border-border/70">
              {boutList.map((b) => {
                const ev = b.event;
                const redName = b.red?.full_name ?? "TBD";
                const blueName = b.blue?.full_name ?? "TBD";
                return (
                  <li key={b.id} className="p-3 text-sm hover:bg-muted/40">
                    <Link
                      href={`/events/${b.event_id}/bouts/${b.id}`}
                      className="hover:underline"
                    >
                      <div className="font-medium">
                        {redName} vs {blueName}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {ev ? `${ev.name} · ${fmtEventDate(ev.event_date)}` : "(missing event)"}
                        {b.bout_order != null && <> · Bout {b.bout_order}</>}
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
