"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp } from "lucide-react";

import { cn } from "@/lib/utils";
import type { SortChoice } from "@/lib/sort";

// "Sort by" for a list page: what to sort by, and a button to flip the
// direction. Pair it with pickSort() from lib/sort on the server. The choice
// is kept in the URL, next to the page's view and filters.
export function SortControl({
  options,
  current,
  fallback,
  className,
  paramName = "sort",
}: {
  options: SortChoice[];
  // As in the URL: "name", or "-name" for descending.
  current: string;
  // The default, which is left out of the URL.
  fallback: string;
  className?: string;
  paramName?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const desc = current.startsWith("-");
  const key = desc ? current.slice(1) : current;

  const go = (value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value === fallback) next.delete(paramName);
    else next.set(paramName, value);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const Arrow = desc ? ArrowDown : ArrowUp;
  return (
    <div
      className={cn(
        "inline-flex h-8 items-center rounded-lg border border-border bg-muted/30 text-xs",
        className,
      )}
    >
      <label className="flex items-center gap-1 pl-2 text-muted-foreground">
        <span className="hidden sm:inline">Sort</span>
        <select
          aria-label="Sort by"
          value={key}
          onChange={(e) => {
            const picked = options.find((o) => o.key === e.target.value);
            if (picked) go(picked.desc ? `-${picked.key}` : picked.key);
          }}
          className="h-7 max-w-40 cursor-pointer rounded-md bg-transparent pr-1 font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {options.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        title={desc ? "Descending. Click for ascending." : "Ascending. Click for descending."}
        aria-label={desc ? "Sorted descending. Switch to ascending." : "Sorted ascending. Switch to descending."}
        onClick={() => go(desc ? key : `-${key}`)}
        className="mr-0.5 inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <Arrow className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
