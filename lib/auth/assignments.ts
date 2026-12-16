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

// What one account is assigned to. If the read fails they are treated as
// assigned to nothing, so an error never shows someone more than they should see.
export const loadAssignments = cache(async (userId: string): Promise<Assignments> => {
  const { data, error } = await db()
    .from("user_assignments")
    .select("kind, target_id")
    .eq("user_id", userId);
  if (error) console.error("[assignments]", error.code, error.message);
  const out: Assignments = { promotion: [], gym: [], commission: [], sanctioning_body: [] };
  for (const r of (data ?? []) as { kind: AssignmentKind; target_id: string }[]) {
    out[r.kind]?.push(r.target_id);
  }
  return out;
});
