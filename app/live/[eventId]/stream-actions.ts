"use server";

import { revalidatePath } from "next/cache";

import { requireEventEditor } from "../../(modules)/events/[id]/_lib/require-editor";
import { db } from "@/lib/db/client";
import { parseYouTubeId } from "@/lib/youtube";

export type StreamResult = { error: string | null };

// Puts this event's YouTube broadcast on the stream site. The site shows one
// broadcast at a time, so whatever was live before is ended first.
export async function startEventStream(
  _prev: StreamResult,
  fd: FormData,
): Promise<StreamResult> {
  const eventId = String(fd.get("event_id") ?? "");
  if (!eventId) return { error: "Missing event." };
  const { user } = await requireEventEditor(eventId);

  const videoId = parseYouTubeId(fd.get("youtube_url")?.toString());
  if (!videoId) {
    return { error: "That doesn't look like a YouTube link. Paste the link to your live video." };
  }

  const supabase = db();
  const { data: event } = await supabase
    .from("events")
    .select("name")
    .eq("id", eventId)
    .maybeSingle<{ name: string }>();

  const now = new Date().toISOString();
  const { error: endError } = await supabase
    .from("streams")
    .update({ is_live: false, ended_at: now })
    .eq("is_live", true);
  if (endError) {
    console.error("[stream] end previous failed:", endError.message);
    return { error: "Couldn't go live. Nothing was changed — try again." };
  }

  const { error } = await supabase.from("streams").insert({
    title: event?.name ?? "",
    youtube_video_id: videoId,
    event_id: eventId,
    is_live: true,
    started_at: now,
    created_by: user.id,
  });
  if (error) {
    console.error("[stream] go live failed:", error.message);
    return { error: "Couldn't go live — the stream site is showing nothing right now. Try again." };
  }

  revalidatePath(`/live/${eventId}`);
  return { error: null };
}

// Ends this event's broadcast only — never another event's.
export async function endEventStream(
  _prev: StreamResult,
  fd: FormData,
): Promise<StreamResult> {
  const eventId = String(fd.get("event_id") ?? "");
  if (!eventId) return { error: "Missing event." };
  await requireEventEditor(eventId);

  const { error } = await db()
    .from("streams")
    .update({ is_live: false, ended_at: new Date().toISOString() })
    .eq("is_live", true)
    .eq("event_id", eventId);
  if (error) {
    console.error("[stream] end failed:", error.message);
    return { error: "Couldn't end the stream — it is still live. Try again." };
  }

  revalidatePath(`/live/${eventId}`);
  return { error: null };
}
