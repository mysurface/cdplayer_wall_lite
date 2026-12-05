# LOFI SESSIONS

A wall CD player for YouTube videos and playlists. The player, the monitor, and the flip clock run in the page. The folder works on a static host. Deploy the Worker when you want a new single video to pick up chapter times.

![The wall, with notes for dragging the devices, the lamp, the rack, and the link bar.](docs/the-wall.png)

## The wall

The flip clock is the time above the player. The monitor shows the video. The player spins that same picture on the disc. Volume and tone are the two sliders, and the four buttons are play, stop, previous, and next.

The rack at the lower left holds the discs. The card at its left is the open rack, and a short press switches racks. The lamp on the card shows or hides the official racks, and the card says OFFICIAL or USER. Hover or hold that card to add a rack. A rack you made can be renamed or deleted. The link bar along the bottom takes a YouTube link. Download saves your racks as `cdrack-user.ini`. Upload replaces those racks. On a playlist the counter at the right is the current song, such as `1 / 10`.

## Run it locally

From this folder:

```powershell
python -m http.server 8773
```

Open http://localhost:8773/. Do not open `index.html` as a file. This static server does not answer `/api/chapters`.

## The rack

`cdrack/cdrack.ini` is the shipped shelf. A line is:

```
url | name | thumbnail url | chapters
```

The name may itself contain ` | `. The thumbnail is the last field that starts with `http`. Chapters are optional, times only, and come last. A time at or over one hour is `h:mm:ss`.

```
ch=0:00,9:34,11:52
```

The shipped file is the official shelf. The lamp on the leather card shows it or hides all of it, and that choice stays in this browser. Racks you add are kept separately. A link pasted while an official rack is open still plays, and the bar says it was not added. Download writes only your racks. Upload replaces your racks and leaves the official shelf alone. A reload still copies chapter times from the shipped file onto the same videos in your racks.

Next and previous change songs on a playlist. On a single video they seek the next or previous chapter when times are saved, and otherwise jump 10 seconds.

## Chapter times

Adding a single video, or playing one that has no saved times, asks `GET /api/chapters`. The Worker reads the description through YouTube Data API v3 and stores a successful answer for one day. The times are then saved on that disc. Playing it again does not ask. Reloading the page does not call YouTube.

A missing, invalid, or exhausted key does not stop the page. The video still plays, and next jumps 10 seconds.

You can also write the times into the shelf file before anyone opens the page:

```powershell
python utils/pull_yt_chapter_time.py cdrack/cdrack.ini
```

That script reads the watch page. The Data API copy reads a key from `.api` in this folder, on a line `YOUTUBE_API_V3=...`:

```powershell
python utils/pull_yt_chapter_time_api.py cdrack/cdrack.ini
```

The ini path is required. Playlist lines are skipped. A numbered track list with no clock times is left unchanged. `--dry-run` prints without writing. `--clear-missing` removes `ch=` when a video has no chapters.

A description list counts only when the first time is `0:00`, the times stay in order, there are at least three, and each gap is at least 10 seconds. Nothing past the video length is kept.

## Deploy

`wrangler.jsonc` serves this folder as static assets and runs `worker/index.js` for `/api/*` only.

1. In Google Cloud, create a project and enable YouTube Data API v3.
2. Create an API key. Restrict the key to YouTube Data API v3. Do not set an HTTP referrer restriction. The Worker calls YouTube from the server, and a referrer rule blocks that call.
3. Deploy from this folder:

```powershell
npx wrangler login
npx wrangler deploy
```

You can connect the repo in the Cloudflare dashboard instead. The Worker name in `wrangler.jsonc` is `cdplayer`. Change it if that name is already used in your account.

4. Add the key as a Worker secret named `YOUTUBE_API_KEY`. In the dashboard, open the Worker, then Settings, Variables and Secrets, and add a secret. Or run:

```powershell
npx wrangler secret put YOUTUBE_API_KEY
```

The key is not stored in the repo.

To run the Worker on your machine, put the same name in `.dev.vars`:

```
YOUTUBE_API_KEY=your-key
```

```powershell
npx wrangler dev --port 8787 --ip localhost
```

Open http://localhost:8787/.

`videos.list` costs 1 unit per request. The default quota is 10,000 units a day. The page sends one video id at a time, and only when a single video has no saved times.

`.assetsignore` keeps `README.md`, `RELEASE.md`, `VERSION`, `docs/`, `utils/`, `.api`, `.dev.vars`, `worker/`, and `wrangler.jsonc` out of the static upload. The Worker still runs from `worker/index.js`.
