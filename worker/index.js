// Chapter times for the shelf. The YouTube key is env.YOUTUBE_API_KEY, a Worker secret.

const MAX_CHAPTERS = 40;
const MAX_SECONDS = 48 * 3600;
const MAX_IDS = 50;
const DAY = 86400;
const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const DESC_RE = /^\s*(?:[-*•]\s*)?(?:[\[(])?\s*(\d{1,3}):(\d{2})(?::(\d{2}))?\s*(?:[\])])?(?:\s*[-–—:.]+|\s+)?\s*(.*?)\s*$/;
const DURATION_RE = /^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/;

function stampSeconds(head, mid, tail, hasHours) {
  let total = 0;
  if (hasHours) {
    if (mid >= 60 || tail >= 60) return null;
    total = head * 3600 + mid * 60 + tail;
  } else {
    if (mid >= 60) return null;
    total = head * 60 + mid;
  }
  if (total > MAX_SECONDS) return null;
  return total;
}

function descriptionTimes(text) {
  const found = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    for (const piece of line.split(";")) {
      const match = DESC_RE.exec(piece.trim());
      if (!match || match[0] !== piece.trim()) continue;
      const head = Number(match[1]);
      const mid = Number(match[2]);
      const tail = match[3] == null ? null : Number(match[3]);
      const total = tail == null ? stampSeconds(head, mid, 0, false) : stampSeconds(head, mid, tail, true);
      if (total != null) found.push(total);
    }
  }
  return found;
}

function durationSeconds(text) {
  const match = DURATION_RE.exec(String(text || "").trim());
  if (!match || match[0] !== String(text || "").trim() || !match.slice(1).some(Boolean)) return null;
  let total = 0;
  if (match[1]) total += Number(match[1]) * 86400;
  if (match[2]) total += Number(match[2]) * 3600;
  if (match[3]) total += Number(match[3]) * 60;
  if (match[4]) total += Number(match[4]);
  if (total <= 0 || total > MAX_SECONDS) return null;
  return Math.floor(total);
}

function strictlyAscending(times) {
  for (let index = 1; index < times.length; index += 1) {
    if (times[index] <= times[index - 1]) return false;
  }
  return true;
}

function withinDuration(times, duration) {
  if (!duration || duration <= 0) {
    return times.filter((seconds) => seconds >= 0 && seconds <= MAX_SECONDS);
  }
  return times.filter((seconds) => seconds >= 0 && seconds <= duration && seconds <= MAX_SECONDS);
}

function acceptDescription(times, duration) {
  if (times.length < 3 || times[0] !== 0 || !strictlyAscending(times)) return [];
  for (let index = 1; index < times.length; index += 1) {
    if (times[index] - times[index - 1] < 10) return [];
  }
  const kept = withinDuration(times, duration);
  if (kept.length < 3 || kept[0] !== 0 || !strictlyAscending(kept)) return [];
  for (let index = 1; index < kept.length; index += 1) {
    if (kept[index] - kept[index - 1] < 10) return [];
  }
  return kept.slice(0, MAX_CHAPTERS);
}

function chaptersFromItem(item) {
  const snippet = item && typeof item.snippet === "object" && item.snippet ? item.snippet : {};
  const details = item && typeof item.contentDetails === "object" && item.contentDetails ? item.contentDetails : {};
  const description = typeof snippet.description === "string" ? snippet.description : "";
  const rawDuration = typeof details.duration === "string" ? details.duration : "";
  return acceptDescription(descriptionTimes(description), durationSeconds(rawDuration));
}

function parseIds(raw) {
  const text = String(raw || "");
  if (text.length > 2000) return { error: "Invalid video id." };
  const bits = text.split(",").map((bit) => bit.trim()).filter((bit) => bit !== "");
  if (!bits.length) return { error: "Missing ids." };
  if (bits.length > MAX_IDS) return { error: "At most 50 ids." };
  for (const id of bits) {
    if (!ID_RE.test(id)) return { error: "Invalid video id." };
  }
  return { ids: [...new Set(bits)] };
}

function jsonResponse(body, status, extra) {
  const headers = new Headers(extra || {});
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

async function youtubeChapters(ids, apiKey) {
  const url = new URL("https://www.googleapis.com/youtube/v3/videos");
  url.searchParams.set("part", "snippet,contentDetails");
  url.searchParams.set("id", ids.join(","));
  url.searchParams.set("key", apiKey);
  let response = null;
  try {
    response = await fetch(url);
  } catch (error) {
    return { error: true };
  }
  if (!response.ok) return { error: true };
  let payload = null;
  try {
    payload = await response.json();
  } catch (error) {
    return { error: true };
  }
  const chapters = {};
  for (const id of ids) chapters[id] = [];
  const items = payload && Array.isArray(payload.items) ? payload.items : null;
  if (!items) return { error: true };
  for (const item of items) {
    if (!item || typeof item.id !== "string" || !ID_RE.test(item.id)) continue;
    chapters[item.id] = chaptersFromItem(item);
  }
  return { chapters };
}

function cacheRequest(origin, ids) {
  const sorted = ids.slice().sort();
  const cacheUrl = new URL("/api/chapters", origin);
  cacheUrl.searchParams.set("ids", sorted.join(","));
  return new Request(cacheUrl.toString(), { method: "GET" });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/chapters") return env.ASSETS.fetch(request);
    if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405);
    const parsed = parseIds(url.searchParams.get("ids"));
    if (parsed.error) return jsonResponse({ error: parsed.error }, 400);

    const cache = caches.default;
    const cacheKey = cacheRequest(url.origin, parsed.ids);
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    if (!env || !env.YOUTUBE_API_KEY) {
      return jsonResponse({ error: "YouTube API key is not configured." }, 500);
    }
    const result = await youtubeChapters(parsed.ids, env.YOUTUBE_API_KEY);
    if (result.error) return jsonResponse({ error: "YouTube request failed." }, 502);

    const response = jsonResponse(result.chapters, 200, {
      "cache-control": "public, max-age=" + DAY,
    });
    await cache.put(cacheKey, response.clone());
    return response;
  },
};

export { acceptDescription, chaptersFromItem, descriptionTimes, durationSeconds, parseIds };
