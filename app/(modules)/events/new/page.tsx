import { createEvent } from "../actions";
import { EventForm } from "../_components/event-form";
import { loadEventFormOptions, loadPromoterAccounts } from "../_lib/event-form-options";
import { requireEventCreator } from "@/lib/auth/session";

export default async function NewEventPage() {
  const user = await requireEventCreator();
  const [{ commissions, bodies, promotions }, owners] = await Promise.all([
    loadEventFormOptions(),
    user.isStaff ? loadPromoterAccounts() : undefined,
  ]);

  return (
    <>
      <header className="mb-6">
        <h1 className="font-heading text-3xl font-semibold tracking-tight">New event</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Bouts get added after the event is created.
        </p>
      </header>

      <EventForm
        action={createEvent}
        submitLabel="Create event"
        cancelHref="/events"
        commissions={commissions}
        bodies={bodies}
        promotions={promotions}
        owners={owners}
      />
    </>
  );
}
