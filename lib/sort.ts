// Sorting for list pages. A page lists what it can be sorted by; the choice
// lives in the URL (?sort=name, or ?sort=-name for the other direction) so it
// survives reloads and can be shared. The first option is the default and is
// left out of the URL.
//
// Kept out of components/sort-control.tsx so server pages can call pickSort
// without crossing the "use client" boundary.

export type SortOption<T> = {
  key: string;
  label: string;
  // What to sort by. Text is compared ignoring case, with numbers in it read
  // as numbers. Rows with nothing here always go last, in either direction.
  value: (row: T) => string | number | boolean | null | undefined;
  // Start from the top when first picked: newest date, highest count.
  desc?: boolean;
};

// The plain part of an option, safe to hand to the client-side control.
export type SortChoice = { key: string; label: string; desc: boolean };

export type Sort<T> = {
  // As written in the URL: "name" or "-name".
  value: string;
  // The same, or null when it is the default and needs no URL parameter.
  param: string | null;
  // A sorted copy. Rows that tie keep the order they came in (reversed when
  // the direction is descending).
  apply: (rows: readonly T[]) => T[];
  // Props for <SortControl />.
  control: { options: SortChoice[]; current: string; fallback: string };
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function encode(key: string, desc: boolean): string {
  return desc ? `-${key}` : key;
}

export function pickSort<T>(raw: string | undefined, options: readonly SortOption<T>[]): Sort<T> {
  const first = options[0]!;
  const wantedKey = raw?.replace(/^-/, "");
  const option = options.find((o) => o.key === wantedKey) ?? first;
  const desc = option.key === wantedKey ? raw!.startsWith("-") : Boolean(first.desc);
  const value = encode(option.key, desc);
  const fallback = encode(first.key, Boolean(first.desc));

  const apply = (rows: readonly T[]): T[] => {
    const keyed = rows.map((row, index) => {
      const v = option.value(row);
      const empty = v == null || v === "" || (typeof v === "number" && Number.isNaN(v));
      return { row, index, v: typeof v === "boolean" ? Number(v) : v, empty };
    });
    keyed.sort((a, b) => {
      if (a.empty !== b.empty) return a.empty ? 1 : -1;
      let d = 0;
      if (!a.empty) {
        d =
          typeof a.v === "number" && typeof b.v === "number"
            ? a.v - b.v
            : collator.compare(String(a.v), String(b.v));
      }
      // Ties keep the order they came in, and flip with the direction, so a
      // "Default order" option (every row ties) can still be reversed.
      return desc ? -d || b.index - a.index : d || a.index - b.index;
    });
    return keyed.map((k) => k.row);
  };

  return {
    value,
    param: value === fallback ? null : value,
    apply,
    control: {
      options: options.map((o) => ({ key: o.key, label: o.label, desc: Boolean(o.desc) })),
      current: value,
      fallback,
    },
  };
}
