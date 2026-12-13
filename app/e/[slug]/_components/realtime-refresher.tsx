"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

// Subscribes to bout + event changes for this event and calls router.refresh()
// on any DB change so the server re-renders with the latest state. Also shows
// a small connection indicator so fans know the page is auto-updating.
// Refreshes are debounced: a result declaration touches the bout row and then
// the event row (advance), and every fan tab re-renders the whole page per
// refresh, so a burst of changes collapses into one server render.
const REFRESH_DEBOUNCE_MS = 500;

const STREAM_CHECK_MS = 30_000;

export function RealtimeRefresher({
  eventId,
  slug,
  streaming,
}: {
  eventId: string;
  // With these two, the page also notices the stream starting or ending and
  // re-renders, so "Watch live" shows up without a reload.
  slug?: string;
  streaming?: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<"connecting" | "live" | "offline">("connecting");

  useEffect(() => {
    if (!slug || streaming === undefined) return;
    let cancelled = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`/e/${slug}/live`);
        if (!res.ok) return;
        const { live } = (await res.json()) as { live?: boolean };
        if (!cancelled && typeof live === "boolean" && live !== streaming) router.refresh();
      } catch {
        // offline — the next check will try again
      }
    };
    const timer = setInterval(check, STREAM_CHECK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [slug, streaming, router]);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), REFRESH_DEBOUNCE_MS);
    };
    const channel = supabase
      .channel(`public-event:${eventId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "bouts",
          filter: `event_id=eq.${eventId}`,
        },
        scheduleRefresh,
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "events",
          filter: `id=eq.${eventId}`,
        },
        scheduleRefresh,
      )
      .subscribe((s) => {
        if (s === "SUBSCRIBED") setStatus("live");
        else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
          setStatus("offline");
        }
      });

    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [eventId, router]);

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/5 px-2 py-0.5 text-[10px] uppercase tracking-widest">
      <span className="relative inline-flex h-1.5 w-1.5">
        {status === "live" && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70" />
        )}
        <span
          className={`relative inline-flex h-1.5 w-1.5 rounded-full ${
            status === "live"
              ? "bg-emerald-400"
              : status === "connecting"
                ? "bg-amber-400"
                : "bg-white/40"
          }`}
        />
      </span>
      {status === "live" && "Live updates"}
      {status === "connecting" && "Connecting…"}
      {status === "offline" && "Offline"}
    </span>
  );
}
