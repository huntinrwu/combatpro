import { db } from "@/lib/db/client";
import { getSessionUser } from "@/lib/auth/session";

export type BellItem = {
  id: string;
  title: string;
  body: string | null;
  href: string | null;
  created_at: string;
  read_at: string | null;
};

// The signed-in person's latest notifications, for the bell. While an admin
// is viewing as someone, these are that person's.
export async function GET() {
  const user = await getSessionUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const supabase = db();
  const [list, unread] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, title, body, href, created_at, read_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(30),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .is("read_at", null),
  ]);
  // Before migration 0062 is applied there is simply nothing to show.
  return Response.json(
    { items: (list.data ?? []) as BellItem[], unread: unread.count ?? 0 },
    { headers: { "Cache-Control": "no-store" } },
  );
}

// Mark one notification read ({ id }) or all of them ({}).
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  // Viewing as someone shows their bell without touching it.
  if (user.viewAsUser) return Response.json({ ok: true });

  const { id } = (await req.json().catch(() => ({}))) as { id?: string };
  let q = db()
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .is("read_at", null);
  if (typeof id === "string") q = q.eq("id", id);
  const { error } = await q;
  if (error) console.error("[notifications]", error.code, error.message);
  return Response.json({ ok: !error });
}
