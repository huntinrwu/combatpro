// The public site that plays the fights. It reads the `streams` table in this
// same database; every event has its own page there.
export const STREAM_SITE_URL =
  process.env.NEXT_PUBLIC_STREAM_SITE_URL ?? "https://combatprostream.vercel.app";

// The stream page for one event. Uses the event's public slug, like /e/<slug>
// here; the stream site also accepts the event id.
export function streamPageUrl(event: { id: string; slug: string | null }): string {
  return `${STREAM_SITE_URL}/e/${event.slug ?? event.id}`;
}

export type EventStream = {
  id: string;
  youtube_video_id: string;
  started_at: string;
  // Absent until migration 0057 is applied; treated as "no chat yet".
  chat_enabled?: boolean;
};

export type StreamChatMessage = {
  id: string;
  name: string;
  body: string;
  created_at: string;
};
