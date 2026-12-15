import { db } from "@/lib/db/client";
import type { Commission, Promotion, SanctioningBody } from "@/lib/db/types";

// Reference-data dropdowns shared by the new + edit event forms.
export type EventFormOptions = {
  commissions: Pick<Commission, "id" | "abbreviation" | "name" | "state">[];
  bodies: Pick<SanctioningBody, "id" | "abbreviation" | "name">[];
  promotions: Pick<Promotion, "id" | "name" | "abbreviation">[];
};

// Accounts an event can be handed to: approved promoters. Staff pick one on
// the event form; that person then sees and runs the event.
export type PromoterAccount = { id: string; label: string };

export async function loadPromoterAccounts(): Promise<PromoterAccount[]> {
  const { data } = await db()
    .from("user_role_grants")
    // user_id hint: reviewed_by is also a foreign key to profiles.
    .select("profile:profiles!user_id(id, full_name, email)")
    .eq("role", "promoter")
    .eq("status", "approved");
  type Row = { profile: { id: string; full_name: string | null; email: string } | null };
  return ((data ?? []) as unknown as Row[])
    .flatMap((r) => (r.profile ? [r.profile] : []))
    .map((p) => ({ id: p.id, label: p.full_name ? `${p.full_name} (${p.email})` : p.email }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export async function loadEventFormOptions(): Promise<EventFormOptions> {
  const supabase = db();
  const [{ data: commissions }, { data: bodies }, { data: promotions }] = await Promise.all([
    supabase.from("commissions").select("id, abbreviation, name, state").order("state"),
    supabase
      .from("sanctioning_bodies")
      .select("id, abbreviation, name")
      .eq("status", "approved")
      .order("abbreviation"),
    supabase
      .from("promotions")
      .select("id, name, abbreviation")
      .eq("status", "approved")
      .order("name"),
  ]);

  return {
    commissions: (commissions ?? []) as EventFormOptions["commissions"],
    bodies: (bodies ?? []) as EventFormOptions["bodies"],
    promotions: (promotions ?? []) as EventFormOptions["promotions"],
  };
}
