import { Stethoscope, X } from "lucide-react";

import { addMedicalStaff, removeMedicalStaff } from "../medical-actions";
import { eventDoc } from "../../_lib/event-exports";
import { DownloadMenu } from "@/components/download-menu";
import { tableSection } from "@/lib/export/types";
import { db } from "@/lib/db/client";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ToastedForm } from "@/components/forms/toasted-form";

type MedicalStaff = {
  id: string;
  full_name: string;
  role: string;
  phone: string | null;
  notes: string | null;
};

// Offered as you type; anything else can be typed in.
const ROLE_SUGGESTIONS = ["Fight doctor", "EMT", "Paramedic", "Nurse", "Ambulance crew", "Cutman"];

// The health people working the event. Renders nothing until migration 0061
// is applied.
export async function MedicalStaffCard({
  eventId,
  canEdit,
  event,
}: {
  eventId: string;
  canEdit: boolean;
  // Names the download; without it the card has no Download button.
  event?: Parameters<typeof eventDoc>[0];
}) {
  const { data, error } = await db()
    .from("event_medical_staff")
    .select("id, full_name, role, phone, notes")
    .eq("event_id", eventId)
    .order("created_at");
  if (error) return null;
  const staff = (data ?? []) as MedicalStaff[];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Stethoscope className="h-4 w-4" />
          Medical staff ({staff.length})
        </CardTitle>
        {event && staff.length > 0 && (
          <CardAction>
            <DownloadMenu
              doc={eventDoc(event, "Medical staff", [
                tableSection(undefined, staff, {
                  "Name": (s) => s.full_name,
                  "Role": (s) => s.role,
                  "Phone": (s) => s.phone,
                  "Notes": (s) => s.notes,
                }),
              ])}
            />
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {staff.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No medical staff listed yet.
            {canEdit ? " Add the fight doctor, EMTs and anyone else on the health side." : ""}
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border/70">
            {staff.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium">{s.full_name}</div>
                  <div className="text-xs text-muted-foreground">
                    {s.role}
                    {s.phone && (
                      <>
                        {" · "}
                        <a href={`tel:${s.phone}`} className="hover:underline">
                          {s.phone}
                        </a>
                      </>
                    )}
                    {s.notes && <> · {s.notes}</>}
                  </div>
                </div>
                {canEdit && (
                  <ToastedForm
                    action={removeMedicalStaff}
                    successMessage="Removed. You can put them back under Removed."
                  >
                    <input type="hidden" name="event_id" value={eventId} />
                    <input type="hidden" name="staff_id" value={s.id} />
                    <Button
                      type="submit"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Remove ${s.full_name}`}
                      title="Remove"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </ToastedForm>
                )}
              </li>
            ))}
          </ul>
        )}

        {canEdit && (
          <ToastedForm
            action={addMedicalStaff}
            successMessage="Added"
            resetOnSuccess
            className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]"
          >
            <input type="hidden" name="event_id" value={eventId} />
            <Input name="full_name" placeholder="Name" aria-label="Name" required />
            <Input
              name="role"
              placeholder="Role, e.g. EMT"
              aria-label="Role"
              list="medical_roles"
              required
            />
            <Input name="phone" type="tel" placeholder="Phone (optional)" aria-label="Phone" />
            <Button type="submit" size="sm" className="h-9">
              Add
            </Button>
            <datalist id="medical_roles">
              {ROLE_SUGGESTIONS.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </ToastedForm>
        )}
      </CardContent>
    </Card>
  );
}
