# LOFI SESSIONS

A static wall CD player for YouTube videos and playlists. The page is hosted at [cdplayer.mysurface.workers.dev](https://cdplayer.mysurface.workers.dev). Cloudflare deploys this repo. `.assetsignore` keeps this readme out of that upload, so the site does not serve it.

## Run it locally

From this folder:

```powershell
python -m http.server 8773
```

Open http://127.0.0.1:8773/. Do not open `index.html` as a file.

## The rack

`cdrack/cdrack.ini` is the shipped shelf. A line is:

```
url | name | thumbnail url | chapters
```

The name may itself contain ` | `. The thumbnail is the last field that starts with `http`. Chapters are optional and come last:

```
0:00 Title; 9:34 Title
```

Paste a YouTube link into the open rack. Download and upload sit on the bottom bar. After the first edit, the browser keeps its own copy and ignores later changes to the shipped file until that copy is cleared or a file is uploaded.

Next and previous change songs on a playlist. On a single video they seek the next or previous chapter when the line has times, and otherwise jump 10 seconds.

## Chapter times

The page cannot read chapter times from YouTube. Fill them on your own machine, then upload or replace `cdrack/cdrack.ini`:

```powershell
python utils/pull_yt_chapter_time.py cdrack/cdrack.ini
```

The path is required. Playlist lines are skipped. A numbered track list with no clock times is left unchanged.
