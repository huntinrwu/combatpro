import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { createClient, createAdminClient } from "@/lib/supabase/server";
import { MODULE_ACCESS, PLATFORM_ROLES, canCreateEvents, type PlatformRole } from "./roles";

// isStaff + approvedRoles are the EFFECTIVE view (respect the view-as
// override). actualIsStaff + viewAsRole let staff-only UI reveal the override
// controls and banner without lying about the identity.
//
// isStaff semantic: "elevated" — true if the profile is is_staff OR is_admin.
// Admin is a strict superset of staff (admin can do everything staff can). Use
// isAdmin only when gating something admin-only (billing, role grants, etc).
export type SessionUser = {
  id: string;
  email: string;
  fullName: string | null;
  avatarUrl: string | null;
  isStaff: boolean;
  actualIsStaff: boolean;
  isAdmin: boolean;
  actualIsAdmin: boolean;
  approvedRoles: PlatformRole[];
  pendingRoles: PlatformRole[];
  viewAsRole: PlatformRole | null;
  // Set when an admin is previewing the app as an employee — same edit surface
  // as staff, but no user-management (isAdmin becomes false).
  viewAsEmployee: boolean;
  // Set when an admin is using the app as one specific person: every other
  // field here (id, roles, person) is then that person's, not the admin's.
  viewAsUser: { id: string; name: string } | null;
  personId: string | null;
  personNo: number | null;
  // An admin gave them a starting password: they choose their own on /welcome
  // before using the app.
  mustSetPassword: boolean;
};

// Value is a PlatformRole, "employee", "user:<profile id>", or absent.
export const VIEW_AS_COOKIE = "cp:view-as";

export const VIEW_AS_USER_PREFIX = "user:";

// One account's profile and role grants. The admin client dodges the RLS
// round-trip (the policies allow the owner anyway; this is just latency).
async function loadAccount(userId: string) {
  const admin = createAdminClient();
  // Role grants ride along on the profile, so this is one round trip. Every
  // page and action pays for it.
  const { data: profile } = await admin
      .from("profiles")
      .select(
        "id, email, full_name, avatar_url, is_staff, is_admin, person_id, persons(person_no), grants:user_role_grants!user_id(role, status)",
      )
      .eq("id", userId)
      .maybeSingle<{
        id: string;
        email: string;
        full_name: string | null;
        avatar_url: string | null;
        is_staff: boolean;
        is_admin: boolean;
        person_id: string | null;
        persons: { person_no: number } | null;
        grants: { role: PlatformRole; status: string }[] | null;
      }>();
  if (!profile) return null;

  const approvedRoles: PlatformRole[] = [];
  const pendingRoles: PlatformRole[] = [];
  for (const g of profile.grants ?? []) {
    if (g.status === "approved") approvedRoles.push(g.role);
    else if (g.status === "pending") pendingRoles.push(g.role);
  }
  return { profile, approvedRoles, pendingRoles };
}

// Cached per request. Anon (unsigned) → null.
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  // getClaims verifies the JWT locally (asymmetric signing keys) instead of
  // the getUser() round-trip to Supabase Auth on every render.
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims.sub;
  if (!userId) return null;

  // Admin client dodges the RLS trip round-trip on profiles/grants for the
  // owning user (the RLS policies allow it anyway; this is just latency).
  const account = await loadAccount(userId);
  if (!account) return null;
  const { profile, approvedRoles, pendingRoles } = account;
  const personNo = profile.persons?.person_no ?? null;

  // Admin is a strict superset of staff for permission purposes.
  const rawElevated = profile.is_staff || profile.is_admin;

  const jar = await cookies();
  const rawViewAs = jar.get(VIEW_AS_COOKIE)?.value ?? null;
  const viewAsRole =
    rawElevated && rawViewAs && (PLATFORM_ROLES as readonly string[]).includes(rawViewAs)
      ? (rawViewAs as PlatformRole)
      : null;
  // Employee view is admin-only — a demote from admin down to staff. Regular
  // staff selecting "employee" would be a no-op, so we ignore it.
  const viewAsEmployee = profile.is_admin && rawViewAs === "employee" && !viewAsRole;

  // Admin-only: use the app as one specific person. Everything is theirs
  // (id, roles, linked person), so pages show exactly what they would see;
  // the actual* flags keep the way back.
  if (profile.is_admin && rawViewAs?.startsWith(VIEW_AS_USER_PREFIX)) {
    const target = await loadAccount(rawViewAs.slice(VIEW_AS_USER_PREFIX.length));
    if (target && target.profile.id !== profile.id) {
      const t = target.profile;
      return {
        id: t.id,
        email: t.email,
        fullName: t.full_name,
        avatarUrl: t.avatar_url,
        isStaff: t.is_staff || t.is_admin,
        actualIsStaff: profile.is_staff,
        isAdmin: t.is_admin,
        actualIsAdmin: true,
        approvedRoles: target.approvedRoles,
        pendingRoles: target.pendingRoles,
        viewAsRole: null,
        viewAsEmployee: false,
        viewAsUser: { id: t.id, name: t.full_name ?? t.email },
        personId: t.person_id,
        personNo: t.persons?.person_no ?? null,
        mustSetPassword: false,
      };
    }
  }

  return {
    id: profile.id,
    email: profile.email,
    fullName: profile.full_name,
    avatarUrl: profile.avatar_url,
    isStaff: viewAsRole ? false : rawElevated,
    actualIsStaff: profile.is_staff,
    isAdmin: viewAsRole || viewAsEmployee ? false : profile.is_admin,
    actualIsAdmin: profile.is_admin,
    approvedRoles: viewAsRole ? [viewAsRole] : approvedRoles,
    pendingRoles,
    viewAsRole,
    viewAsEmployee,
    viewAsUser: null,
    personId: profile.person_id,
    personNo,
    mustSetPassword: claimsData?.claims.app_metadata?.must_set_password === true,
  };
});

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.mustSetPassword) redirect("/welcome");
  return user;
}

// Signed in AND let in: staff, or at least one approved role. A brand-new
// signup has neither and belongs on /pending. Pages and actions call this
// themselves — a layout check alone can be skipped by a crafted request.
export async function requireApprovedUser(): Promise<SessionUser> {
  const user = await requireUser();
  if (!user.isStaff && user.approvedRoles.length === 0) redirect("/pending");
  return user;
}

// Approved, and holding a role that is allowed into this module (the same
// map that decides which modules appear in the sidebar). Staff pass.
export async function requireModuleAccess(slug: string): Promise<SessionUser> {
  const user = await requireApprovedUser();
  const allowed = MODULE_ACCESS[slug];
  if (!user.isStaff && allowed && !user.approvedRoles.some((r) => allowed.includes(r))) {
    redirect("/");
  }
  return user;
}

export async function requireStaff(): Promise<SessionUser> {
  const user = await requireUser();
  if (!user.isStaff) redirect("/");
  return user;
}

export async function requireEventCreator(): Promise<SessionUser> {
  const user = await requireUser();
  if (!canCreateEvents(user.approvedRoles, user.isStaff)) redirect("/events");
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (!user.isAdmin) redirect("/");
  return user;
}
