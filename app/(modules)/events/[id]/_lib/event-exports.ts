import { fighterLabel, type EventDetail } from "./event-detail";
import { fileSlug } from "@/app/api/_lib/slug";
import { fmtDateLong } from "@/lib/format-utils";
import { tableSection, type ExportDoc, type ExportSection } from "@/lib/export/types";
import { NO_WINNER_LABEL, type Bout, type EventRow } from "@/lib/db/types";

// Download docs shared by more than one event tab. Each tab adds its own
// DownloadMenu and builds the doc from what it already loaded.

type EventHead = Pick<EventRow, "name" | "event_date" | "venue" | "city" | "state">;

// "March 3, 2027 · The Dome · Tulsa, OK" under every event download's title.
export function eventSubtitle(event: EventHead): string {
  return [
    fmtDateLong(event.event_date),
    event.venue,
    [event.city, event.state].filter(Boolean).join(", "),
  ]
    .filter(Boolean)
    .join(" · ");
}

// A doc for one event: "<What> — <Event name>", with a matching file name.
export function eventDoc(event: EventHead, what: string, sections: ExportSection[]): ExportDoc {
  return {
    title: `${what} — ${event.name}`,
    subtitle: eventSubtitle(event),
    filename: `${fileSlug(what)}-${fileSlug(event.name)}-${event.event_date}`,
    sections,
  };
}

export function boutResultText(b: Bout, red: string, blue: string): string {
  if (!b.result) return "";
  const outcome =
    b.result === "red"
      ? `${red} def. ${blue}`
      : b.result === "blue"
        ? `${blue} def. ${red}`
        : b.result === "draw"
          ? "Draw"
          : b.result === "no_contest"
            ? "No contest"
            : b.result === "exhibition"
              ? NO_WINNER_LABEL
              : b.result;
  const how = [
    b.method ? `via ${b.method.replace(/_/g, " ")}` : null,
    b.round_finished ? `R${b.round_finished}` : null,
    b.time_finished ? `(${b.time_finished})` : null,
  ]
    .filter(Boolean)
    .join(" ");
  return how ? `${outcome} ${how}` : outcome;
}

// The fight card in bout order, one row per bout.
export function fightCardSection(
  { bouts, fighterMap }: Pick<EventDetail, "bouts" | "fighterMap">,
  title?: string,
): ExportSection {
  const corner = (id: string | null) => (id ? fighterMap.get(id) : null);
  return tableSection(
    title,
    bouts.map((b, i) => ({ b, n: b.bout_order ?? i + 1 })),
    {
      "Bout": ({ n }) => n,
      "Time": ({ b }) => b.scheduled_start_time,
      "Red corner": ({ b }) => fighterLabel(corner(b.red_corner_fighter_id)),
      "Blue corner": ({ b }) => fighterLabel(corner(b.blue_corner_fighter_id)),
      "Sport": ({ b }) => b.sport,
      "Class": ({ b }) => (b.bout_class === "pro" ? "Pro" : b.bout_class === "amateur" ? "Amateur" : b.bout_class),
      "Weight class": ({ b }) => b.weight_class,
      "Contract weight (lbs)": ({ b }) => b.contracted_weight_lbs,
      "Rounds": ({ b }) => (b.rounds ? `${b.rounds} x ${b.round_length_minutes ?? 3} min` : ""),
      "Result": ({ b }) =>
        boutResultText(
          b,
          corner(b.red_corner_fighter_id)?.full_name ?? "Red",
          corner(b.blue_corner_fighter_id)?.full_name ?? "Blue",
        ),
      "Notes": ({ b }) => b.notes,
    },
    "No bouts yet.",
  );
}

export function fightCardDoc(detail: Pick<EventDetail, "event" | "bouts" | "fighterMap">): ExportDoc {
  return eventDoc(detail.event, "Fight card", [fightCardSection(detail)]);
}
