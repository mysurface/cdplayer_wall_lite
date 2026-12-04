"""Fill YouTube chapter times in a cdrack.ini file.

Usage:
    python pull_yt_chapter_time.py <cdrack.ini>

The ini path is required. Nothing in this file is hardcoded to one rack.

A playlist line is left alone. A single video keeps its url, name, and
thumbnail. When the watch page has real clock times, they are written as
the last field:

    0:00 Title; 9:34 Title

A numbered track list with no clock time is not turned into chapters.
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
MAX_TITLE = 60
MAX_FIELD = 4000
MAX_SECONDS = 48 * 3600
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


def parse_chapter_field(field):
    """Return a list of (seconds, title), or None when the field is not a chapter list."""
    text = str(field or "").strip()
    if not text or len(text) > MAX_FIELD:
        return None
    bits = [bit.strip() for bit in text.split(";") if bit.strip()]
    if len(bits) < 2 or len(bits) > MAX_CHAPTERS:
        return None
    out = []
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
        out.append((total, (match.group(4) or "").strip()))
        last = total
    return out


def plain_title(raw):
    text = re.sub(r"[\u0000-\u001F\u007F-\u009F\u2028\u2029]", " ", str(raw or ""))
    text = re.sub(r"[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]", "", text)
    text = text.replace("<", " ").replace(">", " ").replace("|", " ").replace(";", " ")
    text = re.sub(r"[ \t\f\v]+", " ", text).strip()
    chars = list(text)
    if len(chars) > MAX_TITLE:
        text = "".join(chars[:MAX_TITLE]).strip()
    return text


def format_stamp(seconds):
    seconds = int(seconds)
    hours, rem = divmod(seconds, 3600)
    minutes, secs = divmod(rem, 60)
    if hours:
        return "%d:%02d:%02d" % (hours, minutes, secs)
    return "%d:%02d" % (minutes, secs)


def format_chapters(chapters):
    parts = []
    for seconds, title in chapters[:MAX_CHAPTERS]:
        label = plain_title(title)
        parts.append((format_stamp(seconds) + " " + label).strip())
    if len(parts) < 2:
        return ""
    field = "; ".join(parts)
    if len(field) > MAX_FIELD or parse_chapter_field(field) is None:
        return ""
    return field


def clean_times(items):
    ordered = []
    for seconds, title in items:
        if not isinstance(seconds, int):
            continue
        if seconds < 0 or seconds > MAX_SECONDS:
            continue
        ordered.append((seconds, plain_title(title)))
    ordered.sort(key=lambda item: item[0])
    out = []
    for seconds, title in ordered:
        if out and seconds <= out[-1][0]:
            if not out[-1][1] and title:
                out[-1] = (out[-1][0], title)
            continue
        out.append((seconds, title))
        if len(out) >= MAX_CHAPTERS:
            break
    if len(out) < 2:
        return []
    return out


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


def loose_stamp(text):
    match = ITEM_RE.fullmatch(str(text or "").strip())
    if not match:
        return None
    first = int(match.group(1))
    second = int(match.group(2))
    third = match.group(3)
    if third is None:
        return stamp_seconds(first, second, 0, False)
    return stamp_seconds(first, second, int(third), True)


def chapter_renderer_item(renderer):
    millis = renderer.get("timeRangeStartMillis")
    if not isinstance(millis, (int, float)) or millis < 0:
        return None
    return (int(millis // 1000), text_of(renderer.get("title")))


def macro_item(item):
    seconds = None
    tap = item.get("onTap")
    if isinstance(tap, dict):
        endpoint = tap.get("watchEndpoint")
        if isinstance(endpoint, dict) and isinstance(endpoint.get("startTimeSeconds"), (int, float)):
            seconds = int(endpoint["startTimeSeconds"])
    if seconds is None:
        seconds = loose_stamp(text_of(item.get("timeDescription")))
    if seconds is None:
        return None
    return (seconds, text_of(item.get("title")))


def collect_markers(root):
    """Read chapter markers for this video only.

    The walk starts at the player overlays and the engagement panels. It does
    not walk related videos, so their timestamps cannot leak into this list.
    Heatmap markers are not chapters.
    """
    picked = []
    macros = []
    stack = []
    if isinstance(root, dict):
        for key in ("playerOverlays", "engagementPanels"):
            if key in root:
                stack.append(root[key])
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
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
                    for chapter in chapters:
                        renderer = chapter.get("chapterRenderer") if isinstance(chapter, dict) else None
                        if isinstance(renderer, dict):
                            item = chapter_renderer_item(renderer)
                            if item:
                                picked.append(item)
            macro = node.get("macroMarkersListItemRenderer")
            if isinstance(macro, dict):
                item = macro_item(macro)
                if item:
                    macros.append(item)
            stack.extend(node.values())
        elif isinstance(node, list):
            stack.extend(node)
    cleaned = clean_times(picked)
    if len(cleaned) >= 2:
        return cleaned
    return clean_times(macros)


def chapters_from_description(text):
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
            found.append((total, match.group(4) or ""))
    return clean_times(found)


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
    markers = []
    descriptions = []
    for obj in assigned_objects(html, "ytInitialPlayerResponse"):
        got = collect_markers(obj)
        if len(got) > len(markers):
            markers = got
        got = chapters_from_description(description_from(obj))
        if len(got) > len(descriptions):
            descriptions = got
    if len(markers) < 2:
        for obj in assigned_objects(html, "ytInitialData"):
            got = collect_markers(obj)
            if len(got) > len(markers):
                markers = got
    if len(markers) >= 2:
        return markers
    if len(descriptions) >= 2:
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


def line_target(line):
    """Return ('video', id, chapter_field_or_empty) for a disc line, else ('keep', '', '')."""
    stripped = line.strip()
    if not stripped or stripped.startswith("#") or (stripped.startswith("[") and stripped.endswith("]")):
        return ("keep", "", "")
    parts = line.split("|")
    if not parts or not parts[0].strip():
        return ("keep", "", "")
    kind, video = classify_url(parts[0].strip())
    if kind != "video":
        return (kind if kind == "playlist" else "keep", "", "")
    last = ""
    for part in reversed(parts):
        if part.strip():
            last = part.strip()
            break
    if parse_chapter_field(last) is None:
        last = ""
    return ("video", video, last)


def strip_chapter_suffix(line):
    parts = line.split("|")
    last = None
    for index in range(len(parts) - 1, -1, -1):
        if parts[index].strip():
            last = index
            break
    if last is None or parse_chapter_field(parts[last].strip()) is None:
        return line.rstrip()
    del parts[last]
    return "|".join(parts).rstrip()


def apply_chapters(line, field):
    if not field:
        return line
    base = strip_chapter_suffix(line)
    return base + " | " + field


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


def fill_file(text, lookup):
    """lookup(video_id) -> chapter field or '' when the page has no times."""
    newline = "\r\n" if "\r\n" in text else "\n"
    ends_with_newline = text.endswith("\n")
    lines = text.splitlines()
    changed = 0
    kept = 0
    for index, line in enumerate(lines):
        kind, video, existing = line_target(line)
        if kind != "video":
            continue
        field = lookup(video)
        if not field:
            if existing:
                kept += 1
            continue
        updated = apply_chapters(line, field)
        if updated != line.rstrip():
            lines[index] = updated
            changed += 1
    body = newline.join(lines)
    if ends_with_newline:
        body += newline
    return body, changed, kept


def main(argv):
    parser = argparse.ArgumentParser(description="Fill YouTube chapter times in a cdrack.ini file.")
    parser.add_argument("ini", help="Path to the cdrack.ini file to read and update")
    parser.add_argument("--dry-run", action="store_true", help="Fetch and print counts without writing")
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
        kind, video, _existing = line_target(line)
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
            cache[video_id] = ""
            print("%s  failed  %s" % (video_id, error))
            continue
        field = format_chapters(chapters)
        cache[video_id] = field
        if field:
            found += 1
            print("%s  %d chapters" % (video_id, len(chapters)))
        else:
            print("%s  no chapters" % video_id)

    def lookup(video_id):
        return cache.get(video_id, "")

    updated, changed, kept = fill_file(original, lookup)
    print("videos %d  with chapters %d  failed %d  playlists skipped %d  lines changed %d  lines kept %d" % (
        len(ids), found, failed, playlists, changed, kept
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
