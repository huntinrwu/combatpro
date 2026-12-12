// The public site that plays the fight. It reads the `streams` table in this
// same database and shows whichever row is live.
export const STREAM_SITE_URL =
  process.env.NEXT_PUBLIC_STREAM_SITE_URL ?? "https://combatprostream.vercel.app";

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
