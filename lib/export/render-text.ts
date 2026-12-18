import { cellText, type ExportCell, type ExportDoc } from "./types";

// RFC 4180: quote a value holding a quote, comma or line break. Text that a
// spreadsheet would run as a formula (=..., @..., +SUM(...) is prefixed with '
// so it shows as text; phone numbers and negative amounts are left alone.
function csvCell(raw: ExportCell): string {
  if (typeof raw === "number") return String(raw);
  let s = cellText(raw);
  if (/^(=|@|[+\-]\s*[A-Za-z(])/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

const csvLine = (cells: ExportCell[]) => cells.map(csvCell).join(",");

export function renderCsv(doc: ExportDoc): string {
  const lines: string[] = [];
  // One plain table is the common case, and the one people re-import: give
  // them just the header row and the data.
  const only = doc.sections.length === 1 ? doc.sections[0] : null;
  if (only?.type === "table") {
    lines.push(csvLine(only.columns));
    for (const r of only.rows) lines.push(csvLine(r));
  } else {
    lines.push(csvLine([doc.title]));
    if (doc.subtitle) lines.push(csvLine([doc.subtitle]));
    for (const s of doc.sections) {
      lines.push("");
      if (s.title) lines.push(csvLine([s.title]));
      if (s.type === "table") {
        lines.push(csvLine(s.columns));
        if (s.rows.length === 0 && s.empty) lines.push(csvLine([s.empty]));
        for (const r of s.rows) lines.push(csvLine(r));
      } else if (s.type === "fields") {
        for (const f of s.fields) lines.push(csvLine(f));
      } else {
        lines.push(csvLine([s.text]));
      }
    }
  }
  // The BOM makes Excel read the file as UTF-8, so accented names survive.
  return "﻿" + lines.join("\r\n") + "\r\n";
}

const MAX_COL = 40;

function clip(s: string, width: number): string {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > width ? flat.slice(0, width - 1) + "…" : flat;
}

export function renderTxt(doc: ExportDoc): string {
  const out: string[] = [];
  out.push(doc.title.toUpperCase());
  out.push("=".repeat(Math.min(doc.title.length, 78)));
  if (doc.subtitle) out.push(doc.subtitle);
  out.push(`Downloaded ${new Date().toLocaleDateString("en-US", { dateStyle: "long" })}`);

  for (const s of doc.sections) {
    out.push("");
    if (s.title) {
      out.push(s.title);
      out.push("-".repeat(Math.min(s.title.length, 78)));
    }
    if (s.type === "text") {
      out.push(s.text);
    } else if (s.type === "fields") {
      const w = Math.max(...s.fields.map(([k]) => k.length), 0);
      for (const [k, v] of s.fields) out.push(`${(k + ":").padEnd(w + 2)}${cellText(v)}`);
    } else if (s.rows.length === 0) {
      out.push(s.empty ?? "Nothing to show.");
    } else {
      const widths = s.columns.map((c, i) =>
        Math.min(
          MAX_COL,
          Math.max(c.length, ...s.rows.map((r) => clip(cellText(r[i]), MAX_COL).length)),
        ),
      );
      const line = (cells: ExportCell[]) =>
        widths
          .map((w, i) => clip(cellText(cells[i]), w).padEnd(w))
          .join("  ")
          .trimEnd();
      out.push(line(s.columns));
      out.push(widths.map((w) => "-".repeat(w)).join("  "));
      for (const r of s.rows) out.push(line(r));
      out.push(`(${s.rows.length} ${s.rows.length === 1 ? "row" : "rows"})`);
    }
  }
  // BOM for the same reason as the CSV: older Windows editors assume ANSI.
  return "﻿" + out.join("\r\n") + "\r\n";
}
