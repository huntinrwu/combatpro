import Form from "next/form";
import Link from "next/link";
import { Plus } from "lucide-react";

import { db } from "@/lib/db/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { SortControl } from "@/components/sort-control";
import { ViewSwitcher } from "@/components/view-switcher";
import { KanbanBoard } from "@/components/views/kanban";
import { CardGrid, CompactList, TableShell, TileGrid } from "@/components/views/containers";
import { pickSort, type SortOption } from "@/lib/sort";
import { pickView } from "@/lib/view-mode";
import { fighterProRecord, initials } from "@/lib/text-utils";
import {
  EXPERIENCE_TIERS,
  defaultCompetingAs,
  experienceTier,
  totalFights,
} from "@/lib/matchmaking";
import { weightClassesForSport } from "@/lib/weight-classes";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { Fighter, Gym } from "@/lib/db/types";
import { SPORTS } from "@/lib/db/types";
import { requireModuleAccess } from "@/lib/auth/session";
import { DownloadMenu } from "@/components/download-menu";
import { tableSection, type ExportDoc } from "@/lib/export/types";
import { fighterRosterColumns } from "./_lib/fighter-exports";

const VIEWS = ["list", "card", "grid", "compact", "kanban", "gallery"] as const;

type Search = {
  view?: string;
  sort?: string;
  q?: string;
  sport?: string;
  gym?: string;
  level?: string;
  exp?: string;
  group?: string;
};

const GROUPS = [
  { key: "none", label: "No grouping" },
  { key: "weight_class", label: "Weight class" },
  { key: "experience", label: "Experience" },
  { key: "gym", label: "Gym" },
  { key: "sport", label: "Sport" },
  { key: "level", label: "Pro / amateur" },
] as const;
type GroupKey = (typeof GROUPS)[number]["key"];

// Only the columns the list views render — the full row carries contact
// info, notes, licenses etc. that this page never shows.
const LIST_COLUMNS =
  "id, full_name, nickname, primary_sport, weight_class, gym, gym_id, photo_url, pro_wins, pro_losses, pro_draws, am_wins, am_losses, am_draws, exhibitions, created_at";

type FighterRow = Pick<
  Fighter,
  | "id"
  | "full_name"
  | "nickname"
  | "primary_sport"
  | "weight_class"
  | "gym"
  | "gym_id"
  | "photo_url"
  | "pro_wins"
  | "pro_losses"
  | "pro_draws"
  | "am_wins"
  | "am_losses"
  | "am_draws"
  | "exhibitions"
  | "created_at"
>;

function gymName(f: FighterRow, gymMap: Map<string, string>): string | null {
  if (f.gym_id && gymMap.has(f.gym_id)) return gymMap.get(f.gym_id)!;
  return f.gym ?? null;
}

export default async function FightersListPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  await requireModuleAccess("fighters");
  const sp = await searchParams;
  const view = pickView(sp.view, VIEWS);
  const q = (sp.q ?? "").trim().toLowerCase();
  const group: GroupKey = GROUPS.find((g) => g.key === sp.group)?.key ?? "none";

  const supabase = db();
  const [{ data: fighters, error }, { data: gyms }] = await Promise.all([
    supabase.from("fighters").select(LIST_COLUMNS).order("created_at", { ascending: false }),
    supabase.from("gyms").select("id, name"),
  ]);
  const gymMap = new Map<string, string>();
  for (const g of ((gyms ?? []) as Pick<Gym, "id" | "name">[])) gymMap.set(g.id, g.name);

  // The first is the default: newest added first, as the query returns them.
  const sorts: SortOption<FighterRow>[] = [
    { key: "added", label: "Date added", value: (f) => f.created_at, desc: true },
    { key: "name", label: "Name", value: (f) => f.full_name },
    { key: "gym", label: "Gym", value: (f) => gymName(f, gymMap) },
    { key: "sport", label: "Sport", value: (f) => f.primary_sport },
    {
      key: "weight",
      label: "Weight class",
      value: (f) =>
        weightClassesForSport(f.primary_sport)?.find(
          (c) => c.name.toLowerCase() === f.weight_class?.toLowerCase(),
        )?.upper_lbs,
    },
    { key: "fights", label: "Fights", value: (f) => totalFights(f), desc: true },
    { key: "wins", label: "Wins", value: (f) => f.pro_wins + f.am_wins, desc: true },
  ];
  const sort = pickSort(sp.sort, sorts);

  const all = (fighters ?? []) as FighterRow[];
  const list = sort.apply(all).filter((f) => {
    if (sp.sport && f.primary_sport !== sp.sport) return false;
    if (sp.gym && (sp.gym === "__none__" ? gymName(f, gymMap) != null : f.gym_id !== sp.gym)) return false;
    if (sp.level && defaultCompetingAs(f) !== sp.level) return false;
    if (sp.exp && experienceTier(totalFights(f)).key !== sp.exp) return false;
    if (q) {
      const haystack = [f.full_name, f.nickname, f.weight_class, gymName(f, gymMap), f.primary_sport]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
  const filtered = Boolean(q || sp.sport || sp.gym || sp.level || sp.exp);
  const sections = groupFighters(list, group, gymMap);
  const gymOptions = [...gymMap.entries()].sort((a, b) => a[1].localeCompare(b[1]));

  // The fighters on screen, in the order shown: filtered, sorted, and when
  // grouped, group by group with the group named in a first column.
  const rosterDoc: ExportDoc = {
    title: "Fighter roster",
    subtitle: filtered
      ? `${list.length} of ${all.length} fighters (filtered)`
      : `${all.length} fighters`,
    filename: "fighter-roster",
    sections: [
      tableSection(
        undefined,
        sections.flatMap((s) => s.fighters.map((f) => ({ ...f, group: s.title }))),
        {
          ...(group !== "none"
            ? {
                "Group": (f: FighterRow & { group: string }) =>
                  f.group.charAt(0).toUpperCase() + f.group.slice(1),
              }
            : {}),
          ...fighterRosterColumns<FighterRow & { group: string }>(),
          "Gym": (f) => gymName(f, gymMap),
        },
        "No fighters match those filters.",
      ),
    ],
  };

  return (
    <>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-3xl font-semibold tracking-tight">Fighters</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Cross-org athlete registry.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SortControl {...sort.control} />
          <ViewSwitcher views={[...VIEWS]} current={view} />
          {all.length > 0 && <DownloadMenu doc={rosterDoc} />}
          <Button
            render={
              <Link href="/fighters/new">
                <Plus className="h-4 w-4" />
                New fighter
              </Link>
            }
          />
        </div>
      </header>

      {error && (
        <div className="mb-6 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error.message}
        </div>
      )}

      {all.length > 0 && (
        <Form className="mb-6 flex flex-wrap items-end gap-2" action="/fighters">
          {view !== VIEWS[0] && <input type="hidden" name="view" value={view} />}
          {sort.param && <input type="hidden" name="sort" value={sort.param} />}
          <label className="min-w-48 flex-1 text-xs text-muted-foreground">
            Search
            <Input
              name="q"
              defaultValue={sp.q ?? ""}
              placeholder="Name, gym, weight class…"
              className="mt-1"
            />
          </label>
          <label className="text-xs text-muted-foreground">
            Sport
            <NativeSelect name="sport" defaultValue={sp.sport ?? ""} className="mt-1 capitalize">
              <option value="">All</option>
              {SPORTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="text-xs text-muted-foreground">
            Gym
            <NativeSelect name="gym" defaultValue={sp.gym ?? ""} className="mt-1">
              <option value="">All</option>
              <option value="__none__">Unaffiliated</option>
              {gymOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="text-xs text-muted-foreground">
            Level
            <NativeSelect name="level" defaultValue={sp.level ?? ""} className="mt-1">
              <option value="">All</option>
              <option value="amateur">Amateur</option>
              <option value="pro">Pro</option>
            </NativeSelect>
          </label>
          <label className="text-xs text-muted-foreground">
            Experience
            <NativeSelect name="exp" defaultValue={sp.exp ?? ""} className="mt-1">
              <option value="">All</option>
              {EXPERIENCE_TIERS.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="text-xs text-muted-foreground">
            Group by
            <NativeSelect name="group" defaultValue={group} className="mt-1">
              {GROUPS.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </NativeSelect>
          </label>
          <Button type="submit" size="sm">
            Apply
          </Button>
          {(filtered || group !== "none") && (
            <Button
              size="sm"
              variant="ghost"
              render={
                <Link href={view === VIEWS[0] ? "/fighters" : `/fighters?view=${view}`}>Reset</Link>
              }
            />
          )}
          <span className="ml-auto text-xs text-muted-foreground">
            {filtered ? `${list.length} of ${all.length}` : `${all.length} fighters`}
          </span>
        </Form>
      )}

      {all.length > 0 && list.length === 0 && (
        <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          No fighters match those filters.
        </div>
      )}

      {all.length === 0 && !error ? (
        <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          No fighters yet.
          <div className="mt-2">
            <Button
              size="sm"
              render={
                <Link href="/fighters/new">
                  <Plus className="h-4 w-4" />
                  Add the first fighter
                </Link>
              }
            />
          </div>
        </div>
      ) : (
        <>
          {view === "kanban" ? (
            <KanbanView sections={groupFighters(list, group === "none" ? "sport" : group, gymMap)} gymMap={gymMap} />
          ) : (
            <div className="space-y-8">
              {sections.map((section) => (
                <section key={section.title}>
                  {group !== "none" && (
                    <h2 className="mb-3 flex items-baseline gap-2 font-heading text-lg font-semibold capitalize">
                      {section.title}
                      <span className="text-sm font-normal text-muted-foreground">
                        {section.fighters.length}
                      </span>
                    </h2>
                  )}
                  {view === "list" && <ListView fighters={section.fighters} gymMap={gymMap} />}
                  {view === "card" && <CardView fighters={section.fighters} gymMap={gymMap} />}
                  {view === "grid" && <GridView fighters={section.fighters} gymMap={gymMap} />}
                  {view === "compact" && <CompactView fighters={section.fighters} gymMap={gymMap} />}
                  {view === "gallery" && <GalleryView fighters={section.fighters} />}
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

type FighterSection = { title: string; fighters: FighterRow[] };

// Bucket fighters for the "Group by" control. Each bucket carries a sort
// order so classes run light to heavy and experience runs debut to veteran.
function groupFighters(
  fighters: FighterRow[],
  group: GroupKey,
  gymMap: Map<string, string>,
): FighterSection[] {
  if (group === "none") return fighters.length ? [{ title: "All", fighters }] : [];

  const LAST = Number.MAX_SAFE_INTEGER;
  const keyOf = (f: FighterRow): { title: string; order: number } => {
    switch (group) {
      case "weight_class": {
        if (!f.weight_class) return { title: "No weight class", order: LAST };
        const cls = weightClassesForSport(f.primary_sport)?.find(
          (c) => c.name.toLowerCase() === f.weight_class!.toLowerCase(),
        );
        return {
          title: f.weight_class,
          order: cls && Number.isFinite(cls.upper_lbs) ? cls.upper_lbs : LAST - 1,
        };
      }
      case "experience": {
        const tier = experienceTier(totalFights(f));
        return { title: tier.label, order: tier.min };
      }
      case "gym": {
        const name = gymName(f, gymMap);
        return name ? { title: name, order: 0 } : { title: "Unaffiliated", order: LAST };
      }
      case "level":
        return defaultCompetingAs(f) === "pro"
          ? { title: "Pro", order: 0 }
          : { title: "Amateur", order: 1 };
      default:
        return { title: f.primary_sport, order: 0 };
    }
  };

  const buckets = new Map<string, FighterSection & { order: number }>();
  for (const f of fighters) {
    const { title, order } = keyOf(f);
    const key = title.toLowerCase();
    const bucket = buckets.get(key) ?? { title, order, fighters: [] };
    bucket.fighters.push(f);
    buckets.set(key, bucket);
  }
  return [...buckets.values()].sort(
    (a, b) => a.order - b.order || a.title.localeCompare(b.title),
  );
}

function ListView({ fighters, gymMap }: { fighters: FighterRow[]; gymMap: Map<string, string> }) {
  return (
    <TableShell
      head={
        <tr>
          <th className="px-3 py-2 font-medium">Name</th>
          <th className="px-3 py-2 font-medium">Sport</th>
          <th className="px-3 py-2 font-medium">Weight</th>
          <th className="px-3 py-2 font-medium">Pro record</th>
          <th className="px-3 py-2 font-medium">Am record</th>
          <th className="px-3 py-2 font-medium">Gym</th>
        </tr>
      }
    >
      {fighters.map((f) => (
        <tr key={f.id} className="hover:bg-muted/40">
          <td className="px-3 py-2">
            <Link href={`/fighters/${f.id}`} className="font-medium hover:underline">
              {f.full_name}
            </Link>
            {f.nickname && (
              <span className="ml-1.5 text-xs text-muted-foreground">
                &quot;{f.nickname}&quot;
              </span>
            )}
          </td>
          <td className="px-3 py-2">
            <Badge variant="secondary" className="capitalize">
              {f.primary_sport}
            </Badge>
          </td>
          <td className="px-3 py-2 text-muted-foreground">{f.weight_class || "—"}</td>
          <td className="px-3 py-2 font-mono text-xs">{fighterProRecord(f)}</td>
          <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
            {f.am_wins}-{f.am_losses}-{f.am_draws}
          </td>
          <td className="px-3 py-2 text-muted-foreground">
            {f.gym_id && gymMap.has(f.gym_id) ? (
              <Link href={`/gyms/${f.gym_id}`} className="hover:underline">
                {gymMap.get(f.gym_id)}
              </Link>
            ) : (
              f.gym || "—"
            )}
          </td>
        </tr>
      ))}
    </TableShell>
  );
}

function CardView({ fighters, gymMap }: { fighters: FighterRow[]; gymMap: Map<string, string> }) {
  return (
    <CardGrid>
      {fighters.map((f) => (
        <Link
          key={f.id}
          href={`/fighters/${f.id}`}
          className="group rounded-xl border border-border bg-card p-4 outline-none transition-all hover:-translate-y-0.5 hover:border-foreground/30 focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <div className="flex items-start gap-3">
            <Avatar size="lg">
              {f.photo_url && <AvatarImage src={f.photo_url} alt={f.full_name} />}
              <AvatarFallback seed={f.full_name}>{initials(f.full_name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="truncate font-heading font-medium">{f.full_name}</div>
              {f.nickname && (
                <div className="truncate text-xs text-muted-foreground">&quot;{f.nickname}&quot;</div>
              )}
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <Badge variant="secondary" className="capitalize text-[10px]">
                  {f.primary_sport}
                </Badge>
                {f.weight_class && (
                  <Badge variant="outline" className="text-[10px]">
                    {f.weight_class}
                  </Badge>
                )}
              </div>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border/60 pt-3 text-xs">
            <div>
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Pro</div>
              <div className="font-mono font-medium">{fighterProRecord(f)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Am</div>
              <div className="font-mono text-muted-foreground">
                {f.am_wins}-{f.am_losses}-{f.am_draws}
              </div>
            </div>
          </div>
          {gymName(f, gymMap) && (
            <div className="mt-2 truncate text-xs text-muted-foreground">
              {gymName(f, gymMap)}
            </div>
          )}
        </Link>
      ))}
    </CardGrid>
  );
}

function GridView({ fighters, gymMap }: { fighters: FighterRow[]; gymMap: Map<string, string> }) {
  return (
    <TileGrid dense>
      {fighters.map((f) => (
        <Link
          key={f.id}
          href={`/fighters/${f.id}`}
          className="group flex flex-col items-center rounded-xl border border-border bg-card p-3 text-center transition-all hover:-translate-y-0.5 hover:border-foreground/30"
        >
          <Avatar size="lg" className="mb-2 !size-16">
            {f.photo_url && <AvatarImage src={f.photo_url} alt={f.full_name} />}
            <AvatarFallback seed={f.full_name}>{initials(f.full_name)}</AvatarFallback>
          </Avatar>
          <div className="w-full truncate text-sm font-medium">{f.full_name}</div>
          <div className="w-full truncate text-[10px] capitalize text-muted-foreground">
            {f.primary_sport}
            {f.weight_class ? ` · ${f.weight_class}` : ""}
          </div>
          <div className="mt-1 font-mono text-xs">{fighterProRecord(f)}</div>
          {gymName(f, gymMap) && (
            <div className="mt-0.5 w-full truncate text-[10px] text-muted-foreground/70">
              {gymName(f, gymMap)}
            </div>
          )}
        </Link>
      ))}
    </TileGrid>
  );
}

function CompactView({ fighters, gymMap }: { fighters: FighterRow[]; gymMap: Map<string, string> }) {
  return (
    <CompactList>
      {fighters.map((f) => (
        <Link
          key={f.id}
          href={`/fighters/${f.id}`}
          className="flex items-center gap-3 px-3 py-1.5 text-sm hover:bg-muted/40"
        >
          <span className="font-mono text-[10px] uppercase text-muted-foreground w-14 shrink-0">
            {f.primary_sport.slice(0, 5)}
          </span>
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium">{f.full_name}</span>
            {f.nickname && (
              <span className="ml-1.5 text-xs text-muted-foreground">
                &quot;{f.nickname}&quot;
              </span>
            )}
          </span>
          <span className="w-20 shrink-0 truncate text-right text-xs text-muted-foreground">
            {f.weight_class ?? ""}
          </span>
          <span className="w-16 shrink-0 text-right font-mono text-xs">{fighterProRecord(f)}</span>
          <span className="hidden w-40 shrink-0 truncate text-right text-xs text-muted-foreground sm:block">
            {gymName(f, gymMap) ?? ""}
          </span>
        </Link>
      ))}
    </CompactList>
  );
}

function KanbanView({
  sections,
  gymMap,
}: {
  sections: FighterSection[];
  gymMap: Map<string, string>;
}) {
  const columns = sections.map((section) => ({
    key: section.title,
    header: <span className="text-xs font-medium capitalize">{section.title}</span>,
    items: section.fighters,
  }));

  return (
    <KanbanBoard
      columns={columns}
      renderItem={(f) => (
        <Link
          key={f.id}
          href={`/fighters/${f.id}`}
          className="block rounded-lg border border-border bg-background p-2 text-xs hover:border-foreground/30"
        >
          <div className="truncate font-medium">{f.full_name}</div>
          <div className="mt-0.5 flex items-center justify-between text-[10px] text-muted-foreground">
            <span className="truncate">{f.weight_class ?? "—"}</span>
            <span className="font-mono">{fighterProRecord(f)}</span>
          </div>
          {gymName(f, gymMap) && (
            <div className="mt-0.5 truncate text-[10px] text-muted-foreground/70">
              {gymName(f, gymMap)}
            </div>
          )}
        </Link>
      )}
    />
  );
}

function GalleryView({ fighters }: { fighters: FighterRow[] }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
      {fighters.map((f) => (
        <Link
          key={f.id}
          href={`/fighters/${f.id}`}
          className="group relative aspect-[3/4] overflow-hidden rounded-xl border border-border bg-muted"
        >
          {f.photo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img loading="lazy" decoding="async"
              src={f.photo_url}
              alt={f.full_name}
              className="h-full w-full object-cover transition-transform group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-muted to-muted/50 text-3xl font-heading text-muted-foreground/50">
              {initials(f.full_name)}
            </div>
          )}
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2 text-white">
            <div className="truncate text-sm font-medium">{f.full_name}</div>
            <div className="flex items-center justify-between text-[10px] text-white/80">
              <span className="capitalize">{f.primary_sport}</span>
              <span className="font-mono">{fighterProRecord(f)}</span>
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}
