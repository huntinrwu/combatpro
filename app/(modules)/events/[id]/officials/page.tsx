import { ToastedForm } from "@/components/forms/toasted-form";
import { notFound } from "next/navigation";
import { UserPlus, X } from "lucide-react";

import { assignEventOfficial, unassignEventOfficial } from "./actions";
import { MedicalStaffCard } from "./_components/medical-staff-card";
import { RemovedList } from "../_components/removed-list";
import { loadEvent } from "../_lib/event-detail";
import { eventDoc } from "../_lib/event-exports";
import { DownloadMenu } from "@/components/download-menu";
import { tableSection } from "@/lib/export/types";
import { db } from "@/lib/db/client";
import { requireModuleAccess } from "@/lib/auth/session";
import { canEditEvent } from "@/lib/auth/roles";
import { OFFICIAL_ROLE_ORDER } from "@/lib/ui-config";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/form-field";
import { NativeSelect } from "@/components/ui/native-select";
import { SortControl } from "@/components/sort-control";
import { pickSort, type SortOption } from "@/lib/sort";
import {
  EVENT_ROLES,
  EVENT_ROLE_LABELS,
  type EventOfficial,
  type EventRole,
  type Official,
} from "@/lib/db/types";

type OfficialLite = Pick<Official, "id" | "full_name" | "roles" | "home_state">;

type RosterRow = Pick<EventOfficial, "id" | "official_id" | "event_role" | "created_at">;

type EnrichedRosterRow = RosterRow & {
  official: OfficialLite | null;
};

export default async function EventOfficialsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sort?: string }>;
}) {
  const session = await requireModuleAccess("events");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = db();

  const [detail, { data: roster }, { data: allOfficials }] = await Promise.all([
    loadEvent(id),
    supabase
      .from("event_officials")
      .select("id, official_id, event_role, created_at")
      .eq("event_id", id)
      .order("created_at"),
    supabase
      .from("officials")
      .select("id, full_name, roles, home_state")
      .eq("is_active", true)
      .order("full_name"),
  ]);
  if (!detail) notFound();
  const { event } = detail;

  const canEdit = canEditEvent(event, session);

  // Who is unavailable that day only matters to whoever is assigning.
  const { data: unavailable } = canEdit
    ? await supabase
        .from("official_availability")
        .select("official_id, status")
        .eq("block_date", event.event_date)
    : { data: [] };

  const pickerOfficials = (allOfficials ?? []) as OfficialLite[];
  const officialMap = new Map<string, OfficialLite>();
  for (const o of pickerOfficials) {
    officialMap.set(o.id, o);
  }

  // The first is the default: by name within each role, as sorted just below.
  // The role sections themselves always stay in the same order.
  const sorts: SortOption<EnrichedRosterRow>[] = [
    { key: "default", label: "Default order", value: () => 0 },
    { key: "name", label: "Name", value: (r) => r.official?.full_name },
    { key: "state", label: "Home state", value: (r) => r.official?.home_state },
    { key: "added", label: "Date added", value: (r) => r.created_at, desc: true },
  ];
  const sort = pickSort(sp.sort, sorts);

  const enriched: EnrichedRosterRow[] = sort.apply(
    ((roster ?? []) as RosterRow[])
      .map((a) => ({ ...a, official: officialMap.get(a.official_id) ?? null }))
      .sort(
        (a, b) =>
          (OFFICIAL_ROLE_ORDER[a.event_role] ?? 99) -
            (OFFICIAL_ROLE_ORDER[b.event_role] ?? 99) ||
          (a.official?.full_name ?? "").localeCompare(b.official?.full_name ?? ""),
      ),
  );

  const grouped = new Map<EventRole, EnrichedRosterRow[]>();
  for (const row of enriched) {
    const arr = grouped.get(row.event_role) ?? [];
    arr.push(row);
    grouped.set(row.event_role, arr);
  }

  const unavailableStatus = new Map<string, string>();
  for (const b of (unavailable ?? []) as { official_id: string; status: string }[]) {
    unavailableStatus.set(b.official_id, b.status);
  }

  // The roster as listed: role by role, in the order picked within each.
  const officialsDoc = eventDoc(event, "Officials", [
    tableSection(
      undefined,
      EVENT_ROLES.flatMap((role) => grouped.get(role) ?? []),
      {
        "Role": (r) => EVENT_ROLE_LABELS[r.event_role],
        "Official": (r) => r.official?.full_name ?? "(missing)",
        "Home state": (r) => r.official?.home_state,
        // Shown on the page only when they are working outside their usual role.
        "Usually": (r) =>
          r.official &&
          r.official.roles.length > 0 &&
          !r.official.roles.includes(r.event_role as never)
            ? r.official.roles.join(", ")
            : null,
      },
      "No officials assigned to this event yet.",
    ),
  ]);

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2 space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Event roster ({enriched.length})
            </CardTitle>
            <CardAction className="flex items-center gap-2">
              <SortControl {...sort.control} />
              <DownloadMenu doc={officialsDoc} />
            </CardAction>
          </CardHeader>
          <CardContent>
            {enriched.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No officials assigned to this event yet.
                {canEdit ? " Use the panel on the right to build the roster." : ""}
              </p>
            ) : (
              <div className="space-y-4">
                {EVENT_ROLES.filter((r) => grouped.has(r)).map((role) => (
                  <div key={role}>
                    <div className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">
                      {EVENT_ROLE_LABELS[role]}
                      <span className="ml-2 text-muted-foreground/60">
                        {grouped.get(role)!.length}
                      </span>
                    </div>
                    <ul className="divide-y divide-border rounded-md border border-border/70">
                      {grouped.get(role)!.map((r) => (
                        <li
                          key={r.id}
                          className="flex items-center justify-between px-3 py-2"
                        >
                          <div>
                            <div className="text-sm font-medium">
                              {r.official?.full_name ?? "(missing)"}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {r.official?.home_state ?? "—"}
                              {r.official &&
                                r.official.roles.length > 0 &&
                                !r.official.roles.includes(role as never) && (
                                  <> · usually {r.official.roles.join(", ")}</>
                                )}
                            </div>
                          </div>
                          {canEdit && (
                            <ToastedForm action={unassignEventOfficial}>
                              <input
                                type="hidden"
                                name="assignment_id"
                                value={r.id}
                              />
                              <input
                                type="hidden"
                                name="event_id"
                                value={event.id}
                              />
                              <Button
                                type="submit"
                                size="icon-sm"
                                variant="ghost"
                                aria-label="Remove from roster"
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            </ToastedForm>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
        <MedicalStaffCard eventId={event.id} canEdit={canEdit} event={event} />
      </div>

      {canEdit && (
        <div className="space-y-6">
        <RemovedList eventId={event.id} kind="official" />
        <RemovedList eventId={event.id} kind="medical" title="Removed medical staff" />
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <UserPlus className="h-4 w-4" />
              Assign official
            </CardTitle>
          </CardHeader>
          <CardContent>
            {pickerOfficials.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No active officials in the registry.
              </p>
            ) : (
              <ToastedForm action={assignEventOfficial} className="space-y-3">
                <input type="hidden" name="event_id" value={event.id} />
                <FormField label="Official" htmlFor="official_id" required>
                  <NativeSelect
                    id="official_id"
                    name="official_id"
                    required
                    defaultValue=""
                  >
                    <option value="" disabled>
                      Choose…
                    </option>
                    {pickerOfficials.map((o) => {
                      const status = unavailableStatus.get(o.id);
                      const prefix =
                        status === "unavailable"
                          ? "⛔ UNAVAILABLE — "
                          : status === "tentative"
                            ? "⚠️ tentative — "
                            : "";
                      return (
                        <option key={o.id} value={o.id}>
                          {prefix}
                          {o.full_name} (
                          {o.roles.join(", ") || "no role"})
                        </option>
                      );
                    })}
                  </NativeSelect>
                </FormField>
                <FormField label="Event role" htmlFor="event_role" required>
                  <NativeSelect
                    id="event_role"
                    name="event_role"
                    required
                    defaultValue=""
                  >
                    <option value="" disabled>
                      Choose role…
                    </option>
                    {EVENT_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {EVENT_ROLE_LABELS[r]}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
                <p className="text-xs text-muted-foreground">
                  One official can hold multiple event roles (e.g. head official
                  + judge). Duplicate role assignments are blocked at the DB.
                </p>
                <Button type="submit" size="sm">
                  Add to roster
                </Button>
              </ToastedForm>
            )}
          </CardContent>
        </Card>
        </div>
      )}
    </div>
  );
}
