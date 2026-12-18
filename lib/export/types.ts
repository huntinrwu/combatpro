// A page describes what it shows as an ExportDoc; the Download button sends
// that to /api/export, which turns it into a file. Because the doc is built
// from data the page already loaded, a download can never hold more than the
// person could see on screen.

export type ExportCell = string | number | null | undefined;

export type ExportSection =
  // Rows and columns: a roster, a fight card, a ledger.
  | {
      type: "table";
      title?: string;
      columns: string[];
      rows: ExportCell[][];
      // Shown instead of the table when there are no rows.
      empty?: string;
    }
  // Label / value pairs: a profile, an event summary.
  | { type: "fields"; title?: string; fields: [label: string, value: ExportCell][] }
  // Free text: notes, a bio.
  | { type: "text"; title?: string; text: string };

export type ExportDoc = {
  title: string;
  subtitle?: string;
  // File name without the extension, e.g. "fighter-roster".
  filename: string;
  sections: ExportSection[];
};

export const EXPORT_FORMATS = ["xlsx", "csv", "pdf", "docx", "txt"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_FORMAT_LABELS: Record<ExportFormat, string> = {
  xlsx: "Excel spreadsheet (.xlsx)",
  csv: "CSV spreadsheet (.csv)",
  pdf: "PDF document (.pdf)",
  docx: "Word document (.docx)",
  txt: "Plain text (.txt)",
};

// Blank for nothing, otherwise the value as text.
export function cellText(v: ExportCell): string {
  if (v === null || v === undefined) return "";
  return String(v);
}

// Drops empty values so builders can pass optional fields straight through.
export function fields(
  pairs: [string, ExportCell | boolean][],
): [string, ExportCell][] {
  const out: [string, ExportCell][] = [];
  for (const [k, v] of pairs) {
    if (v === null || v === undefined || v === "") continue;
    out.push([k, typeof v === "boolean" ? (v ? "Yes" : "No") : v]);
  }
  return out;
}

// Section builders that leave themselves out when there is nothing to say,
// so pages can list every section without checking each one.
export function fieldsSection(
  title: string | undefined,
  pairs: [string, ExportCell | boolean][],
): ExportSection[] {
  const f = fields(pairs);
  return f.length ? [{ type: "fields", title, fields: f }] : [];
}

export function textSection(title: string, text: string | null | undefined): ExportSection[] {
  const t = text?.trim();
  return t ? [{ type: "text", title, text: t }] : [];
}

export function tableSection<T>(
  title: string | undefined,
  items: readonly T[],
  columns: { [header: string]: (item: T) => ExportCell | boolean },
  empty?: string,
): ExportSection {
  const headers = Object.keys(columns);
  return {
    type: "table",
    title,
    columns: headers,
    rows: items.map((item) =>
      headers.map((h) => {
        const v = columns[h](item);
        return typeof v === "boolean" ? (v ? "Yes" : "No") : v;
      }),
    ),
    empty,
  };
}
