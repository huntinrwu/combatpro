"use server";

import { revalidatePath } from "next/cache";

import { createAdminClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/auth/session";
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
  const reviewer = await requireAdmin();
  const email = fd.get("email")?.toString().trim().toLowerCase();
  const fullName = fd.get("full_name")?.toString().trim();
  const password = fd.get("password")?.toString() ?? "";
  const roles = readRoles(fd);
  const level = readLevel(fd);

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
  const reviewer = await requireAdmin();
  const userId = fd.get("user_id")?.toString();
  if (!userId) throw new Error("Missing user.");
  const roles = readRoles(fd);
  const level = readLevel(fd);
  const password = fd.get("password")?.toString() ?? "";

  if (userId === reviewer.id && level !== "admin") {
    throw new Error("You can't remove your own admin access.");
  }
  if (password && password.length < 8) {
    throw new Error("The password must be at least 8 characters.");
  }

  const admin = createAdminClient();
  const { error: profileErr } = await admin
    .from("profiles")
    .update(flagsFor(level))
    .eq("id", userId);
  if (profileErr) throw new Error("Could not save access.");

  const grantErr = await approveRoles(userId, roles, reviewer.id);
  if (grantErr) throw new Error("Could not save roles.");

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
    if (error) throw new Error("Could not remove roles.");
  }

  if (password) {
    const { error } = await admin.auth.admin.updateUserById(userId, {
      password,
      app_metadata: { must_set_password: true },
    });
    if (error) throw new Error("Access saved, but the password could not be changed.");
  }

  revalidatePath("/admin/users");
  revalidatePath("/admin/access-requests");
}
