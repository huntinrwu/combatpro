"use server";

import { UserError } from "@/lib/user-error";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db, dbErr } from "@/lib/db/client";
import { orNull as str, splitList } from "@/lib/form-utils";
import { requireApprovedUser, requireStaff } from "@/lib/auth/session";

// Public: anyone can propose a body — lands in `pending` for staff review.
export async function submitSanctioningBody(formData: FormData) {
  await requireApprovedUser();
  const name = str(formData.get("name"));
  const abbreviation = str(formData.get("abbreviation"));
  const scope = str(formData.get("scope"));
  const sports = splitList(formData.get("sports"));
  const headquarters = str(formData.get("headquarters"));
  const website = str(formData.get("website"));
  const contact_email = str(formData.get("contact_email"));
  const submitted_by_email = str(formData.get("submitted_by_email"));
  const notes = str(formData.get("notes"));

  if (!name || !abbreviation || !scope || sports.length === 0) {
    throw new UserError("Name, abbreviation, scope, and at least one sport are required.");
  }

  const { error } = await db()
    .from("sanctioning_bodies")
    .insert({
      name,
      abbreviation,
      sports,
      scope,
      headquarters,
      website,
      contact_email,
      submitted_by_email,
      notes,
      status: "pending",
      submitted_at: new Date().toISOString(),
    });

  if (error) dbErr(error);

  revalidatePath("/registry");
  redirect("/registry?submitted=1");
}

// ── Staff-only: commissions ────────────────────────────────────────────────

function commissionPayload(formData: FormData) {
  const name = str(formData.get("name"));
  const abbreviation = str(formData.get("abbreviation"));
  const jurisdiction = str(formData.get("jurisdiction"));
  if (!name || !abbreviation || !jurisdiction) {
    throw new UserError("Name, abbreviation, and jurisdiction are required.");
  }
  return {
    name,
    abbreviation,
    jurisdiction,
    country: str(formData.get("country")) ?? "US",
    state: str(formData.get("state")),
    website: str(formData.get("website")),
    logo_url: str(formData.get("logo_url")),
    notes: str(formData.get("notes")),
  };
}

export async function createCommission(formData: FormData) {
  await requireStaff();
  const { data, error } = await db()
    .from("commissions")
    .insert(commissionPayload(formData))
    .select("id")
    .single();
  if (error) dbErr(error);
  revalidatePath("/registry");
  redirect(`/registry/commissions/${data.id}`);
}

export async function updateCommission(formData: FormData) {
  await requireStaff();
  const id = str(formData.get("id"));
  if (!id) throw new UserError("Missing commission id.");
  const { error } = await db()
    .from("commissions")
    .update(commissionPayload(formData))
    .eq("id", id);
  if (error) dbErr(error);
  revalidatePath("/registry");
  revalidatePath(`/registry/commissions/${id}`);
  redirect(`/registry/commissions/${id}`);
}

// ── Staff-only: sanctioning bodies (edit) ──────────────────────────────────

function bodyPayload(formData: FormData) {
  const name = str(formData.get("name"));
  const abbreviation = str(formData.get("abbreviation"));
  const scope = str(formData.get("scope"));
  const sports = splitList(formData.get("sports"));
  if (!name || !abbreviation || !scope || sports.length === 0) {
    throw new UserError("Name, abbreviation, scope, and at least one sport are required.");
  }
  return {
    name,
    abbreviation,
    scope,
    sports,
    headquarters: str(formData.get("headquarters")),
    website: str(formData.get("website")),
    contact_email: str(formData.get("contact_email")),
    logo_url: str(formData.get("logo_url")),
    notes: str(formData.get("notes")),
  };
}

export async function updateSanctioningBody(formData: FormData) {
  await requireStaff();
  const id = str(formData.get("id"));
  if (!id) throw new UserError("Missing sanctioning body id.");
  const { error } = await db()
    .from("sanctioning_bodies")
    .update(bodyPayload(formData))
    .eq("id", id);
  if (error) dbErr(error);
  revalidatePath("/registry");
  revalidatePath(`/sb/${id}`);
  redirect(`/sb/${id}`);
}
