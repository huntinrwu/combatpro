import { cellText, type ExportDoc, type ExportSection } from "./types";

type TableSection = Extract<ExportSection, { type: "table" }>;

// Relative column widths for page formats (PDF, Word): wider for columns
// that hold longer text, within limits so one long note can't squeeze the
// rest of the row.
export function columnWeights(s: TableSection): number[] {
  return s.columns.map((c, i) => {
    let longest = c.length;
    let sum = 0;
    for (const r of s.rows) {
      const len = cellText(r[i]).length;
      sum += len;
      if (len > longest) longest = len;
    }
    const avg = s.rows.length ? sum / s.rows.length : 0;
    // Lean on the average so a single outlier doesn't set the width.
    const want = Math.max(c.length, avg * 1.3, Math.min(longest, 14));
    return Math.min(34, Math.max(5, want));
  });
}

// Tables with many columns read better on a landscape page.
export function isWide(doc: ExportDoc): boolean {
  return doc.sections.some((s) => s.type === "table" && s.columns.length > 6);
}
