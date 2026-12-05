# CD player + monitor clean cut-outs

Made from ..\ref\ver2.jpg (1408x1408) and ..\ref\monitor.jpg (1280x720). App files untouched.
Scripts: build.py (player), mon.py (monitor), check.py.

## Why the old images caused trouble
- ver2.jpg is on a cream sheet, not green. main.js floods the cream, then swaps it to green, then keys the green again (punchBackdrop -> keyCase -> punchSheet) with ~14px distance heuristics. Dark rim pixels can get eaten and the edge is a soft rim.
- monitor.jpg: JPEG noise on the green plus mixed edge pixels (e.g. 90,165,74) made the key (g>r+20 && g>b+20) leave fringe.
- Fix here: real alpha, edge pixels un-mixed from the background, green spill removed. No keying needed.

## Files
| file | what |
|---|---|
| ver2_clean_alpha.png  | CD player, transparent, tight crop 1216x1260. Use this one. |
| ver2_clean.png        | same on flat pure green (0,255,0) |
| ver2_clean_lcdgreen_alpha.png / ver2_clean_lcdgreen.png | same, but the small display is blank light LCD green (183,191,172) instead of dark |
| monitor_clean_alpha.png | monitor, transparent, tight crop 919x517. Use this one. |
| monitor_clean.png     | same on flat pure green (0,255,0) |
| check.jpg             | check composite: grey (top) and images/wall/wall_01_wood.jpg (bottom) |

Key colour for the green versions: pure (0,255,0) flat, no gradient/noise.

## CD player coordinates
Crop offset in original ver2.jpg px: x=100, y=72 (crop = x 100..1316, y 72..1332). Crop px = original - (100,72).
- Display (small screen) fill, in crop px: **x=72, y=997, w=398, h=144** (rounded corners r~9). Original ver2 px: x=172..570, y=1069..1213. Glass rim/bezel line outside it is kept. Fill colour (34,40,37), flat.
- Original-px values still in the old ART table: disc (705,558,r420), hub (701,204), buttons y=1118 at x 680/840/999/1159 r56, volume/tone slots/knobs unchanged (knobs are still painted into the image, as before - lift them or overpaint as needed).
- To get crop coords from old ART values: subtract (100,72).
- Phones jack + "PHONES" label removed (area around original (195,894)..(195,951)); filled with body texture. Not touched: disc, printed spindle, knobs, labels, VISUALIZER label.

## Monitor coordinates (crop = x 180..1099, y 94..611 of monitor.jpg; size 919x517)
- Dark screen: x=56, y=49, w=807, h=382 (crop px; includes the black glass edge).
- Power button: centre (458.5, 470.5), r~23 (crop px).

## main.js change (not applied)
Load the alpha PNGs and skip all keying:
- `img.src = "/ver2.jpg"` -> `"/ver2_clean_alpha.png"`; remove `clearSpindle/punchBackdrop/keyCase` from that line (keep clearSpindle only if still wanted).
- `img.src = "/monitor.jpg"` -> `"/monitor_clean_alpha.png"`; drop `punchSheet`/`cropOpaque` (already tight).
- ART coordinates become (old - (100,72)) because the player PNG is cropped; or pad the PNG back to 1408x1408 at offset (100,72) to keep old coordinates.
