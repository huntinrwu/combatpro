import { ToastedForm } from "@/components/forms/toasted-form";
import { Check, X } from "lucide-react";

import { approveRoleGrant, rejectRoleGrant } from "./actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SortControl } from "@/components/sort-control";
import { createAdminClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/auth/session";
import { ROLE_LABELS, type PlatformRole } from "@/lib/auth/roles";
import { fmtDateShort } from "@/lib/format-utils";
import { pickSort, type SortOption } from "@/lib/sort";
import { DownloadMenu } from "@/components/download-menu";
import { tableSection, type ExportDoc } from "@/lib/export/types";

type PendingGrant = {
  id: string;
  role: PlatformRole;
  requested_at: string;
};

type Profile = { email: string; full_name: string | null };
type GymRef = { name: string; approval_status: string };

export default async function AccessRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string }>;
}) {
  await requireAdmin();
  const sp = await searchParams;
  const admin = createAdminClient();
  // Requester profile + gym are embedded (user_id hint: reviewed_by is also
  // an FK to profiles) so the page is a single query.
  const { data: grants } = await admin
    .from("user_role_grants")
    .select(
      "id, role, requested_at, profile:profiles!user_id(email, full_name), gym:gyms(name, approval_status)",
    )
    .eq("status", "pending")
    .order("requested_at", { ascending: true });

  type Row = PendingGrant & { profile: Profile | null; gym: GymRef | null };

  // The first is the default: oldest request first, as the query returns them.
  const sorts: SortOption<Row>[] = [
    { key: "requested", label: "Date requested", value: (r) => r.requested_at },
    { key: "name", label: "Name", value: (r) => r.profile?.full_name ?? r.profile?.email },
    { key: "email", label: "Email", value: (r) => r.profile?.email },
    { key: "role", label: "Role", value: (r) => ROLE_LABELS[r.role] },
    { key: "gym", label: "Gym", value: (r) => r.gym?.name },
  ];
  const sort = pickSort(sp.sort, sorts);
  const rows = sort.apply((grants ?? []) as unknown as Row[]);

  const requestsDoc: ExportDoc = {
    title: "Pending role requests",
    subtitle: `${rows.length} awaiting`,
    filename: "pending-role-requests",
    sections: [
      tableSection(
        undefined,
        rows,
        {
          "Name": (r) => r.profile?.full_name ?? r.profile?.email ?? "Unknown user",
          "Email": (r) => r.profile?.email,
          "Role requested": (r) => ROLE_LABELS[r.role],
          "Gym": (r) => r.gym?.name,
          "Gym status": (r) => r.gym?.approval_status,
          "Requested": (r) => fmtDateShort(r.requested_at.slice(0, 10)),
        },
        "Nothing to review right now.",
      ),
    ],
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Pending role requests
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {rows.length} awaiting
          </span>
        </CardTitle>
        <CardAction className="flex items-center gap-2">
          <DownloadMenu doc={requestsDoc} />
          <SortControl {...sort.control} />
        </CardAction>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing to review right now.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {rows.map((r) => {
              const p = r.profile;
              const gym = r.gym;
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">
                      {p?.full_name ?? p?.email ?? "Unknown user"}
                    </div>
                    <div className="text-xs text-muted-foreground">{p?.email}</div>
                    {gym && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        Gym: <span className="font-medium">{gym.name}</span>
                        {gym.approval_status !== "approved" && (
                          <Badge variant="outline" className="ml-2 text-[10px]">
                            gym {gym.approval_status}
                          </Badge>
                        )}
                      </div>
                    )}
                  </div>
                  <Badge variant="secondary">{ROLE_LABELS[r.role]}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {fmtDateShort(r.requested_at.slice(0, 10))}
                  </span>
                  <div className="flex items-center gap-1">
                    <ToastedForm action={approveRoleGrant}>
                      <input type="hidden" name="id" value={r.id} />
                      <Button type="submit" size="sm" variant="default">
                        <Check className="h-3 w-3" />
                        Approve
                      </Button>
                    </ToastedForm>
                    <ToastedForm action={rejectRoleGrant}>
                      <input type="hidden" name="id" value={r.id} />
                      <Button
                        type="submit"
                        size="sm"
                        variant="outline"
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <X className="h-3 w-3" />
                        Reject
                      </Button>
                    </ToastedForm>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
