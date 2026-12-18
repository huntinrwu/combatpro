import ExcelJS from "exceljs";

import { cellText, type ExportCell, type ExportDoc } from "./types";

// Sheet names: 31 characters at most, none of \ / ? * [ ] :, and unique.
function sheetName(raw: string, used: Set<string>): string {
  const base = raw.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || "Sheet";
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) {
    const suffix = ` (${n})`;
    name = base.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(name.toLowerCase());
  return name;
}

// Numbers stay numbers so they can be summed. Everything else is written as
// text, which also keeps a value like "=1+1" from being run as a formula.
const value = (v: ExportCell): string | number => (typeof v === "number" ? v : cellText(v));

const HEADER_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FF0A0A0A" },
};

function fitColumns(ws: ExcelJS.Worksheet, min = 8, max = 60) {
  ws.columns.forEach((col) => {
    let width = min;
    col.eachCell?.({ includeEmpty: false }, (cell) => {
      const longest = cellText(cell.value as ExportCell)
        .split("\n")
        .reduce((m, l) => Math.max(m, l.length), 0);
      width = Math.max(width, longest + 2);
    });
    col.width = Math.min(max, width);
  });
}

export async function renderXlsx(doc: ExportDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "CombatPro";
  wb.created = new Date();
  const used = new Set<string>();

  const tables = doc.sections.filter((s) => s.type === "table");
  const rest = doc.sections.filter((s) => s.type !== "table");

  // Profile-style details and notes share one sheet, ahead of the tables.
  if (rest.length > 0) {
    const ws = wb.addWorksheet(sheetName(tables.length ? "Summary" : doc.title, used));
    ws.addRow([doc.title]).font = { bold: true, size: 14 };
    if (doc.subtitle) ws.addRow([doc.subtitle]).font = { color: { argb: "FF525252" } };
    for (const s of rest) {
      ws.addRow([]);
      if (s.title) ws.addRow([s.title]).font = { bold: true };
      if (s.type === "fields") {
        for (const [k, v] of s.fields) {
          const row = ws.addRow([k, value(v)]);
          row.getCell(1).font = { color: { argb: "FF525252" } };
          row.getCell(2).alignment = { wrapText: true, vertical: "top", horizontal: "left" };
        }
      } else if (s.type === "text") {
        ws.addRow(["", s.text]).getCell(2).alignment = { wrapText: true, vertical: "top" };
      }
    }
    ws.getColumn(1).width = 28;
    ws.getColumn(2).width = 70;
  }

  tables.forEach((s, i) => {
    if (s.type !== "table") return;
    const ws = wb.addWorksheet(
      sheetName(s.title ?? (tables.length === 1 ? doc.title : `Table ${i + 1}`), used),
    );
    const header = ws.addRow(s.columns);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.eachCell((c) => {
      c.fill = HEADER_FILL;
    });
    for (const r of s.rows) {
      // Pad short rows so every column is present.
      ws.addRow(s.columns.map((_, c) => value(r[c])));
    }
    if (s.rows.length === 0 && s.empty) ws.addRow([s.empty]);
    ws.views = [{ state: "frozen", ySplit: 1 }];
    if (s.columns.length > 0) {
      ws.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: s.columns.length },
      };
    }
    fitColumns(ws);
  });

  if (wb.worksheets.length === 0) wb.addWorksheet(sheetName(doc.title, used));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
