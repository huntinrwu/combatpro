import { Undo2 } from "lucide-react";

import { restoreRemoval } from "../removal-actions";
import { db } from "@/lib/db/client";
import { fmtDateTime } from "@/lib/format-utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ToastedForm } from "@/components/forms/toasted-form";

type Removal = { id: string; name: string; removed_at: string };

// The undo for "Remove from event": everyone taken off this event, newest
// first, each with a button to put them back as they were. Renders nothing
// when nobody has been removed (or before migration 0060 is applied).
export async function RemovedList({
  eventId,
  kind,
  title = "Removed",
}: {
  eventId: string;
  kind: "fighter" | "official" | "medical";
  title?: string;
}) {
  const { data } = await db()
    .from("event_removals")
    .select("id, name, removed_at")
    .eq("event_id", eventId)
    .eq("kind", kind)
    .order("removed_at", { ascending: false })
    .limit(25);
  const removed = (data ?? []) as Removal[];
  if (removed.length === 0) return null;

  return (
    <Card defaultOpen={false}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Undo2 className="h-4 w-4" />
          {title} ({removed.length})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border">
          {removed.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{r.name}</div>
                <div className="text-xs text-muted-foreground">
                  Removed {fmtDateTime(r.removed_at)}
                </div>
              </div>
              <ToastedForm action={restoreRemoval} successMessage={`${r.name} is back on the event`}>
                <input type="hidden" name="event_id" value={eventId} />
                <input type="hidden" name="removal_id" value={r.id} />
                <Button type="submit" size="sm" variant="outline">
                  Put back
                </Button>
              </ToastedForm>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
