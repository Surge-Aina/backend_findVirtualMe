const ALLOWED_VIDEO_EMBED_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
  "youtu.be",
  "vimeo.com",
  "www.vimeo.com",
  "player.vimeo.com",
  "loom.com",
  "www.loom.com",
]);

const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]+$/;
const VIMEO_VIDEO_ID = /^[0-9]+$/;
const LOOM_VIDEO_ID = /^[A-Za-z0-9]+$/;

/**
 * @param {string} raw
 * @returns {string|null}
 */
function canonicalExportVideoEmbedUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  if (/^\s*(javascript|data|vbscript):/i.test(trimmed)) return null;

  let parsed;
  try {
    parsed = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_VIDEO_EMBED_HOSTS.has(host)) return null;

  if (host === "youtu.be") {
    const id = parsed.pathname.replace(/^\//, "").split("/").filter(Boolean)[0];
    if (!id || !YOUTUBE_VIDEO_ID.test(id)) return null;
    return `https://www.youtube-nocookie.com/embed/${id}`;
  }

  if (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtube-nocookie.com" ||
    host === "www.youtube-nocookie.com"
  ) {
    const parts = parsed.pathname.split("/").filter(Boolean);
    let id = null;
    if (parts[0] === "embed" && parts[1]) id = parts[1];
    else if (parts[0] === "shorts" && parts[1]) id = parts[1];
    else if (parts[0] === "live" && parts[1]) id = parts[1];
    else id = parsed.searchParams.get("v");
    if (!id || !YOUTUBE_VIDEO_ID.test(id)) return null;
    return `https://www.youtube-nocookie.com/embed/${id}`;
  }

  if (host === "vimeo.com" || host === "www.vimeo.com" || host === "player.vimeo.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    let id = parts[parts.length - 1];
    if (parts[0] === "video" && parts[1]) id = parts[1];
    if (!id || !VIMEO_VIDEO_ID.test(id)) return null;
    return `https://player.vimeo.com/video/${id}`;
  }

  if (host === "loom.com" || host === "www.loom.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts[0] !== "share" && parts[0] !== "embed") return null;
    const id = parts[1];
    if (!id || !LOOM_VIDEO_ID.test(id)) return null;
    return `https://www.loom.com/embed/${id}`;
  }

  return null;
}

module.exports = {
  canonicalExportVideoEmbedUrl,
};