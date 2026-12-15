"use server";

import { redirect } from "next/navigation";

import { createAdminClient, createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth/session";

export type WelcomeResult = { ok: false; error: string } | null;

// First sign-in for an account an admin created: the person confirms their
// name and replaces the starting password with their own.
export async function finishSetup(_prev: WelcomeResult, fd: FormData): Promise<WelcomeResult> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  // Only for the account that was asked to: never while viewing as someone.
  if (!user.mustSetPassword || user.viewAsUser) redirect("/");

  const fullName = fd.get("full_name")?.toString().trim();
  const password = fd.get("password")?.toString() ?? "";
  const confirm = fd.get("confirm")?.toString() ?? "";
  if (!fullName) return { ok: false, error: "Your name is required." };
  if (password.length < 8) return { ok: false, error: "Use at least 8 characters." };
  if (password !== confirm) return { ok: false, error: "The two passwords don't match." };

  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(user.id, {
    password,
    app_metadata: { must_set_password: false },
  });
  if (error) {
    console.error("[welcome]", error.message);
    // Supabase explains weak or reused passwords in plain words.
    return {
      ok: false,
      error: /password/i.test(error.message)
        ? error.message
        : "Could not save your password. Please try again.",
    };
  }

  await Promise.all([
    admin.from("profiles").update({ full_name: fullName }).eq("id", user.id),
    user.personId
      ? admin
          .from("persons")
          .update({ full_name: fullName, updated_at: new Date().toISOString() })
          .eq("id", user.personId)
      : null,
  ]);

  // Sign in again so the session carries the cleared flag straight away.
  const supabase = await createClient();
  const { error: signInErr } = await supabase.auth.signInWithPassword({
    email: user.email,
    password,
  });
  if (signInErr) redirect("/login");

  redirect("/");
}
