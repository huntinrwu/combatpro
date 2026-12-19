import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { BoutForm } from "../../_components/bout-form";
import { loadEventDetail } from "../../../_lib/event-detail";
import { requireModuleAccess } from "@/lib/auth/session";
import { canEditEvent } from "@/lib/auth/roles";

export default async function EditBoutPage({
  params,
}: {
  params: Promise<{ id: string; boutId: string }>;
}) {
  const viewer = await requireModuleAccess("events");
  const { id, boutId } = await params;
  const detail = await loadEventDetail(id);
  // Finding the bout in the event's card also enforces bout ↔ event ownership.
  const bout = detail?.bouts.find((b) => b.id === boutId);
  if (!detail || !bout) notFound();
  const { event, fighterMap } = detail;
  if (!canEditEvent(event, viewer)) redirect(`/events/${id}/bouts/${boutId}`);

  const name = (fighterId: string | null) =>
    (fighterId ? fighterMap.get(fighterId)?.full_name : null) ?? "TBD";

  return (
    <>
      <header className="mb-6">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">
          <Link href={`/events/${event.id}`} className="hover:text-foreground">
            {event.name}
          </Link>
          {" · "}
          <Link href={`/events/${event.id}/bouts/${bout.id}`} className="hover:text-foreground">
            {name(bout.red_corner_fighter_id)} vs {name(bout.blue_corner_fighter_id)}
          </Link>
        </p>
        <h1 className="font-heading text-3xl font-semibold tracking-tight">Edit bout</h1>
      </header>

      <BoutForm detail={detail} bout={bout} />
    </>
  );
}
