import { cache } from "react";

import { db } from "@/lib/db/client";

export const ASSIGNMENT_KINDS = ["promotion", "gym", "commission", "sanctioning_body"] as const;
export type AssignmentKind = (typeof ASSIGNMENT_KINDS)[number];

export const ASSIGNMENT_LABELS: Record<AssignmentKind, string> = {
  promotion: "Promotions",
  gym: "Gyms",
  commission: "Commissions",
  sanctioning_body: "Sanctioning bodies",
};

// The table each kind points at, and the column that names a row.
export const ASSIGNMENT_TABLES: Record<AssignmentKind, { table: string; label: string }> = {
  promotion: { table: "promotions", label: "name" },
  gym: { table: "gyms", label: "name" },
  commission: { table: "commissions", label: "name" },
  sanctioning_body: { table: "sanctioning_bodies", label: "name" },
};

export type Assignments = Record<AssignmentKind, string[]>;

// What one account is assigned to. Null while migration 0059 has not been
// applied, so callers can fall back to how things worked before it.
export const loadAssignments = cache(async (userId: string): Promise<Assignments | null> => {
  const { data, error } = await db()
    .from("user_assignments")
    .select("kind, target_id")
    .eq("user_id", userId);
  if (error) return null;
  const out: Assignments = { promotion: [], gym: [], commission: [], sanctioning_body: [] };
  for (const r of (data ?? []) as { kind: AssignmentKind; target_id: string }[]) {
    out[r.kind]?.push(r.target_id);
  }
  return out;
});
