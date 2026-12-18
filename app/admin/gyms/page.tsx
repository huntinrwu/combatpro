import { ToastedForm } from "@/components/forms/toasted-form";
import { Check, X } from "lucide-react";

import { approveGym, rejectGym } from "./actions";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SortControl } from "@/components/sort-control";
import { createAdminClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/auth/session";
import { fmtDateShort } from "@/lib/format-utils";
import { pickSort, type SortOption } from "@/lib/sort";
import { DownloadMenu } from "@/components/download-menu";
import { tableSection, type ExportDoc } from "@/lib/export/types";

type PendingGym = {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  created_at: string;
};

type Profile = { email: string; full_name: string | null };

export default async function GymApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string }>;
}) {
  await requireAdmin();
  const sp = await searchParams;
  const admin = createAdminClient();
  const { data: gyms } = await admin
    .from("gyms")
    .select(
      "id, name, city, state, created_at, submitter:profiles!submitted_by(email, full_name)",
    )
    .eq("approval_status", "pending")
    .order("created_at", { ascending: true });

  type Row = PendingGym & { submitter: Profile | null };

  // The first is the default: oldest submission first, as the query returns them.
  const sorts: SortOption<Row>[] = [
    { key: "submitted", label: "Date submitted", value: (g) => g.created_at },
    { key: "name", label: "Name", value: (g) => g.name },
    { key: "city", label: "City", value: (g) => g.city },
    { key: "state", label: "State", value: (g) => g.state },
    {
      key: "submitter",
      label: "Submitted by",
      value: (g) => g.submitter?.full_name ?? g.submitter?.email,
    },
  ];
  const sort = pickSort(sp.sort, sorts);
  const rows = sort.apply((gyms ?? []) as unknown as Row[]);

  const gymsDoc: ExportDoc = {
    title: "Pending gyms",
    subtitle: `${rows.length} awaiting`,
    filename: "pending-gyms",
    sections: [
      tableSection(
        undefined,
        rows,
        {
          "Gym": (g) => g.name,
          "City": (g) => g.city,
          "State": (g) => g.state,
          "Submitted by": (g) => g.submitter?.full_name ?? g.submitter?.email,
          "Submitted": (g) => fmtDateShort(g.created_at.slice(0, 10)),
        },
        "No gym submissions to review.",
      ),
    ],
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Pending gyms
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {rows.length} awaiting
          </span>
        </CardTitle>
        <CardAction className="flex items-center gap-2">
          <DownloadMenu doc={gymsDoc} />
          <SortControl {...sort.control} />
        </CardAction>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No gym submissions to review.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {rows.map((g) => {
              const submitter = g.submitter;
              return (
                <li key={g.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{g.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {g.city ?? "—"}
                      {g.state ? `, ${g.state}` : ""}
                    </div>
                    {submitter && (
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        Submitted by {submitter.full_name ?? submitter.email}
                      </div>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {fmtDateShort(g.created_at.slice(0, 10))}
                  </span>
                  <div className="flex items-center gap-1">
                    <ToastedForm action={approveGym}>
                      <input type="hidden" name="id" value={g.id} />
                      <Button type="submit" size="sm" variant="default">
                        <Check className="h-3 w-3" />
                        Approve
                      </Button>
                    </ToastedForm>
                    <ToastedForm action={rejectGym}>
                      <input type="hidden" name="id" value={g.id} />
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
