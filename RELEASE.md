# Releases

## 1.6.0

The ☰ menu has a new Wall entry. It opens a small box for a link to a public https image. Press Enter and the page first checks that the image really loads, and only then changes the wall. If it cannot load the image it says so and keeps the wall you have. The wall is kept in this browser and comes back when you reload. `download` writes it into the `[@settings]` block of `cdrack-user.ini` as `wall = ...`, and `upload` of that file puts the same wall back. `Default wall` in the same box goes back to the built-in walls. On a shared rack link the rack's own wall is shown first, and a wall you try from the menu lasts for that visit only. A phone or portrait tablet has no menu but still shows your saved wall.

## 1.5.0

A new ☰ button beside `upload` opens a Show / hide menu on the desktop layout. It has a switch for the rack, the player, the clock, and the monitor, and a `Show all` link. A hidden device keeps its place, so the others do not move, and it can no longer be grabbed or clicked. Hiding the monitor or the player does not stop the video or the music. The menu closes when you click outside it or press Esc. Your choices are kept in this browser. A phone or portrait tablet has no menu and always shows everything, and the saved choices apply again on the desktop layout. A shared rack link does not change them.

## 1.4.0

On a phone or a portrait tablet, the monitor, the clock, and the player stack in one centred column, and the rack sits below in shelf rows. Nothing drags in that layout. A tap on a disc plays it and scrolls back up to the player. The link bar folds into one icon and opens when it is tapped. Every control has at least a 44 by 44 touch area, and on a touch screen in the desktop layout the spines are at least 32 px wide. The monitor now starts on, unless you turned it off before. The code is under the MIT License.

## 1.3.0

A link with `?cdrack=` opens that rack file instead of the official shelf. The file can be a public https address, a Google Drive share link, including `?usp=drive_link`, or `http://localhost` or `http://127.0.0.1` while you run the player yourself. The card says SHARED. Upload and the lamp stay hidden, and Copy share link copies the address. Download writes `cdrack.ini`. If the file cannot be loaded, the page says so and offers Open default player. It does not switch back to the official rack.

A rack file may begin with `[@settings]`. `title` becomes the page title. `wall` is an https image, and it is used when the file is a jpeg, png, gif, or webp. The file is read as plain text. Shelf names, disc names, and the title are shown as text, and a disc line has to be a YouTube link. An HTML page is refused. A private-network, link-local, or metadata address is refused. Shared racks and chapter lookup each have a dashboard switch, `REMOTE_RACK_ENABLED` and `CHAPTERS_ENABLED`. Only the value `true` turns a switch on.

## 1.2.0

The lamp on the leather card shows or hides every official rack. The card says OFFICIAL or USER, and this browser remembers the lamp. Official racks are read from the shipped file each visit. Racks you add stay in this browser, and a download of them is `cdrack-user.ini`. Upload replaces your racks. The official shelf stays as shipped. A link pasted on an official rack still plays, and the bar says it was not added. A rack you made can be renamed or deleted. An empty rack named New remains when nothing else would show. A shelf already saved in the browser becomes racks you made, so an official name can appear twice until that copy is deleted.

## 1.1.0

The player window shows a pixel rabbit that dances while a disc plays and sleeps when it stops. The track number follows saved chapters or the playlist song. A single video with no chapters asks for them once. The rack card is cream leather, a rack name can be 28 characters, and add and rename appear only when the card is asked.

## 1.0.0

First release. YouTube videos and playlists play on the wall. The shelf is a rack file, and a single video can seek stored chapter times.
