import Form from "next/form";
import { UserPlus, X } from "lucide-react";

import { addAssignment, removeAssignment, updateUserAccess } from "./actions";
import { AccessFields } from "./_components/access-fields";
import { AddUserForm } from "./_components/add-user-form";
import { DownloadMenu } from "@/components/download-menu";
import { ToastedForm } from "@/components/forms/toasted-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SortControl } from "@/components/sort-control";
import { createAdminClient } from "@/lib/supabase/server";
import { requireStaff } from "@/lib/auth/session";
import { NativeSelect } from "@/components/ui/native-select";
import {
  ASSIGNMENT_KINDS,
  ASSIGNMENT_LABELS,
  ASSIGNMENT_TABLES,
  type AssignmentKind,
} from "@/lib/auth/assignments";
import { ROLE_LABELS, type PlatformRole } from "@/lib/auth/roles";
import { pickSort, type SortOption } from "@/lib/sort";
import { tableSection, type ExportDoc } from "@/lib/export/types";

type UserRow = {
  id: string;
  email: string;
  full_name: string | null;
  is_staff: boolean;
  is_admin: boolean;
  created_at: string;
  grants: { role: PlatformRole; status: string }[];
};

type Option = { id: string; name: string };

// Which kinds of thing each role gets assigned to.
const KINDS_FOR_ROLE: Partial<Record<PlatformRole, AssignmentKind>> = {
  promoter: "promotion",
  coach: "gym",
  gym_owner: "gym",
  commission: "commission",
  sanctioning_body: "sanctioning_body",
};

const levelOf = (u: UserRow) => (u.is_admin ? "admin" : u.is_staff ? "staff" : "none");

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; sort?: string }>;
}) {
  const me = await requireStaff();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().toLowerCase();

  // user_id hint: reviewed_by is also a foreign key to profiles.
  const admin = createAdminClient();
  const [{ data }, assignmentRes, ...optionRes] = await Promise.all([
    admin
      .from("profiles")
      .select(
        "id, email, full_name, is_staff, is_admin, created_at, grants:user_role_grants!user_id(role, status)",
      )
      .order("full_name", { ascending: true }),
    admin.from("user_assignments").select("user_id, kind, target_id"),
    ...ASSIGNMENT_KINDS.map((k) =>
      admin.from(ASSIGNMENT_TABLES[k].table).select("id, name").order("name"),
    ),
  ]);

  // The table arrives with migration 0059; until then assignments are hidden.
  const assignmentsReady = !assignmentRes.error;
  const options = Object.fromEntries(
    ASSIGNMENT_KINDS.map((k, i) => [k, (optionRes[i].data ?? []) as Option[]]),
  ) as Record<AssignmentKind, Option[]>;
  const assigned = new Map<string, Record<AssignmentKind, string[]>>();
  for (const a of (assignmentRes.data ?? []) as {
    user_id: string;
    kind: AssignmentKind;
    target_id: string;
  }[]) {
    const mine =
      assigned.get(a.user_id) ??
      ({ promotion: [], gym: [], commission: [], sanctioning_body: [] } as Record<
        AssignmentKind,
        string[]
      >);
    mine[a.kind]?.push(a.target_id);
    assigned.set(a.user_id, mine);
  }

  const approved = (u: UserRow) =>
    u.grants.filter((g) => g.status === "approved").map((g) => g.role);

  const sorts: SortOption<UserRow>[] = [
    { key: "name", label: "Name", value: (u) => u.full_name ?? u.email },
    { key: "email", label: "Email", value: (u) => u.email },
    { key: "added", label: "Date added", value: (u) => u.created_at, desc: true },
    { key: "roles", label: "Number of roles", value: (u) => approved(u).length, desc: true },
    { key: "team", label: "Team first", value: (u) => (u.is_admin ? 2 : u.is_staff ? 1 : 0), desc: true },
  ];
  const sort = pickSort(sp.sort, sorts);
  const rows = sort
    .apply((data ?? []) as unknown as UserRow[])
    .filter(
      (u) => !q || u.email.toLowerCase().includes(q) || (u.full_name ?? "").toLowerCase().includes(q),
    );

  const pendingOf = (u: UserRow) =>
    u.grants.filter((g) => g.status === "pending").map((g) => g.role);
  // Team members see everything, so they have nothing to assign.
  const kindsFor = (u: UserRow) => {
    const mine = assigned.get(u.id);
    const roles = approved(u);
    return assignmentsReady && levelOf(u) === "none"
      ? ASSIGNMENT_KINDS.filter(
          (k) => (mine?.[k].length ?? 0) > 0 || roles.some((r) => KINDS_FOR_ROLE[r] === k),
        )
      : [];
  };

  // The list as shown: same rows, same order, no passwords.
  const usersDoc: ExportDoc = {
    title: "User accounts",
    subtitle: [`${rows.length} shown`, sp.q?.trim() ? `Search: "${sp.q.trim()}"` : null]
      .filter(Boolean)
      .join(" · "),
    filename: "user-accounts",
    sections: [
      tableSection(
        undefined,
        rows,
        {
          "Name": (u) => u.full_name ?? u.email,
          "Email": (u) => u.email,
          "Staff": (u) => u.is_staff || u.is_admin,
          "Admin": (u) => u.is_admin,
          "Roles": (u) => approved(u).map((r) => ROLE_LABELS[r]).join(", "),
          "Requested roles": (u) => {
            const pending = pendingOf(u);
            // Staff who aren't admins only see the count for team members.
            return !me.isAdmin && levelOf(u) !== "none"
              ? pending.length || null
              : pending.map((r) => ROLE_LABELS[r]).join(", ");
          },
          "Assigned to": (u) =>
            kindsFor(u)
              .map((k) => {
                const names = (assigned.get(u.id)?.[k] ?? []).map(
                  (id) => options[k].find((o) => o.id === id)?.name ?? "Removed item",
                );
                return names.length ? `${ASSIGNMENT_LABELS[k]}: ${names.join(", ")}` : null;
              })
              .filter(Boolean)
              .join("; "),
          "Status": (u) =>
            levelOf(u) !== "none" || approved(u).length > 0
              ? "Active"
              : pendingOf(u).length > 0
                ? "Requested"
                : "No access",
        },
        "No users found.",
      ),
    ],
  };

  return (
    <div className="space-y-6">
      <Card collapsible={false}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <UserPlus className="h-4 w-4" />
            Add a user
          </CardTitle>
        </CardHeader>
        <CardContent>
          <AddUserForm isAdmin={me.isAdmin} />
        </CardContent>
      </Card>

      <Card collapsible={false}>
        <CardHeader>
          <CardTitle className="text-base">
            Users
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {rows.length} shown
            </span>
          </CardTitle>
          <CardAction className="flex items-center gap-2">
            <DownloadMenu doc={usersDoc} />
            <SortControl {...sort.control} />
          </CardAction>
        </CardHeader>
        <CardContent>
          <Form action="/admin/users" className="mb-3">
            <Input type="search" name="q" placeholder="Search by name or email" defaultValue={sp.q ?? ""} />
            {sort.param && <input type="hidden" name="sort" value={sort.param} />}
          </Form>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No users found.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {rows.map((u) => {
                const roles = approved(u);
                const pending = pendingOf(u);
                const level = levelOf(u);
                const mine = assigned.get(u.id);
                const kinds = kindsFor(u);
                // Staff who aren't admins can't change team members.
                const locked = !me.isAdmin && level !== "none";
                return (
                  <li key={u.id}>
                    <details className="group">
                      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 py-3 text-sm">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium">
                            {u.full_name ?? u.email}
                            {u.id === me.id && (
                              <span className="ml-2 text-xs font-normal text-muted-foreground">you</span>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground">{u.email}</div>
                        </div>
                        {level !== "none" && (
                          <Badge className="capitalize">{level}</Badge>
                        )}
                        {roles.map((r) => (
                          <Badge key={r} variant="secondary">
                            {ROLE_LABELS[r]}
                          </Badge>
                        ))}
                        {pending.length > 0 && (
                          <Badge variant="outline">{pending.length} requested</Badge>
                        )}
                        {level === "none" && roles.length === 0 && pending.length === 0 && (
                          <span className="text-xs text-muted-foreground">No access</span>
                        )}
                        <span className="text-xs text-muted-foreground group-open:hidden">Edit</span>
                      </summary>
                      {locked ? (
                        <p className="pb-4 text-xs text-muted-foreground">
                          Only an admin can change a team member.
                        </p>
                      ) : (
                      <ToastedForm
                        action={updateUserAccess}
                        successMessage="Access saved"
                        className="space-y-3 pb-4"
                      >
                        <input type="hidden" name="user_id" value={u.id} />
                        <AccessFields
                          idPrefix={u.id}
                          roles={roles}
                          level={level}
                          pending={pending}
                          showLevel={me.isAdmin}
                        />
                        <div className="flex flex-wrap items-end gap-3">
                          {me.isAdmin && (
                          <div className="w-64">
                            <label
                              htmlFor={`${u.id}_pw`}
                              className="mb-1.5 block text-xs font-medium text-muted-foreground"
                            >
                              New starting password (leave blank to keep)
                            </label>
                            <Input
                              id={`${u.id}_pw`}
                              name="password"
                              type="text"
                              minLength={8}
                              autoComplete="off"
                            />
                          </div>
                          )}
                          <Button type="submit" size="sm">
                            Save
                          </Button>
                        </div>
                      </ToastedForm>
                      )}
                      {kinds.length > 0 && (
                        <div className="space-y-3 border-t border-border/60 pb-4 pt-3">
                          <p className="text-xs text-muted-foreground">
                            Assigned to. They only see these, plus what their events bring along.
                          </p>
                          {kinds.map((k) => {
                            const have = mine?.[k] ?? [];
                            const left = options[k].filter((o) => !have.includes(o.id));
                            return (
                              <div key={k} className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="w-36 text-xs font-medium text-muted-foreground">
                                  {ASSIGNMENT_LABELS[k]}
                                </span>
                                {have.length === 0 && (
                                  <span className="text-xs text-muted-foreground">None yet</span>
                                )}
                                {have.map((id) => (
                                  <ToastedForm
                                    key={id}
                                    action={removeAssignment}
                                    successMessage="Removed"
                                  >
                                    <input type="hidden" name="user_id" value={u.id} />
                                    <input type="hidden" name="kind" value={k} />
                                    <input type="hidden" name="target_id" value={id} />
                                    <Badge variant="secondary" className="gap-1">
                                      {options[k].find((o) => o.id === id)?.name ?? "Removed item"}
                                      <button
                                        type="submit"
                                        aria-label="Remove"
                                        className="rounded-sm text-muted-foreground hover:text-destructive"
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    </Badge>
                                  </ToastedForm>
                                ))}
                                {left.length > 0 && (
                                  <ToastedForm
                                    action={addAssignment}
                                    successMessage="Assigned"
                                    resetOnSuccess
                                    className="flex items-center gap-2"
                                  >
                                    <input type="hidden" name="user_id" value={u.id} />
                                    <input type="hidden" name="kind" value={k} />
                                    <NativeSelect
                                      name="target_id"
                                      required
                                      defaultValue=""
                                      aria-label={`Add ${ASSIGNMENT_LABELS[k]}`}
                                      className="w-56"
                                    >
                                      <option value="" disabled>
                                        Add…
                                      </option>
                                      {left.map((o) => (
                                        <option key={o.id} value={o.id}>
                                          {o.name}
                                        </option>
                                      ))}
                                    </NativeSelect>
                                    <Button type="submit" size="sm" variant="outline">
                                      Assign
                                    </Button>
                                  </ToastedForm>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
