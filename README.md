# CD SESSIONS

A wall CD player for YouTube videos and playlists. The player, the monitor, and the flip clock run in the page. The folder works on a static host. Deploy the Worker when you want a new single video to pick up chapter times.

Try the live demo first, so you can see how it works:

https://cdplayer.mysurface.workers.dev/

![The wall, with notes for dragging the devices, the lamp, the rack, and the link bar.](docs/the-wall.png)

## Contents

- [How to use it](#how-to-use-it)
- [Save and load your rack](#save-and-load-your-rack)
- [Share your own rack](#share-your-own-rack)
- [Settings](#settings)
- [Chapter times](#chapter-times)
- [Run locally](#run-locally)
- [YouTube API key setup](#youtube-api-key-setup)
- [Deploy to a web host](#deploy-to-a-web-host)
- [License](#license)

## How to use it

The flip clock is the time above the player. The monitor shows the video. The player spins that same picture on the disc. Volume and tone are the two sliders, and the four buttons are play, stop, previous, and next.

The rack at the lower left holds the discs. The card at its left is the open rack, and a short press switches racks. The lamp on the card shows or hides the official racks, and the card says OFFICIAL or USER. A shared link says SHARED, hides the lamp and `upload`, and `download` writes `cdrack.ini`. Hover or hold that card to add a rack. A rack you made can be renamed or deleted. The link bar along the bottom takes a YouTube link. On a phone, tap the dock icon first to open that bar.

On a desktop, the ☰ button next to `upload` opens a Show / hide menu. Each switch hides or shows the rack, the player, the clock, or the monitor, and `Show all` brings everything back. A hidden device leaves its place empty, and hiding the monitor or the player does not stop the music. Your choices are kept in this browser. A phone or portrait tablet always shows everything, and a shared rack link cannot change these choices.

The same menu has a Wall entry. Paste a link to a public https image and press Enter. The page checks that the image loads, then uses it as the wall, and it says so if the image cannot be loaded. The wall is kept in this browser, `download` writes it into the `[@settings]` block of `cdrack-user.ini` as `wall = ...`, and `upload` brings it back. `Default wall` goes back to the built-in walls. On a shared rack link, the rack's own wall comes first and a wall you try lasts for that visit only. A phone or portrait tablet has no menu but shows your saved wall.

On a playlist the counter at the right is the current song, such as `1 / 10`. Next and previous change songs on a playlist. On a single video they seek the next or previous chapter when times are saved, and otherwise jump 10 seconds.

### Add a CD

A disc is saved only when a USER rack is open. Official racks stay as they were shipped.

1. Switch to a rack you made, or hover or hold the leather card and press `+` to add one.
2. Paste a YouTube video or playlist link into the bar at the bottom. On a phone, open the dock first.
3. Press Enter, or tap `add`.

The disc is added to the open rack and starts playing. A link pasted while an official rack is open still plays, and the bar says it was not added.

## Save and load your rack

Your racks are kept in this browser. `download` and `upload` in the link bar are how you take them with you.

1. Press `download` to save your racks as `cdrack-user.ini`. The file holds only the racks you made, not the official shelf. If you have set a page title or a wall, those are written in an `[@settings]` block. If you have not, the file includes a commented example you can fill in later.
2. Keep that file somewhere safe.
3. Press `upload` and choose your `cdrack-user.ini` to load it again, including on another computer. Upload replaces your racks and leaves the official shelf alone.

A reload still copies chapter times from the shipped file onto the same videos in your racks.

On a shared link, `download` writes `cdrack.ini` instead, `upload` is hidden, and a `Copy share link` button appears.

## Share your own rack

You can point the player at a rack file on the web, so other people open your shelf instead of the official one.

### The rack file

`cdrack/cdrack.ini` is the shipped shelf, and a good template. A line is:

```
url | name | thumbnail url | chapters
```

The name may itself contain ` | `. The thumbnail is the last field that starts with `http`. Chapters are optional, times only, and come last. A time at or over one hour is `h:mm:ss`.

```
ch=0:00,9:34,11:52
```

A section whose name starts with `@` is never a shelf. You can also add an `[@settings]` block for the page title and the wall. That is covered in [Settings](#settings).

### Host the file and build the link

Put `cdrack.ini` at a public https address, or on localhost while you are running the player yourself. `http://localhost` and `http://127.0.0.1` are accepted, with a port when you use one. Google Drive works when the file is shared as "Anyone with the link can view", and the link may include `?usp=drive_link`. GitHub, a Gist, or any other public https file works the same way. Then share:

```
https://cdplayer.mysurface.workers.dev/?cdrack=<link>
```

`<link>` is that file's address. `Copy share link` encodes it into `?cdrack=`. The page reads the file as plain text. Shelf names, disc names, and the title are shown as text. A disc line has to be a YouTube link. The page loads that file instead of the official rack and hides `upload`.

The worker fetches the file. A localhost address is part of running the player on your own machine. A private-network address such as `192.168.x.x` or `10.x.x.x` is refused, and so is a link-local or metadata address. An HTML page is refused. If the file cannot be loaded, the page says "This rack couldn't be loaded" and offers "Open default player". It does not switch back to the official rack on its own.

Opening the player with no `?cdrack=` parameter keeps the official rack and your saved racks.

Shared racks stay off until the host sets `REMOTE_RACK_ENABLED` to `true`. If you are running your own copy, see [Deploy to a web host](#deploy-to-a-web-host).

## Settings

A rack file may start with a settings block. Lines there are `key = value`. Unknown keys are ignored.

```
[@settings]
title = Summer's picks
wall = https://raw.githubusercontent.com/you/rack/main/wall.jpg
```

`title` is shown on the page and becomes the browser title. `wall` is any public `https` image. A Drive link may include `?usp=drive_link`. The player fetches it and uses it only when the bytes are a jpeg, png, gif, or webp. If that image fails, the painted wall stays.

You can also change the wall without editing a file. The wall button (`>`) in the link bar cycles the built-in walls: Wood, Oak Slats, Sage, Microcement, White Brick, and Limewash. The first press shows the name of the wall already showing. Later presses move to the next one. That choice stays in this browser. If a rack file has set a wall, the button still lets you switch to a built-in one.

## Chapter times

Adding a single video, or playing one that has no saved times, asks `GET /api/chapters` when chapter lookup is on. The Worker reads the description through YouTube Data API v3 and stores a successful answer for one day. The times are then saved on that disc. Playing it again does not ask. Reloading the page does not call YouTube. When chapter lookup is off, a single video uses `ch=` times from the rack when they are there, and otherwise jumps 10 seconds.

A missing, invalid, or exhausted key does not stop the page. The video still plays, and next jumps 10 seconds.

Chapter lookup needs a YouTube API key and the Worker. See [YouTube API key setup](#youtube-api-key-setup).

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

## Run locally

Do not open `index.html` as a file. Run a local server from this folder instead.

A YouTube API key is required for chapter lookup. Shared racks and custom wall images also need the Worker, even though they do not use that key. Set the key up before you run the Worker: [YouTube API key setup](#youtube-api-key-setup).

### Static server

```powershell
python -m http.server 8773
```

Open http://localhost:8773/. This static server does not answer `/api/chapters`. It also does not answer `/api/rack` or `/api/image`, so a remote `?cdrack=` file or a custom wall image will not load here. Playback still works.

### Local Worker

To run the Worker on your machine, put these lines in `.dev.vars`:

```
YOUTUBE_API_KEY=your-key
REMOTE_RACK_ENABLED=true
CHAPTERS_ENABLED=true
```

```powershell
npx wrangler dev --port 8787 --ip localhost
```

Open http://localhost:8787/.

## YouTube API key setup

The Worker uses YouTube Data API v3 to read chapter times from a video description. Playback itself does not need a key. You need a key to look up chapters, whether you run the Worker locally or deploy it.

1. In Google Cloud, create a project and enable YouTube Data API v3.
2. Create an API key. Restrict the key to YouTube Data API v3. Do not set an HTTP referrer restriction. The Worker calls YouTube from the server, and a referrer rule blocks that call.

The key is not stored in the repo. Do not commit it.

- **Local Worker:** put the key in `.dev.vars` in this folder, as `YOUTUBE_API_KEY=your-key`. Then follow [Run locally](#run-locally).
- **Cloudflare:** add the key as a Worker secret named `YOUTUBE_API_KEY`. The steps are in [Deploy to a web host](#deploy-to-a-web-host).
- **Chapter script:** put the key in a `.api` file in this folder, on a line `YOUTUBE_API_V3=...`.

`videos.list` costs 1 unit per request. The default quota is 10,000 units a day. The page sends one video id at a time, and only when a single video has no saved times.

## Deploy to a web host

`wrangler.jsonc` serves this folder as static assets and runs `worker/index.js` for `/api/*` only. Chapter lookup and shared racks need the Worker and the switches below. If you do not have a YouTube API key yet, start with [YouTube API key setup](#youtube-api-key-setup).

For a fork, set `REMOTE_RACK_ENABLED` and `CHAPTERS_ENABLED` to `true` in the Cloudflare dashboard, and add your own `YOUTUBE_API_KEY` secret. Only the value `true` turns a switch on. `false`, any other value, or a missing variable leaves it off. No link or rack setting can override that.

1. Deploy from this folder:

```powershell
npx wrangler login
npx wrangler deploy
```

You can connect the repo in the Cloudflare dashboard instead. The Worker name in `wrangler.jsonc` is `cdplayer`. Change it if that name is already used in your account.

2. Add the key as a Worker secret named `YOUTUBE_API_KEY`. In the dashboard, open the Worker, then Settings, Variables and Secrets, and add a secret. Or run:

```powershell
npx wrangler secret put YOUTUBE_API_KEY
```

3. In the dashboard, under Settings, Variables and Secrets, add two plain-text variables: `REMOTE_RACK_ENABLED` and `CHAPTERS_ENABLED`. Set each one to `true`. Shared racks stay off until the first is `true`. Chapter lookup stays off until the second is `true`. `wrangler.jsonc` sets `keep_vars`, so a later deploy leaves those dashboard values in place.

`GET /api/config` reports both switches. `GET /api/rack` and `GET /api/image` answer only while remote racks are on. `GET /api/chapters` answers only while chapter lookup is on. A switch that is off returns `503` and `{"error":"disabled"}`.

`.assetsignore` keeps `README.md`, `RELEASE.md`, `VERSION`, `docs/`, `utils/`, `.api`, `.dev.vars`, `worker/`, and `wrangler.jsonc` out of the static upload. The Worker still runs from `worker/index.js`.

## License

The code is under the [MIT License](LICENSE). Copyright (c) 2026 Ong Hean Kuan (mysurface). You may use, copy, change, and share it, including for commercial use, as long as you keep the copyright notice.

Videos, thumbnails, and song titles in the rack belong to their respective owners and are not covered by this license.
