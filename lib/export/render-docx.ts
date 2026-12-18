import {
  AlignmentType,
  Document,
  Footer,
  HeadingLevel,
  PageNumber,
  PageOrientation,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
} from "docx";

import { cellText, type ExportDoc, type ExportSection } from "./types";
import { columnWeights, isWide } from "./layout";

const GRAY = "525252";
const FONT = "Calibri";

// Multi-line values become line breaks inside one paragraph.
function runs(text: string, opts: { bold?: boolean; color?: string; size?: number } = {}) {
  return text.split(/\r?\n/).map(
    (line, i) =>
      new TextRun({ text: line, break: i > 0 ? 1 : undefined, font: FONT, ...opts }),
  );
}

function cell(text: string, widthPct: number, header = false) {
  return new TableCell({
    width: { size: widthPct, type: WidthType.PERCENTAGE },
    shading: header ? { type: ShadingType.CLEAR, fill: "F0F0F0", color: "auto" } : undefined,
    margins: { top: 60, bottom: 60, left: 90, right: 90 },
    children: [
      new Paragraph({
        children: runs(text, { bold: header, size: 18, color: header ? GRAY : undefined }),
      }),
    ],
  });
}

function sectionBlocks(s: ExportSection): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  if (s.title) {
    out.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 280, after: 100 },
        children: runs(s.title, { bold: true, size: 24 }),
      }),
    );
  }
  if (s.type === "text") {
    for (const para of s.text.split(/\n{2,}/)) {
      out.push(new Paragraph({ spacing: { after: 120 }, children: runs(para, { size: 21 }) }));
    }
  } else if (s.type === "fields") {
    out.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        layout: TableLayoutType.FIXED,
        rows: s.fields.map(
          ([k, v]) =>
            new TableRow({ children: [cell(k, 30, true), cell(cellText(v), 70)] }),
        ),
      }),
    );
  } else if (s.rows.length === 0) {
    out.push(
      new Paragraph({
        children: runs(s.empty ?? "Nothing to show.", { color: GRAY, size: 21 }),
      }),
    );
  } else {
    const weights = columnWeights(s);
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const pct = weights.map((w) => (w / total) * 100);
    out.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        layout: TableLayoutType.FIXED,
        rows: [
          new TableRow({
            tableHeader: true,
            children: s.columns.map((c, i) => cell(c, pct[i], true)),
          }),
          ...s.rows.map(
            (r) =>
              new TableRow({
                cantSplit: true,
                children: s.columns.map((_, i) => cell(cellText(r[i]), pct[i])),
              }),
          ),
        ],
      }),
    );
  }
  return out;
}

export async function renderDocx(doc: ExportDoc): Promise<Buffer> {
  const today = new Date().toLocaleDateString("en-US", { dateStyle: "long" });
  const children: (Paragraph | Table)[] = [
    new Paragraph({
      children: runs("COMBATPRO", { bold: true, size: 16, color: GRAY }),
    }),
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { after: 60 },
      children: runs(doc.title, { bold: true, size: 36 }),
    }),
    new Paragraph({
      spacing: { after: 200 },
      children: runs([doc.subtitle, `Downloaded ${today}`].filter(Boolean).join(" · "), {
        color: GRAY,
        size: 20,
      }),
    }),
    ...doc.sections.flatMap(sectionBlocks),
  ];

  const file = new Document({
    creator: "CombatPro",
    title: doc.title,
    sections: [
      {
        properties: {
          page: {
            size: {
              orientation: isWide(doc) ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            margin: { top: 900, bottom: 900, left: 900, right: 900 },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({ text: `${doc.title} · Page `, font: FONT, size: 16, color: GRAY }),
                  new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: GRAY }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(file);
}
