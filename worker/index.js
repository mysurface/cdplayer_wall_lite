// SPDX-License-Identifier: MIT - Copyright (c) 2026 Ong Hean Kuan (mysurface)
// Chapter times and shared racks. The YouTube key is env.YOUTUBE_API_KEY, a Worker secret.
// REMOTE_RACK_ENABLED and CHAPTERS_ENABLED are plain dashboard variables.
// Only the exact value "true" (trimmed, any case) turns a switch on.

const MAX_CHAPTERS = 40;
const MAX_SECONDS = 48 * 3600;
const MAX_IDS = 50;
const DAY = 86400;
const RACK_MAX = 200 * 1024;
const IMAGE_MAX = 5 * 1024 * 1024;
const RACK_TTL = 600;
const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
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

function flagOn(value) {
  return String(value == null ? "" : value).trim().toLowerCase() === "true";
}

function jsonResponse(body, status, extra) {
  const headers = new Headers(extra || {});
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

function disabledResponse() {
  return jsonResponse({ error: "disabled" }, 503, { "cache-control": "no-store" });
}

function blockedIpv4(host) {
  const parts = host.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part > 255)) return true;
  const a = parts[0];
  const b = parts[1];
  const c = parts[2];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function publicIpv6(host) {
  const text = host.toLowerCase();
  if (!/^[0-9a-f:]+$/.test(text)) return false;
  if (text === "::" || text === "::1") return false;
  if (/^fe[89ab]/.test(text)) return false;
  if (text.startsWith("fc") || text.startsWith("fd") || text.startsWith("ff")) return false;
  if (text.includes("ffff:") || text.includes(".")) return false;
  return true;
}

function loopbackHost(hostname) {
  let host = String(hostname || "").trim().toLowerCase().replace(/\.+$/, "");
  if (!host || host.includes("%")) return false;
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1") return true;
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
  const parts = host.split(".").map((part) => Number(part));
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part <= 255) && parts[0] === 127;
}

function shareHostOk(hostname) {
  return loopbackHost(hostname) || publicHost(hostname);
}

function publicHost(hostname) {
  let host = String(hostname || "").trim().toLowerCase().replace(/\.+$/, "");
  if (!host || host.includes("%")) return false;
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (!host) return false;
  if (host.includes(":")) return publicIpv6(host);
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return !blockedIpv4(host);
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".arpa") ||
    host === "metadata.google.internal" ||
    host === "metadata.google.com"
  ) return false;
  if (!/^[a-z0-9.-]+$/.test(host) || host.startsWith(".") || host.includes("..")) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!label || label.length > 63 || label.startsWith("-") || label.endsWith("-")) return false;
  }
  return true;
}

function safePath(pathname) {
  const parts = String(pathname || "").split("/").filter((part) => part !== "");
  if (parts.length > 40) return "";
  const out = [];
  for (const part of parts) {
    if (part.length > 240) return "";
    let decoded = "";
    try { decoded = decodeURIComponent(part); } catch (error) { return ""; }
    if (!decoded || decoded === "." || decoded === "..") return "";
    if (/[\u0000-\u001F\u007F\\"'<>]/.test(decoded) || decoded.includes("/")) return "";
    out.push(encodeURIComponent(decoded));
  }
  return "/" + out.join("/");
}

function safeQuery(search) {
  if (!search) return "";
  let params;
  try { params = new URLSearchParams(search); } catch (error) { return null; }
  const out = new URLSearchParams();
  for (const [key, value] of params.entries()) {
    if (!key || key.length > 200 || value.length > 2000) return null;
    if (/[\u0000-\u001F\u007F"'<>\\]/.test(key) || /[\u0000-\u001F\u007F"'<>\\]/.test(value)) return null;
    out.append(key, value);
  }
  const text = out.toString();
  if (text.length > 3000) return null;
  return text;
}

function canonicalShareUrl(raw) {
  const text = String(raw || "").trim();
  if (!text || text.length > 4000) return "";
  if (/[\u0000-\u001F\u007F\s"'<>\\]/.test(text) || text.includes("%00")) return "";
  let url;
  try { url = new URL(text); } catch (error) { return ""; }
  if (url.username || url.password || url.port === "0") return "";
  const host = url.hostname.replace(/\.+$/, "").toLowerCase();
  const scheme = url.protocol === "https:" ? "https:" : (url.protocol === "http:" && loopbackHost(host) ? "http:" : "");
  if (!scheme || !shareHostOk(host)) return "";
  const path = safePath(url.pathname);
  if (!path) return "";
  const query = safeQuery(url.search);
  if (query == null) return "";
  const name = host.includes(":") && !host.startsWith("[") ? "[" + host + "]" : host;
  const port = url.port ? ":" + url.port : "";
  return scheme + "//" + name + port + path + (query ? "?" + query : "");
}

function driveFileId(url) {
  const parts = url.pathname.split("/").filter(Boolean);
  const at = parts.indexOf("d");
  if (at > 0 && parts[at - 1] === "file" && DRIVE_ID_RE.test(parts[at + 1] || "")) return parts[at + 1];
  const id = url.searchParams.get("id") || "";
  if (DRIVE_ID_RE.test(id)) return id;
  return "";
}

function shareTarget(raw) {
  const original = canonicalShareUrl(raw);
  if (!original) return null;
  const url = new URL(original);
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "drive.google.com") {
    const id = driveFileId(url);
    if (id) {
      const download = new URL("https://drive.google.com/uc");
      download.searchParams.set("export", "download");
      download.searchParams.set("id", id);
      return { host: host, original: original, fetchUrl: download.toString() };
    }
  }
  return { host: host, original: original, fetchUrl: original };
}

function looksLikeHtml(bytes) {
  const sample = bytes.subarray(0, Math.min(bytes.length, 256));
  const head = new TextDecoder("utf-8", { fatal: false }).decode(sample).replace(/^\uFEFF/, "").trim().toLowerCase();
  return head.startsWith("<!doctype") || head.startsWith("<html") || head.startsWith("<head") || head.startsWith("<body");
}

function mediaType(header) {
  return String(header || "").split(";")[0].trim().toLowerCase();
}

function imageMagic(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 6) {
    const mark = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (mark === "GIF87a" || mark === "GIF89a") return "image/gif";
  }
  if (bytes.length >= 12 && String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === "RIFF") {
    const kind = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (kind === "WEBP") return "image/webp";
  }
  return "";
}

function imageContentType(header, bytes) {
  if (mediaType(header) === "image/svg+xml") return "";
  return imageMagic(bytes);
}

async function readLimited(response, maxBytes) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const step = await reader.read();
      if (step.done) break;
      size += step.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(step.value);
    }
  } catch (error) {
    return null;
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

async function pullRemote(fetchUrl, maxBytes, kind) {
  let current = fetchUrl;
  let response = null;
  for (let hop = 0; hop < 4; hop += 1) {
    let parsed;
    try { parsed = new URL(current); } catch (error) { return null; }
    const hopHost = parsed.hostname.replace(/\.+$/, "").toLowerCase();
    const hopScheme = parsed.protocol === "https:" ? "https:" : (parsed.protocol === "http:" && loopbackHost(hopHost) ? "http:" : "");
    if (!hopScheme || parsed.username || parsed.password || parsed.port === "0" || !shareHostOk(hopHost)) return null;
    try {
      response = await fetch(parsed.toString(), { redirect: "manual" });
    } catch (error) {
      return null;
    }
    if (!response) return null;
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) return null;
      try { current = new URL(location, parsed).toString(); } catch (error) { return null; }
      response = null;
      continue;
    }
    break;
  }
  if (!response || !response.ok) return null;
  const type = mediaType(response.headers.get("content-type"));
  const body = await readLimited(response, maxBytes);
  if (!body || !body.byteLength) return null;
  if (kind !== "image") {
    if (type === "text/html" || type === "application/xhtml+xml" || looksLikeHtml(body)) return null;
  }
  return { body, type: response.headers.get("content-type") || "" };
}

async function cacheMatch(request) {
  try {
    return await caches.default.match(request);
  } catch (error) {
    return null;
  }
}

async function cacheStore(request, response) {
  try {
    await caches.default.put(request, response.clone());
  } catch (error) { /* the caller still returns the response */ }
}

function configResponse(request, env) {
  if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405, { "cache-control": "no-store" });
  return jsonResponse({
    remoteRack: flagOn(env && env.REMOTE_RACK_ENABLED),
    chapters: flagOn(env && env.CHAPTERS_ENABLED),
  }, 200, { "cache-control": "no-store" });
}

async function rackResponse(request, env, url) {
  if (!flagOn(env && env.REMOTE_RACK_ENABLED)) return disabledResponse();
  if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405, { "cache-control": "no-store" });
  const target = shareTarget(url.searchParams.get("url"));
  if (!target) return jsonResponse({ error: "Invalid url." }, 400, { "cache-control": "no-store" });
  const cacheUrl = new URL("/api/rack", url.origin);
  cacheUrl.searchParams.set("url", target.original);
  const cacheRequest = new Request(cacheUrl.toString(), { method: "GET" });
  const hit = await cacheMatch(cacheRequest);
  if (hit) return hit;
  const pulled = await pullRemote(target.fetchUrl, RACK_MAX, "rack");
  if (!pulled) return jsonResponse({ error: "Rack could not be loaded." }, 502, { "cache-control": "no-store" });
  const response = new Response(pulled.body, {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=" + RACK_TTL,
      "content-security-policy": "sandbox",
      "x-content-type-options": "nosniff",
    },
  });
  await cacheStore(cacheRequest, response);
  return response;
}

async function imageResponse(request, env, url) {
  if (!flagOn(env && env.REMOTE_RACK_ENABLED)) return disabledResponse();
  if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405, { "cache-control": "no-store" });
  const target = shareTarget(url.searchParams.get("url"));
  if (!target) return jsonResponse({ error: "Invalid url." }, 400, { "cache-control": "no-store" });
  const cacheUrl = new URL("/api/image", url.origin);
  cacheUrl.searchParams.set("url", target.original);
  const cacheRequest = new Request(cacheUrl.toString(), { method: "GET" });
  const hit = await cacheMatch(cacheRequest);
  if (hit) return hit;
  const pulled = await pullRemote(target.fetchUrl, IMAGE_MAX, "image");
  if (!pulled) return jsonResponse({ error: "Image could not be loaded." }, 502, { "cache-control": "no-store" });
  const type = imageContentType(pulled.type, pulled.body);
  if (!type) return jsonResponse({ error: "Image could not be loaded." }, 502, { "cache-control": "no-store" });
  const response = new Response(pulled.body, {
    status: 200,
    headers: {
      "content-type": type,
      "cache-control": "public, max-age=" + DAY,
      "access-control-allow-origin": "*",
      "content-security-policy": "sandbox",
      "x-content-type-options": "nosniff",
    },
  });
  await cacheStore(cacheRequest, response);
  return response;
}

async function youtubeChapters(ids, apiKey) {
  const endpoint = new URL("https://www.googleapis.com/youtube/v3/videos");
  endpoint.searchParams.set("part", "snippet,contentDetails");
  endpoint.searchParams.set("id", ids.join(","));
  endpoint.searchParams.set("key", apiKey);
  let response = null;
  try {
    response = await fetch(endpoint);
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

async function chaptersResponse(request, env, url) {
  if (!flagOn(env && env.CHAPTERS_ENABLED)) return disabledResponse();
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
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/config") return configResponse(request, env);
    if (url.pathname === "/api/rack") return rackResponse(request, env, url);
    if (url.pathname === "/api/image") return imageResponse(request, env, url);
    if (url.pathname === "/api/chapters") return chaptersResponse(request, env, url);
    return env.ASSETS.fetch(request);
  },
};

export {
  acceptDescription,
  chaptersFromItem,
  descriptionTimes,
  durationSeconds,
  canonicalShareUrl,
  loopbackHost,
  publicHost,
  flagOn,
  imageContentType,
  looksLikeHtml,
  parseIds,
  shareTarget,
};
