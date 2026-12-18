"use server";

import { notifyOfficialAssigned, notifyRosterAdded } from "@/lib/notify";
import type { EventRole } from "@/lib/db/types";
import { UserError } from "@/lib/user-error";
import { revalidatePath } from "next/cache";

import { db } from "@/lib/db/client";
import { requireStaff } from "@/lib/auth/session";
import { syncFighterWeightClass } from "@/lib/db/fighter-weight-class";
import { requireEventEditor } from "./_lib/require-editor";

type Removal = {
  id: string;
  kind: "fighter" | "official" | "medical";
  name: string;
  row: Record<string, unknown>;
};

// Put a removed fighter or official back on the event, exactly as they were.
// The removed row is kept by the triggers in migration 0060.
export async function restoreRemoval(formData: FormData) {
  const event_id = formData.get("event_id")?.toString();
  const removal_id = formData.get("removal_id")?.toString();
  if (!event_id || !removal_id) throw new UserError("Missing fields.");
  const { user } = await requireEventEditor(event_id);

  const supabase = db();
  const { data: removal } = await supabase
    .from("event_removals")
    .select("id, kind, name, row")
    .eq("id", removal_id)
    .eq("event_id", event_id)
    .maybeSingle<Removal>();
  if (!removal) return;
  // Officials are assigned by staff only, so only staff put them back.
  if (removal.kind === "official") await requireStaff();

  const table = {
    fighter: "event_fighters",
    official: "event_officials",
    medical: "event_medical_staff",
  }[removal.kind];
  const { error } = await supabase.from(table).insert(removal.row);
  // 23505: they were added again in the meantime, so they are already back.
  if (error && error.code !== "23505") {
    console.error("[event:restore]", error.code, error.message);
    throw new UserError(
      error.code === "23503"
        ? `${removal.name} is no longer in the registry, so they can't be put back.`
        : "Could not put them back. Please try again.",
    );
  }

  await supabase.from("event_removals").delete().eq("id", removal.id);

  // Only when they were really put back, not when they were already there.
  if (!error) {
    const row = removal.row;
    if (removal.kind === "fighter" && typeof row.fighter_id === "string") {
      notifyRosterAdded(user.id, event_id, [row.fighter_id]);
    } else if (removal.kind === "official" && typeof row.official_id === "string") {
      notifyOfficialAssigned(user.id, event_id, row.official_id, row.event_role as EventRole, true);
    }
  }

  if (removal.kind === "fighter" && typeof removal.row.fighter_id === "string") {
    await syncFighterWeightClass(removal.row.fighter_id);
  }
  revalidatePath(`/events/${event_id}`, "layout");
}
