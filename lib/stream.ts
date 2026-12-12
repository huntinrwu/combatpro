// The public site that plays the fight. It reads the `streams` table in this
// same database and shows whichever row is live.
export const STREAM_SITE_URL =
  process.env.NEXT_PUBLIC_STREAM_SITE_URL ?? "https://combatprostream.vercel.app";

export type EventStream = {
  id: string;
  youtube_video_id: string;
  started_at: string;
};
