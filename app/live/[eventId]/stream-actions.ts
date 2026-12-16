"use server";

import { UserError } from "@/lib/user-error";
import { revalidatePath } from "next/cache";

import { requireEventEditor } from "../../(modules)/events/[id]/_lib/require-editor";
import { db } from "@/lib/db/client";
import { parseYouTubeId } from "@/lib/youtube";

export type StreamResult = { error: string | null };

// Puts this event's YouTube broadcast on its page of the stream site. Each
// event has its own page, so other events' streams are left alone; only a
// broadcast this same event already had on is ended first.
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
    .eq("is_live", true)
    .eq("event_id", eventId);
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

// ---- Chat moderation -------------------------------------------------------

// The live stream belonging to this event, or null. Every chat action goes
// through this so nobody can touch another event's chat.
async function liveStreamFor(eventId: string): Promise<{ id: string } | null> {
  const { data } = await db()
    .from("streams")
    .select("id")
    .eq("event_id", eventId)
    .eq("is_live", true)
    .maybeSingle<{ id: string }>();
  return data ?? null;
}

export async function setStreamChat(eventId: string, enabled: boolean): Promise<StreamResult> {
  await requireEventEditor(eventId);

  const { error } = await db()
    .from("streams")
    .update({ chat_enabled: enabled })
    .eq("event_id", eventId)
    .eq("is_live", true);
  if (error) {
    console.error("[stream] chat toggle failed:", error.message);
    return { error: "Couldn't change the chat setting. Try again." };
  }

  revalidatePath(`/live/${eventId}`);
  revalidatePath(`/live/${eventId}/chat`);
  return { error: null };
}

export async function deleteChatMessage(fd: FormData): Promise<void> {
  const eventId = String(fd.get("event_id") ?? "");
  const messageId = String(fd.get("message_id") ?? "");
  await requireEventEditor(eventId);
  const stream = await liveStreamFor(eventId);
  if (!stream || !messageId) return;

  const { error } = await db()
    .from("stream_messages")
    .delete()
    .eq("id", messageId)
    .eq("stream_id", stream.id);
  if (error) throw new UserError("Couldn't remove that message.");

  revalidatePath(`/live/${eventId}/chat`);
}

// Blocks whoever sent this message from chatting again and removes
// everything they have said on this stream.
export async function blockChatSender(fd: FormData): Promise<void> {
  const eventId = String(fd.get("event_id") ?? "");
  const messageId = String(fd.get("message_id") ?? "");
  const { user } = await requireEventEditor(eventId);
  const stream = await liveStreamFor(eventId);
  if (!stream || !messageId) return;

  const supabase = db();
  const { data: message } = await supabase
    .from("stream_messages")
    .select("sender")
    .eq("id", messageId)
    .eq("stream_id", stream.id)
    .maybeSingle<{ sender: string }>();
  if (!message) return;

  const { error: blockError } = await supabase
    .from("stream_chat_blocks")
    .upsert({ sender: message.sender, created_by: user.id }, { onConflict: "sender" });
  if (blockError) throw new UserError("Couldn't block that person.");

  const { error } = await supabase
    .from("stream_messages")
    .delete()
    .eq("stream_id", stream.id)
    .eq("sender", message.sender);
  if (error) throw new UserError("They are blocked, but their messages couldn't be removed.");

  revalidatePath(`/live/${eventId}/chat`);
}
