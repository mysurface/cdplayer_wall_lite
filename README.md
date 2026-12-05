# LOFI SESSIONS

A static wall CD player for YouTube videos and playlists. The player, the monitor, and the flip clock run in the page, so the folder can sit on any static host. Run it locally, change the shelf, or extend the player.

![The wall. Flip clock, monitor, player, rack, and link bar.](docs/the-wall.png)

The flip clock is the time above the player. The monitor shows the video. The player spins that same picture on the disc. Volume and tone are the two sliders, and the four buttons are play, stop, previous, and next.

The rack at the lower left holds the discs. ADD starts another rack, and the card beside it is the name of the open rack. The link bar along the bottom takes a YouTube link. Download and upload move the whole shelf as one file. On a playlist the counter at the right is the current song, such as `1 / 10`.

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

The name may itself contain ` | `. The thumbnail is the last field that starts with `http`. Chapters are optional, times only, and come last. A time at or over one hour is `h:mm:ss`.

```
ch=0:00,9:34,11:52
```

After the first edit, the browser keeps its own shelf. A reload still copies chapter times from the shipped file onto the same videos. Names, covers, and discs you added or removed stay put. Upload replaces the whole shelf.

Next and previous change songs on a playlist. On a single video they seek the next or previous chapter when the line has times, and otherwise jump 10 seconds.

## Chapter times

The page cannot read chapter times from YouTube. Fill them on your own machine, then upload or replace `cdrack/cdrack.ini`:

```powershell
python utils/pull_yt_chapter_time.py cdrack/cdrack.ini
```

The path is required. Playlist lines are skipped. A numbered track list with no clock times is left unchanged.
