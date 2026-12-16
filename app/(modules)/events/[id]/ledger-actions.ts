"use server";

import { UserError } from "@/lib/user-error";
import { revalidatePath } from "next/cache";

import { db, dbErr } from "@/lib/db/client";
import { orNull, toNum } from "@/lib/form-utils";
import { requireStaff } from "@/lib/auth/session";
import { PAYMENT_METHODS, type LedgerEntryType, type PaymentMethod } from "@/lib/db/types";

function requireType(raw: FormDataEntryValue | null): LedgerEntryType {
  if (raw === "revenue" || raw === "expense") return raw;
  throw new UserError("entry_type must be 'revenue' or 'expense'");
}

function optionalPaymentMethod(raw: FormDataEntryValue | null): PaymentMethod | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = PAYMENT_METHODS.find((p) => p.value === trimmed);
  if (!match) throw new UserError("Unknown payment method: " + trimmed);
  return match.value;
}

function paths(event_id: string): string[] {
  return [`/events/${event_id}`, `/events/${event_id}/financials`, "/payments", "/payments/cashflow"];
}

export async function addLedgerEntry(formData: FormData) {
  await requireStaff();
  const event_id = formData.get("event_id")?.toString();
  if (!event_id) throw new UserError("event is required.");

  const entry_type = requireType(formData.get("entry_type"));
  const category = formData.get("category")?.toString().trim();
  const label = formData.get("label")?.toString().trim();
  if (!category || !label) throw new UserError("Category and label are required.");

  const payload = {
    event_id,
    entry_type,
    category,
    subcategory: orNull(formData.get("subcategory")),
    label,
    amount: toNum(formData.get("amount")) ?? 0,
    vendor_id: orNull(formData.get("vendor_id")),
    payment_method: optionalPaymentMethod(formData.get("payment_method")),
    received_at: orNull(formData.get("received_at")),
    reference: orNull(formData.get("reference")),
    notes: orNull(formData.get("notes")),
  };

  const { error } = await db().from("event_ledger").insert(payload);
  if (error) dbErr(error);

  for (const p of paths(event_id)) revalidatePath(p);
}

export async function deleteLedgerEntry(formData: FormData) {
  await requireStaff();
  const id = formData.get("id")?.toString();
  const event_id = formData.get("event_id")?.toString();
  if (!id || !event_id) throw new UserError("entry id + event are required.");

  // Constrain by event_id so a rogue id can only delete a row on the given event.
  const { error } = await db()
    .from("event_ledger")
    .delete()
    .eq("id", id)
    .eq("event_id", event_id);
  if (error) dbErr(error);

  for (const p of paths(event_id)) revalidatePath(p);
}
