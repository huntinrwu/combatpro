"use server";

import { notifyMedicalRecord } from "@/lib/notify";
import { UserError } from "@/lib/user-error";
import { revalidatePath } from "next/cache";

import { db, dbErr } from "@/lib/db/client";
import { orNull } from "@/lib/form-utils";
import { requireStaff } from "@/lib/auth/session";
import {
  MEDICAL_RECORD_KINDS,
  type MedicalRecordKind,
} from "@/lib/db/types";

const KIND_SET = new Set<MedicalRecordKind>(MEDICAL_RECORD_KINDS.map((k) => k.value));

function requireKind(raw: FormDataEntryValue | null): MedicalRecordKind {
  if (typeof raw === "string" && KIND_SET.has(raw as MedicalRecordKind)) {
    return raw as MedicalRecordKind;
  }
  throw new UserError("Invalid medical record kind.");
}

function addMonthsISO(iso: string, months: number): string {
  const d = new Date(iso);
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

export async function addMedicalRecord(formData: FormData) {
  const user = await requireStaff();
  const fighter_id = formData.get("fighter_id")?.toString();
  if (!fighter_id) throw new UserError("Fighter is required.");

  const kind = requireKind(formData.get("kind"));
  const issued_on = orNull(formData.get("issued_on"));
  if (!issued_on) throw new UserError("Issued date is required.");

  let expires_on = orNull(formData.get("expires_on"));
  if (!expires_on) {
    const spec = MEDICAL_RECORD_KINDS.find((k) => k.value === kind)!;
    expires_on = addMonthsISO(issued_on, spec.default_expiry_months);
  }

  const payload = {
    fighter_id,
    kind,
    issued_on,
    expires_on,
    issuing_physician: orNull(formData.get("issuing_physician")),
    issuing_facility: orNull(formData.get("issuing_facility")),
    reference: orNull(formData.get("reference")),
    notes: orNull(formData.get("notes")),
  };

  const { error } = await db().from("fighter_medical_records").insert(payload);
  if (error) dbErr(error);
  notifyMedicalRecord(
    user.id,
    fighter_id,
    MEDICAL_RECORD_KINDS.find((k) => k.value === kind)?.label ?? "A medical record",
    expires_on,
  );

  revalidatePath(`/fighters/${fighter_id}`);
  revalidatePath("/medical");
}

export async function deleteMedicalRecord(formData: FormData) {
  await requireStaff();
  const id = formData.get("id")?.toString();
  const fighter_id = formData.get("fighter_id")?.toString();
  if (!id || !fighter_id) throw new UserError("Record id + fighter are required.");

  // Scope by fighter so a rogue id can't touch another fighter's records.
  const { error } = await db()
    .from("fighter_medical_records")
    .delete()
    .eq("id", id)
    .eq("fighter_id", fighter_id);
  if (error) dbErr(error);

  revalidatePath(`/fighters/${fighter_id}`);
  revalidatePath("/medical");
}
