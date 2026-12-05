"""Fill YouTube chapter times in a cdrack.ini file.

Usage:
    python pull_yt_chapter_time.py <cdrack.ini>

The ini path is required. Nothing in this file is hardcoded to one rack.

A playlist line is left alone. A single video keeps its url, name, and
thumbnail. Chapter times are a marked last field, with no titles:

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
import urllib.request
from urllib.parse import parse_qs, urlparse

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
MAX_CHAPTERS = 40
MAX_FIELD = 4000
MAX_SECONDS = 48 * 3600
STAMP_RE = re.compile(r"^(\d{1,3}):(\d{2})(?::(\d{2}))?$")
ITEM_RE = re.compile(r"^(\d{1,3}):(\d{2})(?::(\d{2}))?(?:\s+(.+))?$")
DESC_RE = re.compile(
    r"^\s*(?:[-*•]\s*)?(?:[\[(])?\s*(\d{1,3}):(\d{2})(?::(\d{2}))?\s*(?:[\])])?"
    r"(?:\s*[-–—:.]+|\s+)?\s*(.*?)\s*$"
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


def accept_markers(times, duration):
    """Keep chapterRenderer order. A list that goes backwards is rejected, not sorted."""
    if len(times) < 2 or not strictly_ascending(times):
        return []
    kept = within_duration(times, duration)
    if len(kept) < 2 or not strictly_ascending(kept):
        return []
    return kept[:MAX_CHAPTERS]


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


def text_of(node):
    if isinstance(node, str):
        return node
    if not isinstance(node, dict):
        return ""
    if isinstance(node.get("simpleText"), str):
        return node["simpleText"]
    runs = node.get("runs")
    if isinstance(runs, list):
        parts = []
        for run in runs:
            if isinstance(run, dict) and isinstance(run.get("text"), str):
                parts.append(run["text"])
        return "".join(parts)
    return ""


def chapter_renderer_seconds(renderer):
    millis = renderer.get("timeRangeStartMillis")
    if not isinstance(millis, (int, float)) or millis < 0:
        return None
    return int(millis // 1000)


def macro_seconds(item):
    tap = item.get("onTap")
    if isinstance(tap, dict):
        endpoint = tap.get("watchEndpoint")
        if isinstance(endpoint, dict) and isinstance(endpoint.get("startTimeSeconds"), (int, float)):
            return int(endpoint["startTimeSeconds"])
    return stamp_of(text_of(item.get("timeDescription")))


def walk_ordered(nodes, visit):
    stack = list(nodes)
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            visit(node)
            values = list(node.values())
            for value in reversed(values):
                stack.append(value)
        elif isinstance(node, list):
            for value in reversed(node):
                stack.append(value)


def best_markers(root, duration):
    """chapterRenderer lists win over the macro list. Description is not read here."""
    described = []
    others = []
    macros = []

    def visit(node):
        mapping = node.get("markersMap")
        if isinstance(mapping, list):
            for entry in mapping:
                if not isinstance(entry, dict):
                    continue
                key = str(entry.get("key") or "").upper()
                if "HEAT" in key or "CHAPTER" not in key:
                    continue
                value = entry.get("value")
                chapters = value.get("chapters") if isinstance(value, dict) else None
                if not isinstance(chapters, list):
                    continue
                times = []
                for chapter in chapters:
                    renderer = chapter.get("chapterRenderer") if isinstance(chapter, dict) else None
                    if not isinstance(renderer, dict):
                        continue
                    seconds = chapter_renderer_seconds(renderer)
                    if seconds is not None:
                        times.append(seconds)
                if not times:
                    continue
                if "DESCRIPTION" in key:
                    described.append(times)
                else:
                    others.append(times)
        macro = node.get("macroMarkersListItemRenderer")
        if isinstance(macro, dict):
            seconds = macro_seconds(macro)
            if seconds is not None:
                macros.append(seconds)

    roots = []
    if isinstance(root, dict):
        for key in ("playerOverlays", "engagementPanels"):
            if key in root:
                roots.append(root[key])
    walk_ordered(roots, visit)
    for times in described + others:
        accepted = accept_markers(times, duration)
        if accepted:
            return accepted
    return accept_markers(macros, duration)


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


def description_from(obj):
    details = obj.get("videoDetails")
    if isinstance(details, dict) and isinstance(details.get("shortDescription"), str):
        return details["shortDescription"]
    micro = obj.get("microformat")
    if isinstance(micro, dict):
        player = micro.get("playerMicroformatRenderer")
        if isinstance(player, dict):
            desc = player.get("description")
            if isinstance(desc, dict) and isinstance(desc.get("simpleText"), str):
                return desc["simpleText"]
    return ""


def length_seconds(obj):
    details = obj.get("videoDetails") if isinstance(obj, dict) else None
    if not isinstance(details, dict):
        return None
    raw = details.get("lengthSeconds")
    if isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)) and raw > 0:
        return int(raw)
    if isinstance(raw, str) and raw.isdigit() and int(raw) > 0:
        return int(raw)
    return None


def assigned_objects(html, name):
    objects = []
    start = 0
    decoder = json.JSONDecoder()
    while True:
        found = html.find(name, start)
        if found < 0:
            break
        cursor = found + len(name)
        while cursor < len(html) and html[cursor] in " \t\r\n":
            cursor += 1
        if cursor < len(html) and html[cursor] == '"':
            cursor += 1
            while cursor < len(html) and html[cursor] in " \t\r\n":
                cursor += 1
        if cursor < len(html) and html[cursor] in "=:":
            cursor += 1
            while cursor < len(html) and html[cursor] in " \t\r\n":
                cursor += 1
            if cursor < len(html) and html[cursor] == "{":
                try:
                    obj, end = decoder.raw_decode(html, cursor)
                except json.JSONDecodeError:
                    obj = None
                    end = cursor + 1
                if isinstance(obj, dict):
                    objects.append(obj)
                start = end
                continue
        start = found + len(name)
    return objects


def chapters_from_html(html):
    duration = None
    markers = []
    descriptions = []
    for obj in assigned_objects(html, "ytInitialPlayerResponse"):
        if duration is None:
            duration = length_seconds(obj)
        got = best_markers(obj, duration)
        if len(got) > len(markers):
            markers = got
        got = accept_description(description_times(description_from(obj)), duration)
        if len(got) > len(descriptions):
            descriptions = got
    if len(markers) < 2:
        for obj in assigned_objects(html, "ytInitialData"):
            got = best_markers(obj, duration)
            if len(got) > len(markers):
                markers = got
    if len(markers) >= 2:
        return markers
    if len(descriptions) >= 3:
        return descriptions
    return []


def classify_url(raw):
    """Return ('playlist', ''), ('video', id), or ('skip', '')."""
    text = str(raw or "").strip()
    if not text or len(text) > 2000 or re.search(r"[\u0000-\u0020\"'\\<>]", text):
        return ("skip", "")
    try:
        parsed = urlparse(text)
    except ValueError:
        return ("skip", "")
    if parsed.scheme not in ("http", "https") or parsed.username or parsed.password:
        return ("skip", "")
    host = (parsed.hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    query = parse_qs(parsed.query)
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

    An ok result with an empty field means the watch page had no chapter list.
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


def fetch_watch(video_id):
    url = "https://www.youtube.com/watch?v=" + video_id + "&hl=en&bpctr=9999999999"
    request = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Accept-Language": "en-US,en;q=0.9",
        "Cookie": "CONSENT=YES+cb.20210328-17-p0.en+FX+667",
    })
    delay = 2
    last = None
    for _attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=25) as response:
                raw = response.read()
            return raw.decode("utf-8", "replace")
        except urllib.error.HTTPError as error:
            last = error
            if error.code not in (429, 500, 503):
                raise
        except urllib.error.URLError as error:
            last = error
        time.sleep(delay)
        delay *= 2
    raise last


def main(argv):
    parser = argparse.ArgumentParser(description="Fill YouTube chapter times in a cdrack.ini file.")
    parser.add_argument("ini", help="Path to the cdrack.ini file to read and update")
    parser.add_argument("--dry-run", action="store_true", help="Fetch and print counts without writing")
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
    for line in original.splitlines():
        kind, video = line_kind(line)
        if kind == "playlist":
            playlists += 1
        elif kind == "video" and video not in seen:
            seen.add(video)
            ids.append(video)

    cache = {}
    found = 0
    failed = 0
    for number, video_id in enumerate(ids, start=1):
        if number > 1:
            time.sleep(0.4)
        try:
            html = fetch_watch(video_id)
            chapters = chapters_from_html(html)
        except Exception as error:
            failed += 1
            cache[video_id] = ("fail", "")
            print("%s  failed  %s" % (video_id, error))
            continue
        field = format_chapters(chapters)
        cache[video_id] = ("ok", field)
        if field:
            found += 1
            print("%s  %d chapters" % (video_id, len(chapters)))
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
