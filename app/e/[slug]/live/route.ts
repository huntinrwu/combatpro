import { db } from "@/lib/db/client";

// Is this event streaming right now? The public event page asks every half
// minute so "Watch live" appears (and goes away) without a reload. The answer
// is the same for everyone, so it is shared for 15 seconds rather than read
// from the database for each visitor.
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { data } = await db()
    .from("streams")
    .select("id, events!inner(slug)")
    .eq("events.slug", slug)
    .eq("is_live", true)
    .limit(1);
  return Response.json(
    { live: (data ?? []).length > 0 },
    { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30" } },
  );
}
