"use server";

import { notifyMedicalStaff } from "@/lib/notify";
import { UserError } from "@/lib/user-error";
import { revalidatePath } from "next/cache";

import { db, dbErr } from "@/lib/db/client";
import { orNull } from "@/lib/form-utils";
import { requireEventEditor } from "../_lib/require-editor";

// Medical staff are typed in per event, by whoever runs it.
export async function addMedicalStaff(formData: FormData) {
  const event_id = orNull(formData.get("event_id"));
  if (!event_id) throw new UserError("Missing event.");
  const { user } = await requireEventEditor(event_id);

  const full_name = orNull(formData.get("full_name"));
  const role = orNull(formData.get("role"));
  if (!full_name || !role) throw new UserError("Name and role are required.");

  const { error } = await db().from("event_medical_staff").insert({
    event_id,
    full_name: full_name.slice(0, 120),
    role: role.slice(0, 80),
    phone: orNull(formData.get("phone"))?.slice(0, 40) ?? null,
    notes: orNull(formData.get("notes"))?.slice(0, 500) ?? null,
    added_by: user.id,
  });
  if (error) dbErr(error);
  notifyMedicalStaff(user.id, event_id, full_name, role, true);
  revalidatePath(`/events/${event_id}/officials`);
}

export async function removeMedicalStaff(formData: FormData) {
  const event_id = orNull(formData.get("event_id"));
  const staff_id = orNull(formData.get("staff_id"));
  if (!event_id || !staff_id) throw new UserError("Missing fields.");
  const { user } = await requireEventEditor(event_id);

  const { data: gone, error } = await db()
    .from("event_medical_staff")
    .delete()
    .eq("id", staff_id)
    .eq("event_id", event_id)
    .select("full_name, role");
  if (error) dbErr(error);
  for (const row of (gone ?? []) as { full_name: string; role: string }[]) {
    notifyMedicalStaff(user.id, event_id, row.full_name, row.role, false);
  }
  revalidatePath(`/events/${event_id}/officials`);
}
