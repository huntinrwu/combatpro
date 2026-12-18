import { renderToBuffer } from "@react-pdf/renderer";

import { getSessionUser } from "@/lib/auth/session";
import { renderDocx } from "@/lib/export/render-docx";
import { renderCsv, renderTxt } from "@/lib/export/render-text";
import { renderXlsx } from "@/lib/export/render-xlsx";
import {
  EXPORT_FORMATS,
  type ExportCell,
  type ExportDoc,
  type ExportFormat,
  type ExportSection,
} from "@/lib/export/types";
import { ExportDocumentPdf } from "@/lib/pdf/export-document";
import { fileSlug } from "@/app/api/_lib/slug";

// Turns the ExportDoc a page built into a file. It only formats what it is
// sent: the data was loaded (and permission-checked) by the page the person
// was already looking at, so nothing is read from the database here.

const MAX_BYTES = 4_000_000;
const MAX_ROWS = 20_000;
const MAX_COLUMNS = 60;
const MAX_CELL = 5_000;

const MIME: Record<ExportFormat, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain; charset=utf-8",
};

const text = (v: unknown, max = MAX_CELL): string =>
  typeof v === "string" ? v.slice(0, max) : typeof v === "number" ? String(v) : "";

const cell = (v: unknown): ExportCell =>
  typeof v === "number" && Number.isFinite(v) ? v : text(v);

// Rebuilds the doc from untrusted JSON, keeping only the shapes we know.
function parseDoc(raw: unknown): ExportDoc | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  if (typeof d.title !== "string" || !Array.isArray(d.sections)) return null;

  let rowBudget = MAX_ROWS;
  const sections: ExportSection[] = [];
  for (const item of d.sections.slice(0, 100)) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    const title = text(s.title, 200) || undefined;
    if (s.type === "table" && Array.isArray(s.columns) && Array.isArray(s.rows)) {
      const columns = s.columns.slice(0, MAX_COLUMNS).map((c) => text(c, 200));
      const rows = s.rows
        .slice(0, Math.max(0, rowBudget))
        .filter(Array.isArray)
        .map((r) => (r as unknown[]).slice(0, columns.length).map(cell));
      rowBudget -= rows.length;
      sections.push({ type: "table", title, columns, rows, empty: text(s.empty, 300) || undefined });
    } else if (s.type === "fields" && Array.isArray(s.fields)) {
      const fields = s.fields
        .slice(0, 500)
        .filter((f): f is unknown[] => Array.isArray(f) && f.length >= 2)
        .map((f): [string, ExportCell] => [text(f[0], 200), cell(f[1])]);
      sections.push({ type: "fields", title, fields });
    } else if (s.type === "text") {
      sections.push({ type: "text", title, text: text(s.text, 50_000) });
    }
  }

  return {
    title: d.title.slice(0, 200) || "Export",
    subtitle: text(d.subtitle, 300) || undefined,
    filename: text(d.filename, 120),
    sections,
  };
}

async function render(doc: ExportDoc, format: ExportFormat): Promise<Uint8Array | string> {
  switch (format) {
    case "xlsx":
      return new Uint8Array(await renderXlsx(doc));
    case "docx":
      return new Uint8Array(await renderDocx(doc));
    case "pdf":
      return new Uint8Array(await renderToBuffer(<ExportDocumentPdf doc={doc} />));
    case "csv":
      return renderCsv(doc);
    case "txt":
      return renderTxt(doc);
  }
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user || (!user.isStaff && user.approvedRoles.length === 0)) {
    return new Response("Sign in to download.", { status: 401 });
  }

  const body = await req.text();
  if (body.length > MAX_BYTES) {
    return new Response("That is too much to download at once.", { status: 413 });
  }

  let payload: { format?: unknown; doc?: unknown };
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response("Bad request.", { status: 400 });
  }

  const format = EXPORT_FORMATS.find((f) => f === payload.format);
  const doc = parseDoc(payload.doc);
  if (!format || !doc) return new Response("Bad request.", { status: 400 });

  let file: Uint8Array | string;
  try {
    file = await render(doc, format);
  } catch (err) {
    console.error("[export]", format, err);
    return new Response("Could not build that file.", { status: 500 });
  }

  const name = fileSlug(doc.filename || doc.title).replace(/^-+|-+$/g, "") || "export";
  return new Response(file as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": MIME[format],
      "Content-Disposition": `attachment; filename="${name}.${format}"`,
      "Cache-Control": "no-store",
    },
  });
}
