import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, MessagesSquare } from "lucide-react";

import { blockChatSender, deleteChatMessage } from "../stream-actions";
import { ChatAutoRefresh } from "./auto-refresh";
import { db } from "@/lib/db/client";
import { requireModuleAccess } from "@/lib/auth/session";
import { canEditEvent } from "@/lib/auth/roles";
import type { EventRow } from "@/lib/db/types";
import type { StreamChatMessage } from "@/lib/stream";

export const dynamic = "force-dynamic";

function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });
}

// Moderation view of the stream site's chat for this event: newest first,
// refreshed every few seconds, with Remove and Block on each message.
export default async function StreamChatModerationPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const viewer = await requireModuleAccess("events");
  const { eventId } = await params;
  const supabase = db();

  const [{ data: event }, { data: stream }] = await Promise.all([
    supabase
      .from("events")
      .select("id, name, created_by")
      .eq("id", eventId)
      .maybeSingle<Pick<EventRow, "id" | "name" | "created_by">>(),
    supabase
      .from("streams")
      .select("*")
      .eq("event_id", eventId)
      .eq("is_live", true)
      .maybeSingle<{ id: string; chat_enabled?: boolean }>(),
  ]);
  if (!event || !canEditEvent(event, viewer)) notFound();

  const { data: rows } = stream
    ? await supabase
        .from("stream_messages")
        .select("id, name, body, created_at")
        .eq("stream_id", stream.id)
        .order("created_at", { ascending: false })
        .limit(200)
    : { data: [] };
  const messages = (rows ?? []) as StreamChatMessage[];

  return (
    <div className="min-h-screen bg-black text-white">
      <ChatAutoRefresh />
      <header className="border-b border-white/10 px-6 py-3">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-xs uppercase tracking-widest text-white/60">
            <MessagesSquare className="h-4 w-4 text-red-500" />
            Stream chat
            <span className="text-white/30">·</span>
            <span className="text-white">{event.name}</span>
          </div>
          <Link
            href={`/live/${event.id}`}
            className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2 py-1 text-xs text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ChevronLeft className="h-3 w-3" />
            Control room
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-6">
        {!stream ? (
          <p className="py-16 text-center text-sm text-white/60">
            This event isn&apos;t streaming right now, so there is no chat to moderate.
          </p>
        ) : (
          <>
            <p className="mb-4 text-xs text-white/50">
              {stream.chat_enabled === false
                ? "Chat is switched off. Viewers can't see or send messages."
                : "Newest first. This list updates by itself every few seconds."}
            </p>
            {messages.length === 0 ? (
              <p className="py-16 text-center text-sm text-white/60">No messages yet.</p>
            ) : (
              <ul className="divide-y divide-white/10">
                {messages.map((m) => (
                  <li key={m.id} className="flex items-start gap-3 py-2.5">
                    <span className="w-16 shrink-0 pt-0.5 font-mono text-xs text-white/40">
                      {timeOf(m.created_at)}
                    </span>
                    <p className="min-w-0 flex-1 text-sm break-words">
                      <span className="font-semibold">{m.name}</span>{" "}
                      <span className="text-white/80">{m.body}</span>
                    </p>
                    <form className="flex shrink-0 gap-1.5">
                      <input type="hidden" name="event_id" value={event.id} />
                      <input type="hidden" name="message_id" value={m.id} />
                      <button
                        type="submit"
                        formAction={deleteChatMessage}
                        className="rounded-md border border-white/15 px-2 py-1 text-xs text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                      >
                        Remove
                      </button>
                      <button
                        type="submit"
                        formAction={blockChatSender}
                        title="Removes everything this person said and stops them chatting"
                        className="rounded-md border border-red-500/40 px-2 py-1 text-xs text-red-300 transition-colors hover:bg-red-500/15"
                      >
                        Block
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </main>
    </div>
  );
}
