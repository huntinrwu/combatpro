import Link from "next/link";
import { Pencil, Undo2 } from "lucide-react";

import { recallBout } from "../../../actions";
import { ToastedForm } from "@/components/forms/toasted-form";
import { Button } from "@/components/ui/button";

// Edit and Recall for a bout that has been made. Recall is only offered
// before there is a result; after that, the result has to be cleared first.
export function BoutManageButtons({
  eventId,
  boutId,
  matchup,
  hasResult,
}: {
  eventId: string;
  boutId: string;
  // "Ana Silva vs Kim Lee", for the "are you sure?" question.
  matchup: string;
  hasResult: boolean;
}) {
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        render={
          <Link href={`/events/${eventId}/bouts/${boutId}/edit`}>
            <Pencil className="h-3.5 w-3.5" />
            Edit
          </Link>
        }
      />
      {!hasResult && (
        <ToastedForm
          action={recallBout}
          className="contents"
          confirm={`Recall ${matchup}? The bout comes off the card and both fighters go back to matchmaking. Check-ins, cornermen, purses, scorecards and filed documents on this bout are deleted. Weigh-ins are kept.`}
        >
          <input type="hidden" name="event_id" value={eventId} />
          <input type="hidden" name="bout_id" value={boutId} />
          <Button type="submit" size="sm" variant="outline">
            <Undo2 className="h-3.5 w-3.5" />
            Recall
          </Button>
        </ToastedForm>
      )}
    </>
  );
}
