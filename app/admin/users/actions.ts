"use server";

import { notifyAssignment } from "@/lib/notify";
import { UserError } from "@/lib/user-error";
import { revalidatePath } from "next/cache";

import { createAdminClient } from "@/lib/supabase/server";
import { requireStaff } from "@/lib/auth/session";
import { ASSIGNMENT_KINDS, type AssignmentKind } from "@/lib/auth/assignments";
import { PLATFORM_ROLES, type PlatformRole } from "@/lib/auth/roles";

export type AddUserResult = { ok: true; message: string } | { ok: false; error: string } | null;

type Level = "none" | "staff" | "admin";

function readRoles(fd: FormData): PlatformRole[] {
  const valid = new Set<string>(PLATFORM_ROLES);
  return fd
    .getAll("roles")
    .map((r) => r.toString())
    .filter((r): r is PlatformRole => valid.has(r));
}

function readLevel(fd: FormData): Level {
  const v = fd.get("level")?.toString();
  return v === "staff" || v === "admin" ? v : "none";
}

// Admin implies staff everywhere in the app, so the two flags move together.
function flagsFor(level: Level) {
  return { is_staff: level !== "none", is_admin: level === "admin" };
}

// Roles an admin ticks are approved on the spot. gym_id is left out so a
// gym chosen at signup survives a later save.
async function approveRoles(userId: string, roles: PlatformRole[], reviewerId: string) {
  if (roles.length === 0) return null;
  const now = new Date().toISOString();
  const { error } = await createAdminClient()
    .from("user_role_grants")
    .upsert(
      roles.map((role) => ({
        user_id: userId,
        role,
        status: "approved" as const,
        reviewed_at: now,
        reviewed_by: reviewerId,
      })),
      { onConflict: "user_id,role" },
    );
  return error;
}

export async function addUser(_prev: AddUserResult, fd: FormData): Promise<AddUserResult> {
  // Staff can add people and give them roles; only an admin can put someone
  // on the CombatPro team.
  const reviewer = await requireStaff();
  const email = fd.get("email")?.toString().trim().toLowerCase();
  const fullName = fd.get("full_name")?.toString().trim();
  const password = fd.get("password")?.toString() ?? "";
  const roles = readRoles(fd);
  const level = reviewer.isAdmin ? readLevel(fd) : "none";

  if (!email || !fullName) return { ok: false, error: "Name and email are required." };
  if (password.length < 8) {
    return { ok: false, error: "The password must be at least 8 characters." };
  }
  if (roles.length === 0 && level === "none") {
    return { ok: false, error: "Pick at least one role, or make them staff." };
  }

  const admin = createAdminClient();
  // email_confirm: the admin vouches for the address, so they can sign in
  // right away. The signup trigger creates the profile and person.
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
    // They pick their own password the first time they sign in.
    app_metadata: { must_set_password: true },
  });
  if (error || !data.user) {
    console.error("[admin:add-user]", error?.message);
    const taken = error?.code === "email_exists" || /already/i.test(error?.message ?? "");
    return {
      ok: false,
      error: taken
        ? "That email already has an account. Find them in the list below."
        : "Could not create the account. Please try again.",
    };
  }
  const userId = data.user.id;

  const { error: profileErr } = await admin
    .from("profiles")
    .update({ full_name: fullName, ...flagsFor(level) })
    .eq("id", userId);
  const grantErr = await approveRoles(userId, roles, reviewer.id);
  revalidatePath("/admin/users");
  if (profileErr || grantErr) {
    console.error("[admin:add-user]", profileErr?.message, grantErr?.message);
    return {
      ok: false,
      error: "The account was created, but its access could not be saved. Set it in the list below.",
    };
  }

  return { ok: true, message: `${fullName} can now sign in with ${email}.` };
}

export async function updateUserAccess(fd: FormData) {
  const reviewer = await requireStaff();
  const userId = fd.get("user_id")?.toString();
  if (!userId) throw new UserError("Missing user.");
  const roles = readRoles(fd);
  const admin = createAdminClient();

  // Team level and passwords are an admin's to change; staff set roles, and
  // only for people who aren't on the team themselves.
  const password = reviewer.isAdmin ? (fd.get("password")?.toString() ?? "") : "";
  if (reviewer.isAdmin) {
    const level = readLevel(fd);
    if (userId === reviewer.id && level !== "admin") {
      throw new UserError("You can't remove your own admin access.");
    }
    if (password && password.length < 8) {
      throw new UserError("The password must be at least 8 characters.");
    }
    const { error: profileErr } = await admin
      .from("profiles")
      .update(flagsFor(level))
      .eq("id", userId);
    if (profileErr) throw new UserError("Could not save access.");
  } else {
    const { data: target } = await admin
      .from("profiles")
      .select("is_staff, is_admin")
      .eq("id", userId)
      .maybeSingle<{ is_staff: boolean; is_admin: boolean }>();
    if (!target) throw new UserError("User not found.");
    if (target.is_staff || target.is_admin) {
      throw new UserError("Only an admin can change a team member.");
    }
  }

  const grantErr = await approveRoles(userId, roles, reviewer.id);
  if (grantErr) throw new UserError("Could not save roles.");

  // Unticked roles are taken away. Requests still waiting for review stay
  // where they are, on the Access requests tab.
  const removed = PLATFORM_ROLES.filter((r) => !roles.includes(r));
  if (removed.length > 0) {
    const { error } = await admin
      .from("user_role_grants")
      .delete()
      .eq("user_id", userId)
      .eq("status", "approved")
      .in("role", removed);
    if (error) throw new UserError("Could not remove roles.");
  }

  if (password) {
    const { error } = await admin.auth.admin.updateUserById(userId, {
      password,
      app_metadata: { must_set_password: true },
    });
    if (error) throw new UserError("Access saved, but the password could not be changed.");
  }

  revalidatePath("/admin/users");
  revalidatePath("/admin/access-requests");
}

function readAssignment(fd: FormData) {
  const userId = fd.get("user_id")?.toString();
  const kind = fd.get("kind")?.toString() as AssignmentKind | undefined;
  const targetId = fd.get("target_id")?.toString();
  if (!userId || !targetId || !kind || !ASSIGNMENT_KINDS.includes(kind)) {
    throw new UserError("Pick something to assign.");
  }
  return { user_id: userId, kind, target_id: targetId };
}

// What a person is assigned to decides what they can see: see
// lib/auth/event-scope.ts.
export async function addAssignment(fd: FormData) {
  const reviewer = await requireStaff();
  const row = readAssignment(fd);
  const { error } = await createAdminClient()
    .from("user_assignments")
    .upsert({ ...row, created_by: reviewer.id }, { onConflict: "user_id,kind,target_id" });
  if (error) throw new UserError("Could not save the assignment.");
  notifyAssignment(reviewer.id, row.user_id, row.kind, row.target_id, true);
  revalidatePath("/admin/users");
}

export async function removeAssignment(fd: FormData) {
  const reviewer = await requireStaff();
  const row = readAssignment(fd);
  const { error } = await createAdminClient()
    .from("user_assignments")
    .delete()
    .eq("user_id", row.user_id)
    .eq("kind", row.kind)
    .eq("target_id", row.target_id);
  if (error) throw new UserError("Could not remove the assignment.");
  notifyAssignment(reviewer.id, row.user_id, row.kind, row.target_id, false);
  revalidatePath("/admin/users");
}
