"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { saveFighterNotes, saveMatchBoard } from "../../fighters/actions";
import { GripVertical, Plus, StickyNote, Wand2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/form-field";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  MATCH_KEYS,
  MATCH_KEY_LABELS,
  arrangeFighters,
  pairFlags,
  parseBoard,
  type Candidate,
  type MatchKey,
  type MatchmakingSettings,
} from "@/lib/matchmaking";

type Slot = string | null;
type Board = { priorities: MatchKey[]; pairs: [Slot, Slot][]; bench: string[] };
type Target =
  | { type: "fighter"; id: string }
  | { type: "slot"; pair: number; side: 0 | 1 }
  | { type: "bench" };

function fresh(candidates: Candidate[], s: MatchmakingSettings, priorities: MatchKey[] = []): Board {
  const { pairs, unpaired } = arrangeFighters(candidates, s, priorities);
  return { priorities, pairs, bench: unpaired };
}

// The saved board can be older than the roster: drop fighters who have left
// (or been booked) and put new arrivals with the unpaired.
function reconcile(board: Board, candidates: Candidate[]): Board {
  const known = new Set(candidates.map((c) => c.id));
  const seen = new Set<string>();
  const keep = (id: Slot): Slot => {
    if (!id || !known.has(id) || seen.has(id)) return null;
    seen.add(id);
    return id;
  };
  const pairs = board.pairs
    .map((p) => [keep(p[0]), keep(p[1])] as [Slot, Slot])
    .filter((p) => p[0] || p[1]);
  const bench = board.bench.map(keep).filter((id): id is string => id != null);
  for (const c of candidates) if (!seen.has(c.id)) bench.push(c.id);
  return { priorities: board.priorities, pairs, bench };
}

function load(key: string): Board | null {
  try {
    return parseBoard(JSON.parse(window.localStorage.getItem(key) ?? "null"));
  } catch {
    return null;
  }
}

function boutHref(eventId: string, a: Candidate, b: Candidate): string {
  const q = new URLSearchParams({ red: a.fighterId, blue: b.fighterId });
  const weights = [a.targetWeightLbs, b.targetWeightLbs].filter((w): w is number => w != null);
  if (weights.length > 0) q.set("lbs", String(Math.max(...weights)));
  const wc = a.weightClass ?? b.weightClass;
  if (wc) q.set("wc", wc);
  if (a.competingAs === b.competingAs) q.set("cls", a.competingAs);
  return `/events/${eventId}/bouts/new?${q}`;
}

// The matchmaking board: fighters who still need an opponent, lined up in
// pairs. Auto-match sets the fights in one click, or the matchmaker picks
// what to line fighters up by; then they drag (or tap) fighters between
// pairings and move bouts up and down. The arrangement is kept in this browser until
// the bouts are created.
export default function MatchBoardInner({
  eventId,
  candidates,
  settings,
  canEdit,
  savedBoard,
}: {
  eventId: string;
  candidates: Candidate[];
  settings: MatchmakingSettings;
  canEdit: boolean;
  // The board last saved on the event, if any.
  savedBoard: Board | null;
}) {
  const storageKey = `combatpro-matchboard-${eventId}`;
  const [saved, setSaved] = useState<Board>(
    () => savedBoard ?? load(storageKey) ?? fresh(candidates, settings),
  );
  // Suggestions are only shown to the public once the matchmaker has saved a board.
  const [published, setPublished] = useState(savedBoard != null);
  // Fighter picked up by tapping, waiting for a place to go.
  const [picked, setPicked] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  // Bout (row) being dragged up or down, and the position it would land in.
  const [draggingRow, setDraggingRow] = useState<number | null>(null);
  const [rowOver, setRowOver] = useState<number | null>(null);

  // While anything is being dragged, scroll the page when the pointer nears
  // the top or bottom of the screen. Faster the closer it gets to the edge.
  const dragActive = dragging != null || draggingRow != null;
  useEffect(() => {
    if (!dragActive) return;
    const EDGE = 96;
    const MAX_SPEED = 22;
    let y: number | null = null;
    let frame = 0;
    const onDragOver = (e: DragEvent) => {
      y = e.clientY;
    };
    const step = () => {
      if (y != null) {
        const fromBottom = window.innerHeight - y;
        if (y < EDGE) window.scrollBy(0, -Math.ceil(((EDGE - y) / EDGE) * MAX_SPEED));
        else if (fromBottom < EDGE)
          window.scrollBy(0, Math.ceil(((EDGE - fromBottom) / EDGE) * MAX_SPEED));
      }
      frame = requestAnimationFrame(step);
    };
    document.addEventListener("dragover", onDragOver);
    frame = requestAnimationFrame(step);
    return () => {
      document.removeEventListener("dragover", onDragOver);
      cancelAnimationFrame(frame);
    };
  }, [dragActive]);
  // Roster entry whose notes are open in the dialog, and the text so far.
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ event: "", fighter: "" });
  // Notes saved during this visit, shown at once without waiting for a reload.
  const [savedNotes, setSavedNotes] = useState<
    Record<string, { event: string | null; fighter: string | null }>
  >({});

  function notesOf(c: Candidate) {
    return savedNotes[c.id] ?? { event: c.note ?? null, fighter: c.fighterNote ?? null };
  }

  function openNotes(c: Candidate) {
    const n = notesOf(c);
    setPicked(null);
    setDraft({ event: n.event ?? "", fighter: n.fighter ?? "" });
    setEditing(c.id);
  }

  function saveNotes(c: Candidate) {
    const before = savedNotes[c.id];
    const current = notesOf(c);
    const next = { event: draft.event.trim() || null, fighter: draft.fighter.trim() || null };
    setSavedNotes((n) => ({ ...n, [c.id]: next }));
    setEditing(null);
    saveFighterNotes(eventId, c.id, {
      eventNote: draft.event,
      // Only sent when changed, so an untouched general note is never rewritten.
      fighterNote: next.fighter === current.fighter ? undefined : draft.fighter,
    }).catch(() => {
      // Put back what was there, so the card never shows a note that didn't save.
      setSavedNotes((n) => {
        const reverted = { ...n };
        if (before) reverted[c.id] = before;
        else delete reverted[c.id];
        return reverted;
      });
      toast.error("Couldn't save the notes.");
    });
  }

  const byId = useMemo(() => new Map(candidates.map((c) => [c.id, c])), [candidates]);
  const board = useMemo(() => reconcile(saved, candidates), [saved, candidates]);
  // Always one empty row at the bottom to start a new pairing in.
  const rows: [Slot, Slot][] = [...board.pairs, [null, null]];

  function commit(next: Board) {
    setSaved(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Private browsing or a full disk: the board still works for this visit.
    }
    if (!canEdit) return;
    setPublished(true);
    // Saved on the event too, so other devices and the public lineup page see it.
    saveMatchBoard(eventId, next).catch(() => toast.error("Couldn't save the board."));
  }

  // Pair the fighters who have no opponent yet (not paired, or alone in a
  // pairing). Bouts already on the board are left exactly as they are.
  function autoMatch() {
    const before = board;
    const booked = new Set(board.pairs.filter((p) => p[0] && p[1]).flat());
    const open = candidates.filter((c) => !booked.has(c.id));
    const { pairs: added } = arrangeFighters(open, settings);
    setPicked(null);
    if (added.length === 0) {
      toast(
        open.filter((c) => c.weighedIn).length < 2
          ? "No new bouts. Fighters are only paired once they have weighed in."
          : "No new bouts. No one left can be matched within the rules.",
      );
      return;
    }
    const matched = new Set(added.flat());
    const next: Board = {
      priorities: board.priorities,
      // A fighter who was alone in a pairing moves to their new bout.
      pairs: [...board.pairs.filter((p) => !p.some((id) => id && matched.has(id))), ...added],
      bench: board.bench.filter((id) => !matched.has(id)),
    };
    commit(next);
    toast.success(
      `${added.length} bout${added.length === 1 ? "" : "s"} added` +
        (next.bench.length > 0 ? `, ${next.bench.length} not paired` : ""),
      { action: { label: "Undo", onClick: () => commit(before) } },
    );
  }

  // Take every pairing apart, to start again.
  function unpairAll() {
    const before = board;
    setPicked(null);
    commit({
      priorities: [],
      pairs: [],
      bench: [...board.pairs.flat().filter((id): id is string => id != null), ...board.bench],
    });
    toast.success("Everyone unpaired", {
      action: { label: "Undo", onClick: () => commit(before) },
    });
  }

  // Set every fight again from scratch, lined up by the priorities picked (or
  // by Auto-match when the last one is switched off). Undo puts the board back.
  function arrange(priorities: MatchKey[]) {
    const before = board;
    const next = fresh(candidates, settings, priorities);
    setPicked(null);
    commit(next);
    const bouts = next.pairs.length;
    toast.success(
      `${bouts} bout${bouts === 1 ? "" : "s"} set` +
        (next.bench.length > 0 ? `, ${next.bench.length} not paired` : ""),
      { action: { label: "Undo", onClick: () => commit(before) } },
    );
  }

  function togglePriority(key: MatchKey) {
    arrange(
      board.priorities.includes(key)
        ? board.priorities.filter((k) => k !== key)
        : [...board.priorities, key],
    );
  }

  function move(id: string, target: Target) {
    const pairs = rows.map((p) => [...p] as [Slot, Slot]);
    const bench = [...board.bench];
    type Loc = { pair: number; side: 0 | 1 } | { bench: number };
    const locate = (x: string): Loc | null => {
      for (let i = 0; i < pairs.length; i++) {
        if (pairs[i][0] === x) return { pair: i, side: 0 };
        if (pairs[i][1] === x) return { pair: i, side: 1 };
      }
      const b = bench.indexOf(x);
      return b >= 0 ? { bench: b } : null;
    };
    const put = (loc: Loc, value: string) => {
      if ("bench" in loc) bench[loc.bench] = value;
      else pairs[loc.pair][loc.side] = value;
    };
    const clear = (loc: Loc) => {
      if ("bench" in loc) bench.splice(loc.bench, 1);
      else pairs[loc.pair][loc.side] = null;
    };

    const from = locate(id);
    if (!from) return;
    // Dropping on an occupied slot is the same as dropping on its fighter.
    const occupant = target.type === "slot" ? pairs[target.pair]?.[target.side] : null;
    const swapWith = target.type === "fighter" ? target.id : occupant;

    if (swapWith) {
      if (swapWith === id) return;
      const to = locate(swapWith);
      if (!to) return;
      put(from, swapWith);
      put(to, id);
    } else if (target.type === "slot") {
      clear(from);
      pairs[target.pair][target.side] = id;
    } else if (target.type === "bench") {
      if ("bench" in from) return;
      clear(from);
      bench.push(id);
    }
    commit({ priorities: board.priorities, pairs: pairs.filter((p) => p[0] || p[1]), bench });
  }

  // Move a whole bout to sit before the row currently at `to`.
  function moveRow(from: number, to: number) {
    const pairs = [...board.pairs];
    const at = Math.max(0, Math.min(to > from ? to - 1 : to, pairs.length - 1));
    if (from < 0 || from >= pairs.length || at === from) return;
    const [row] = pairs.splice(from, 1);
    pairs.splice(at, 0, row);
    commit({ priorities: board.priorities, pairs, bench: board.bench });
  }

  // Tap-to-move, for touch screens and keyboards where dragging isn't available.
  function tap(target: Target) {
    if (!picked) {
      if (target.type === "fighter") setPicked(target.id);
      return;
    }
    if (target.type === "fighter" && target.id === picked) {
      setPicked(null);
      return;
    }
    move(picked, target);
    setPicked(null);
  }

  function dropProps(target: Target) {
    return {
      onDragOver: (e: React.DragEvent) => {
        if (dragging) e.preventDefault();
      },
      onDrop: (e: React.DragEvent) => {
        // A bout being dragged is handled by the list, not by the fighter under it.
        if (!dragging) return;
        e.preventDefault();
        e.stopPropagation();
        move(dragging, target);
        setDragging(null);
      },
    };
  }

  function fighterCard(id: string, corner?: "red" | "blue") {
    const c = byId.get(id);
    if (!c) return null;
    const weight =
      [c.weightClass, c.targetWeightLbs != null
        ? `${c.targetWeightLbs} lbs${c.weighedIn ? " weighed in" : ""}`
        : null]
        .filter(Boolean)
        .join(" · ") || null;
    const notes = notesOf(c);
    const hasNotes = Boolean(notes.event || notes.fighter);
    return (
      // A div, not a button: Firefox will not start a drag from a button.
      <div
        key={id}
        role="button"
        tabIndex={0}
        draggable
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            tap({ type: "fighter", id });
          }
        }}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", id);
          setDragging(id);
          setPicked(null);
        }}
        onDragEnd={() => setDragging(null)}
        onClick={() => tap({ type: "fighter", id })}
        aria-pressed={picked === id}
        {...dropProps({ type: "fighter", id })}
        className={cn(
          "w-full cursor-grab select-none rounded-md border border-border bg-card px-2.5 py-1.5 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing",
          corner === "red" && "border-l-2 border-l-red-500/70",
          corner === "blue" && "border-l-2 border-l-blue-500/70",
          picked === id && "ring-2 ring-brand",
          dragging === id && "opacity-40",
        )}
      >
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1 truncate text-sm font-medium">{c.name}</div>
          {canEdit && (
            <button
              type="button"
              title={hasNotes ? "Edit notes" : "Add notes"}
              aria-label={`${hasNotes ? "Edit" : "Add"} notes for ${c.name}`}
              onClick={(e) => {
                e.stopPropagation();
                openNotes(c);
              }}
              className="-mr-1 -mt-0.5 shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <StickyNote className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {[c.gender === "female" ? "Female" : c.gender === "male" ? "Male" : null, c.age != null ? `age ${c.age}` : null, weight].filter(Boolean).join(" · ") ||
            "No details yet"}
          {/* Without these (and a weigh-in) the fighter is never auto-matched, so say so. */}
          {!c.gender && (
            <span className="ml-1.5 text-amber-700 dark:text-amber-400">No gender set</span>
          )}
          {!weight && (
            <span className="ml-1.5 text-amber-700 dark:text-amber-400">No weight set</span>
          )}
          {!c.weighedIn && (
            <span className="ml-1.5 text-amber-700 dark:text-amber-400">Not weighed in</span>
          )}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {c.competingAs === "pro" && (
            <span className="mr-1.5 rounded bg-emerald-500/15 px-1 py-px font-semibold text-emerald-700 dark:text-emerald-300">
              Pro
            </span>
          )}
          {[
            `${c.fights} fight${c.fights === 1 ? "" : "s"}`,
            `${c.wins} win${c.wins === 1 ? "" : "s"}`,
            c.gym,
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
        {hasNotes && (
          <div className="mt-1 space-y-0.5 text-xs text-foreground">
            {notes.fighter && (
              <div className="whitespace-pre-wrap break-words">
                <span className="text-muted-foreground">Fighter: </span>
                {notes.fighter}
              </div>
            )}
            {notes.event && (
              <div className="whitespace-pre-wrap break-words">
                <span className="text-muted-foreground">This event: </span>
                {notes.event}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  function emptySlot(pair: number, side: 0 | 1) {
    const target: Target = { type: "slot", pair, side };
    return (
      <button
        type="button"
        onClick={() => tap(target)}
        {...dropProps(target)}
        className={cn(
          "flex h-full min-h-[4.25rem] w-full items-center justify-center rounded-md border border-dashed border-border px-2 text-xs text-muted-foreground",
          (picked || dragging) && "border-brand/60 bg-brand/5",
        )}
      >
        {picked ? "Tap to place here" : "Drop a fighter here"}
      </button>
    );
  }

  if (candidates.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No one needs an opponent. Everyone on the roster is already on a bout, or the roster is
        empty.{" "}
        <Link href={`/events/${eventId}/fighters`} className="underline">
          Fighters tab
        </Link>
      </p>
    );
  }

  const editingFighter = editing ? byId.get(editing) : undefined;

  return (
    <div className="space-y-4">
      <Dialog open={editingFighter != null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Notes on {editingFighter?.name}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (editingFighter) saveNotes(editingFighter);
            }}
          >
            <FormField
              label="About this fighter"
              htmlFor="note_fighter"
              hint="Stays with the fighter and shows on every event. e.g. 8 years training."
            >
              <Textarea
                id="note_fighter"
                rows={3}
                maxLength={1000}
                value={draft.fighter}
                onChange={(e) => setDraft((d) => ({ ...d, fighter: e.target.value }))}
              />
            </FormField>
            <FormField
              label="For this event"
              htmlFor="note_event"
              hint="Only about this event. Kept in the fighter's event history."
            >
              <Textarea
                id="note_event"
                rows={3}
                maxLength={1000}
                value={draft.event}
                onChange={(e) => setDraft((d) => ({ ...d, event: e.target.value }))}
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit">Save notes</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="sm" className="mr-2" onClick={autoMatch}>
            <Wand2 className="h-3.5 w-3.5" />
            Auto-match
          </Button>
          <span className="mr-1 text-xs text-muted-foreground">or line up by</span>
          {MATCH_KEYS.map((key) => {
            const pos = board.priorities.indexOf(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={pos >= 0}
                onClick={() => togglePriority(key)}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
                  pos >= 0
                    ? "border-foreground bg-foreground text-background"
                    : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {pos >= 0 && board.priorities.length > 1 && (
                  <span className="tabular-nums opacity-70">{pos + 1}</span>
                )}
                {MATCH_KEY_LABELS[key]}
              </button>
            );
          })}
          {board.pairs.length > 0 && (
            <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={unpairAll}>
              Unpair all
            </Button>
          )}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          Auto-match pairs the fighters who have weighed in and have no opponent yet, within the
          rules for this event, then pairs near misses and flags them. Bouts already here are left
          alone. The other buttons redo the whole board: they sort fighters in the order you pick
          and pair neighbours, still within the rules. Anyone who has not weighed in, or has no
          sensible opponent, is left unpaired. Drag a
          fighter to move them (or tap one, then tap where they should go), and drag the handle on
          the left to move a bout up or down.
          {canEdit &&
            " Pairings here show on the public lineup page as tentative, unless the bout list is hidden."}
        </p>
      </div>

      {canEdit && !published && board.pairs.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
          <span className="text-muted-foreground">
            These are suggestions only you can see. They are not on the public lineup page yet.
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => commit(board)}>
            Use these pairings
          </Button>
        </div>
      )}

      <ul
        className="space-y-2"
        onDragOver={(e) => {
          if (draggingRow != null) e.preventDefault();
        }}
        onDrop={(e) => {
          if (draggingRow == null) return;
          e.preventDefault();
          if (rowOver != null) moveRow(draggingRow, rowOver);
          setDraggingRow(null);
          setRowOver(null);
        }}
      >
        {rows.map((p, i) => {
          const a = p[0] ? byId.get(p[0]) : undefined;
          const b = p[1] ? byId.get(p[1]) : undefined;
          const flags = a && b ? pairFlags(a, b, settings) : [];
          const isNew = !p[0] && !p[1];
          return (
            <li
              key={`${p[0] ?? "x"}|${p[1] ?? "x"}`}
              onDragOver={(e) => {
                if (draggingRow == null) return;
                const r = e.currentTarget.getBoundingClientRect();
                setRowOver(!isNew && e.clientY > r.top + r.height / 2 ? i + 1 : i);
              }}
              className={cn("relative", draggingRow === i && "opacity-40")}
            >
              {draggingRow != null &&
                rowOver === i &&
                i !== draggingRow &&
                i !== draggingRow + 1 && (
                  <div className="pointer-events-none absolute inset-x-0 -top-[5px] h-0.5 rounded bg-brand" />
                )}
              {isNew && (
                <div className="mb-1 pl-6 text-xs text-muted-foreground">New pairing</div>
              )}
              <div className="grid grid-cols-[1rem_1fr_auto_1fr] items-stretch gap-2">
                {isNew ? (
                  <span />
                ) : (
                  // A div, not a button: Firefox will not start a drag from a button.
                  <div
                    role="button"
                    tabIndex={0}
                    draggable
                    title="Drag to move this bout up or down"
                    aria-label={`Move bout ${i + 1} of ${board.pairs.length}. Use the up and down arrow keys.`}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", `bout-${i}`);
                      const li = e.currentTarget.closest("li");
                      if (li) {
                        const r = li.getBoundingClientRect();
                        e.dataTransfer.setDragImage(li, e.clientX - r.left, e.clientY - r.top);
                      }
                      setDraggingRow(i);
                      setPicked(null);
                    }}
                    onDragEnd={() => {
                      setDraggingRow(null);
                      setRowOver(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        moveRow(i, i - 1);
                      } else if (e.key === "ArrowDown") {
                        e.preventDefault();
                        moveRow(i, i + 2);
                      }
                    }}
                    className="flex cursor-grab items-center justify-center rounded text-muted-foreground/60 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing"
                  >
                    <GripVertical className="h-4 w-4" />
                  </div>
                )}
                {p[0] ? fighterCard(p[0], "red") : emptySlot(i, 0)}
                <span className="self-center text-xs text-muted-foreground">vs</span>
                {p[1] ? fighterCard(p[1], "blue") : emptySlot(i, 1)}
              </div>
              {a && b && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-6">
                  {flags.length === 0 ? (
                    <span className="text-xs text-muted-foreground">Good match</span>
                  ) : (
                    flags.map((f) => (
                      <Badge key={f} variant="warning">
                        {f}
                      </Badge>
                    ))
                  )}
                  {canEdit && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="ml-auto"
                      render={
                        <Link href={boutHref(eventId, a, b)}>
                          <Plus className="h-3 w-3" />
                          Create bout
                        </Link>
                      }
                    />
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div
        {...dropProps({ type: "bench" })}
        onClick={() => picked && tap({ type: "bench" })}
        className={cn(
          "rounded-md border border-dashed border-border p-3",
          (picked || dragging) && "border-brand/60 bg-brand/5",
        )}
      >
        <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Not paired ({board.bench.length})
        </div>
        {board.bench.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Everyone is paired. Drop a fighter here to take them out of a pairing.
          </p>
        ) : (
          <div
            className="grid gap-2 sm:grid-cols-2"
            // A tap on a fighter here picks them up; it shouldn't also count as a tap on the box.
            onClick={(e) => e.stopPropagation()}
          >
            {board.bench.map((id) => fighterCard(id))}
          </div>
        )}
      </div>
    </div>
  );
}
