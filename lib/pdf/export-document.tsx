import { Document, Page, Text, View } from "@react-pdf/renderer";

import { BrandLockup } from "./brand-mark";
import { KV } from "./parts";
import { colors, fmtDate, styles } from "./theme";
import { columnWeights, isWide } from "@/lib/export/layout";
import { cellText, type ExportDoc, type ExportSection } from "@/lib/export/types";

// The built-in PDF fonts only cover Latin-1. Swap the common typographic
// characters for plain ones and drop anything else outside the range, so a
// stray emoji can't turn into a garbage glyph.
function latin(s: string): string {
  return s
    .replace(/[‘’′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[–—−]/g, "-")
    .replace(/…/g, "...")
    .replace(/•/g, "·")
    .replace(/[   ]/g, " ")
    .replace(/[^\x09\x0A\x0D\x20-\x7E¡-ÿ]/g, "");
}

function Section({ s, wide }: { s: ExportSection; wide: boolean }) {
  return (
    <View>
      {s.title && (
        // Keep a heading with the first lines of what it introduces.
        <Text style={styles.sectionTitle} minPresenceAhead={40}>
          {latin(s.title)}
        </Text>
      )}
      {s.type === "text" && <Text>{latin(s.text)}</Text>}
      {s.type === "fields" &&
        s.fields.map(([k, v], i) => (
          <KV key={i} k={latin(k)}>
            {latin(cellText(v)) || "-"}
          </KV>
        ))}
      {s.type === "table" && <TableBlock s={s} wide={wide} />}
    </View>
  );
}

function TableBlock({
  s,
  wide,
}: {
  s: Extract<ExportSection, { type: "table" }>;
  wide: boolean;
}) {
  if (s.rows.length === 0) {
    return <Text style={{ color: colors.grayLight }}>{latin(s.empty ?? "Nothing to show.")}</Text>;
  }
  const weights = columnWeights(s);
  const last = s.columns.length - 1;
  // Smaller type as columns pile up, so wide rosters still fit the page.
  const fontSize = s.columns.length > (wide ? 11 : 7) ? 7 : s.columns.length > 5 ? 8 : 9;
  const cellStyle = (i: number) => [
    i === last ? styles.tCellLast : styles.tCell,
    { flex: weights[i], padding: 4 },
  ];

  return (
    <View style={[styles.table, { fontSize }]}>
      <View style={[styles.tRow, styles.tHead, { fontSize: fontSize - 1 }]} fixed>
        {s.columns.map((c, i) => (
          <Text key={i} style={cellStyle(i)}>
            {latin(c)}
          </Text>
        ))}
      </View>
      {s.rows.map((r, ri) => (
        <View
          key={ri}
          style={ri === s.rows.length - 1 ? styles.tRowLast : styles.tRow}
          wrap={false}
        >
          {s.columns.map((_, i) => (
            <Text key={i} style={cellStyle(i)}>
              {latin(cellText(r[i]))}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

// Any ExportDoc as a branded PDF, in the same look as the bout paperwork.
export function ExportDocumentPdf({ doc }: { doc: ExportDoc }) {
  const wide = isWide(doc);
  return (
    <Document title={doc.title} creator="CombatPro">
      <Page
        size="LETTER"
        orientation={wide ? "landscape" : "portrait"}
        style={[styles.page, { paddingBottom: 48 }]}
      >
        <View style={styles.brandBar}>
          <BrandLockup />
          <Text style={styles.docKind}>{fmtDate(new Date().toISOString())}</Text>
        </View>

        <Text style={styles.title}>{latin(doc.title)}</Text>
        {doc.subtitle ? (
          <Text style={styles.subtitle}>{latin(doc.subtitle)}</Text>
        ) : (
          <View style={{ height: 6 }} />
        )}

        {doc.sections.map((s, i) => (
          <Section key={i} s={s} wide={wide} />
        ))}

        <View style={styles.footer} fixed>
          <Text>{latin(doc.title)}</Text>
          <Text
            render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
          />
        </View>
      </Page>
    </Document>
  );
}
