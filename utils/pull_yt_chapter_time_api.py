"""Fill YouTube chapter times in a cdrack.ini file from the Data API.

Usage:
    python pull_yt_chapter_time_api.py <cdrack.ini>

The ini path is required. Nothing in this file is hardcoded to one rack.
The API key is read from the .api file in the project root:

    YOUTUBE_API_V3=...

The key is never printed. Chapters come from snippet.description, using
YouTube's description rules. Times are a marked last field, with no titles:

    ch=0:00,3:34,7:11

A time at or over one hour is written h:mm:ss. An older last field of
"0:00 Title; 3:34 Title" is converted once. Only a ch= field is chapters.
The player page does not run this script.
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

MAX_CHAPTERS = 40
MAX_FIELD = 4000
MAX_SECONDS = 48 * 3600
BATCH_SIZE = 50
API_URL = "https://www.googleapis.com/youtube/v3/videos"
STAMP_RE = re.compile(r"^(\d{1,3}):(\d{2})(?::(\d{2}))?$")
ITEM_RE = re.compile(r"^(\d{1,3}):(\d{2})(?::(\d{2}))?(?:\s+(.+))?$")
DESC_RE = re.compile(
    r"^\s*(?:[-*•]\s*)?(?:[\[(])?\s*(\d{1,3}):(\d{2})(?::(\d{2}))?\s*(?:[\])])?"
    r"(?:\s*[-–—:.]+|\s+)?\s*(.*?)\s*$"
)
DURATION_RE = re.compile(
    r"^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$"
)
VIDEO_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
LIST_RE = re.compile(r"^[A-Za-z0-9_-]{8,80}$")


def stamp_seconds(hours_or_minutes, second_or_minute, seconds, has_hours):
    if has_hours:
        if second_or_minute >= 60 or seconds >= 60:
            return None
        total = hours_or_minutes * 3600 + second_or_minute * 60 + seconds
    else:
        if second_or_minute >= 60:
            return None
        total = hours_or_minutes * 60 + second_or_minute
    if total > MAX_SECONDS:
        return None
    return total


def stamp_of(text):
    match = STAMP_RE.fullmatch(str(text or "").strip())
    if not match:
        return None
    first = int(match.group(1))
    second = int(match.group(2))
    third = match.group(3)
    if third is None:
        return stamp_seconds(first, second, 0, False)
    return stamp_seconds(first, second, int(third), True)


def format_stamp(seconds):
    seconds = int(seconds)
    hours, rem = divmod(seconds, 3600)
    minutes, secs = divmod(rem, 60)
    if hours:
        return "%d:%02d:%02d" % (hours, minutes, secs)
    return "%d:%02d" % (minutes, secs)


def format_chapters(times):
    if not times or len(times) < 2:
        return ""
    field = "ch=" + ",".join(format_stamp(seconds) for seconds in times[:MAX_CHAPTERS])
    if len(field) > MAX_FIELD or ch_times(field) != list(times[:MAX_CHAPTERS]):
        return ""
    return field


def is_ch_field(text):
    """True only for a marked chapter field, including an empty ch=."""
    raw = str(text or "").strip()
    if not raw.startswith("ch="):
        return False
    body = raw[3:].strip()
    if not body:
        return True
    bits = [bit.strip() for bit in body.split(",")]
    return all(stamp_of(bit) is not None for bit in bits)


def ch_times(text):
    raw = str(text or "").strip()
    if not is_ch_field(raw):
        return None
    body = raw[3:].strip()
    if not body:
        return []
    return [stamp_of(bit.strip()) for bit in body.split(",")]


def old_times(text):
    """Times from a legacy '0:00 Title; 3:34 Title' field, or None."""
    raw = str(text or "").strip()
    if not raw or raw.startswith("ch=") or len(raw) > MAX_FIELD:
        return None
    bits = [bit.strip() for bit in raw.split(";") if bit.strip()]
    if len(bits) < 2 or len(bits) > MAX_CHAPTERS:
        return None
    times = []
    last = -1
    for bit in bits:
        match = ITEM_RE.fullmatch(bit)
        if not match:
            return None
        first = int(match.group(1))
        second = int(match.group(2))
        third = match.group(3)
        if third is None:
            total = stamp_seconds(first, second, 0, False)
        else:
            total = stamp_seconds(first, second, int(third), True)
        if total is None or total <= last:
            return None
        times.append(total)
        last = total
    return times


def within_duration(times, duration):
    if not duration or duration <= 0:
        return [seconds for seconds in times if 0 <= seconds <= MAX_SECONDS]
    return [seconds for seconds in times if 0 <= seconds <= duration and seconds <= MAX_SECONDS]


def strictly_ascending(times):
    for index in range(1, len(times)):
        if times[index] <= times[index - 1]:
            return False
    return True


def accept_description(times, duration):
    """YouTube's description rules. Out of order rejects the list. Do not sort."""
    if len(times) < 3 or times[0] != 0 or not strictly_ascending(times):
        return []
    for index in range(1, len(times)):
        if times[index] - times[index - 1] < 10:
            return []
    kept = within_duration(times, duration)
    if len(kept) < 3 or kept[0] != 0 or not strictly_ascending(kept):
        return []
    for index in range(1, len(kept)):
        if kept[index] - kept[index - 1] < 10:
            return []
    return kept[:MAX_CHAPTERS]


def description_times(text):
    found = []
    for line in str(text or "").splitlines():
        for piece in line.split(";"):
            match = DESC_RE.fullmatch(piece.strip())
            if not match:
                continue
            first = int(match.group(1))
            second = int(match.group(2))
            third = match.group(3)
            if third is None:
                total = stamp_seconds(first, second, 0, False)
            else:
                total = stamp_seconds(first, second, int(third), True)
            if total is None:
                continue
            found.append(total)
    return found


def duration_seconds(text):
    """ISO 8601 contentDetails.duration, such as PT1H2M3S. Missing or empty is None."""
    match = DURATION_RE.fullmatch(str(text or "").strip())
    if not match or not any(match.groups()):
        return None
    days, hours, minutes, seconds = match.groups()
    total = 0.0
    if days:
        total += float(days) * 86400
    if hours:
        total += float(hours) * 3600
    if minutes:
        total += float(minutes) * 60
    if seconds:
        total += float(seconds)
    if total <= 0 or total > MAX_SECONDS:
        return None
    return int(total)


def chapters_from_item(item):
    snippet = item.get("snippet") if isinstance(item.get("snippet"), dict) else {}
    details = item.get("contentDetails") if isinstance(item.get("contentDetails"), dict) else {}
    description = snippet.get("description") if isinstance(snippet.get("description"), str) else ""
    raw_duration = details.get("duration") if isinstance(details.get("duration"), str) else ""
    return accept_description(description_times(description), duration_seconds(raw_duration))


def classify_url(raw):
    """Return ('playlist', ''), ('video', id), or ('skip', '')."""
    text = str(raw or "").strip()
    if not text or len(text) > 2000 or re.search(r"[\u0000-\u0020\"'\\<>]", text):
        return ("skip", "")
    try:
        parsed = urllib.parse.urlparse(text)
    except ValueError:
        return ("skip", "")
    if parsed.scheme not in ("http", "https") or parsed.username or parsed.password:
        return ("skip", "")
    host = (parsed.hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    query = urllib.parse.parse_qs(parsed.query)
    list_id = (query.get("list") or [""])[0]
    if LIST_RE.fullmatch(list_id or ""):
        return ("playlist", "")
    video = ""
    parts = [part for part in parsed.path.split("/") if part]
    youtube = host in ("youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com")
    if host == "youtu.be":
        video = parts[0] if parts else ""
    elif youtube:
        if parts and parts[0] in ("shorts", "embed", "live", "v") and len(parts) > 1:
            video = parts[1]
        else:
            video = (query.get("v") or [""])[0]
    else:
        return ("skip", "")
    video = video.split("?")[0].split("&")[0].split("#")[0]
    if VIDEO_RE.fullmatch(video or ""):
        return ("video", video)
    return ("skip", "")


def line_kind(line):
    """Return ('video', id), ('playlist', ''), or ('keep', '')."""
    stripped = line.strip()
    if not stripped or stripped.startswith("#") or (stripped.startswith("[") and stripped.endswith("]")):
        return ("keep", "")
    parts = line.split("|")
    if not parts or not parts[0].strip():
        return ("keep", "")
    kind, video = classify_url(parts[0].strip())
    if kind == "video":
        return ("video", video)
    if kind == "playlist":
        return ("playlist", "")
    return ("keep", "")


def parts_without_chapters(parts):
    """Drop a ch= field wherever it sits, and a legacy chapter field only when it is last.

    Empty trailing fields are removed. An empty field in the middle stays.
    """
    parts = list(parts)
    while parts and not parts[-1].strip():
        parts.pop()
    migrated = None
    if parts and not is_ch_field(parts[-1]):
        migrated = old_times(parts[-1].strip())
        if migrated is not None:
            parts.pop()
            while parts and not parts[-1].strip():
                parts.pop()
    found = None
    kept = []
    for part in parts:
        if is_ch_field(part):
            found = ch_times(part)
            continue
        kept.append(part)
    while kept and not kept[-1].strip():
        kept.pop()
    if found is not None:
        return kept, found
    return kept, migrated


def current_ch_field(line):
    """The last literal ch= field on a line, or ''."""
    found = ""
    for part in line.split("|"):
        if is_ch_field(part):
            found = part.strip()
    return found


def join_line(parts, field):
    while parts and not parts[-1].strip():
        parts.pop()
    base = "|".join(parts).rstrip()
    if not field:
        return base
    if not base:
        return field
    return base + " | " + field


def fill_file(text, lookup, clear_missing):
    """lookup(video_id) -> ('ok', field) or ('fail', '').

    An ok result with an empty field means the API description had no chapter list.
    fail keeps an existing list. clear_missing removes it only after a real ok
    result that found nothing.
    """
    newline = "\r\n" if "\r\n" in text else "\n"
    ends_with_newline = text.endswith("\n")
    lines = text.splitlines()
    changed = 0
    kept = 0
    cleared = 0
    for index, line in enumerate(lines):
        kind, video = line_kind(line)
        if kind != "video":
            continue
        kept_parts, existing = parts_without_chapters(line.split("|"))
        have = existing if existing and len(existing) >= 2 else None
        status, field = lookup(video)
        if status == "fail":
            chosen = format_chapters(have) if have else ""
            if have:
                kept += 1
        elif field:
            chosen = field
        elif clear_missing:
            chosen = ""
            if have:
                cleared += 1
        else:
            chosen = format_chapters(have) if have else ""
            if have:
                kept += 1
        updated = join_line(kept_parts, chosen)
        if updated != line.rstrip():
            lines[index] = updated
            changed += 1
    body = newline.join(lines)
    if ends_with_newline:
        body += newline
    return body, changed, kept, cleared


def api_file_path():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(root, ".api")


def load_api_key(path=None):
    """Return the key, or '' when the .api line is missing. Never log the value."""
    path = path or api_file_path()
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            lines = handle.read().splitlines()
    except OSError:
        return ""
    for line in lines:
        name, sep, value = line.strip().partition("=")
        if sep and name.strip() == "YOUTUBE_API_V3":
            value = value.strip().strip('"').strip("'")
            if value:
                return value
    return ""


def redact(text, secret):
    if secret and secret in text:
        return text.replace(secret, "[redacted]")
    return text


def api_error_text(error, secret):
    """A short failure reason that cannot contain the request URL or the key."""
    if isinstance(error, urllib.error.HTTPError):
        detail = ""
        try:
            body = error.read().decode("utf-8", "replace")
            parsed = json.loads(body)
            message = parsed.get("error", {}).get("message", "")
            if isinstance(message, str):
                detail = message.strip()
        except (OSError, ValueError, AttributeError):
            detail = ""
        detail = redact(detail, secret)
        if detail:
            return "HTTP %s: %s" % (error.code, detail)
        return "HTTP %s" % error.code
    return "request failed"


def fetch_json(url, secret):
    delay = 2
    last = "request failed"
    for _attempt in range(3):
        try:
            request = urllib.request.Request(url, headers={"Accept": "application/json"})
            with urllib.request.urlopen(request, timeout=25) as response:
                raw = response.read()
            return json.loads(raw.decode("utf-8"))
        except urllib.error.HTTPError as error:
            last = api_error_text(error, secret)
            if error.code not in (429, 500, 503):
                raise RuntimeError(last) from None
        except urllib.error.URLError:
            last = "request failed"
        except ValueError:
            raise RuntimeError("API response was not JSON") from None
        time.sleep(delay)
        delay *= 2
    raise RuntimeError(last)


def fetch_batch(video_ids, api_key):
    """Return {video id: times} for items the API returned. Raise on transport failure."""
    query = urllib.parse.urlencode({
        "part": "snippet,contentDetails",
        "id": ",".join(video_ids),
        "key": api_key,
    })
    payload = fetch_json(API_URL + "?" + query, api_key)
    found = {}
    items = payload.get("items") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        raise RuntimeError("API response had no video list")
    for item in items:
        if not isinstance(item, dict):
            continue
        video_id = item.get("id")
        if not isinstance(video_id, str) or not VIDEO_RE.fullmatch(video_id):
            continue
        found[video_id] = chapters_from_item(item)
    return found


def show_field(field):
    return field if field else "none"


def main(argv):
    parser = argparse.ArgumentParser(description="Fill YouTube chapter times from the Data API.")
    parser.add_argument("ini", help="Path to the cdrack.ini file to read and update")
    parser.add_argument("--dry-run", action="store_true", help="Print API chapters and the current ch= field without writing")
    parser.add_argument("--clear-missing", action="store_true", help="Remove ch= when the video has no chapters")
    args = parser.parse_args(argv)
    path = args.ini
    try:
        with open(path, "r", encoding="utf-8-sig", newline="") as handle:
            original = handle.read()
    except OSError as error:
        print("Could not read %s: %s" % (path, error), file=sys.stderr)
        return 1

    ids = []
    seen = set()
    playlists = 0
    current = {}
    for line in original.splitlines():
        kind, video = line_kind(line)
        if kind == "playlist":
            playlists += 1
        elif kind == "video" and video not in seen:
            seen.add(video)
            ids.append(video)
            current[video] = current_ch_field(line)

    api_key = ""
    if ids:
        api_key = load_api_key()
        if not api_key:
            print("YouTube API key is missing. Add a line YOUTUBE_API_V3=... to the .api file in the project root.", file=sys.stderr)
            return 1

    cache = {}
    found = 0
    failed = 0
    for start in range(0, len(ids), BATCH_SIZE):
        batch = ids[start:start + BATCH_SIZE]
        if start:
            time.sleep(0.4)
        try:
            returned = fetch_batch(batch, api_key)
        except RuntimeError as error:
            failed += len(batch)
            reason = redact(str(error), api_key)
            for video_id in batch:
                cache[video_id] = ("fail", "")
                if args.dry_run:
                    print("%s  api failed  current %s  %s" % (video_id, show_field(current.get(video_id, "")), reason))
                else:
                    print("%s  failed  %s" % (video_id, reason))
            continue
        for video_id in batch:
            if video_id not in returned:
                failed += 1
                cache[video_id] = ("fail", "")
                if args.dry_run:
                    print("%s  api missing  current %s" % (video_id, show_field(current.get(video_id, ""))))
                else:
                    print("%s  failed  not returned" % video_id)
                continue
            field = format_chapters(returned[video_id])
            cache[video_id] = ("ok", field)
            if field:
                found += 1
            if args.dry_run:
                print("%s  api %s  current %s" % (video_id, show_field(field), show_field(current.get(video_id, ""))))
            elif field:
                print("%s  %d chapters" % (video_id, len(returned[video_id])))
            else:
                print("%s  no chapters" % video_id)

    def lookup(video_id):
        return cache.get(video_id, ("fail", ""))

    updated, changed, kept, cleared = fill_file(original, lookup, args.clear_missing)
    print("videos %d  with chapters %d  failed %d  playlists skipped %d  lines changed %d  lines kept %d  lines cleared %d" % (
        len(ids), found, failed, playlists, changed, kept, cleared
    ))
    if args.dry_run:
        print("dry run, file not written")
        return 0
    if updated == original:
        print("no changes")
        return 0
    temporary = path + ".tmp"
    try:
        with open(temporary, "w", encoding="utf-8", newline="") as handle:
            handle.write(updated)
        os.replace(temporary, path)
    except OSError as error:
        print("Could not write %s: %s" % (path, error), file=sys.stderr)
        return 1
    print("wrote %s" % path)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
