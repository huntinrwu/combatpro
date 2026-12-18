import { fileSlug } from "@/app/api/_lib/slug";
import {
  COACH_ROLE_LABELS,
  FIGHT_CONFIDENCE_META,
  MEDICAL_RECORD_KINDS,
  SPORTS,
  fighterClearanceSummary,
  type CoachRole,
  type EventRosterEntry,
  type Fighter,
  type FighterClassPreference,
  type FighterMedicalRecord,
  type FighterWeightLogEntry,
  type FightRecord,
  type Promotion,
} from "@/lib/db/types";
import {
  fieldsSection,
  tableSection,
  textSection,
  type ExportCell,
  type ExportDoc,
  type ExportSection,
} from "@/lib/export/types";
import { ageFromDob, fmtDateShort, fmtDateTime } from "@/lib/format-utils";
import { CLEARANCE_STATUS_META } from "@/lib/ui-config";
import { cmToFeetIn, cmToIn, toNum } from "@/lib/units";
import { weightClassFor } from "@/lib/weight-classes";

// Download docs for the fighter pages. Every builder takes only what its page
// already loaded and shows, so a download never holds more than the screen.

// "boxing" → "Boxing", "no_contest" → "No contest".
export function capitalize(s: string | null | undefined): string {
  if (!s) return "";
  const t = s.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

type RosterFighter = Pick<
  Fighter,
  | "full_name"
  | "nickname"
  | "primary_sport"
  | "weight_class"
  | "pro_wins"
  | "pro_losses"
  | "pro_draws"
  | "am_wins"
  | "am_losses"
  | "am_draws"
>;

// The columns every fighter list shows (the registry, a gym's roster).
export function fighterRosterColumns<T extends RosterFighter>(): {
  [header: string]: (f: T) => ExportCell;
} {
  return {
    "Name": (f) => f.full_name,
    "Nickname": (f) => f.nickname,
    "Sport": (f) => capitalize(f.primary_sport),
    "Weight class": (f) => f.weight_class,
    "Pro record": (f) => `${f.pro_wins}-${f.pro_losses}-${f.pro_draws}`,
    "Amateur record": (f) => `${f.am_wins}-${f.am_losses}-${f.am_draws}`,
  };
}

type ReportEvent = Pick<
  EventRosterEntry,
  "weight_class" | "competing_as" | "target_weight_lbs" | "status" | "notes"
> & { event: { name: string; event_date: string } | null };

type ReportPromotion = {
  promotion: Pick<Promotion, "name" | "abbreviation">;
  count: number;
  lastDate: string;
};

// Everything the fighter profile shows, section by section and in the order
// the viewer sorted each list. `isStaff` only picks which fight-record columns
// go in: staff see the editable ledger, everyone else the read-only table.
export function fighterReportDoc({
  fighter,
  coachRoles,
  gymName,
  isStaff,
  events,
  records,
  promotions,
  weightLog,
  classPrefs,
  medicalRecords,
}: {
  fighter: Fighter;
  coachRoles: { role: CoachRole | null; is_owner: boolean; gym: { name: string } | null }[];
  gymName: string | null;
  isStaff: boolean;
  events: ReportEvent[];
  records: FightRecord[];
  promotions: ReportPromotion[];
  weightLog: FighterWeightLogEntry[];
  classPrefs: FighterClassPreference[];
  // Newest first, as the medical card needs them.
  medicalRecords: FighterMedicalRecord[];
}): ExportDoc {
  const height = cmToFeetIn(fighter.height_cm);
  const walking = toNum(fighter.walking_weight_lbs);
  const roles = coachRoles
    .map((c) => {
      const label = [c.role ? COACH_ROLE_LABELS[c.role] : null, c.is_owner ? "Owner" : null]
        .filter(Boolean)
        .join(" & ");
      return c.gym ? `${label} · ${c.gym.name}` : label;
    })
    .filter(Boolean)
    .join("; ");

  const recordColumns: { [header: string]: (r: FightRecord) => ExportCell } = isStaff
    ? {
        "Date": (r) => fmtDateShort(r.fight_date),
        "Opponent": (r) => r.opponent_name,
        "Result": (r) => capitalize(r.result),
        "Method": (r) => r.method,
        "Round": (r) => r.round_finished,
        "Level": (r) => (r.is_pro ? "Pro" : "Amateur"),
        "Event": (r) => r.event_name,
        "Confidence": (r) => FIGHT_CONFIDENCE_META[r.confidence].label,
      }
    : {
        "Date": (r) => fmtDateShort(r.fight_date),
        "Event": (r) => r.event_name,
        "Opponent": (r) => r.opponent_name,
        "Level": (r) => (r.is_pro ? "Pro" : "Amateur"),
        "Weight class": (r) => r.weight_class,
        "Sport": (r) => capitalize(r.sport),
        "Result": (r) => capitalize(r.result),
        "Method": (r) => r.method,
        "Round": (r) => r.round_finished,
        "Time": (r) => r.time_finished,
        "Confidence": (r) => FIGHT_CONFIDENCE_META[r.confidence].label,
        "Source": (r) => r.source_label,
      };

  const summary = fighterClearanceSummary(medicalRecords);
  const kindLabel = (kind: string) =>
    MEDICAL_RECORD_KINDS.find((k) => k.value === kind)?.label ?? kind;
  // The card only lists a kind's history once it has more than one record.
  const historyCount = new Map<string, number>();
  for (const r of medicalRecords) historyCount.set(r.kind, (historyCount.get(r.kind) ?? 0) + 1);
  const history = medicalRecords.filter((r) => (historyCount.get(r.kind) ?? 0) > 1);

  const prefBySport = new Map(classPrefs.map((p) => [p.sport as string, p]));
  const prefs = SPORTS.flatMap((s) => {
    const p = prefBySport.get(s);
    return p ? [p] : [];
  });

  const sections: ExportSection[] = [
    ...fieldsSection("Profile", [
      ["Name", fighter.full_name],
      ["Nickname", fighter.nickname],
      ["Sport", capitalize(fighter.primary_sport)],
      ["Also", roles],
      ["Age", ageFromDob(fighter.date_of_birth)],
      ["Date of birth", fighter.date_of_birth ? fmtDateShort(fighter.date_of_birth) : null],
      ["Gender", capitalize(fighter.gender)],
      ["Nationality", fighter.nationality],
      ["Hometown", fighter.hometown],
      ["Gym", gymName],
      ["Weight class", fighter.weight_class],
      ["Walking weight (lbs)", walking],
      ["Stance", capitalize(fighter.stance)],
      [
        "Height",
        fighter.height_cm && height
          ? `${height.feet}'${height.inches}" (${Math.round(fighter.height_cm)} cm)`
          : null,
      ],
      [
        "Reach",
        fighter.reach_cm
          ? `${Math.round(cmToIn(fighter.reach_cm) ?? 0)} in (${Math.round(fighter.reach_cm)} cm)`
          : null,
      ],
    ]),
    ...fieldsSection("Record", [
      ["Pro record (W-L-D)", `${fighter.pro_wins}-${fighter.pro_losses}-${fighter.pro_draws}`],
      ["Amateur record (W-L-D)", `${fighter.am_wins}-${fighter.am_losses}-${fighter.am_draws}`],
      ["Exhibitions", (fighter.exhibitions ?? 0) > 0 ? fighter.exhibitions : null],
    ]),
    ...fieldsSection("Contact", [
      ["Email", fighter.contact_email],
      ["Phone", fighter.contact_phone],
    ]),
    ...textSection("Notes", fighter.notes),
  ];

  // The page leaves the Events card out altogether when there are none.
  if (events.length > 0) {
    sections.push(
      tableSection("Events", events, {
        "Event": (r) => r.event?.name,
        "Date": (r) => (r.event ? fmtDateShort(r.event.event_date) : null),
        "Weight class": (r) => capitalize(r.weight_class),
        "Target weight (lbs)": (r) => toNum(r.target_weight_lbs),
        "Competing as": (r) =>
          r.competing_as === "pro" ? "Pro" : r.competing_as === "amateur" ? "Amateur" : "",
        "Status": (r) => (r.status === "withdrawn" ? "Withdrawn" : ""),
        "Notes": (r) => r.notes,
      }),
    );
  }

  sections.push(
    tableSection("Fight record", records, recordColumns, "No bout-by-bout records yet."),
    tableSection(
      "Promotions fought under",
      promotions,
      {
        "Promotion": (p) => p.promotion.name,
        "Abbreviation": (p) => p.promotion.abbreviation,
        "Bouts": (p) => p.count,
        "Last appeared": (p) => (p.lastDate ? fmtDateShort(p.lastDate) : null),
      },
      "No CombatPro-tracked bouts under a registered promotion yet.",
    ),
    ...fieldsSection("Weight tracking", [
      ["Current walking weight (lbs)", walking],
      [
        "Updated",
        fighter.walking_weight_updated_at ? fmtDateTime(fighter.walking_weight_updated_at) : null,
      ],
    ]),
  );
  if (weightLog.length > 0) {
    sections.push(
      tableSection("Weight log", weightLog, {
        "When": (e) => fmtDateTime(e.recorded_at),
        "Weight (lbs)": (e) => toNum(e.weight_lbs),
        "Source": (e) => e.source,
        "Notes": (e) => e.notes,
      }),
    );
  }

  sections.push(
    tableSection(
      "Class preferences (per sport)",
      prefs,
      {
        "Sport": (p) => capitalize(p.sport),
        "Preferred class": (p) => p.class_name,
        "Class at walking weight": (p) => {
          const derived = walking != null ? weightClassFor(p.sport, walking) : null;
          return derived && derived !== p.class_name ? derived : "";
        },
      },
      "No preferences set.",
    ),
    ...textSection("Licenses & sanctioning IDs", fighter.licenses),
    ...fieldsSection("Medical clearance summary", [
      ["Overall", CLEARANCE_STATUS_META[summary.worstStatus].label],
      ["Active", summary.counts.active],
      ["Expiring", summary.counts.expiring],
      ["Expired", summary.counts.expired],
      ["Missing", summary.counts.missing],
    ]),
    tableSection("Medical clearances", summary.perKind, {
      "Clearance": (p) => kindLabel(p.kind),
      "Status": (p) => CLEARANCE_STATUS_META[p.status].label,
      "Issued": (p) => (p.record ? fmtDateShort(p.record.issued_on) : null),
      "Expires": (p) => (p.record?.expires_on ? fmtDateShort(p.record.expires_on) : null),
      "Physician": (p) => p.record?.issuing_physician,
      "Facility": (p) => p.record?.issuing_facility,
      "Reference": (p) => p.record?.reference,
      "Notes": (p) => p.record?.notes,
    }),
  );
  if (history.length > 0) {
    sections.push(
      tableSection("Medical clearance history", history, {
        "Clearance": (r) => kindLabel(r.kind),
        "Issued": (r) => fmtDateShort(r.issued_on),
        "Expires": (r) => (r.expires_on ? fmtDateShort(r.expires_on) : null),
        "Physician": (r) => r.issuing_physician,
      }),
    );
  }

  return {
    title: `Fighter report — ${fighter.full_name}`,
    subtitle: [capitalize(fighter.primary_sport), fighter.weight_class, gymName]
      .filter(Boolean)
      .join(" · "),
    filename: `fighter-report-${fileSlug(fighter.full_name)}`,
    sections,
  };
}
