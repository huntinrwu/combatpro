// Accepts anything a person might paste from YouTube: a watch link, a
// youtu.be link, a /live/ link, an embed link, a Studio link, or the bare id.
const ID = /^[A-Za-z0-9_-]{11}$/;

export function parseYouTubeId(raw: string | null | undefined): string | null {
  const input = raw?.trim();
  if (!input) return null;
  if (ID.test(input)) return input;

  let url: URL;
  try {
    url = new URL(input.includes("://") ? input : `https://${input}`);
  } catch {
    return null;
  }

  const host = url.hostname.replace(/^(www|m|music|studio)\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.split("/")[1] ?? "";
    return ID.test(id) ? id : null;
  }
  if (host !== "youtube.com" && host !== "youtube-nocookie.com") return null;

  const v = url.searchParams.get("v");
  if (v && ID.test(v)) return v;

  // /live/<id>, /embed/<id>, /shorts/<id>, /video/<id>/livestreaming (Studio)
  const parts = url.pathname.split("/").filter(Boolean);
  const at = parts.findIndex((p) => ["live", "embed", "shorts", "video", "v"].includes(p));
  const id = at >= 0 ? parts[at + 1] : undefined;
  return id && ID.test(id) ? id : null;
}
