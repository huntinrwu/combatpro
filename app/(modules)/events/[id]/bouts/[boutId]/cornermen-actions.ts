"use server";

import { UserError } from "@/lib/user-error";
import { revalidatePath } from "next/cache";

import { db, dbErr } from "@/lib/db/client";
import { orNull, requireCorner } from "@/lib/form-utils";
import { requireStaff } from "@/lib/auth/session";
import { CORNERMAN_ROLES, type CornermanRole } from "@/lib/db/types";

export async function addCornerman(formData: FormData) {
  await requireStaff();
  const bout_id = orNull(formData.get("bout_id"));
  const event_id = orNull(formData.get("event_id"));
  const name = orNull(formData.get("name"));
  const roleRaw = orNull(formData.get("role"));

  if (!bout_id || !event_id) throw new UserError("Missing bout_id / event_id.");
  const corner = requireCorner(formData.get("corner"));
  if (!name) throw new UserError("Cornerman name is required.");

  const role: CornermanRole =
    CORNERMAN_ROLES.find((r) => r.value === roleRaw)?.value ?? "head_coach";

  const { error } = await db().from("bout_cornermen").insert({
    bout_id,
    corner,
    name,
    role,
    notes: orNull(formData.get("notes")),
  });

  if (error) dbErr(error);
  revalidatePath(`/events/${event_id}/bouts/${bout_id}`);
}

export async function deleteCornerman(formData: FormData) {
  await requireStaff();
  const id = orNull(formData.get("id"));
  const bout_id = orNull(formData.get("bout_id"));
  const event_id = orNull(formData.get("event_id"));
  if (!id || !bout_id || !event_id) throw new UserError("Missing fields.");

  // Scope by bout so a rogue id can't delete a cornerman from another bout.
  const { error } = await db()
    .from("bout_cornermen")
    .delete()
    .eq("id", id)
    .eq("bout_id", bout_id);
  if (error) dbErr(error);
  revalidatePath(`/events/${event_id}/bouts/${bout_id}`);
}
