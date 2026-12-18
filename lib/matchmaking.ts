import type { BoutClass, Gender } from "./db/types";

// Per-event matchmaking rules. Stored as JSON on events.matchmaking; anything
// missing falls back to these defaults, so new rules can be added later
// without a schema change.
export type MatchmakingSettings = {
  // Largest allowed difference in target weight, in pounds.
  maxWeightGapLbs: number;
  // Largest allowed difference in total fights (pro + amateur).
  maxFightGap: number;
  // Let a pro and an amateur be matched (still subject to maxFightGap).
  allowProAm: boolean;
  // Let two fighters from the same gym be matched.
  allowSameGym: boolean;
};

const DEFAULT_MATCHMAKING: MatchmakingSettings = {
  maxWeightGapLbs: 5,
  maxFightGap: 5,
  allowProAm: false,
  allowSameGym: false,
};

export function parseMatchmaking(raw: unknown): MatchmakingSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = (v: unknown, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;
  return {
    maxWeightGapLbs: n(r.maxWeightGapLbs, DEFAULT_MATCHMAKING.maxWeightGapLbs),
    maxFightGap: n(r.maxFightGap, DEFAULT_MATCHMAKING.maxFightGap),
    allowProAm: r.allowProAm === true,
    allowSameGym: r.allowSameGym === true,
  };
}

// ── Experience ────────────────────────────────────────────────────────────

type RecordFields = {
  pro_wins: number;
  pro_losses: number;
  pro_draws: number;
  am_wins: number;
  am_losses: number;
  am_draws: number;
  // Bouts with no winner (smokers, exhibitions). Missing on rows read without it.
  exhibitions?: number | null;
};

// Every time the fighter has actually fought: exhibitions count as experience
// even though they are not wins, losses or draws.
export function totalFights(f: RecordFields): number {
  return (
    f.pro_wins +
    f.pro_losses +
    f.pro_draws +
    f.am_wins +
    f.am_losses +
    f.am_draws +
    (f.exhibitions ?? 0)
  );
}

export function totalWins(f: RecordFields): number {
  return f.pro_wins + f.am_wins;
}

export const EXPERIENCE_TIERS = [
  { key: "debut", label: "Debut (0 fights)", min: 0, max: 0 },
  { key: "novice", label: "Novice (1–5)", min: 1, max: 5 },
  { key: "experienced", label: "Experienced (6–15)", min: 6, max: 15 },
  { key: "veteran", label: "Veteran (16+)", min: 16, max: Number.POSITIVE_INFINITY },
] as const;

export function experienceTier(fights: number): (typeof EXPERIENCE_TIERS)[number] {
  return EXPERIENCE_TIERS.find((t) => fights >= t.min && fights <= t.max) ?? EXPERIENCE_TIERS[0];
}

// Pro if they have ever fought pro; otherwise amateur. Only a starting guess
// for an event — the roster entry's own "competing as" always wins.
export function defaultCompetingAs(f: RecordFields): BoutClass {
  return f.pro_wins + f.pro_losses + f.pro_draws > 0 ? "pro" : "amateur";
}

const ADULT_AGE = 18;

// ── Pairing ───────────────────────────────────────────────────────────────

export type Candidate = {
  // Roster entry id.
  id: string;
  fighterId: string;
  name: string;
  gym: string | null;
  competingAs: BoutClass;
  weightClass: string | null;
  // The official weigh-in once there is one; the target weight until then.
  targetWeightLbs: number | null;
  weighedIn?: boolean;
  fights: number;
  wins: number;
  age?: number | null;
  gender?: Gender | null;
  // Weight to sort by: the target weight, else the top of the weight class.
  sortLbs?: number | null;
  // The matchmaker's notes: one about the fighter on this event, one about
  // the fighter in general (e.g. "8 years training"). Never sent to the
  // public pages.
  note?: string | null;
  fighterNote?: string | null;
};

export type Pairing = {
  a: Candidate;
  b: Candidate;
  weightGapLbs: number | null;
  fightGap: number;
  // Lower is a closer match.
  score: number;
  // Things a matchmaker should know even though the rules allow the pairing.
  notes: string[];
};

// Why two fighters can't be matched under these rules, or null if they can.
function blockedReason(a: Candidate, b: Candidate, s: MatchmakingSettings): string | null {
  // Without a target weight or a class there is nothing safe to match on.
  const hasWeight = (c: Candidate) => c.targetWeightLbs != null || Boolean(c.weightClass);
  if (!hasWeight(a) || !hasWeight(b)) return "weight not set";
  const never = neverAuto(a, b);
  if (never) return never;
  if (a.competingAs !== b.competingAs && !s.allowProAm) return "pro vs amateur";
  if (!s.allowSameGym && a.gym && b.gym && a.gym === b.gym) return "same gym";
  if (Math.abs(a.fights - b.fights) > s.maxFightGap) return "experience gap";
  if (a.targetWeightLbs != null && b.targetWeightLbs != null) {
    if (Math.abs(a.targetWeightLbs - b.targetWeightLbs) > s.maxWeightGapLbs) return "weight gap";
  } else if (a.weightClass && b.weightClass) {
    if (a.weightClass.toLowerCase() !== b.weightClass.toLowerCase()) return "different class";
  }
  return null;
}

function pair(a: Candidate, b: Candidate): Pairing {
  const weightGapLbs =
    a.targetWeightLbs != null && b.targetWeightLbs != null
      ? Math.abs(a.targetWeightLbs - b.targetWeightLbs)
      : null;
  const fightGap = Math.abs(a.fights - b.fights);
  const rate = (c: Candidate) => (c.fights > 0 ? c.wins / c.fights : 0.5);

  const notes: string[] = [];
  if (a.competingAs !== b.competingAs) notes.push("Pro vs amateur");
  if (a.gym && b.gym && a.gym === b.gym) notes.push("Same gym");
  if (weightGapLbs == null) {
    notes.push(
      a.weightClass && b.weightClass
        ? "Same class — target weights not set"
        : "Check weights — one has a class, the other only a target weight",
    );
  }

  // Years between them count for a lot among minors and very little among adults.
  const ageGap = a.age != null && b.age != null ? Math.abs(a.age - b.age) : 0;
  const agePenalty = ageGap * ((a.age ?? ADULT_AGE) < ADULT_AGE ? 3 : 0.1);

  // Weight matters most, then experience, then how the records compare. A
  // pairing with unknown weight sorts behind every pairing with known weight.
  const score =
    (weightGapLbs ?? 50) * 2 +
    fightGap +
    Math.abs(rate(a) - rate(b)) * 4 +
    agePenalty +
    notes.length * 3;
  return { a, b, weightGapLbs, fightGap, score, notes };
}

// The best set of pairings among `n` fighters, where `cost(i, j)` is how far
// apart two fighters are, or null when they may not be paired. Best means the
// most bouts first, then the closest bouts overall. Each fighter is used once.
//
// Fighters who can't reach each other through any allowed pairing are solved
// separately. A group of up to `exactLimit` is solved exactly (every
// combination is considered). A bigger group always gets the most bouts
// possible too, but how close those bouts are is only very near the best, not
// guaranteed: it starts closest-first and is improved until nothing helps.
export function bestMatching(
  n: number,
  cost: (i: number, j: number) => number | null,
  exactLimit = 18,
): [number, number][] {
  const c: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(Infinity));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const v = cost(i, j);
      if (v != null) c[i][j] = c[j][i] = v;
    }
  }

  const partner = new Array<number>(n).fill(-1);
  const seen = new Array<boolean>(n).fill(false);
  for (let start = 0; start < n; start++) {
    if (seen[start]) continue;
    const group: number[] = [];
    const queue = [start];
    seen[start] = true;
    for (let head = 0; head < queue.length; head++) {
      const x = queue[head];
      group.push(x);
      for (let y = 0; y < n; y++) {
        if (!seen[y] && c[x][y] < Infinity) {
          seen[y] = true;
          queue.push(y);
        }
      }
    }
    if (group.length < 2) continue;
    if (group.length <= exactLimit) {
      matchExactly(group, c, partner);
    } else {
      // `group` is in the order fighters were reached, so neighbours in it
      // are fighters who can be paired with each other.
      matchByImproving(group, c, partner);
      matchInWindows(group, c, partner, Math.min(exactLimit, 14));
    }
  }

  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) if (partner[i] > i) out.push([i, partner[i]]);
  return out;
}

const EPS = 1e-9;

// Every combination, remembered by which fighters are still free.
function matchExactly(group: number[], c: number[][], partner: number[]) {
  const k = group.length;
  const size = 1 << k;
  const count = new Int8Array(size);
  const total = new Float64Array(size);
  // Who the lowest free fighter is paired with, or -1 to leave them out.
  const choice = new Int8Array(size).fill(-1);
  for (let mask = 1; mask < size; mask++) {
    const i = 31 - Math.clz32(mask & -mask);
    const rest = mask ^ (1 << i);
    let bestCount = count[rest];
    let bestTotal = total[rest];
    let best = -1;
    for (let j = i + 1; j < k; j++) {
      if (!(rest & (1 << j))) continue;
      const w = c[group[i]][group[j]];
      if (w === Infinity) continue;
      const after = rest ^ (1 << j);
      const n = count[after] + 1;
      const t = total[after] + w;
      if (n > bestCount || (n === bestCount && t < bestTotal - EPS)) {
        bestCount = n;
        bestTotal = t;
        best = j;
      }
    }
    count[mask] = bestCount;
    total[mask] = bestTotal;
    choice[mask] = best;
  }
  let mask = size - 1;
  while (mask) {
    const i = 31 - Math.clz32(mask & -mask);
    const j = choice[mask];
    mask ^= 1 << i;
    if (j >= 0) {
      mask ^= 1 << j;
      partner[group[i]] = group[j];
      partner[group[j]] = group[i];
    }
  }
}

// Re-solve a big group exactly, `size` fighters at a time. A window never
// splits a bout, and solving it exactly can only keep or improve what was
// there, so this only ever makes the whole better.
function matchInWindows(group: number[], c: number[][], partner: number[], size: number) {
  if (size < 4) return;
  const step = Math.max(1, size >> 1);
  for (let pass = 0; pass < 6; pass++) {
    let improved = false;
    for (let start = 0; start < group.length; start += step) {
      const set: number[] = [];
      const inSet = new Set<number>();
      for (let k = start; k < group.length; k++) {
        const x = group[k];
        if (inSet.has(x)) continue;
        const y = partner[x];
        if (set.length + (y >= 0 ? 2 : 1) > size) break;
        set.push(x);
        inSet.add(x);
        if (y >= 0) {
          set.push(y);
          inSet.add(y);
        }
      }
      if (set.length < 3) continue;
      const tally = () => {
        let bouts = 0;
        let total = 0;
        for (const x of set) {
          if (partner[x] > x) {
            bouts++;
            total += c[x][partner[x]];
          }
        }
        return { bouts, total };
      };
      const before = tally();
      for (const x of set) partner[x] = -1;
      matchExactly(set, c, partner);
      const after = tally();
      if (after.bouts > before.bouts || after.total < before.total - EPS) improved = true;
    }
    if (!improved) break;
  }
}

// For a big group: closest pairings first, then as many more bouts as can
// possibly be made, then keep exchanging opponents while that brings the
// bouts closer.
function matchByImproving(group: number[], c: number[][], partner: number[]) {
  const edges: [number, number][] = [];
  for (let x = 0; x < group.length; x++) {
    for (let y = x + 1; y < group.length; y++) {
      if (c[group[x]][group[y]] < Infinity) edges.push([group[x], group[y]]);
    }
  }
  edges.sort((p, q) => c[p[0]][p[1]] - c[q[0]][q[1]]);
  const join = (a: number, b: number) => {
    partner[a] = b;
    partner[b] = a;
  };
  for (const [a, b] of edges) if (partner[a] < 0 && partner[b] < 0) join(a, b);

  addEveryPossibleBout(group, c, partner);

  // Each change keeps the number of bouts and lowers the total, so this
  // always ends; the cap is only a guard.
  for (let round = 0, improved = true; improved && round < 5000; round++) {
    improved = false;

    // A left-over fighter who is a closer match than someone's current opponent.
    search: for (const u of group) {
      if (partner[u] >= 0) continue;
      for (const a of group) {
        const b = partner[a];
        if (b >= 0 && c[u][a] < c[a][b] - EPS) {
          partner[b] = -1;
          join(u, a);
          improved = true;
          break search;
        }
      }
    }
    if (improved) continue;

    // Two bouts that are closer with the opponents exchanged.
    search: for (const a of group) {
      const b = partner[a];
      if (b < a) continue;
      for (const x of group) {
        const y = partner[x];
        if (x <= a || x === b || y < x) continue;
        const now = c[a][b] + c[x][y];
        if (c[a][x] + c[b][y] < now - EPS) {
          join(a, x);
          join(b, y);
          improved = true;
          break search;
        }
        if (c[a][y] + c[b][x] < now - EPS) {
          join(a, y);
          join(b, x);
          improved = true;
          break search;
        }
      }
    }
  }
}

// Grow the pairings already made until no more bouts can be added, however
// the fighters are rearranged (Edmonds' blossom algorithm). Finding a chain
// of fighters that ends in two left-over ones lets every pairing along it
// shift by one, which adds a bout.
function addEveryPossibleBout(group: number[], c: number[][], partner: number[]) {
  const n = c.length;
  const parent = new Array<number>(n);
  const base = new Array<number>(n);
  const used = new Array<boolean>(n);

  const commonBase = (a: number, b: number): number => {
    const onPath = new Array<boolean>(n).fill(false);
    for (;;) {
      a = base[a];
      onPath[a] = true;
      if (partner[a] < 0) break;
      a = parent[partner[a]];
    }
    for (;;) {
      b = base[b];
      if (onPath[b]) return b;
      b = parent[partner[b]];
    }
  };

  const findChain = (root: number): number => {
    for (const x of group) {
      parent[x] = -1;
      base[x] = x;
      used[x] = false;
    }
    const queue = [root];
    used[root] = true;
    for (let head = 0; head < queue.length; head++) {
      const v = queue[head];
      for (const to of group) {
        if (c[v][to] === Infinity || base[v] === base[to] || partner[v] === to) continue;
        if (to === root || (partner[to] >= 0 && parent[partner[to]] >= 0)) {
          // An odd ring of fighters: treat it as one from here on.
          const ringBase = commonBase(v, to);
          const inRing = new Array<boolean>(n).fill(false);
          const mark = (x: number, child: number) => {
            while (base[x] !== ringBase) {
              inRing[base[x]] = inRing[base[partner[x]]] = true;
              parent[x] = child;
              child = partner[x];
              x = parent[partner[x]];
            }
          };
          mark(v, to);
          mark(to, v);
          for (const x of group) {
            if (!inRing[base[x]]) continue;
            base[x] = ringBase;
            if (!used[x]) {
              used[x] = true;
              queue.push(x);
            }
          }
        } else if (parent[to] < 0) {
          parent[to] = v;
          if (partner[to] < 0) return to;
          used[partner[to]] = true;
          queue.push(partner[to]);
        }
      }
    }
    return -1;
  };

  for (const root of group) {
    if (partner[root] >= 0) continue;
    let u = findChain(root);
    while (u >= 0) {
      const v = parent[u];
      const next = partner[v];
      partner[u] = v;
      partner[v] = u;
      u = next;
    }
  }
}

// ── Matchmaking board ─────────────────────────────────────────────────────

// What the matchmaker can ask the board to line fighters up by, instead of
// Auto-match. Picked in order: the first one matters most.
export const MATCH_KEYS = ["gender", "age", "experience", "weight"] as const;
export type MatchKey = (typeof MATCH_KEYS)[number];
export const MATCH_KEY_LABELS: Record<MatchKey, string> = {
  gender: "Gender",
  age: "Age",
  experience: "Experience",
  weight: "Weight class",
};

function compareBy(key: MatchKey, a: Candidate, b: Candidate): number {
  // Unknown values sort last so they don't split the fighters we can place.
  const n = (x: number | null | undefined, y: number | null | undefined) =>
    (x ?? Number.MAX_SAFE_INTEGER) - (y ?? Number.MAX_SAFE_INTEGER);
  switch (key) {
    case "gender": {
      const rank = (c: Candidate) => (c.gender === "female" ? 0 : c.gender === "male" ? 1 : 2);
      return rank(a) - rank(b);
    }
    case "age":
      return n(a.age, b.age);
    case "experience":
      return a.fights - b.fights || a.wins - b.wins;
    case "weight":
      return n(a.sortLbs ?? a.targetWeightLbs, b.sortLbs ?? b.targetWeightLbs);
  }
}

// Pairings the board never makes by itself. A matchmaker can still drag two
// such fighters together; the pairing is then flagged.
function neverAuto(a: Candidate, b: Candidate): string | null {
  // Only an official weight is safe to match on: a target is a promise.
  if (!a.weighedIn || !b.weighedIn) return "not weighed in";
  // A fighter with no gender on file is never paired automatically: guessing
  // could put a man against a woman.
  if (!a.gender || !b.gender) return "gender not set";
  if (a.gender !== b.gender) return "different gender";
  if (a.age != null && b.age != null && a.age < ADULT_AGE !== b.age < ADULT_AGE) {
    return "minor vs adult";
  }
  return null;
}

export type Arrangement = {
  // Roster entry ids, red corner then blue.
  pairs: [string, string][];
  unpaired: string[];
};

// How far Auto-match will bend the rules for fighters who would otherwise be
// left without a bout: up to twice the weight limit, and teammates. Experience,
// pro vs amateur, gender and minor vs adult are never bent.
function nearMissRules(s: MatchmakingSettings): MatchmakingSettings {
  return { ...s, maxWeightGapLbs: s.maxWeightGapLbs * 2, allowSameGym: true };
}

// Set the fights in one go. Only fighters who have weighed in are paired;
// the rest are left unpaired. Either way the event's rules are followed, near
// misses are flagged by the board, and anyone without a sensible opponent is
// left unpaired rather than thrown into a bad fight.
//
// With no priorities (Auto-match): the most bouts that fit the rules, as close
// as they can be, then the fighters left over are paired where they are a
// near miss.
//
// With priorities: the fighters are sorted by them, in order, and each is
// paired with the next fighter down the line they are allowed to fight. This
// follows the matchmaker's order, so it can make fewer bouts than Auto-match.
export function arrangeFighters(
  candidates: Candidate[],
  settings: MatchmakingSettings,
  priorities: MatchKey[] = [],
): Arrangement {
  if (priorities.length > 0) {
    const sorted = [...candidates].sort((a, b) => {
      for (const key of priorities) {
        const d = compareBy(key, a, b);
        if (d !== 0) return d;
      }
      return a.name.localeCompare(b.name);
    });
    const nearMiss = nearMissRules(settings);
    const used = new Set<string>();
    const pairs: [string, string][] = [];
    const unpaired: string[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i];
      if (used.has(a.id)) continue;
      used.add(a.id);
      const later = sorted.slice(i + 1).filter((c) => !used.has(c.id));
      const b =
        later.find((c) => !blockedReason(a, c, settings)) ??
        later.find((c) => !blockedReason(a, c, nearMiss));
      if (b) {
        used.add(b.id);
        pairs.push([a.id, b.id]);
      } else {
        unpaired.push(a.id);
      }
    }
    return { pairs, unpaired };
  }

  const solve = (pool: Candidate[], rules: MatchmakingSettings): [Candidate, Candidate][] =>
    bestMatching(pool.length, (i, j) =>
      blockedReason(pool[i], pool[j], rules) ? null : pair(pool[i], pool[j]).score,
    ).map(([i, j]) => [pool[i], pool[j]]);

  const bouts = solve(candidates, settings);
  const paired = new Set(bouts.flat().map((c) => c.id));
  const leftOver = candidates.filter((c) => !paired.has(c.id));
  for (const bout of solve(leftOver, nearMissRules(settings))) {
    bouts.push(bout);
    paired.add(bout[0].id);
    paired.add(bout[1].id);
  }

  // Lightest bout first. The more experienced fighter takes the red corner.
  const lbs = (c: Candidate) => c.sortLbs ?? c.targetWeightLbs ?? Number.MAX_SAFE_INTEGER;
  const byWeight = (a: Candidate, b: Candidate) => lbs(a) - lbs(b) || a.name.localeCompare(b.name);
  const ordered = bouts
    .map(([a, b]) => (b.fights - a.fights || b.wins - a.wins) > 0 ? [b, a] : [a, b])
    .sort((p, q) => byWeight(lbs(p[0]) <= lbs(p[1]) ? p[0] : p[1], lbs(q[0]) <= lbs(q[1]) ? q[0] : q[1]));
  return {
    pairs: ordered.map(([a, b]) => [a.id, b.id]),
    unpaired: candidates.filter((c) => !paired.has(c.id)).sort(byWeight).map((c) => c.id),
  };
}

// Everything a matchmaker should look at before booking these two.
export function pairFlags(a: Candidate, b: Candidate, s: MatchmakingSettings): string[] {
  const flags: string[] = [];
  if (!a.weighedIn && !b.weighedIn) flags.push("Neither has weighed in");
  else if (!a.weighedIn) flags.push(`${a.name} has not weighed in`);
  else if (!b.weighedIn) flags.push(`${b.name} has not weighed in`);
  if (!a.gender || !b.gender) flags.push("Gender not set");
  else if (a.gender !== b.gender) flags.push("Different gender");
  if (a.age != null && b.age != null && a.age < ADULT_AGE !== b.age < ADULT_AGE) {
    flags.push("Minor vs adult");
  }
  if (a.targetWeightLbs != null && b.targetWeightLbs != null) {
    const gap = Math.abs(a.targetWeightLbs - b.targetWeightLbs);
    if (gap > s.maxWeightGapLbs) flags.push(`${gap} lbs apart`);
  } else if (a.weightClass && b.weightClass) {
    if (a.weightClass.toLowerCase() !== b.weightClass.toLowerCase()) flags.push("Different class");
  } else if (a.sortLbs == null || b.sortLbs == null) {
    flags.push("Weight not set");
  }
  const fightGap = Math.abs(a.fights - b.fights);
  if (fightGap > s.maxFightGap) flags.push(`${fightGap} fights apart`);
  if (a.competingAs !== b.competingAs) flags.push("Pro vs amateur");
  if (a.gym && b.gym && a.gym === b.gym) flags.push("Same gym");
  return flags;
}

// The matchmaker's board as saved on the event (events.matchmaking.board), so
// it is shared between devices and can be shown on the public lineup page.
export type SavedBoard = {
  priorities: MatchKey[];
  // Roster entry ids; a slot can be empty while a pairing is being built.
  pairs: [string | null, string | null][];
  bench: string[];
};

export function parseBoard(raw: unknown): SavedBoard | null {
  const r = raw as { priorities?: unknown; pairs?: unknown; bench?: unknown } | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.pairs) || !Array.isArray(r.bench)) {
    return null;
  }
  const id = (v: unknown) => (typeof v === "string" && v.length <= 64 ? v : null);
  return {
    priorities: (Array.isArray(r.priorities) ? r.priorities : []).filter((k): k is MatchKey =>
      (MATCH_KEYS as readonly unknown[]).includes(k),
    ),
    pairs: r.pairs
      .filter((p): p is unknown[] => Array.isArray(p))
      .slice(0, 500)
      .map((p) => [id(p[0]), id(p[1])] as [string | null, string | null]),
    bench: r.bench.map(id).filter((v): v is string => v != null).slice(0, 1000),
  };
}
