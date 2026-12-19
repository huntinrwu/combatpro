import Link from "next/link";
import { notFound } from "next/navigation";

import { BoutForm, type BoutPreselect } from "../_components/bout-form";
import { loadEventDetail } from "../../_lib/event-detail";
import { requireModuleAccess } from "@/lib/auth/session";

export default async function NewBoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<BoutPreselect>;
}) {
  await requireModuleAccess("events");
  const [{ id }, preselect] = await Promise.all([params, searchParams]);
  const detail = await loadEventDetail(id);
  if (!detail) notFound();
  const { event } = detail;

  return (
    <>
      <header className="mb-6">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">
          <Link href={`/events/${event.id}`} className="hover:text-foreground">
            {event.name}
          </Link>
        </p>
        <h1 className="font-heading text-3xl font-semibold tracking-tight">Add bout</h1>
      </header>

      <BoutForm detail={detail} preselect={preselect} />
    </>
  );
}
