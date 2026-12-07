// SPDX-License-Identifier: MIT - Copyright (c) 2026 Ong Hean Kuan (mysurface)
// CD SESSIONS 1.6.0
import * as THREE from "three";

// The plates are tight crops of the original 1408 sheet: player offset
// (100, 72), so every control below is the old pixel minus that.
// Image +y is down; the world frame below is y-up. SHEET keeps the case
// the same size on the wall as it was on that sheet.
const SHEET = 1408;
const ART = {
  w: 1216,
  h: 1260,
  // The printed label ends just inside the metal ring. Paint holds through
  // about r=422 and the dark ring starts at r=424 on the right, so the mesh
  // fills the label and the ring stays put.
  disc: { x: 605, y: 486, r: 420 },
  // The printed spindle sits at the top of the window. This mesh stays in the
  // scene so the frame self-test can check that place. It is hidden. The hole
  // is drawn at the disc center, inside the spinning texture.
  hub: { x: 601, y: 132, r: 76 },
  // The blank LCD fill on the clean plate.
  lcd: { x: 72, y: 997, w: 398, h: 144 },
  buttons: [
    { id: "play", x: 580, y: 1046, r: 56 },
    { id: "stop", x: 740, y: 1046, r: 56 },
    { id: "prev", x: 899, y: 1046, r: 56 },
    { id: "next", x: 1059, y: 1046, r: 56 },
  ],
  // Knob boxes are the pixels lifted off the photograph. Slot is the groove
  // those knobs travel in. Top of the volume slot is MAX. Top of the tone
  // slot is TREBLE.
  volume: {
    slot: { x0: 1084, x1: 1142, y0: 236, y1: 454 },
    knob: { x: 1072, y: 306, w: 76, h: 100 },
    grooveY: 436,
    grooveRows: [426, 432, 438, 444],
    bodyY: 198,
    hit: { x: 1055, y: 218, w: 120, h: 250 },
  },
  tone: {
    slot: { x0: 1084, x1: 1142, y0: 616, y1: 844 },
    knob: { x: 1072, y: 698, w: 76, h: 98 },
    grooveY: 816,
    grooveRows: [806, 814, 822, 830],
    bodyY: 578,
    hit: { x: 1055, y: 598, w: 140, h: 270 },
  },
};

const fit = document.getElementById("fit");
const plate = document.getElementById("plate");
const view = document.getElementById("view");
const plateCtx = plate.getContext("2d");

// Keep this string identical to the stacked @media query in index.html.
const STACKED_MQ = "(max-width: 599.98px), (max-height: 599.98px), ((max-width: 1199.98px) and (orientation: portrait))";
const stackedQuery = window.matchMedia(STACKED_MQ);
const coarseQuery = window.matchMedia("(pointer: coarse)");

// Red Book audio is 1x constant linear velocity, 1.2–1.4 m/s. That is about
// 500 rpm at the inner program radius (25 mm) and about 200 rpm at 58 mm.
const CD_LINEAR_M_S = 1.3;
const CD_RADIUS_IN = 0.025;
const CD_RADIUS_OUT = 0.058;

let photo = null;
let cleanPlate = null;
let knobSprites = null;
let volume = 0.4;
let tone = 0;
let volumeHome = 0.4;
let toneHome = 0;
let tracks = [];
let index = 0;
let library = "";
let loadedUrl = "";
let opening = false;
let screenMode = "still";
let spin = 0;
let omega = 0;
let seeking = 0;
let ytPlayer = null;
let ytReady = null;
let ytState = -1;
let ytPending = null;
let ytArmEnd = false;
let ytTicket = 0;
let ytRewound = false;
// Where the current song should start when it is played again.
let resumeAt = 0;
let resumeArmed = false;
// Stop must survive the play state YouTube sends after a seek back to 0.
let holdStill = false;
// True from Play until pause or stop. A video that never reaches playback
// still counts, so a broken track is skipped instead of sitting there.
let wantPlay = false;
// Tracks that failed to start since something last played. Once every
// track in the disc has failed, stop instead of cycling forever.
let broken = new Set();
let shownArtId = "";
let discCover = "";
let playlistId = "";
// Chapter starts for the single video now on the spindle. Empty for a playlist.
let chapters = [];
const chapterMisses = new Set();
let loadedList = "";
let resumeJump = false;
let playlistFails = 0;
let artToken = 0;
const artCache = new Map();

// Camera sits on +z looking toward the origin, up = +y.
// Expect getWorldDirection() === (0, 0, -1) and screen-right === (1, 0, 0).
// The disc lies in the XY plane, so it faces the camera (+z is FrontSide).
// Clockwise on screen is rotation.z < 0: local +y moves toward world +x.
const camera = new THREE.OrthographicCamera(
  -ART.w / 2, ART.w / 2, ART.h / 2, -ART.h / 2, 0.1, 20
);
camera.position.set(0, 0, 10);
camera.up.set(0, 1, 0);
camera.lookAt(0, 0, 0);

const scene = new THREE.Scene();
const renderer = new THREE.WebGLRenderer({
  canvas: view,
  alpha: true,
  antialias: true,
  premultipliedAlpha: false,
});
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;

const disc = new THREE.Mesh(
  new THREE.CircleGeometry(ART.disc.r, 128),
  new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false })
);
disc.renderOrder = 1;
scene.add(disc);

const hub = new THREE.Mesh(
  new THREE.PlaneGeometry(ART.hub.r * 2, ART.hub.r * 2),
  new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false })
);
hub.renderOrder = 2;
hub.visible = false;
scene.add(hub);

function toWorld(x, y) {
  return { x: x - ART.w / 2, y: ART.h / 2 - y };
}

function placeDisc() {
  const p = toWorld(ART.disc.x, ART.disc.y);
  disc.position.set(p.x, p.y, 0);
  const h = toWorld(ART.hub.x, ART.hub.y);
  hub.position.set(h.x, h.y, 0.2);
}

function placeHot(el, x, y, w, h) {
  el.style.left = (x / ART.w) * 100 + "%";
  el.style.top = (y / ART.h) * 100 + "%";
  el.style.width = (w / ART.w) * 100 + "%";
  el.style.height = (h / ART.h) * 100 + "%";
}

function layoutHits() {
  for (const button of ART.buttons) {
    const el = document.getElementById("hit-" + button.id);
    placeHot(el, button.x - button.r, button.y - button.r, button.r * 2, button.r * 2);
  }
  placeHot(document.getElementById("hit-volume"), ART.volume.hit.x, ART.volume.hit.y, ART.volume.hit.w, ART.volume.hit.h);
  placeHot(document.getElementById("hit-tone"), ART.tone.hit.x, ART.tone.hit.y, ART.tone.hit.w, ART.tone.hit.h);
}

function knobValue(slider, bipolar) {
  const minTop = slider.slot.y0;
  const maxTop = slider.slot.y1 - slider.knob.h;
  const t = (slider.knob.y - minTop) / (maxTop - minTop);
  const clamped = Math.min(1, Math.max(0, t));
  return bipolar ? 1 - 2 * clamped : 1 - clamped;
}

function topForValue(slider, value, bipolar) {
  const minTop = slider.slot.y0;
  const maxTop = slider.slot.y1 - slider.knob.h;
  const fromTop = bipolar ? (1 - value) / 2 : 1 - value;
  return minTop + Math.min(1, Math.max(0, fromTop)) * (maxTop - minTop);
}

// The printed spindle overlaps the top of the ring. Copy the ring and the
// case from either side so the button does not sit on the disc.
function clearSpindle(img) {
  const canvas = document.createElement("canvas");
  canvas.width = ART.w;
  canvas.height = ART.h;
  const g = canvas.getContext("2d");
  g.drawImage(img, 0, 0);
  const image = g.getImageData(0, 0, ART.w, ART.h);
  const data = image.data;
  const src = new Uint8ClampedArray(data);
  const cx = ART.disc.x;
  const cy = ART.disc.y;
  const hx = ART.hub.x;
  const hy = ART.hub.y;
  const reach = ART.hub.r + 22;
  const x0 = Math.max(0, Math.floor(hx - reach));
  const y0 = Math.max(0, Math.floor(hy - reach));
  const x1 = Math.min(ART.w - 1, Math.ceil(hx + reach));
  const y1 = Math.min(ART.h - 1, Math.ceil(hy + reach));
  const at = (x, y) => (y * ART.w + x) * 4;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (Math.hypot(x - hx, y - hy) > reach) continue;
      const dx = x - cx;
      const dy = y - cy;
      const rad = Math.hypot(dx, dy) || 1;
      const ang = Math.atan2(dy, dx);
      const sample = (delta) => {
        const sx = Math.round(cx + rad * Math.cos(ang + delta));
        const sy = Math.round(cy + rad * Math.sin(ang + delta));
        if (sx < 1 || sy < 1 || sx >= ART.w - 1 || sy >= ART.h - 1) return -1;
        if (Math.hypot(sx - hx, sy - hy) <= reach) return -1;
        return at(sx, sy);
      };
      const a = sample(0.7);
      const b = sample(-0.7);
      const i = at(x, y);
      const pick = a >= 0 && b >= 0 ? [a, b] : a >= 0 ? [a] : b >= 0 ? [b] : [];
      if (!pick.length) continue;
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (const s of pick) sum += src[s + c];
        data[i + c] = Math.round(sum / pick.length);
      }
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

// A few clear pixels sit in the corner of the tight plate. The case is the
// opaque box, so that margin is not a wall.
function opaqueBounds(canvas) {
  const g = canvas.getContext("2d");
  const image = g.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  const w = canvas.width;
  const h = canvas.height;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[row + x * 4 + 3] < 16) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxY < minY) return { left: 0, top: 0, width: 1, height: 1 };
  return {
    left: minX / w,
    top: minY / h,
    width: (maxX - minX + 1) / w,
    height: (maxY - minY + 1) / h,
  };
}

function makeCdTexture(art) {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  const c = size / 2;
  const R = size / 2 - 1;

  if (art && art.width) {
    const scale = Math.max(size / art.width, size / art.height);
    const w = art.width * scale;
    const h = art.height * scale;
    g.drawImage(art, c - w / 2, c - h / 2, w, h);
  } else {
    const silver = g.createRadialGradient(c - R * 0.28, c - R * 0.34, R * 0.05, c, c, R);
    silver.addColorStop(0, "#f7f4ee");
    silver.addColorStop(0.42, "#d9d7d1");
    silver.addColorStop(0.78, "#b9b8b2");
    silver.addColorStop(1, "#8d8c87");
    g.fillStyle = silver;
    g.fillRect(0, 0, size, size);
    g.save();
    g.strokeStyle = "rgba(255,255,255,0.16)";
    g.lineWidth = 1;
    for (let t = 0.14; t < 0.93; t += 0.028) {
      g.beginPath();
      g.arc(c, c, R * t, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
  }

  const gloss = g.createRadialGradient(c - R * 0.32, c - R * 0.38, R * 0.02, c - R * 0.05, c - R * 0.08, R * 0.95);
  gloss.addColorStop(0, "rgba(255,255,255,0.22)");
  gloss.addColorStop(0.28, "rgba(255,255,255,0.05)");
  gloss.addColorStop(0.62, "rgba(255,255,255,0)");
  gloss.addColorStop(1, "rgba(0,0,0,0.14)");
  g.fillStyle = gloss;
  g.fillRect(0, 0, size, size);

  g.save();
  g.beginPath();
  g.arc(c, c, R * 0.992, 0, Math.PI * 2);
  g.arc(c, c, R * 0.948, 0, Math.PI * 2, true);
  g.clip();
  let rim;
  if (typeof g.createConicGradient === "function") {
    rim = g.createConicGradient(-Math.PI / 2, c, c);
    const stops = ["#ff9ec8", "#8fd4ff", "#f4f1ea", "#b6f0a4", "#ffe08a", "#d2b0ff", "#ff9ec8"];
    stops.forEach((color, i) => rim.addColorStop(i / (stops.length - 1), color));
  } else {
    rim = g.createLinearGradient(0, 0, size, 0);
    rim.addColorStop(0, "#ff9ec8");
    rim.addColorStop(0.5, "#8fd4ff");
    rim.addColorStop(1, "#ffe08a");
  }
  g.globalAlpha = 0.88;
  g.fillStyle = rim;
  g.fillRect(0, 0, size, size);
  g.restore();

  g.beginPath();
  g.arc(c, c, R * 0.978, 0, Math.PI * 2);
  g.strokeStyle = "rgba(255,255,255,0.75)";
  g.lineWidth = 2.5;
  g.stroke();

  const holeR = R * 0.085;
  g.fillStyle = "#111111";
  g.beginPath();
  g.arc(c, c, holeR, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(c, c, holeR, 0, Math.PI * 2);
  g.strokeStyle = "rgba(255,255,255,0.9)";
  g.lineWidth = 2.5;
  g.stroke();
  g.beginPath();
  g.arc(c, c, holeR * 1.7, 0, Math.PI * 2);
  g.strokeStyle = "rgba(255,255,255,0.85)";
  g.lineWidth = 2.5;
  g.stroke();

  g.globalCompositeOperation = "destination-in";
  const mask = g.createRadialGradient(c, c, R - 2.4, c, c, R + 0.6);
  mask.addColorStop(0, "rgba(0,0,0,1)");
  mask.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = mask;
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = "source-over";

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = true;
  map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return map;
}

function applyCd(image) {
  const next = makeCdTexture(image);
  const prev = disc.material.map;
  disc.material.map = next;
  disc.material.needsUpdate = true;
  if (prev) prev.dispose();
  document.documentElement.dataset.art = image ? "cover" : "blank";
}

function artUrl(track) {
  const cover = canonicalThumb(discCover);
  if (cover) return cover;
  if (track && /^[A-Za-z0-9_-]{11}$/.test(track.id || "")) {
    return "https://i.ytimg.com/vi/" + track.id + "/hqdefault.jpg";
  }
  return "";
}

function loadArt(track) {
  const url = artUrl(track);
  if (url === shownArtId) return;
  shownArtId = url;
  const safe = canonicalThumb(url);
  document.documentElement.dataset.artsrc = safe;
  const token = ++artToken;
  if (!safe) {
    applyCd(null);
    return;
  }
  const cached = artCache.get(safe);
  if (cached) {
    applyCd(cached);
    return;
  }
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    artCache.set(safe, img);
    if (token !== artToken) return;
    applyCd(img);
  };
  img.onerror = () => {
    if (token !== artToken) return;
    // A playlist with no cover of its own falls back to the video still.
    if (discCover && safe === discCover) {
      discCover = "";
      shownArtId = "";
      loadArt(track);
      return;
    }
    applyCd(null);
    document.documentElement.dataset.art = "missing";
  };
  img.src = safe;
}

function liftKnobs(img) {
  const canvas = document.createElement("canvas");
  canvas.width = ART.w;
  canvas.height = ART.h;
  const g = canvas.getContext("2d");
  g.drawImage(img, 0, 0);
  const image = g.getImageData(0, 0, ART.w, ART.h);
  const data = image.data;
  const sprites = {};
  const cut = (name, slider) => {
    const box = slider.knob;
    const sprite = document.createElement("canvas");
    sprite.width = box.w;
    sprite.height = box.h;
    const pixels = sprite.getContext("2d").createImageData(box.w, box.h);
    const sd = pixels.data;
    for (let y = 0; y < box.h; y++) {
      for (let x = 0; x < box.w; x++) {
        const px = box.x + x;
        const py = box.y + y;
        const inSlot = px >= slider.slot.x0 && px < slider.slot.x1;
        const sampleY = inSlot ? slider.grooveRows[(px + py) % slider.grooveRows.length] : slider.bodyY;
        const s = (sampleY * ART.w + px) * 4;
        const d = (py * ART.w + px) * 4;
        const diff = Math.abs(data[d] - data[s]) + Math.abs(data[d + 1] - data[s + 1]) + Math.abs(data[d + 2] - data[s + 2]);
        const i = (y * box.w + x) * 4;
        if (diff > 22) {
          sd[i] = data[d];
          sd[i + 1] = data[d + 1];
          sd[i + 2] = data[d + 2];
          sd[i + 3] = 255;
          data[d] = data[s];
          data[d + 1] = data[s + 1];
          data[d + 2] = data[s + 2];
        }
      }
    }
    sprite.getContext("2d").putImageData(pixels, 0, 0);
    sprites[name] = sprite;
  };
  cut("volume", ART.volume);
  cut("tone", ART.tone);
  g.putImageData(image, 0, 0);
  return { plate: canvas, sprites };
}

function paintPlate() {
  const moved = Math.abs(volume - volumeHome) > 0.004 || Math.abs(tone - toneHome) > 0.004;
  plateCtx.drawImage(moved ? cleanPlate : photo, 0, 0);
  if (moved) {
    const volumeTop = topForValue(ART.volume, volume, false);
    const toneTop = topForValue(ART.tone, tone, true);
    plateCtx.drawImage(knobSprites.volume, ART.volume.knob.x, volumeTop);
    plateCtx.drawImage(knobSprites.tone, ART.tone.knob.x, toneTop);
  }
  // The printed VISUALIZER caption sits under the glass. Cover it with
  // the same case grain from just to its left.
  if (photo) plateCtx.drawImage(photo, 168, 1224, 124, 28, 294, 1224, 124, 28);
  paintLcd();
}

// The LCD is a low-res picture on the player plate, not a Three.js surface.
// YouTube does not hand the page any audio, so the rabbit follows play and stop.
const LCD_W = 96;
const LCD_H = 36;
const LCD_SCALE = 4;
const lcdCanvas = document.createElement("canvas");
lcdCanvas.width = LCD_W;
lcdCanvas.height = LCD_H;
const lcdCtx = lcdCanvas.getContext("2d");
const LCD_INK = "#3e4638";
const LCD_FONT = {
  " ": ["...", "...", "...", "...", "..."],
  ":": [".", "#", ".", "#", "."],
  "-": ["...", "...", "###", "...", "..."],
  "0": ["###", "#.#", "#.#", "#.#", "###"],
  "1": ["##.", ".#.", ".#.", ".#.", "###"],
  "2": ["###", "..#", "###", "#..", "###"],
  "3": ["###", "..#", "###", "..#", "###"],
  "4": ["#.#", "#.#", "###", "..#", "..#"],
  "5": ["###", "#..", "###", "..#", "###"],
  "6": ["###", "#..", "###", "#.#", "###"],
  "7": ["###", "..#", "..#", "..#", "..#"],
  "8": ["###", "#.#", "###", "#.#", "###"],
  "9": ["###", "#.#", "###", "..#", "###"],
  "T": ["###", ".#.", ".#.", ".#.", ".#."],
  "R": ["##.", "#.#", "##.", "#.#", "#.#"],
  "K": ["#.#", "##.", "#..", "##.", "#.#"],
};
const LCD_PLAY = ["#..", "##.", "###", "##.", "#.."];
const LCD_PAUSE = ["#.#", "#.#", "#.#", "#.#", "#.#"];
const LCD_NOTE = ["#..", "##.", ".#.", ".#.", ".##"];
const LCD_Z = ["###", "..#", ".#.", "#..", "###"];
const LCD_AWAKE = [
  "......##.....##......",
  "......##.....##......",
  "......##.....##......",
  "......##.....##......",
  "....################.",
  "...##################",
  "...###...####...###..",
  "...###...####...###..",
  "...##################",
  "...#######.##.######.",
  "....################.",
  ".....##############..",
  ".....##........##....",
];
const LCD_ASLEEP = [
  ".......##.......##...",
  "......####.....####..",
  "....################.",
  "...##################",
  "...##...######...###.",
  "...##...######...###.",
  "...##################",
  "...########..########",
  "....################.",
  ".....##############..",
];

function lcdStamp(x, y, rows) {
  for (let row = 0; row < rows.length; row += 1) {
    const line = rows[row];
    for (let col = 0; col < line.length; col += 1) {
      if (line[col] === "#") lcdCtx.fillRect(x + col, y + row, 1, 1);
    }
  }
}

function lcdWidth(text) {
  let width = 0;
  for (const ch of text) {
    const glyph = LCD_FONT[ch] || LCD_FONT[" "];
    width += glyph[0].length + 1;
  }
  return Math.max(0, width - 1);
}

function lcdText(x, y, text) {
  let cursor = x;
  for (const ch of text) {
    const glyph = LCD_FONT[ch] || LCD_FONT[" "];
    lcdStamp(cursor, y, glyph);
    cursor += glyph[0].length + 1;
  }
}

function lcdMode() {
  if (!loadedUrl) return "blank";
  if (playingNow()) return "dance";
  return "sleep";
}

// A playlist reports the song YouTube is on. A single video reports the
// stored chapter the playhead is inside. Without either, there is no number.
function lcdTrackNumber() {
  if (!loadedUrl) return null;
  if (playlistId) {
    let at = Number.isFinite(index) && index >= 0 ? index : -1;
    if (ytPlayer && typeof ytPlayer.getPlaylistIndex === "function") {
      try {
        const live = ytPlayer.getPlaylistIndex();
        if (Number.isFinite(live) && live >= 0) at = live;
      } catch (e) { /* the list is not in yet */ }
    }
    return at >= 0 ? at + 1 : null;
  }
  if (chapters.length >= 2) return Math.max(0, chapterAt(mediaTime())) + 1;
  return null;
}

function paintLcd() {
  if (!photo) return;
  const box = ART.lcd;
  plateCtx.drawImage(photo, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h);
  const mode = lcdMode();
  const trackNo = lcdTrackNumber();
  document.documentElement.dataset.lcd = mode;
  document.documentElement.dataset.lcdTrack = trackNo ? String(trackNo) : "";
  if (mode === "blank") return;
  lcdCtx.clearRect(0, 0, LCD_W, LCD_H);
  lcdCtx.fillStyle = LCD_INK;
  const dancing = mode === "dance";
  lcdStamp(3, 2, dancing ? LCD_PLAY : LCD_PAUSE);
  if (trackNo) lcdText(12, 2, "TRK " + String(trackNo).padStart(2, "0"));
  const clock = dancing ? lcdClock() : "----";
  lcdText(LCD_W - 3 - lcdWidth(clock), 2, clock);
  const now = performance.now();
  if (dancing) {
    const bob = Math.floor(now / 280) % 2 === 0 ? 0 : -1;
    lcdStamp(37, 12 + bob, LCD_AWAKE);
    const hop = Math.floor(now / 360) % 5;
    lcdStamp(16, 12 - hop, LCD_NOTE);
    lcdStamp(74, 10 - ((hop + 2) % 5), LCD_NOTE);
    for (let x = 10; x < LCD_W - 10; x += 2) lcdCtx.fillRect(x, 33, 1, 1);
    lcdCtx.fillRect(40, 33, 16, 1);
  } else {
    lcdStamp(37, 18, LCD_ASLEEP);
    const rise = Math.floor(now / 500) % 6;
    lcdStamp(68, 12 - rise, LCD_Z);
    lcdStamp(76, 16 - ((rise + 3) % 6), LCD_Z);
    lcdCtx.fillRect(34, 32, 28, 1);
  }
  const dw = LCD_W * LCD_SCALE;
  const dh = LCD_H * LCD_SCALE;
  const smooth = plateCtx.imageSmoothingEnabled;
  plateCtx.imageSmoothingEnabled = false;
  plateCtx.drawImage(
    lcdCanvas,
    box.x + Math.floor((box.w - dw) / 2),
    box.y + Math.floor((box.h - dh) / 2),
    dw,
    dh
  );
  plateCtx.imageSmoothingEnabled = smooth;
}

function lcdClock() {
  const total = Math.max(0, Math.floor(mediaTime()));
  const minutes = Math.min(99, Math.floor(total / 60));
  const seconds = total % 60;
  return String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
}

function applyMix() {
  const v = Math.min(1, Math.max(0, volume));
  const t = Math.min(1, Math.max(-1, tone));
  document.getElementById("hit-volume").setAttribute("aria-valuenow", String(Math.round(v * 100)));
  // The tone knob still slides. YouTube is a cross-origin iframe, so it
  // does not change the sound.
  document.getElementById("hit-tone").setAttribute("aria-valuenow", String(Math.round(t * 100)));
  if (ytPlayer && typeof ytPlayer.setVolume === "function") {
    try { ytPlayer.setVolume(Math.round(v * 100)); } catch (e) { /* player not ready */ }
  }
}

function currentTrack() {
  return tracks[index] || null;
}

let noteLock = "";
let noteLockUntil = 0;

function setNote(text) {
  const held = noteLock && Date.now() < noteLockUntil;
  if (held && text !== noteLock) return;
  if (!held) noteLock = "";
  const el = document.getElementById("link-note");
  el.textContent = text || "";
  document.documentElement.dataset.note = text || "";
}

function lockNote(text) {
  noteLock = text;
  noteLockUntil = Date.now() + 5000;
  const el = document.getElementById("link-note");
  el.textContent = text || "";
  document.documentElement.dataset.note = text || "";
}

function showTrack() {
  const track = currentTrack();
  if (!track && !discCover && !playlistId) {
    setNote("");
    loadArt(null);
    paintScreen();
    return;
  }
  const place = tracks.length > 1 ? (index + 1) + " / " + tracks.length : "";
  setNote(place);
  loadArt(track);
  paintScreen();
}

const homes = [];
const FRONT_KEY = "cdplayer-wall-front";

function layoutUnit() {
  return Math.min(window.innerHeight * 0.44, window.innerWidth * 0.32, 640);
}

const WALL_DEVICES = ["fit", "monitor", "clock"];

// The device you grab comes forward. The others stay behind it.
function raise(el) {
  for (const id of WALL_DEVICES) {
    const node = document.getElementById(id);
    if (node) node.style.zIndex = node === el ? "2" : "1";
  }
  try { localStorage.setItem(FRONT_KEY, el.id); } catch (e) { /* private mode */ }
}

function restoreFront() {
  let id = "fit";
  try { id = localStorage.getItem(FRONT_KEY) || "fit"; } catch (e) { /* player stays in front */ }
  raise(document.getElementById(id) || document.getElementById("fit"));
}

// Show or hide each device on the wall. This list is the one place that knows
// the devices, so a cassette or record player later is one more entry.
const VISIBLE_KEY = "cdplayer-wall-visible";
const MENU_DEVICES = [
  { id: "rack", label: "Rack", element: document.getElementById("rack") },
  { id: "fit", label: "Player", element: document.getElementById("fit") },
  { id: "clock", label: "Clock", element: document.getElementById("clock") },
  { id: "monitor", label: "Monitor", element: document.getElementById("monitor") },
];

// Only a device saved as hidden is listed. Anything else is shown.
function readHiddenDevices() {
  const hidden = {};
  try {
    const saved = JSON.parse(localStorage.getItem(VISIBLE_KEY) || "null");
    if (saved && typeof saved === "object") {
      for (const device of MENU_DEVICES) {
        if (saved[device.id] === false) hidden[device.id] = true;
      }
    }
  } catch (e) { /* a missing or broken value shows everything */ }
  return hidden;
}

const hiddenDevices = readHiddenDevices();

function isHiddenOnWall(el) {
  return !!el && el.classList.contains("wall-hidden");
}

// A hidden device keeps its place and its size, so the YouTube iframe stays
// alive and the music goes on. The stacked layout ignores the saved choices.
function applyHidden() {
  const stacked = stackedQuery.matches;
  for (const device of MENU_DEVICES) {
    const off = !stacked && hiddenDevices[device.id] === true;
    device.element.classList.toggle("wall-hidden", off);
    device.element.inert = off;
  }
}
applyHidden();
stackedQuery.addEventListener("change", applyHidden);

const CASE_GAP = 2;

function caseInk(el) {
  return el._ink || { left: 0, top: 0, width: 1, height: 1 };
}

// The visible case, not the clear margin around the player photo.
function caseAt(el, elemX, elemY) {
  const rect = el.getBoundingClientRect();
  const ink = caseInk(el);
  return {
    x: elemX + rect.width * ink.left,
    y: elemY + rect.height * ink.top,
    w: rect.width * ink.width,
    h: rect.height * ink.height,
  };
}

function caseNow(el) {
  const rect = el.getBoundingClientRect();
  return caseAt(el, rect.left, rect.top);
}

function casesHit(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

// Stop on the near side of the other case. A sideways move can still slide.
function parkX(el, elemX, elemY, other, gap = CASE_GAP) {
  const rect = el.getBoundingClientRect();
  const ink = caseInk(el);
  const visW = rect.width * ink.width;
  const cur = caseNow(el);
  let visLeft;
  if (cur.x + cur.w <= other.x + 0.5) visLeft = other.x - gap - visW;
  else if (cur.x >= other.x + other.w - 0.5) visLeft = other.x + other.w + gap;
  else {
    const left = other.x - gap - visW;
    const right = other.x + other.w + gap;
    const here = rect.left;
    visLeft = Math.abs(left - rect.width * ink.left - here) <= Math.abs(right - rect.width * ink.left - here) ? left : right;
  }
  return visLeft - rect.width * ink.left;
}

function parkY(el, elemX, elemY, other, gap = CASE_GAP) {
  const rect = el.getBoundingClientRect();
  const ink = caseInk(el);
  const visH = rect.height * ink.height;
  const cur = caseNow(el);
  let visTop;
  if (cur.y + cur.h <= other.y + 0.5) visTop = other.y - gap - visH;
  else if (cur.y >= other.y + other.h - 0.5) visTop = other.y + other.h + gap;
  else {
    const above = other.y - gap - visH;
    const below = other.y + other.h + gap;
    const here = rect.top;
    visTop = Math.abs(above - rect.height * ink.top - here) <= Math.abs(below - rect.height * ink.top - here) ? above : below;
  }
  return visTop - rect.height * ink.top;
}

// The cases and the series card block. Empty shelf to the right of a short row does not.
function rackBoxes() {
  const boxes = [];
  // A hidden rack leaves its spot empty, so nothing keeps clear of it.
  if (isHiddenOnWall(document.getElementById("rack"))) return boxes;
  const card = document.getElementById("rack-card");
  const windowEl = document.getElementById("rack-window");
  const win = windowEl ? windowEl.getBoundingClientRect() : null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const take = (rect) => {
    if (rect.right - rect.left < 1 || rect.bottom - rect.top < 1) return;
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  };
  if (card) take(card.getBoundingClientRect());
  const lamp = document.getElementById("rack-lamp");
  if (lamp) take(lamp.getBoundingClientRect());
  if (win && win.width > 1) {
    document.querySelectorAll("#rack-groove .slot").forEach((slot) => {
      const rect = slot.getBoundingClientRect();
      const x1 = Math.max(rect.left, win.left);
      const y1 = Math.max(rect.top, win.top);
      const x2 = Math.min(rect.right, win.right);
      const y2 = Math.min(rect.bottom, win.bottom);
      take({ left: x1, top: y1, right: x2, bottom: y2 });
    });
  }
  if (right > left && bottom > top) boxes.push({ x: left, y: top, w: right - left, h: bottom - top, gap: 8 });
  const open = document.getElementById("rack-open");
  if (open && !open.hidden) {
    const rect = open.getBoundingClientRect();
    if (rect.width > 1 && rect.height > 1) boxes.push({ x: rect.left, y: rect.top, w: rect.width, h: rect.height, gap: 8 });
  }
  return boxes;
}

function shove(el, x, y) {
  const boxes = rackBoxes();
  for (const id of WALL_DEVICES) {
    if (id === el.id) continue;
    const otherEl = document.getElementById(id);
    if (otherEl && otherEl.style.left !== "" && !isHiddenOnWall(otherEl)) boxes.push(caseNow(otherEl));
  }
  if (!boxes.length) return { x, y };
  const cur = el.getBoundingClientRect();
  let nx = x;
  let ny = y;
  for (let pass = 0; pass < 2; pass += 1) {
    for (const other of boxes) {
      if (casesHit(caseAt(el, nx, cur.top), other)) nx = parkX(el, nx, cur.top, other, other.gap);
    }
    for (const other of boxes) {
      if (casesHit(caseAt(el, nx, ny), other)) ny = parkY(el, nx, ny, other, other.gap);
    }
  }
  return { x: nx, y: ny };
}

function bindDrag(el, key, fallback) {
  // The case moves. Buttons and sliders keep their own pointer handling.
  let ratio = null;
  let drag = null;
  const clamp = (x, y) => {
    const rect = el.getBoundingClientRect();
    const margin = 8;
    const dock = document.getElementById("dock").getBoundingClientRect().height;
    const floor = window.innerHeight - dock;
    const maxX = Math.max(margin, window.innerWidth - rect.width - margin);
    const maxY = Math.max(margin, floor - rect.height - margin);
    return {
      x: Math.min(maxX, Math.max(margin, x)),
      y: Math.min(maxY, Math.max(margin, y)),
    };
  };
  const placeAt = (x, y) => {
    el.style.left = x + "px";
    el.style.top = y + "px";
    el.dataset.place = Math.round(x) + "," + Math.round(y);
  };
  const record = { el, home: null, place: placeAt, restore: null };
  homes.push(record);
  const apply = (x, y, save) => {
    // A fullscreen slide is on the screen but not in the saved spots.
    // Write every device back before this drag, or the one that moves
    // keeps the slide and the others do not.
    rebaseHomes();
    const clamped = clamp(x, y);
    const place = shove(el, clamped.x, clamped.y);
    placeAt(place.x, place.y);
    ratio = {
      x: place.x / window.innerWidth,
      y: place.y / window.innerHeight,
    };
    if (save) {
      try { localStorage.setItem(key, JSON.stringify(ratio)); } catch (e) { /* private mode */ }
    }
    record.home = { x: place.x, y: place.y, unit: layoutUnit() };
  };
  const restore = () => {
    const spot = fallback();
    let x = spot.x;
    let y = spot.y;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
        x = saved.x * window.innerWidth;
        y = saved.y * window.innerHeight;
      }
    } catch (e) { /* use the fallback spot */ }
    apply(x, y, false);
  };
  record.restore = restore;
  // A device that comes back from hidden steps clear of whatever now sits there.
  record.settle = () => {
    const rect = el.getBoundingClientRect();
    apply(rect.left, rect.top, false);
  };
  restore();
  el.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (isHiddenOnWall(el)) return;
    // On a phone the devices sit in a fixed column. Nothing drags.
    if (stackedQuery.matches) return;
    raise(el);
    if (event.target.closest && event.target.closest(".hot")) return;
    // The glass belongs to YouTube while a video is up, so a press there
    // can use the seek bar and the fullscreen control. The bezel still drags.
    if (el.id === "monitor") {
      const screen = document.getElementById("screen");
      if (screen.classList.contains("show-video") && event.target.closest && event.target.closest("#screen")) return;
    }
    const rect = el.getBoundingClientRect();
    drag = {
      id: event.pointerId,
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top,
      moved: false,
    };
    try { el.setPointerCapture(event.pointerId); } catch (e) { /* synthetic tests have no live pointer */ }
  });
  el.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const x = event.clientX - drag.dx;
    const y = event.clientY - drag.dy;
    const rect = el.getBoundingClientRect();
    if (!drag.moved && Math.abs(x - rect.left) + Math.abs(y - rect.top) < 4) return;
    drag.moved = true;
    el.classList.add("dragging");
    apply(x, y, false);
  });
  const end = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.moved) {
      const rect = el.getBoundingClientRect();
      apply(rect.left, rect.top, true);
    }
    drag = null;
    el.classList.remove("dragging");
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}

let monitorOn = true;
try {
  const savedPower = localStorage.getItem("cdplayer-wall-monitor-power");
  if (savedPower === "off") monitorOn = false;
  else if (savedPower === "on") monitorOn = true;
} catch (e) { /* first visit or private mode stays on */ }

function paintScreen() {
  const screen = document.getElementById("screen");
  const cover = document.getElementById("screen-cover");
  const track = currentTrack();
  const video = monitorOn && library === "youtube" && !!(track && track.id);
  const coverUrl = monitorOn && !video ? artUrl(track) : "";
  screen.classList.toggle("show-video", video);
  screen.classList.toggle("show-cover", !!coverUrl);
  if (coverUrl && cover.dataset.src !== coverUrl) {
    cover.dataset.src = coverUrl;
    cover.style.backgroundImage = cssUrl(coverUrl) || "none";
  }
  const power = document.getElementById("hit-power");
  power.setAttribute("aria-pressed", monitorOn ? "true" : "false");
  document.documentElement.dataset.power = monitorOn ? "on" : "off";
  document.documentElement.dataset.screen = video ? "video" : coverUrl ? "cover" : "black";
}

function deviceBox(el, x, y) {
  const rect = el.getBoundingClientRect();
  const ink = el._ink || { left: 0, top: 0, width: 1, height: 1 };
  return {
    left: x + rect.width * ink.left,
    top: y + rect.height * ink.top,
    right: x + rect.width * (ink.left + ink.width),
    bottom: y + rect.height * (ink.top + ink.height),
    ok: rect.width > 1 && rect.height > 1,
  };
}

function wallLimit() {
  const margin = 8;
  const dock = document.getElementById("dock");
  const dockH = dock ? dock.getBoundingClientRect().height : 0;
  let bottom = window.innerHeight - dockH - margin;
  const tools = document.getElementById("rack-tools");
  const rack = document.getElementById("rack");
  const band = tools && tools.getBoundingClientRect().height > 1 ? tools : rack;
  if (band) {
    const top = band.getBoundingClientRect().top;
    if (top > margin) bottom = Math.min(bottom, top - margin);
  }
  return {
    left: margin,
    top: margin,
    right: Math.max(margin, window.innerWidth - margin),
    bottom: Math.max(margin, bottom),
  };
}

// F11 grows the players with the screen height, while the width often stays
// the same. Scaling each spot by width and height separately makes them
// overlap. Scale the whole group by the player size, then slide it together
// so it stays on the wall and above the shelf.
function rebaseHomes() {
  const unit = layoutUnit();
  for (const record of homes) {
    const x = parseFloat(record.el.style.left);
    const y = parseFloat(record.el.style.top);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    record.home = { x, y, unit };
  }
}

function settleLayout() {
  if (stackedQuery.matches) return;
  const unit = layoutUnit();
  const spots = [];
  for (const record of homes) {
    if (!record.home || !(record.home.unit > 1)) continue;
    const scale = unit / record.home.unit;
    spots.push({ record, x: record.home.x * scale, y: record.home.y * scale });
  }
  if (!spots.length) return;
  const safe = wallLimit();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let measured = false;
  for (const spot of spots) {
    // A hidden device does not push the others. It follows the same shift.
    if (isHiddenOnWall(spot.record.el)) continue;
    const box = deviceBox(spot.record.el, spot.x, spot.y);
    if (!box.ok) continue;
    measured = true;
    minX = Math.min(minX, box.left);
    minY = Math.min(minY, box.top);
    maxX = Math.max(maxX, box.right);
    maxY = Math.max(maxY, box.bottom);
  }
  let dx = 0;
  let dy = 0;
  if (measured) {
    if (maxX > safe.right) dx = safe.right - maxX;
    if (minX + dx < safe.left) dx += safe.left - (minX + dx);
    if (maxY > safe.bottom) dy = safe.bottom - maxY;
    if (minY + dy < safe.top) dy += safe.top - (minY + dy);
  }
  for (const spot of spots) spot.record.place(spot.x + dx, spot.y + dy);
}

function resize() {
  rackScale();
  settleLayout();
  const rect = fit.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(Math.max(1, rect.width), Math.max(1, rect.height), false);
}

// Leaving the stacked column: the desktop spots were last written while the
// column was on. Put them back, then settle.
stackedQuery.addEventListener("change", () => {
  if (!stackedQuery.matches) {
    // The shelf size comes first: the devices keep clear of it. Then park every
    // device far off the wall so none shoves another while they go back.
    rackScale();
    for (const record of homes) {
      record.el.style.left = "-10000px";
      record.el.style.top = "-10000px";
    }
    for (const record of homes) {
      if (record.restore) record.restore();
    }
  }
  resize();
});
coarseQuery.addEventListener("change", () => rackScale());

function mediaTime() {
  if (library === "youtube" && ytPlayer && typeof ytPlayer.getCurrentTime === "function") {
    try { return ytPlayer.getCurrentTime() || 0; } catch (e) { return 0; }
  }
  return 0;
}

function mediaDuration() {
  if (library === "youtube" && ytPlayer && typeof ytPlayer.getDuration === "function") {
    try {
      const duration = ytPlayer.getDuration();
      return Number.isFinite(duration) ? duration : 0;
    } catch (e) { return 0; }
  }
  return 0;
}

const SPOT = "cdplayer-wall-spot";

function readSpot() {
  const empty = { disc: "", index: 0, id: "", songs: [] };
  const row = document.cookie.split("; ").find((part) => part.startsWith(SPOT + "="));
  if (!row) return empty;
  try {
    const data = JSON.parse(decodeURIComponent(row.slice(SPOT.length + 1)));
    const songs = Array.isArray(data.s)
      ? data.s.filter((item) => item && typeof item.id === "string" && item.t > 0)
      : [];
    return {
      disc: typeof data.d === "string" ? data.d : "",
      index: Number.isFinite(data.i) ? data.i : 0,
      id: typeof data.id === "string" ? data.id : "",
      songs,
    };
  } catch (e) {
    return empty;
  }
}

function writeSpot(spot) {
  const payload = {
    d: spot.disc || "",
    i: spot.index || 0,
    id: spot.id || "",
    s: spot.songs.slice(-20),
  };
  let value = encodeURIComponent(JSON.stringify(payload));
  while (value.length > 3500 && payload.s.length) {
    payload.s.shift();
    value = encodeURIComponent(JSON.stringify(payload));
  }
  document.cookie = SPOT + "=" + value + "; Max-Age=31536000; Path=/; SameSite=Lax";
}

function songSeconds(id) {
  if (!id) return 0;
  const found = readSpot().songs.find((item) => item.id === id);
  return found ? found.t : 0;
}

// t of 0 forgets this song. The disc still remembers which song it was.
function storeSpot(seconds) {
  const track = currentTrack();
  if (!track || !track.id || !loadedUrl) return;
  const spot = readSpot();
  const t = Math.round(Math.max(0, seconds) * 10) / 10;
  spot.songs = spot.songs.filter((item) => item.id !== track.id);
  if (t >= 1) spot.songs.push({ id: track.id, t: t });
  spot.disc = loadedUrl;
  spot.index = index;
  spot.id = track.id;
  writeSpot(spot);
}

function placeToSave() {
  const t = mediaTime();
  const duration = mediaDuration();
  if (!(t > 1)) return 0;
  if (duration > 1 && t > duration - 2) return 0;
  return t;
}

function rememberHere() {
  if (holdStill || !currentTrack()) return;
  const t = placeToSave();
  if (t < 1) return;
  storeSpot(t);
}

function openVideo(player, videoId, autoplay, start) {
  const at = start > 1 ? start : 0;
  if (autoplay) {
    if (at) player.loadVideoById({ videoId: videoId, startSeconds: at });
    else player.loadVideoById(videoId);
    return;
  }
  if (at) player.cueVideoById({ videoId: videoId, startSeconds: at });
  else player.cueVideoById(videoId);
}

function seekMedia(seconds) {
  const duration = mediaDuration();
  const next = duration > 0.2 ? Math.min(duration - 0.05, Math.max(0, seconds)) : Math.max(0, seconds);
  if (library === "youtube" && ytPlayer && typeof ytPlayer.seekTo === "function") {
    ytPlayer.seekTo(next, true);
  }
}

function haltYouTube() {
  ytPending = null;
  ytArmEnd = false;
  ytState = -1;
  if (ytPlayer && typeof ytPlayer.stopVideo === "function") {
    try { ytPlayer.stopVideo(); } catch (e) { /* already stopped */ }
  }
}

function loadYouTubeAPI() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === "function") previous();
      resolve();
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(script);
  });
  return ytReady;
}

function allowFullscreen(player) {
  const frame = player && typeof player.getIframe === "function" ? player.getIframe() : null;
  if (!frame) return;
  frame.setAttribute("allowfullscreen", "");
  const allow = frame.getAttribute("allow") || "";
  if (!/\bfullscreen\b/.test(allow)) frame.setAttribute("allow", (allow + " fullscreen").trim());
}

// A track that will not start is skipped. After the last one has been
// tried, the note stays and the disc does not spin forever.
function skipBroken(message) {
  if (holdStill) return;
  ytArmEnd = false;
  if (!tracks.length) {
    playlistFails += 1;
    if (playlistFails > 40 || !ytPlayer || typeof ytPlayer.nextVideo !== "function") {
      setNote(message);
      screenMode = "still";
      wantPlay = false;
      return;
    }
    try { ytPlayer.nextVideo(); } catch (e) { setNote(message); }
    return;
  }
  broken.add(index);
  if (broken.size >= tracks.length) {
    setNote(message);
    screenMode = "still";
    ytArmEnd = false;
    return;
  }
  index = (index + 1) % tracks.length;
  document.documentElement.dataset.index = String(index);
  showTrack();
  playCurrent();
}

// The disc plays through, then starts again at track 1.
function advanceDisc() {
  if (!tracks.length || holdStill) return;
  storeSpot(0);
  broken.clear();
  index = (index + 1) % tracks.length;
  document.documentElement.dataset.index = String(index);
  showTrack();
  playCurrent();
}

function commandPlayer(player, videoId, autoplay) {
  const listId = playlistId;
  const at = index;
  const start = listId && resumeJump ? 0 : resumeAt;
  if (listId) {
    let have = [];
    try { have = player.getPlaylist() || []; } catch (e) { have = []; }
    if (loadedList === listId && have.length && typeof player.playVideoAt === "function") {
      try {
        player.playVideoAt(at);
        if (!autoplay) player.pauseVideo();
        else if (start > 1) player.seekTo(start, true);
      } catch (e) { /* not ready */ }
      return;
    }
    loadedList = listId;
    const spec = { list: listId, listType: "playlist", index: at };
    if (start > 1) spec.startSeconds = Math.floor(start);
    try {
      if (autoplay && typeof player.loadPlaylist === "function") player.loadPlaylist(spec);
      else if (typeof player.cuePlaylist === "function") player.cuePlaylist(spec);
      if (typeof player.setLoop === "function") player.setLoop(true);
    } catch (e) { /* not ready */ }
    return;
  }
  loadedList = "";
  openVideo(player, videoId, autoplay, start);
}

function adoptPlaylist(player) {
  if (!playlistId) return;
  let ids = [];
  try { ids = player.getPlaylist() || []; } catch (e) { ids = []; }
  if (!ids.length) return;
  tracks = ids.map((id) => ({ id: id, title: "" }));
  let at = index;
  try { at = player.getPlaylistIndex(); } catch (e) { at = index; }
  if (Number.isFinite(at) && at >= 0 && at < tracks.length) index = at;
  document.documentElement.dataset.tracks = String(tracks.length);
  document.documentElement.dataset.index = String(index);
  if (!resumeJump) return false;
  const spot = readSpot();
  const found = tracks.findIndex((item) => item.id === spot.id);
  resumeJump = false;
  if (found < 0 || found === index) return false;
  index = found;
  document.documentElement.dataset.index = String(index);
  try { player.playVideoAt(found); } catch (e) { /* not ready */ }
  return true;
}

function ensurePlayer(videoId, autoplay) {
  const listId = playlistId;
  ytPending = { videoId, autoplay, listId };
  return loadYouTubeAPI().then(() => new Promise((resolve) => {
    if (ytPlayer && typeof ytPlayer.loadVideoById === "function") {
      commandPlayer(ytPlayer, videoId, autoplay);
      resolve(ytPlayer);
      return;
    }
    if (ytPlayer) {
      resolve(ytPlayer);
      return;
    }
    const playerVars = {
      autoplay: autoplay ? 1 : 0,
      controls: 1,
      fs: 1,
      rel: 0,
      playsinline: 1,
      modestbranding: 1,
      origin: location.origin,
    };
    const options = {
      width: "320",
      height: "180",
      playerVars,
      events: {
        onReady: (event) => {
          allowFullscreen(event.target);
          applyMix();
          if (listId) {
            loadedList = listId;
            try { event.target.setLoop(true); } catch (e) { /* single video */ }
          }
          const pending = ytPending;
          if (pending && (pending.listId !== listId || pending.videoId !== videoId)) {
            commandPlayer(event.target, pending.videoId, pending.autoplay);
          } else if (autoplay && !listId) {
            event.target.playVideo();
          }
          resolve(event.target);
        },
        onStateChange: (event) => {
          if (library !== "youtube") return;
          const jumped = holdStill ? false : adoptPlaylist(event.target);
          if (holdStill) {
            ytState = event.data === 1 || event.data === 3 ? 2 : event.data;
            screenMode = "still";
            if (event.data === 1 || event.data === 3) {
              try { event.target.pauseVideo(); } catch (e) { /* already stopped */ }
            } else if (event.data === 2 && !ytRewound) {
              ytRewound = true;
              try { event.target.seekTo(0, true); } catch (e) { /* not ready */ }
            }
            return;
          }
          ytState = event.data;
          if (event.data === 1) {
            wantPlay = true;
            broken.clear();
            playlistFails = 0;
            ytArmEnd = true;
            screenMode = "live";
            if (resumeArmed && resumeAt > 1 && !resumeJump && !jumped) {
              resumeArmed = false;
              let now = 0;
              try { now = event.target.getCurrentTime() || 0; } catch (e) { now = 0; }
              if (now + 1.5 < resumeAt) {
                try { event.target.seekTo(resumeAt, true); } catch (e) { /* not ready */ }
              }
            }
            showTrack();
            liftDisc();
          } else if (event.data === 2) {
            // Ignore the pause YouTube reports while a track is still
            // starting. A pause after it has played stops the disc.
            if (screenMode !== "reading") {
              wantPlay = false;
              screenMode = "paused";
            }
          } else if (event.data === 0 && ytArmEnd && !playlistId) {
            ytArmEnd = false;
            advanceDisc();
          }
        },
        onError: (event) => {
          if (!wantPlay || holdStill || library !== "youtube") return;
          const epoch = ytTicket;
          const blocked = event.data === 101 || event.data === 150;
          const message = blocked ? "YouTube will not play this video here." : "That video will not play.";
          // Drop the end flag now so a trailing "ended" event cannot also
          // advance, and a second error for this same attempt is ignored.
          ytArmEnd = false;
          setTimeout(() => {
            if (epoch !== ytTicket || holdStill || !wantPlay || library !== "youtube") return;
            try { adoptPlaylist(event.target); } catch (e) { /* no list yet */ }
            skipBroken(message);
          }, 0);
        },
      },
    };
    if (listId) {
      loadedList = listId;
      playerVars.list = listId;
      playerVars.listType = "playlist";
      playerVars.index = index;
    } else {
      options.videoId = videoId;
      if (resumeAt > 1) playerVars.start = Math.floor(resumeAt);
    }
    ytPlayer = new YT.Player("yt-mount", options);
  }));
}

function playCurrent() {
  const track = currentTrack();
  if (!track && !playlistId) {
    setNote("Paste a link");
    return;
  }
  wantPlay = true;
  holdStill = false;
  ytTicket += 1;
  if (track && track.id) {
    resumeAt = songSeconds(track.id);
    resumeArmed = resumeAt > 1;
  }
  document.documentElement.dataset.resume = resumeArmed ? String(resumeAt) : "";
  library = "youtube";
  screenMode = "reading";
  ensurePlayer(track && track.id ? track.id : "", true).catch(() => setNote("That video will not play."));
}

function cueCurrent() {
  const track = currentTrack();
  if (!track && !playlistId) return;
  resumeAt = 0;
  resumeArmed = false;
  resumeJump = false;
  ensurePlayer(track && track.id ? track.id : "", false).catch(() => {});
}

function pause() {
  const at = placeToSave();
  // A resume that has not landed yet still sits near 0. Don't wipe it.
  if (at >= 1) storeSpot(at);
  else if (!resumeArmed) storeSpot(0);
  wantPlay = false;
  if (library === "youtube" && ytPlayer && typeof ytPlayer.pauseVideo === "function") {
    try { ytPlayer.pauseVideo(); } catch (e) { /* not ready */ }
  }
  screenMode = "paused";
}

function stop() {
  // Keep the time before the rewind. Play reads it back from the cookie.
  const at = placeToSave();
  if (at >= 1) storeSpot(at);
  else if (!resumeArmed) storeSpot(0);
  // Pause before the seek. YouTube starts playing again if seekTo runs
  // while the video is still in the playing state, so the first press
  // looked like it did nothing.
  wantPlay = false;
  holdStill = true;
  ytArmEnd = false;
  ytRewound = false;
  const ticket = ++ytTicket;
  if (library === "youtube" && ytPlayer && typeof ytPlayer.pauseVideo === "function") {
    const player = ytPlayer;
    try { player.pauseVideo(); } catch (e) { /* not ready */ }
    ytState = 2;
    setTimeout(() => {
      if (ticket !== ytTicket || !holdStill || ytRewound) return;
      ytRewound = true;
      try {
        player.pauseVideo();
        player.seekTo(0, true);
        player.pauseVideo();
      } catch (e) { /* not ready */ }
    }, 150);
  }
  screenMode = "still";
}

function chapterAt(now) {
  let at = -1;
  for (let i = 0; i < chapters.length; i += 1) {
    if (chapters[i].t <= now + 0.35) at = i;
  }
  return at;
}

function step(dir) {
  // A playlist disc changes song. A single video stays on that video:
  // stored chapter times when the rack has them, otherwise 10 seconds.
  if (playlistId) {
    if (ytPlayer) {
      try {
        if (dir < 0 && typeof ytPlayer.previousVideo === "function") ytPlayer.previousVideo();
        else if (typeof ytPlayer.nextVideo === "function") ytPlayer.nextVideo();
      } catch (e) { /* the list is not in yet */ }
    }
    return;
  }
  if (chapters.length >= 2) {
    const now = mediaTime();
    const at = chapterAt(now);
    if (dir > 0) {
      if (at + 1 < chapters.length) seekMedia(chapters[at + 1].t);
      return;
    }
    if (at < 0) return;
    if (now - chapters[at].t > 2) seekMedia(chapters[at].t);
    else if (at > 0) seekMedia(chapters[at - 1].t);
    return;
  }
  seekMedia(mediaTime() + dir * 10);
}

function playingNow() {
  return library === "youtube" && (ytState === 1 || ytState === 3);
}

async function loadLink(raw) {
  const text = (raw || "").trim();
  const parsed = parseYoutube(text);
  if (!parsed || !canonicalDiscUrl(text)) {
    setNote("That link has no YouTube video or playlist.");
    return;
  }
  setNote("Opening…");
  if (!holdStill && currentTrack()) {
    const at = placeToSave();
    if (at >= 1) storeSpot(at);
  }
  haltYouTube();
  broken.clear();
  playlistFails = 0;
  library = "youtube";
  playlistId = parsed.playlist || "";
  loadedList = "";
  resumeJump = false;
  resumeAt = 0;
  resumeArmed = false;
  const playUrl = canonicalDiscUrl(text);
  const known = discFor(playUrl);
  chapters = !playlistId && known && Array.isArray(known.chapters) ? known.chapters : [];
  if (!playlistId && parsed.video && chapters.length < 2 && !chapterMisses.has(parsed.video)) {
    const fetched = await fetchChapters(parsed.video);
    if (fetched.length >= 2) {
      chapters = fetched;
      if (known) {
        known.chapters = fetched;
        rememberRack();
      }
    } else {
      chapterMisses.add(parsed.video);
    }
  }
  const knownThumb = known && canonicalThumb(known.thumb);
  if (knownThumb) discCover = knownThumb;
  else if (parsed.video) discCover = "https://i.ytimg.com/vi/" + parsed.video + "/hqdefault.jpg";
  else discCover = "";
  shownArtId = "";
  if (playlistId) {
    tracks = [];
    index = 0;
  } else {
    tracks = [{ id: parsed.video, title: "" }];
    index = 0;
  }
  loadedUrl = playUrl;
  const spot = readSpot();
  if (spot.disc && (spot.disc === playUrl || sameDisc(spot.disc, playUrl))) {
    resumeAt = songSeconds(spot.id);
    resumeArmed = resumeAt > 1;
    if (playlistId) resumeJump = !!spot.id;
    else {
      const found = tracks.findIndex((item) => item.id === spot.id);
      if (found >= 0) index = found;
    }
  }
  document.documentElement.dataset.source = library;
  document.documentElement.dataset.tracks = String(tracks.length);
  document.documentElement.dataset.index = String(index);
  document.documentElement.dataset.chapters = String(chapters.length);
  screenMode = "reading";
  showTrack();
  markRack();
  playCurrent();
}

async function submitLink(raw) {
  const text = (raw || "").trim();
  if (!text || opening) return;
  opening = true;
  try {
    if (!(await rememberDisc(text))) return;
    await loadLink(text);
  } finally {
    opening = false;
  }
}

function bindPress(id, onTap, dir) {
  const el = document.getElementById(id);
  el.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    try { el.setPointerCapture(event.pointerId); } catch (e) { /* synthetic tests have no live pointer */ }
    let held = false;
    const timer = setTimeout(() => {
      held = true;
      seeking = dir || 0;
    }, 340);
    const finish = () => {
      clearTimeout(timer);
      seeking = 0;
      if (!held) onTap();
    };
    el.addEventListener("pointerup", finish, { once: true });
    el.addEventListener("pointercancel", finish, { once: true });
  });
}

function bindSlider(id, bipolar, read, write) {
  const el = document.getElementById(id);
  const slider = bipolar ? ART.tone : ART.volume;
  const applyY = (clientY) => {
    const rect = fit.getBoundingClientRect();
    const y = ((clientY - rect.top) / rect.height) * ART.h;
    const top = Math.min(
      slider.slot.y1 - slider.knob.h,
      Math.max(slider.slot.y0, y - slider.knob.h / 2)
    );
    const fromTop = (top - slider.slot.y0) / (slider.slot.y1 - slider.knob.h - slider.slot.y0);
    const value = bipolar ? 1 - 2 * fromTop : 1 - fromTop;
    write(Math.min(bipolar ? 1 : 1, Math.max(bipolar ? -1 : 0, value)));
    paintPlate();
    applyMix();
  };
  el.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    applyY(event.clientY);
    try { el.setPointerCapture(event.pointerId); } catch (e) { /* pointer already gone */ }
    const move = (e) => applyY(e.clientY);
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  });
  el.addEventListener("keydown", (event) => {
    const delta = bipolar ? 0.08 : 0.05;
    if (event.key === "ArrowUp" || event.key === "ArrowRight") write(read() + delta);
    else if (event.key === "ArrowDown" || event.key === "ArrowLeft") write(read() - delta);
    else return;
    event.preventDefault();
    write(Math.min(bipolar ? 1 : 1, Math.max(bipolar ? -1 : 0, read())));
    paintPlate();
    applyMix();
  });
}

const linkField = document.getElementById("link");
linkField.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    submitLink(linkField.value);
  }
});

document.getElementById("hit-play").addEventListener("click", () => {
  // A disc already loaded just resumes. The bar adds a disc only when its
  // text is a new link, and only while nothing is playing.
  if (tracks.length || playlistId) {
    if (playingNow()) pause();
    else {
      broken.clear();
      playCurrent();
    }
    return;
  }
  const typed = linkField.value.trim();
  if (!typed) {
    setNote("Paste a link");
    return;
  }
  if (discFor(typed)) loadLink(typed);
  else submitLink(typed);
});
document.getElementById("hit-stop").addEventListener("click", stop);
window.addEventListener("pagehide", rememberHere);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") rememberHere();
});
document.getElementById("hit-power").addEventListener("click", () => {
  monitorOn = !monitorOn;
  try {
    localStorage.setItem("cdplayer-wall-monitor-power", monitorOn ? "on" : "off");
  } catch (e) { /* the screen still toggles */ }
  paintScreen();
});
bindPress("hit-prev", () => step(-1), -1);
bindPress("hit-next", () => step(1), 1);

const RACK_KEY = "cdplayer-wall-lite-rack";
const SECTION_KEY = "cdplayer-wall-lite-section";
const LAMP_KEY = "cdplayer-wall-lite-official";
const WALL_KEY = "cdplayer-wall-lite-wall";
const USER_SETTINGS_KEY = "cdplayer-wall-lite-user-settings";
const WALL_OVERRIDE_KEY = "cdplayer-wall-lite-wall-override";
const WALL_LIST = "images/wall/walls.ini";
const WALL_FILE_RE = /^wall_[A-Za-z0-9][A-Za-z0-9._-]*\.(?:jpe?g|png|webp)$/i;
const RACK_FILE = "cdrack/cdrack.ini";
const OFFICIAL_NOTE = "cd not added to official rack.";
const RACK_NAME_MAX = 28;
const DISC_NAME_MAX = 240;
const RACK_FILE_MAX = 200000;
const RACK_SECTION_MAX = 40;
const RACK_DISC_MAX = 120;
const RACK_DISC_TOTAL = 600;
const CHAPTER_MAX = 40;

function extractYoutubeUrl(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  if (text.length <= 2000 && !/[\u0000-\u0020"'\\<>]/.test(text)) return text;
  const found = text.match(/https?:\/\/(?:www\.)?(?:youtu\.be\/|[A-Za-z0-9.-]*youtube(?:-nocookie)?\.com\/)[^\s"'<>]+/i);
  return found ? found[0].replace(/[.,);\]]+$/, "") : "";
}

function parseYoutube(raw) {
  const text = extractYoutubeUrl(raw);
  if (!text || text.length > 2000 || /[\u0000-\u0020"'\\<>]/.test(text)) return null;
  try {
    const url = new URL(text);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return null;
    const host = url.hostname.replace(/^www\./, "");
    const parts = url.pathname.split("/").filter(Boolean);
    let video = "";
    let list = url.searchParams.get("list") || "";
    const youtube = host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com";
    if (host === "youtu.be") video = parts[0] || "";
    else if (youtube) {
      if (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live" || parts[0] === "v") video = parts[1] || "";
      else video = url.searchParams.get("v") || "";
    } else {
      return null;
    }
    video = video.split(/[?&#]/)[0];
    if (!/^[A-Za-z0-9_-]{11}$/.test(video)) video = "";
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(list)) list = "";
    if (!video && !list) return null;
    return { video, playlist: list };
  } catch (e) {
    return null;
  }
}

function youtubeId(raw) {
  const parsed = parseYoutube(raw);
  if (!parsed || parsed.playlist) return "";
  return parsed.video;
}

function markRack() {
  document.querySelectorAll("#rack-groove .slot").forEach((slot) => {
    slot.classList.toggle("in", !!loadedUrl && sameDisc(slot.dataset.url, loadedUrl));
  });
}

const rackEl = document.getElementById("rack");
const rackCard = document.getElementById("rack-card");
const rackLamp = document.getElementById("rack-lamp");
const rackKind = document.getElementById("rack-kind");
const rackLabel = document.getElementById("rack-label");
const rackName = document.getElementById("rack-name");
const rackVol = document.getElementById("rack-vol");
const rackWindow = document.getElementById("rack-window");
const rackGroove = document.getElementById("rack-groove");
const rackOpen = document.getElementById("rack-open");
const rackTitle = document.getElementById("rack-title");
const rackAsk = document.getElementById("rack-ask");
let askSlot = null;
let askRack = false;
let titleSlot = null;
let official = [];
let userRacks = [];
let officialOn = true;
let placeholder = null;
let sharedMode = false;
let sharedSections = [];
let rackSettings = null;
let chaptersEnabled = true;
let configPromise = null;
let sections = [];
let sectionIndex = 0;
let openSlot = null;
let closeTimer = 0;

function rackScale() {
  const root = document.documentElement.style;
  if (stackedQuery.matches) {
    // 40 px on a phone, up to 48 px on a wide iPad portrait. Height stays
    // 3.5 times the spine, as 40 x 140 did. The open case is not used here.
    const spine = Math.min(48, Math.max(40, 0.058 * window.innerWidth));
    const caseH = spine * 3.5;
    root.setProperty("--spine-w", spine.toFixed(2) + "px");
    root.setProperty("--case-h", caseH.toFixed(2) + "px");
    root.setProperty("--disc", caseH.toFixed(2) + "px");
    root.setProperty("--case-w", (caseH * 100 / 140).toFixed(2) + "px");
    return;
  }
  const unit = layoutUnit();
  const disc = unit * ((ART.disc.r * 2) / SHEET);
  const mm = disc / 120;
  root.setProperty("--disc", disc.toFixed(2) + "px");
  root.setProperty("--case-h", (125 * mm).toFixed(2) + "px");
  root.setProperty("--case-w", (142 * mm).toFixed(2) + "px");
  // Touch in the desktop arrangement: keep the shelf height, but make the
  // spines at least 32 px so a finger can hit one. A mouse is unchanged.
  const spine = coarseQuery.matches ? Math.max(32, 10 * mm) : 10 * mm;
  root.setProperty("--spine-w", spine.toFixed(2) + "px");
  placeOpen();
}

function placeOpen() {
  if (!openSlot || rackOpen.hidden) return;
  const rect = openSlot.getBoundingClientRect();
  const caseW = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--case-w"));
  const width = caseW * 2;
  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
  rackOpen.style.left = left + "px";
  rackOpen.style.top = rect.top + "px";
}

function setSlotTitle(slot, title) {
  if (!title || !slot.isConnected) return;
  slot.dataset.title = title;
  slot.setAttribute("aria-label", title);
  if (titleSlot === slot) showTitle(slot);
}

function applyArt(slot, art) {
  if (!art || !slot.isConnected) return;
  const spine = slot.querySelector(".spine");
  if (spine) spine.style.setProperty("--art", art);
  if (openSlot === slot) rackOpen.style.setProperty("--art", art);
}

function plainText(raw, max) {
  let text = String(raw || "")
    .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, " ")
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, "")
    .replace(/[<>]/g, " ")
    .replace(/[ \t\f\v]+/g, " ")
    .trim();
  if (max > 0) text = Array.from(text).slice(0, max).join("").trim();
  return text;
}

function scrubRackName(raw) {
  return String(raw || "")
    .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, "")
    .replace(/[<>\[\]|]/g, "");
}

function cleanRackName(raw) {
  const text = plainText(scrubRackName(raw), 0).replace(/\s+/g, " ").trim();
  return Array.from(text).slice(0, RACK_NAME_MAX).join("").trim();
}

function canonicalDiscUrl(raw) {
  const parsed = parseYoutube(raw);
  if (!parsed) return "";
  if (parsed.video && parsed.playlist) {
    return "https://www.youtube.com/watch?v=" + parsed.video + "&list=" + parsed.playlist;
  }
  if (parsed.playlist) return "https://www.youtube.com/playlist?list=" + parsed.playlist;
  if (parsed.video) return "https://www.youtube.com/watch?v=" + parsed.video;
  return "";
}

function canonicalThumb(raw) {
  const text = String(raw || "").trim();
  if (!text || text.length > 2000 || /[\u0000-\u0020"'\\<>]/.test(text)) return "";
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password) return "";
    const host = url.hostname.replace(/^www\./, "");
    if (host !== "i.ytimg.com" && host !== "img.youtube.com") return "";
    const match = url.pathname.match(/^\/vi\/([A-Za-z0-9_-]{11})(?:\/|$)/);
    if (!match) return "";
    return "https://i.ytimg.com/vi/" + match[1] + "/hqdefault.jpg";
  } catch (e) {
    return "";
  }
}

function cssUrl(url) {
  const href = canonicalThumb(url);
  if (!href) return "";
  return 'url("' + href + '")';
}

function paintSlot(slot, disc) {
  const parsed = parseYoutube(disc.url);
  const thumb = canonicalThumb(disc.thumb) || (parsed && parsed.video ? "https://i.ytimg.com/vi/" + parsed.video + "/hqdefault.jpg" : "");
  const art = cssUrl(thumb);
  if (art) applyArt(slot, art);
  const name = plainText(disc.name, DISC_NAME_MAX);
  if (name) setSlotTitle(slot, name);
}

function tidyPiece(value) {
  let text = String(value).replace(/[♬♪♫]+/g, " ").replace(/\p{Extended_Pictographic}/gu, " ");
  for (let pass = 0; pass < 3; pass += 1) {
    const next = text
      .replace(/\s*[([【]\s*(?:full album|official album video|official video|playlist|long mix)[^)\]】]*[)\]】]\s*/gi, " ")
      .replace(/\s*[([【]\s*(?:19|20)\d{2}[^)\]】]*[)\]】]\s*/g, " ")
      .replace(/\s*[([【]\s*album\s*[)\]】]\s*/gi, " ")
      .replace(/^\s*(?:full album|full vinyl record|full performance|full set|official album video)\s*[-–—:]?\s*/i, "")
      .replace(/\s*[-–—:]?\s*(?:full album|full vinyl record|full performance|full set|official album video|\+?\s*bonus tracks?)\s*$/i, "")
      .replace(/^\(([^)]*)\)$/, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (next === text) break;
    text = next;
  }
  return text;
}

function shelfTitle(raw) {
  const text = String(raw)
    .replace(/\p{Extended_Pictographic}/gu, " ")
    .replace(/\u3000/g, " - ")
    .replace(/[♬♪♫]+/g, " - ")
    .replace(/\s+\|\s+/g, " - ")
    .replace(/\s+/g, " ")
    .trim();
  const bits = text.split(/\s+[-–—]\s+/).map(tidyPiece).filter(Boolean);
  if (bits.length >= 2 && bits[0].length <= 40) {
    return { who: bits[0], name: bits.slice(1).join(" ") };
  }
  const wrapped = text.match(/^(.+?)\s*\((.+?)\s+album\b[^)]*\)$/i);
  if (wrapped && !/^full\b/i.test(wrapped[2].trim())) {
    const who = tidyPiece(wrapped[2]);
    const name = tidyPiece(wrapped[1]);
    if (who && name) return { who, name };
  }
  const one = tidyPiece(text);
  return { who: "", name: one || text };
}

function showTitle(slot) {
  if (!rackAsk.hidden) return;
  titleSlot = slot;
  const title = slot.dataset.title || "";
  if (!title) {
    rackTitle.hidden = true;
    return;
  }
  const parts = shelfTitle(title);
  rackTitle.querySelector("#rack-title-who").textContent = parts.who;
  rackTitle.querySelector("#rack-title-name").textContent = parts.name;
  rackTitle.hidden = false;
  const rect = slot.getBoundingClientRect();
  const width = rackTitle.offsetWidth;
  const spine = rect.left + rect.width / 2;
  const left = Math.max(width / 2 + 8, Math.min(spine, window.innerWidth - width / 2 - 8));
  rackTitle.style.left = left + "px";
  rackTitle.style.top = (rect.top - 2) + "px";
  rackTitle.style.setProperty("--tick", (spine - left) + "px");
}

function hideTitle() {
  titleSlot = null;
  rackTitle.hidden = true;
}

function closeCase() {
  if (rackOpen.hidden) return;
  closeTimer += 1;
  const token = closeTimer;
  rackOpen.classList.add("shut");
  if (openSlot) openSlot.classList.remove("on");
  openSlot = null;
  setTimeout(() => {
    if (token !== closeTimer) return;
    rackOpen.hidden = true;
  }, 280);
}

function openCase(slot) {
  closeTimer += 1;
  const art = slot.querySelector(".spine").style.getPropertyValue("--art") || "none";
  rackOpen.style.setProperty("--art", art);
  rackOpen.dataset.url = slot.dataset.url;
  if (openSlot) openSlot.classList.remove("on");
  openSlot = slot;
  slot.classList.add("on");
  syncTray();
  rackOpen.hidden = false;
  placeOpen();
  rackOpen.classList.add("shut");
  void rackOpen.offsetWidth;
  rackOpen.classList.remove("shut");
}

let liftedUrl = "";

function sameDisc(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const left = parseYoutube(a);
  const right = parseYoutube(b);
  if (!left || !right) return false;
  if (left.playlist && right.playlist) return left.playlist === right.playlist;
  if (left.playlist || right.playlist) return false;
  return !!left.video && left.video === right.video;
}

function syncTray() {
  const out = !!(openSlot && liftedUrl && loadedUrl && sameDisc(openSlot.dataset.url, liftedUrl) && sameDisc(loadedUrl, liftedUrl));
  rackOpen.classList.toggle("taken", out);
  const disc = rackOpen.querySelector(".disc");
  if (disc) disc.setAttribute("aria-hidden", out ? "true" : "false");
}

function liftDisc() {
  if (!playingNow() || !loadedUrl) return;
  liftedUrl = loadedUrl;
  syncTray();
}

function chooseDisc(url) {
  if (opening) return;
  if (sameDisc(url, loadedUrl) && (tracks.length || playlistId)) {
    if (!playingNow()) {
      broken.clear();
      playCurrent();
    }
    liftDisc();
    return;
  }
  loadLink(url);
}

function showSection() {
  if (!sections.length) return;
  if (sectionIndex >= sections.length) sectionIndex = 0;
  const section = sections[sectionIndex];
  const name = cleanRackName(section.name) || "Rack";
  section.name = name;
  const kind = sharedMode ? "SHARED" : (section.user ? "USER" : "OFFICIAL");
  rackName.textContent = name;
  rackVol.textContent = "";
  rackKind.textContent = kind;
  rackCard.classList.toggle("user", !!section.user);
  rackCard.title = name + ", " + kind.toLowerCase();
  rackCard.setAttribute("aria-label", name + ", " + kind.toLowerCase());
  rackLamp.setAttribute("aria-pressed", officialOn ? "true" : "false");
  rackLamp.setAttribute("aria-label", officialOn ? "Hide official racks" : "Show official racks");
  rackLabel.hidden = !section.user;
  if (document.activeElement !== rackLabel) rackLabel.value = name;
  if (!sharedMode) {
    try { localStorage.setItem(SECTION_KEY, (section.user ? "user\n" : "official\n") + name); } catch (e) { /* the shelf still changes */ }
  }
  closeCase();
  hideTitle();
  closeAsk();
  rackGroove.replaceChildren();
  section.discs.forEach((disc, i) => {
    const slot = document.createElement("button");
    slot.type = "button";
    slot.className = "slot";
    slot.dataset.url = canonicalDiscUrl(disc.url);
    slot.dataset.id = youtubeId(disc.url);
    slot.setAttribute("aria-label", plainText(disc.name, DISC_NAME_MAX) || ("Open case " + (i + 1)));
    const spine = document.createElement("span");
    spine.className = "spine";
    slot.appendChild(spine);
    if (section.user) {
      const take = document.createElement("span");
      take.className = "take";
      take.textContent = "×";
      take.setAttribute("role", "button");
      take.setAttribute("aria-label", "Remove this disc");
      slot.appendChild(take);
      slot.addEventListener("pointermove", (event) => {
        const rect = slot.getBoundingClientRect();
        slot.classList.toggle("arm", rect.bottom - event.clientY <= 36);
      });
      slot.addEventListener("pointerleave", () => slot.classList.remove("arm"));
    }
    rackGroove.appendChild(slot);
    paintSlot(slot, disc);
  });
  markRack();
}

const rackTools = document.getElementById("rack-tools");
let rackToolsTimer = 0;
let rackHoldTimer = 0;
let suppressCardClick = false;

function showRackTools() {
  if (sharedMode) return;
  clearTimeout(rackToolsTimer);
  rackTools.inert = false;
  rackTools.classList.add("open");
  rackEl.classList.add("arm");
}

function scheduleHideRackTools() {
  clearTimeout(rackToolsTimer);
  rackToolsTimer = setTimeout(() => {
    const active = document.activeElement;
    if (rackTools.contains(active) || active === rackCard) return;
    rackTools.classList.remove("open");
    rackTools.inert = true;
    rackEl.classList.remove("arm");
  }, 1000);
}

rackCard.addEventListener("pointerenter", showRackTools);
rackTools.addEventListener("pointerenter", showRackTools);
rackCard.addEventListener("pointerleave", () => {
  clearTimeout(rackHoldTimer);
  scheduleHideRackTools();
});
rackTools.addEventListener("pointerleave", scheduleHideRackTools);
rackCard.addEventListener("focus", showRackTools);
rackTools.addEventListener("focusin", showRackTools);
rackCard.addEventListener("blur", scheduleHideRackTools);
rackTools.addEventListener("focusout", scheduleHideRackTools);
rackCard.addEventListener("contextmenu", (event) => event.preventDefault());
rackCard.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  clearTimeout(rackHoldTimer);
  rackHoldTimer = setTimeout(() => {
    rackHoldTimer = 0;
    suppressCardClick = true;
    showRackTools();
  }, 500);
});
rackCard.addEventListener("pointerup", () => clearTimeout(rackHoldTimer));
rackCard.addEventListener("pointercancel", () => clearTimeout(rackHoldTimer));
rackCard.addEventListener("click", (event) => {
  if (event.target.closest && event.target.closest("#rack-remove")) {
    askRemoveRack();
    return;
  }
  if (suppressCardClick) {
    suppressCardClick = false;
    return;
  }
  if (!sections.length) return;
  sectionIndex = (sectionIndex + 1) % sections.length;
  showSection();
});
rackLamp.addEventListener("click", () => {
  if (sharedMode) return;
  const current = sections[sectionIndex];
  officialOn = !officialOn;
  try { localStorage.setItem(LAMP_KEY, officialOn ? "on" : "off"); } catch (e) { /* the lamp still moves */ }
  rebuildSections();
  const found = current ? sections.indexOf(current) : -1;
  sectionIndex = found >= 0 ? found : 0;
  showSection();
});
rackGroove.addEventListener("pointerover", (event) => {
  const slot = event.target.closest && event.target.closest(".slot");
  if (!slot || slot === titleSlot) return;
  showTitle(slot);
});
rackGroove.addEventListener("pointerleave", (event) => {
  const next = event.relatedTarget && event.relatedTarget.closest && event.relatedTarget.closest("#rack-open");
  if (next) return;
  hideTitle();
});
rackOpen.addEventListener("pointerover", () => {
  if (openSlot) showTitle(openSlot);
});
rackGroove.addEventListener("click", (event) => {
  const take = event.target.closest && event.target.closest(".take");
  if (take) {
    const slot = take.closest(".slot");
    if (slot) askRemove(slot);
    return;
  }
  const slot = event.target.closest && event.target.closest(".slot");
  if (!slot) return;
  if (stackedQuery.matches) {
    // Phone: a tap plays the disc and brings the player back into view.
    hideTitle();
    chooseDisc(slot.dataset.url);
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  if (slot === openSlot) closeCase();
  else openCase(slot);
});
rackOpen.addEventListener("click", (event) => {
  if (event.target.closest(".disc")) {
    chooseDisc(rackOpen.dataset.url);
    return;
  }
  closeCase();
});
rackWindow.addEventListener("wheel", (event) => {
  if (rackWindow.scrollWidth <= rackWindow.clientWidth) return;
  event.preventDefault();
  rackWindow.scrollLeft += event.deltaY + event.deltaX;
}, { passive: false });
rackWindow.addEventListener("scroll", () => {
  closeCase();
  hideTitle();
  closeAsk();
});
window.addEventListener("scroll", () => {
  if (stackedQuery.matches) hideTitle();
}, { passive: true });

// Phone link bar: an icon that opens and folds the bar.
(function bindDockToggle() {
  const dockEl = document.getElementById("dock");
  const toggle = document.getElementById("dock-toggle");
  const addBtn = document.getElementById("link-add");
  const field = document.getElementById("link");
  if (!dockEl || !toggle || !field) return;
  const setOpen = (open) => {
    dockEl.classList.toggle("open", open);
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
  };
  const submitAndFold = () => {
    submitLink(field.value);
    if (stackedQuery.matches) {
      setOpen(false);
      field.blur();
    }
  };
  toggle.addEventListener("click", () => setOpen(!dockEl.classList.contains("open")));
  if (addBtn) addBtn.addEventListener("click", submitAndFold);
  // Close on click, not pointerdown: the iOS Paste menu sits outside the
  // bar, and folding on pointerdown hid the field before the URL landed.
  // Stay open while the field is focused so a paste can finish.
  document.addEventListener("click", (event) => {
    if (!stackedQuery.matches || !dockEl.classList.contains("open")) return;
    if (dockEl.contains(event.target)) return;
    if (document.activeElement === field) return;
    setOpen(false);
  });
  field.addEventListener("paste", (event) => {
    const clip = event.clipboardData && event.clipboardData.getData("text");
    const url = canonicalDiscUrl(clip || "");
    if (!url) return;
    event.preventDefault();
    field.value = url;
  });
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && stackedQuery.matches) {
      setOpen(false);
      event.target.blur();
    }
  });
  stackedQuery.addEventListener("change", () => setOpen(false));
})();

// Show / hide menu, desktop layout only. The button sits beside upload.
(function bindWallMenu() {
  const toggle = document.getElementById("menu-toggle");
  const panel = document.getElementById("menu-panel");
  const list = document.getElementById("menu-list");
  const showAll = document.getElementById("menu-all");
  if (!toggle || !panel || !list || !showAll) return;
  const rows = [];

  const save = () => {
    const out = {};
    for (const device of MENU_DEVICES) out[device.id] = hiddenDevices[device.id] !== true;
    try { localStorage.setItem(VISIBLE_KEY, JSON.stringify(out)); } catch (e) { /* private mode */ }
  };
  const sync = () => {
    for (const row of rows) row.input.checked = hiddenDevices[row.device.id] !== true;
  };
  // After a device comes back, anything that now overlaps it steps aside.
  const settle = (devices) => {
    for (const record of homes) {
      if (!record.settle || isHiddenOnWall(record.el)) continue;
      if (devices.some((device) => device.element === record.el)) record.settle();
    }
  };

  for (const device of MENU_DEVICES) {
    const label = document.createElement("label");
    label.className = "menu-row";
    const name = document.createElement("span");
    name.textContent = device.label;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("role", "switch");
    input.addEventListener("change", () => {
      if (input.checked) delete hiddenDevices[device.id];
      else hiddenDevices[device.id] = true;
      applyHidden();
      if (!input.checked && device.id === "rack") {
        closeCase();
        closeAsk();
        hideTitle();
      }
      // The rack is not dragged, so a device may sit where it will come back.
      if (input.checked) {
        settle(device.id === "rack" ? MENU_DEVICES : [device]);
        settleLayout();
      }
      save();
    });
    label.append(name, input);
    list.append(label);
    rows.push({ device, input });
  }

  showAll.addEventListener("click", () => {
    for (const device of MENU_DEVICES) delete hiddenDevices[device.id];
    applyHidden();
    settle(MENU_DEVICES);
    settleLayout();
    sync();
    save();
  });


  // Wall: a link to a public https image. It is checked before it is used.
  const wallButton = document.getElementById("menu-wall");
  const wallPane = document.getElementById("menu-wall-pane");
  const wallInput = document.getElementById("menu-wall-url");
  const wallStatus = document.getElementById("menu-wall-status");
  const wallReset = document.getElementById("menu-wall-reset");
  let wallCheck = 0;

  const say = (text) => { if (wallStatus) wallStatus.textContent = text; };
  function setWallPane(open, focusInput) {
    if (!wallButton || !wallPane) return;
    wallPane.hidden = !open;
    wallButton.setAttribute("aria-expanded", open ? "true" : "false");
    if (!open) {
      wallCheck += 1;
      say("");
      return;
    }
    const saved = sharedMode ? null : readUserSettings();
    if (wallInput && !wallInput.value) wallInput.value = saved && saved.wall ? saved.wall : "";
    if (focusInput && wallInput) wallInput.focus();
  }
  async function submitWall() {
    const share = shareableUrl(wallInput.value);
    if (!share || !share.startsWith("https://")) {
      wallCheck += 1;
      say("Use an https link to an image.");
      return;
    }
    const mine = ++wallCheck;
    say("Checking...");
    const changed = await loadSettingsWall(share);
    if (mine !== wallCheck) return;
    if (!changed) {
      say("Couldn't load that image.");
      return;
    }
    wallInput.value = share;
    if (sharedMode) {
      // Someone else's rack: try the wall for this visit only.
      say("Applied for this visit.");
      return;
    }
    const current = readUserSettings();
    const title = current ? current.title : (rackSettings ? rackSettings.title : "");
    const saved = writeUserSettings({ title, wall: share });
    setWallOverride(false);
    rackSettings = { title, wall: share };
    say(saved ? "Applied." : "Applied, but this browser could not save it.");
  }
  function resetWall() {
    wallCheck += 1;
    if (sharedMode) {
      clearSettingsWall();
      say("Default wall.");
      return;
    }
    const current = readUserSettings();
    if (!settingsWallOn && !(current && current.wall)) {
      say("Already the default wall.");
      return;
    }
    const title = current ? current.title : (rackSettings ? rackSettings.title : "");
    writeUserSettings(title ? { title, wall: "" } : null);
    setWallOverride(false);
    rackSettings = title ? { title, wall: "" } : null;
    clearSettingsWall();
    if (wallInput) wallInput.value = "";
    say("Default wall.");
  }
  if (wallButton && wallPane && wallInput && wallReset) {
    wallButton.addEventListener("click", () => setWallPane(wallPane.hidden, true));
    wallInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      submitWall();
    });
    wallReset.addEventListener("click", resetWall);
  }

  const place = () => {
    const rect = toggle.getBoundingClientRect();
    panel.style.right = Math.max(8, window.innerWidth - rect.right) + "px";
    panel.style.bottom = Math.max(8, window.innerHeight - rect.top + 8) + "px";
  };
  const setOpen = (open, focusButton) => {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (!open) setWallPane(false);
    if (open) {
      sync();
      place();
    } else if (focusButton) {
      toggle.focus();
    }
  };

  toggle.addEventListener("click", (event) => {
    const open = panel.hidden;
    setOpen(open);
    // A key press opens it, so move into the panel. A mouse click does not.
    if (open && event.detail === 0 && rows.length) rows[0].input.focus();
  });
  // Capture phase, so a device that stops the event cannot keep the menu open.
  document.addEventListener("pointerdown", (event) => {
    if (panel.hidden) return;
    if (panel.contains(event.target) || toggle.contains(event.target)) return;
    setOpen(false);
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) setOpen(false, true);
  });
  // A click inside the YouTube frame never reaches this page, but the page
  // loses focus, so the menu closes then.
  window.addEventListener("blur", () => setOpen(false));
  window.addEventListener("resize", () => { if (!panel.hidden) place(); });
  stackedQuery.addEventListener("change", () => setOpen(false));
})();

function parseChapters(field) {
  const text = String(field || "").trim();
  if (!text.startsWith("ch=") || text.length > 4000) return [];
  const bits = text.slice(3).split(",").map((bit) => bit.trim()).filter((bit) => bit !== "");
  if (bits.length < 2 || bits.length > CHAPTER_MAX) return [];
  const out = [];
  let last = -1;
  for (const bit of bits) {
    const match = bit.match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?$/);
    if (!match) return [];
    const head = Number(match[1]);
    const mid = Number(match[2]);
    const tail = match[3] == null ? null : Number(match[3]);
    let seconds = 0;
    if (tail == null) {
      if (mid >= 60) return [];
      seconds = head * 60 + mid;
    } else {
      if (mid >= 60 || tail >= 60) return [];
      seconds = head * 3600 + mid * 60 + tail;
    }
    if (seconds > 48 * 3600 || seconds <= last) return [];
    out.push({ t: seconds, title: "" });
    last = seconds;
  }
  return out;
}

function formatStamp(total) {
  const seconds = Math.max(0, Math.floor(total));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const pad = (value) => (value < 10 ? "0" : "") + value;
  if (hours > 0) return hours + ":" + pad(minutes) + ":" + pad(secs);
  return minutes + ":" + pad(secs);
}

function formatChapters(list) {
  if (!Array.isArray(list) || list.length < 2) return "";
  const stamps = [];
  let last = -1;
  for (const item of list) {
    if (!item || !Number.isFinite(item.t)) return "";
    const seconds = Math.floor(item.t);
    if (seconds <= last || seconds > 48 * 3600) return "";
    stamps.push(formatStamp(seconds));
    last = seconds;
    if (stamps.length >= CHAPTER_MAX) break;
  }
  if (stamps.length < 2) return "";
  const field = "ch=" + stamps.join(",");
  return parseChapters(field).length === stamps.length ? field : "";
}

const DRIVE_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const TITLE_MAX = 80;
const DEFAULT_TITLE = "CD SESSIONS";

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
    try { decoded = decodeURIComponent(part); } catch (e) { return ""; }
    if (!decoded || decoded === "." || decoded === "..") return "";
    if (/[\u0000-\u001F\u007F\\"'<>]/.test(decoded) || decoded.includes("/")) return "";
    out.push(encodeURIComponent(decoded));
  }
  return "/" + out.join("/");
}

function safeQuery(search) {
  if (!search) return "";
  let params;
  try { params = new URLSearchParams(search); } catch (e) { return null; }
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

function shareableUrl(raw) {
  const text = String(raw || "").trim();
  if (!text || text.length > 4000) return "";
  if (/[\u0000-\u001F\u007F\s"'<>\\]/.test(text) || text.includes("%00")) return "";
  try {
    const url = new URL(text);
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
  } catch (e) {
    return "";
  }
}

function driveFileId(url) {
  const parts = url.pathname.split("/").filter(Boolean);
  const at = parts.indexOf("d");
  if (at > 0 && parts[at - 1] === "file" && DRIVE_ID_RE.test(parts[at + 1] || "")) return parts[at + 1];
  const id = url.searchParams.get("id") || "";
  return DRIVE_ID_RE.test(id) ? id : "";
}

function parseRackDocument(text) {
  const source = String(text || "").replace(/^\uFEFF/, "").slice(0, RACK_FILE_MAX);
  const list = [];
  const settings = {};
  let section = null;
  let inSettings = false;
  let total = 0;
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const header = line.match(/^\[(.+)\]$/);
    if (header) {
      const rawName = header[1].trim();
      if (rawName.startsWith("@")) {
        inSettings = rawName.toLowerCase() === "@settings";
        section = null;
        continue;
      }
      inSettings = false;
      const name = cleanRackName(rawName);
      if (!name) {
        section = null;
        continue;
      }
      const existing = list.find((item) => item.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        section = existing;
        continue;
      }
      if (list.length >= RACK_SECTION_MAX) {
        section = null;
        continue;
      }
      section = { name: name, discs: [] };
      list.push(section);
      continue;
    }
    if (inSettings || !section) {
      const eq = line.indexOf("=");
      if (eq > 0) {
        const key = line.slice(0, eq).trim().toLowerCase();
        const value = line.slice(eq + 1).trim();
        if (key === "title" || key === "wall") settings[key] = value;
      }
      continue;
    }
    if (section.discs.length >= RACK_DISC_MAX || total >= RACK_DISC_TOTAL) continue;
    // Chapters are only a last field that starts with ch=. Anything else
    // stays in the name, so a title full of clock times is not a chapter list.
    const parts = line.split("|").map((part) => part.trim()).filter((part) => part !== "");
    if (!parts.length) continue;
    const url = canonicalDiscUrl(parts[0]);
    if (!url) continue;
    let chapterList = [];
    if (parts.length > 1 && parts[parts.length - 1].startsWith("ch=")) {
      const parsedChapters = parseChapters(parts[parts.length - 1]);
      if (parsedChapters.length >= 2) {
        chapterList = parsedChapters;
        parts.pop();
      }
    }
    let thumb = "";
    const nameParts = parts.slice(1);
    if (nameParts.length && /^https?:\/\//i.test(nameParts[nameParts.length - 1])) {
      thumb = canonicalThumb(nameParts.pop());
    }
    const parsed = parseYoutube(url);
    if (!thumb && parsed && parsed.video) thumb = "https://i.ytimg.com/vi/" + parsed.video + "/hqdefault.jpg";
    section.discs.push({
      url: url,
      name: plainText(nameParts.join(" | "), DISC_NAME_MAX),
      thumb: thumb,
      chapters: chapterList,
    });
    total += 1;
  }
  return { sections: list, settings };
}

function parseRack(text) {
  return parseRackDocument(text).sections;
}

function serializeRack(list, settings) {
  const lines = [
    "# url | name | thumbnail url | chapters",
    "# The name may itself contain \" | \". The thumbnail is the last field that starts with http.",
    "# Chapters are optional and come last: ch=0:00,9:34,11:52",
    "",
  ];
  const title = settings ? plainText(settings.title || "", TITLE_MAX) : "";
  const wall = settings ? shareableUrl(settings.wall || "") : "";
  if (title || wall) {
    lines.push("[@settings]");
    if (title) lines.push("title = " + title);
    if (wall) lines.push("wall = " + wall);
    lines.push("");
  } else {
    // Keep the same commented example the shipped cdrack.ini has.
    lines.splice(3, 0,
      "#",
      "# Uncomment these three lines to set the page title and the wall.",
      "# wall is any public https image. A Drive link may include ?usp=drive_link.",
      "# [@settings]",
      "# title = Summer's picks",
      "# wall = https://drive.google.com/file/d/FILE_ID/view",
    );
  }
  for (const section of list) {
    const name = cleanRackName(section.name);
    if (!name) continue;
    lines.push("[" + name + "]");
    for (const disc of section.discs) {
      const url = canonicalDiscUrl(disc.url);
      if (!url) continue;
      const fields = [url, plainText(disc.name, DISC_NAME_MAX), canonicalThumb(disc.thumb)];
      const chapterField = formatChapters(disc.chapters);
      if (chapterField) fields.push(chapterField);
      lines.push(fields.join(" | "));
    }
    lines.push("");
  }
  return lines.join("\n");
}

function discFor(url) {
  for (const section of sections) {
    const found = section.discs.find((disc) => sameDisc(disc.url, url));
    if (found) return found;
  }
  return null;
}

function userDiscCount() {
  return userRacks.reduce((sum, section) => sum + section.discs.length, 0);
}

function rebuildSections() {
  if (sharedMode) {
    sections = sharedSections.slice();
    return;
  }
  const next = [];
  if (officialOn) {
    for (const section of official) next.push(section);
  }
  if (userRacks.length) {
    for (const section of userRacks) next.push(section);
  }
  if (!next.length) {
    if (!placeholder) placeholder = { name: "New", discs: [], user: true, fresh: true };
    next.push(placeholder);
  }
  sections = next;
}

function savedSection() {
  let saved = "";
  try { saved = localStorage.getItem(SECTION_KEY) || ""; } catch (e) { saved = ""; }
  const breakAt = saved.indexOf("\n");
  if (breakAt === -1) return { user: true, name: cleanRackName(saved) };
  return {
    user: saved.slice(0, breakAt) !== "official",
    name: cleanRackName(saved.slice(breakAt + 1)),
  };
}

function adoptUser(section) {
  if (!section || !section.fresh) return;
  section.fresh = false;
  if (!userRacks.includes(section)) userRacks.push(section);
  if (placeholder === section) placeholder = null;
}

function rememberRack() {
  if (sharedMode) return true;
  try {
    localStorage.setItem(RACK_KEY, serializeRack(userRacks));
    return true;
  } catch (e) {
    setNote("This browser could not keep the rack.");
    return false;
  }
}

function renameRack(raw) {
  const section = sections[sectionIndex];
  if (!section || !section.user) {
    if (section) rackLabel.value = section.name;
    return;
  }
  const name = cleanRackName(raw);
  if (!name || name.toLowerCase() === section.name.toLowerCase()) {
    rackLabel.value = section.name;
    return;
  }
  const other = userRacks.find((item) => item !== section && item.name.toLowerCase() === name.toLowerCase());
  if (other) {
    rackLabel.value = section.name;
    sectionIndex = Math.max(0, sections.indexOf(other));
    showSection();
    return;
  }
  const previous = section.name;
  const wasFresh = !!section.fresh;
  section.name = name;
  adoptUser(section);
  if (!rememberRack()) {
    section.name = previous;
    if (wasFresh) {
      section.fresh = true;
      userRacks = userRacks.filter((item) => item !== section);
      placeholder = section;
    }
    rackLabel.value = previous;
    return;
  }
  showSection();
}

function addRack() {
  if (sharedMode) return;
  const existing = userRacks.find((section) => section.name.toLowerCase() === "new")
    || (placeholder && placeholder.name.toLowerCase() === "new" ? placeholder : null);
  if (existing) {
    sectionIndex = Math.max(0, sections.indexOf(existing));
    showSection();
    showRackTools();
    rackLabel.hidden = false;
    rackLabel.focus();
    rackLabel.select();
    return;
  }
  if (userRacks.length >= RACK_SECTION_MAX) {
    setNote("This shelf is full.");
    return;
  }
  const section = { name: "New", discs: [], user: true };
  userRacks.push(section);
  if (!rememberRack()) {
    userRacks.pop();
    return;
  }
  rebuildSections();
  sectionIndex = Math.max(0, sections.indexOf(section));
  showSection();
  showRackTools();
  rackLabel.focus();
  rackLabel.select();
}

function playerConfig() {
  if (!configPromise) {
    configPromise = (async () => {
      try {
        const response = await fetch("/api/config", {
          cache: "no-store",
          credentials: "omit",
          signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) return { ok: false };
        const data = await response.json();
        if (!data || typeof data.remoteRack !== "boolean" || typeof data.chapters !== "boolean") return { ok: false };
        chaptersEnabled = data.chapters;
        return { ok: true, remoteRack: data.remoteRack, chapters: data.chapters };
      } catch (e) {
        return { ok: false };
      }
    })();
  }
  return configPromise;
}

async function fetchChapters(videoId) {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId || "")) return [];
  await playerConfig();
  if (!chaptersEnabled) return [];
  try {
    const response = await fetch("/api/chapters?ids=" + encodeURIComponent(videoId), {
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return [];
    const data = await response.json();
    const times = data && Array.isArray(data[videoId]) ? data[videoId] : null;
    if (!times) return [];
    return parseChapters(formatChapters(times.map((seconds) => ({ t: Number(seconds), title: "" }))));
  } catch (e) {
    return [];
  }
}

async function lookupDisc(url) {
  const canonical = canonicalDiscUrl(url);
  const parsed = parseYoutube(canonical);
  const fallback = parsed && parsed.video ? "https://i.ytimg.com/vi/" + parsed.video + "/hqdefault.jpg" : "";
  if (!canonical) return { name: "", thumb: fallback };
  try {
    const response = await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(canonical));
    if (!response.ok) return { name: "", thumb: fallback };
    const data = await response.json();
    let thumb = fallback;
    if (data && typeof data.thumbnail_url === "string") {
      const fromThumb = data.thumbnail_url.match(/\/vi\/([A-Za-z0-9_-]{11})\//);
      if (fromThumb) thumb = "https://i.ytimg.com/vi/" + fromThumb[1] + "/hqdefault.jpg";
    }
    const name = data && typeof data.title === "string" ? plainText(data.title, DISC_NAME_MAX) : "";
    return { name: name, thumb: canonicalThumb(thumb) || fallback };
  } catch (e) {
    return { name: "", thumb: fallback };
  }
}

async function rememberDisc(raw) {
  const url = canonicalDiscUrl(raw);
  if (!url) {
    setNote("That link has no YouTube video or playlist.");
    return false;
  }
  const section = sections[sectionIndex];
  if (!section) return false;
  if (!section.user) {
    lockNote(sharedMode ? "cd not added to this rack." : OFFICIAL_NOTE);
    return true;
  }
  if (section.discs.some((disc) => sameDisc(disc.url, url))) return true;
  if (section.discs.length >= RACK_DISC_MAX || userDiscCount() >= RACK_DISC_TOTAL) {
    setNote("This rack is full.");
    return false;
  }
  const info = await lookupDisc(url);
  const parsed = parseYoutube(url);
  let chapterList = [];
  if (parsed && parsed.video && !parsed.playlist) {
    chapterList = await fetchChapters(parsed.video);
    if (chapterList.length < 2) chapterMisses.add(parsed.video);
  }
  const wasFresh = !!section.fresh;
  adoptUser(section);
  section.discs.push({
    url: url,
    name: info.name || url,
    thumb: canonicalThumb(info.thumb) || "",
    chapters: chapterList,
  });
  if (!rememberRack()) {
    section.discs.pop();
    if (wasFresh) {
      section.fresh = true;
      userRacks = userRacks.filter((item) => item !== section);
      placeholder = section;
    }
    return true;
  }
  showSection();
  return true;
}

function legacyTimes(field) {
  const raw = String(field || "").trim();
  if (!raw || raw.startsWith("ch=") || raw.length > 4000) return null;
  const bits = raw.split(";").map((bit) => bit.trim()).filter((bit) => bit !== "");
  if (bits.length < 2 || bits.length > CHAPTER_MAX) return null;
  const times = [];
  let last = -1;
  for (const bit of bits) {
    const match = bit.match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?(?:\s+(.+))?$/);
    if (!match) return null;
    const head = Number(match[1]);
    const mid = Number(match[2]);
    const tail = match[3] == null ? null : Number(match[3]);
    let seconds = 0;
    if (tail == null) {
      if (mid >= 60) return null;
      seconds = head * 60 + mid;
    } else {
      if (mid >= 60 || tail >= 60) return null;
      seconds = head * 3600 + mid * 60 + tail;
    }
    if (seconds > 48 * 3600 || seconds <= last) return null;
    times.push(seconds);
    last = seconds;
  }
  return times;
}

function migrateLegacyChapters(text) {
  const source = String(text || "");
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const ends = source.endsWith("\n");
  const lines = source.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || /^\[[^\]]+\]$/.test(trimmed)) return line;
    const parts = line.split("|");
    while (parts.length && !parts[parts.length - 1].trim()) parts.pop();
    if (!parts.length || parts[parts.length - 1].trim().startsWith("ch=")) return line;
    const times = legacyTimes(parts[parts.length - 1]);
    if (!times) return line;
    parts.pop();
    while (parts.length && !parts[parts.length - 1].trim()) parts.pop();
    const field = formatChapters(times.map((t) => ({ t: t })));
    const base = parts.join("|").replace(/\s+$/, "");
    if (!field) return base;
    return base ? base + " | " + field : field;
  });
  let body = lines.join(newline);
  if (ends && body && !body.endsWith("\n")) body += newline;
  return body;
}

function videoKey(url) {
  const parsed = parseYoutube(url);
  if (!parsed || parsed.playlist || !parsed.video) return "";
  return parsed.video;
}

function applyShippedChapters(local, shipped) {
  const byVideo = new Map();
  for (const section of shipped) {
    for (const disc of section.discs) {
      const key = videoKey(disc.url);
      if (!key || !disc.chapters || disc.chapters.length < 2 || byVideo.has(key)) continue;
      byVideo.set(key, disc.chapters);
    }
  }
  for (const section of local) {
    for (const disc of section.discs) {
      const found = byVideo.get(videoKey(disc.url));
      if (found) disc.chapters = found.map((item) => ({ t: item.t, title: "" }));
    }
  }
}

function downloadRack() {
  const list = sharedMode
    ? sharedSections
    : (userRacks.length ? userRacks : (placeholder ? [placeholder] : []));
  const settings = sharedMode ? rackSettings : (readUserSettings() || null);
  const blob = new Blob([serializeRack(list, settings)], { type: "text/plain;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = sharedMode ? "cdrack.ini" : "cdrack-user.ini";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function uploadRack(file) {
  if (sharedMode || !file) return;
  if (file.size > RACK_FILE_MAX) {
    setNote("That rack file is too large.");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const doc = parseRackDocument(migrateLegacyChapters(String(reader.result || "")));
    const parsed = doc.sections;
    if (!parsed.length) {
      // A file with only settings, such as a wall, keeps the racks as they are.
      const onlyTitle = plainText(doc.settings.title || "", TITLE_MAX);
      const onlyWall = shareableUrl(doc.settings.wall || "");
      if (onlyTitle || onlyWall) {
        writeUserSettings({ title: onlyTitle, wall: onlyWall });
        if (onlyWall) setWallOverride(false);
        applyUserSettings({ title: onlyTitle, wall: onlyWall });
        setNote("Settings loaded.");
        return;
      }
      setNote("That rack file could not be read.");
      return;
    }
    parsed.forEach((section) => { section.user = true; });
    if (official.length) applyShippedChapters(parsed, official);
    const previous = userRacks;
    const current = sections[sectionIndex];
    userRacks = parsed;
    placeholder = null;
    if (!rememberRack()) {
      userRacks = previous;
      return;
    }
    const title = plainText(doc.settings.title || "", TITLE_MAX);
    const wall = shareableUrl(doc.settings.wall || "");
    if (title || wall) {
      writeUserSettings({ title, wall });
      if (wall) setWallOverride(false);
      applyUserSettings({ title, wall });
    } else {
      writeUserSettings(null);
      setWallOverride(false);
      applyUserSettings(null);
    }
    rebuildSections();
    let index = -1;
    if (current && current.user) {
      index = sections.findIndex((section) => section.user && section.name.toLowerCase() === current.name.toLowerCase());
    } else if (current) {
      index = sections.indexOf(current);
    }
    sectionIndex = index >= 0 ? index : 0;
    showSection();
    setNote("Rack loaded.");
  };
  reader.onerror = () => setNote("That rack file could not be read.");
  reader.readAsText(file);
}

function cdrackParam() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("cdrack")) return null;
  return shareableUrl(String(params.get("cdrack") || "").trim());
}

function defaultPlayerHref() {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  return url.pathname || "/";
}

function showSharedMessage(message) {
  const text = document.getElementById("share-status-text");
  text.textContent = message;
  document.getElementById("share-status").hidden = false;
  rackGroove.replaceChildren();
  rackName.textContent = "";
  rackKind.textContent = "";
  rackVol.textContent = "";
  rackCard.classList.remove("user");
  rackCard.title = message;
  rackCard.setAttribute("aria-label", message);
  sections = [];
}

function enterSharedMode() {
  sharedMode = true;
  document.getElementById("rack-upload").hidden = true;
  document.getElementById("rack-share").hidden = false;
  rackLamp.hidden = true;
  document.getElementById("share-home").href = defaultPlayerHref();
}

function htmlPayload(text) {
  const head = String(text || "").replace(/^\uFEFF/, "").trim().slice(0, 64).toLowerCase();
  return head.startsWith("<!doctype") || head.startsWith("<html") || head.startsWith("<head") || head.startsWith("<body");
}

async function readRackBody(response) {
  if (!response || !response.ok) return "";
  if (response.url) {
    try {
      const finalUrl = new URL(response.url, window.location.href);
      const fromWorker = finalUrl.origin === window.location.origin && finalUrl.pathname === "/api/rack";
      if (!fromWorker && !shareableUrl(finalUrl.toString())) return "";
    } catch (e) {
      return "";
    }
  }
  const type = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type === "text/html" || type === "application/xhtml+xml") return "";
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > RACK_FILE_MAX) return "";
  const text = await response.text();
  if (!text || text.length > RACK_FILE_MAX || htmlPayload(text)) return "";
  return text;
}

async function fetchSharedText(raw) {
  const share = shareableUrl(raw);
  if (!share) return { error: "bad" };
  let driveFile = false;
  try {
    const parsed = new URL(share);
    driveFile = parsed.hostname.toLowerCase().replace(/^www\./, "") === "drive.google.com" && Boolean(driveFileId(parsed));
  } catch (e) { driveFile = false; }
  if (!driveFile) {
    try {
      const response = await fetch(share, {
        credentials: "omit",
        redirect: "follow",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(8000),
      });
      const text = await readRackBody(response);
      if (text) return { text };
    } catch (e) { /* a host that blocks the browser is loaded through the Worker */ }
  }
  let response;
  try {
    response = await fetch("/api/rack?url=" + encodeURIComponent(share), {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(12000),
    });
  } catch (e) {
    return { error: "load" };
  }
  if (response.status === 503) {
    let data = null;
    try { data = await response.json(); } catch (e) { data = null; }
    if (data && data.error === "disabled") return { error: "disabled" };
    return { error: "load" };
  }
  const text = await readRackBody(response);
  if (!text) return { error: "load" };
  return { text };
}

function buildShareLink() {
  const share = shareableUrl(cdrackParam() || "");
  if (!share) return "";
  const page = new URL(window.location.href);
  const next = new URL(page.origin + page.pathname);
  next.searchParams.set("cdrack", share);
  return next.toString();
}

async function bootSharedRack(raw) {
  enterSharedMode();
  const config = await playerConfig();
  if (!config.ok) {
    showSharedMessage("This rack couldn't be loaded");
    return;
  }
  if (!config.remoteRack) {
    showSharedMessage("Shared racks are turned off right now");
    return;
  }
  const loaded = await fetchSharedText(raw);
  if (loaded.error === "disabled") {
    showSharedMessage("Shared racks are turned off right now");
    return;
  }
  if (!loaded.text) {
    showSharedMessage("This rack couldn't be loaded");
    return;
  }
  const doc = parseRackDocument(loaded.text);
  const title = plainText(doc.settings.title || "", TITLE_MAX);
  const wall = shareableUrl(doc.settings.wall || "");
  if (!doc.sections.length && !title && !wall) {
    showSharedMessage("This rack couldn't be loaded");
    return;
  }
  sharedSections = doc.sections;
  sharedSections.forEach((section) => { section.user = false; });
  rebuildSections();
  sectionIndex = 0;
  if (sections.length) showSection();
  else {
    rackGroove.replaceChildren();
    rackName.textContent = title || "Rack";
    rackKind.textContent = "SHARED";
    rackCard.title = title || "Shared rack";
    rackCard.setAttribute("aria-label", title || "Shared rack");
  }
  applyRackSettings(doc.settings);
}

async function bootRack() {
  const shared = cdrackParam();
  if (shared != null) {
    await bootSharedRack(shared);
    return;
  }
  let stored = "";
  try { stored = localStorage.getItem(RACK_KEY) || ""; } catch (e) { stored = ""; }
  try { officialOn = localStorage.getItem(LAMP_KEY) !== "off"; } catch (e) { officialOn = true; }
  userRacks = stored.trim() ? parseRack(migrateLegacyChapters(stored)) : [];
  userRacks.forEach((section) => { section.user = true; });
  official = [];
  let shippedSettings = null;
  try {
    const response = await fetch(RACK_FILE);
    if (response.ok) {
      const doc = parseRackDocument(migrateLegacyChapters(await response.text()));
      official = doc.sections;
      shippedSettings = doc.settings;
    }
  } catch (e) { /* a saved shelf still opens */ }
  official.forEach((section) => { section.user = false; });
  if (official.length) applyShippedChapters(userRacks, official);
  rebuildSections();
  const saved = savedSection();
  let index = -1;
  if (saved.name) {
    index = sections.findIndex((section) => !!section.user === !!saved.user && section.name.toLowerCase() === saved.name.toLowerCase());
    if (index < 0) index = sections.findIndex((section) => section.name.toLowerCase() === saved.name.toLowerCase());
  }
  sectionIndex = index >= 0 ? index : 0;
  showSection();
  const userSettings = readUserSettings();
  if (userSettings) {
    applyUserSettings(userSettings, { skipWall: !!(userSettings.wall && wallOverrideOn()) });
  } else if (userSettings === undefined && shippedSettings) {
    applyRackSettings(shippedSettings);
  }
}

function deleteOpenRack() {
  const section = sections[sectionIndex];
  if (!section || !section.user) return;
  const at = sectionIndex;
  if (!officialOn && (section.fresh || userRacks.length <= 1)) {
    const previousName = section.name;
    const previousDiscs = section.discs;
    section.name = "New";
    section.discs = [];
    if (section.fresh) {
      showSection();
      return;
    }
    if (!rememberRack()) {
      section.name = previousName;
      section.discs = previousDiscs;
      return;
    }
    showSection();
    return;
  }
  const previous = userRacks.slice();
  userRacks = userRacks.filter((item) => item !== section);
  if (section.fresh) placeholder = null;
  if (!rememberRack()) {
    userRacks = previous;
    if (section.fresh) placeholder = section;
    return;
  }
  rebuildSections();
  sectionIndex = Math.min(at, Math.max(0, sections.length - 1));
  showSection();
}

function placeAsk() {
  const anchor = askSlot || (askRack ? rackCard : null);
  if (!anchor || rackAsk.hidden) return;
  const rect = anchor.getBoundingClientRect();
  const width = rackAsk.offsetWidth;
  const spine = rect.left + rect.width / 2;
  const left = Math.max(width / 2 + 8, Math.min(spine, window.innerWidth - width / 2 - 8));
  rackAsk.style.left = left + "px";
  rackAsk.style.top = (rect.bottom - 22) + "px";
}

function closeAsk() {
  askSlot = null;
  askRack = false;
  rackAsk.hidden = true;
}

function askRemove(slot) {
  const section = sections[sectionIndex];
  if (!section || !section.user) return;
  askRack = false;
  askSlot = slot;
  hideTitle();
  rackAsk.hidden = false;
  placeAsk();
}

function askRemoveRack() {
  const section = sections[sectionIndex];
  if (!section || !section.user) return;
  askSlot = null;
  askRack = true;
  hideTitle();
  rackAsk.hidden = false;
  placeAsk();
}

document.getElementById("rack-ask-yes").addEventListener("click", () => {
  if (askRack) {
    deleteOpenRack();
    closeAsk();
    return;
  }
  if (!askSlot) return;
  const url = askSlot.dataset.url;
  const section = sections[sectionIndex];
  if (!section || !section.user) return;
  const previous = section.discs;
  const next = previous.filter((disc) => !sameDisc(disc.url, url));
  if (next.length === previous.length) {
    closeAsk();
    return;
  }
  section.discs = next;
  if (!rememberRack()) {
    section.discs = previous;
    return;
  }
  if (openSlot === askSlot) closeCase();
  askSlot.remove();
  closeAsk();
});
document.getElementById("rack-ask-no").addEventListener("click", closeAsk);
document.getElementById("rack-add").addEventListener("click", addRack);
rackLabel.addEventListener("input", () => {
  const next = Array.from(scrubRackName(rackLabel.value)).slice(0, RACK_NAME_MAX).join("");
  if (next === rackLabel.value) return;
  const at = rackLabel.selectionStart || 0;
  rackLabel.value = next;
  const pos = Math.min(at, next.length);
  rackLabel.setSelectionRange(pos, pos);
});
rackLabel.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  renameRack(rackLabel.value);
  rackLabel.blur();
});
rackLabel.addEventListener("blur", () => renameRack(rackLabel.value));
document.getElementById("rack-download").addEventListener("click", downloadRack);
document.getElementById("rack-upload").addEventListener("click", () => {
  document.getElementById("rack-file").click();
});
document.getElementById("rack-file").addEventListener("change", (event) => {
  const file = event.target.files && event.target.files[0];
  event.target.value = "";
  uploadRack(file);
});
document.getElementById("rack-share").addEventListener("click", async () => {
  const link = buildShareLink();
  if (!link) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(link);
      setNote("Share link copied.");
      return;
    }
  } catch (e) { /* the older copy path is the fallback */ }
  const field = document.createElement("textarea");
  field.value = link;
  field.setAttribute("readonly", "");
  document.body.appendChild(field);
  field.select();
  let copied = false;
  try { copied = document.execCommand("copy"); } catch (e) { copied = false; }
  field.remove();
  setNote(copied ? "Share link copied." : "Could not copy the share link.");
});
const wallNameEl = document.getElementById("wall-name");
let walls = [];
let wallIndex = 0;
let wallNamed = false;

function wallColor(raw) {
  const text = String(raw || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(text) ? text.toLowerCase() : "#825634";
}

function parseWalls(text) {
  const list = [];
  const seen = new Set();
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split("|");
    const file = (parts[0] || "").trim();
    const name = cleanRackName(parts[1] || "");
    if (!WALL_FILE_RE.test(file) || !name) continue;
    const key = file.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ file, name, color: wallColor(parts[2]) });
    if (list.length >= 40) break;
  }
  return list;
}

let settingsWallOn = false;
let wallRequest = 0;
let wallTexture = null;

function cssQuotedUrl(href) {
  const text = String(href || "");
  if (!text || text.length > 2500 || /[\u0000-\u0020"'\\<>]/.test(text)) return "";
  let direct = false;
  let proxied = false;
  try {
    direct = shareableUrl(text) === text;
    if (text.startsWith("/api/image?url=")) {
      proxied = shareableUrl(decodeURIComponent(text.slice("/api/image?url=".length))) !== "";
    }
  } catch (e) {
    return "";
  }
  if (!direct && !proxied) return "";
  return 'url("' + text + '")';
}

function wallFetchUrl(href) {
  const share = shareableUrl(href);
  if (!share) return "";
  return "/api/image?url=" + encodeURIComponent(share);
}

function wallOverrideOn() {
  try { return localStorage.getItem(WALL_OVERRIDE_KEY) === "1"; } catch (e) { return false; }
}

function setWallOverride(on) {
  try {
    if (on) localStorage.setItem(WALL_OVERRIDE_KEY, "1");
    else localStorage.removeItem(WALL_OVERRIDE_KEY);
  } catch (e) { /* the wall still changes */ }
}

function readUserSettings() {
  let raw = null;
  try { raw = localStorage.getItem(USER_SETTINGS_KEY); } catch (e) { return undefined; }
  if (raw == null) return undefined;
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return null;
    const title = plainText(data.title || "", TITLE_MAX);
    const wall = shareableUrl(data.wall || "");
    if (!title && !wall) return null;
    return { title, wall };
  } catch (e) {
    return null;
  }
}

function writeUserSettings(settings) {
  try {
    if (!settings) {
      localStorage.setItem(USER_SETTINGS_KEY, "");
      return true;
    }
    const title = plainText(settings.title || "", TITLE_MAX);
    const wall = shareableUrl(settings.wall || "");
    if (!title && !wall) {
      localStorage.setItem(USER_SETTINGS_KEY, "");
      return true;
    }
    localStorage.setItem(USER_SETTINGS_KEY, JSON.stringify({ title, wall }));
    return true;
  } catch (e) {
    return false;
  }
}

function applyPageTitle(title) {
  const el = document.getElementById("rack-page-title");
  if (title) {
    document.title = title;
    el.textContent = title;
    el.hidden = false;
  } else {
    document.title = DEFAULT_TITLE;
    el.textContent = "";
    el.hidden = true;
  }
}

function clearSettingsWall() {
  wallRequest += 1;
  settingsWallOn = false;
  if (wallTexture) {
    wallTexture.dispose();
    wallTexture = null;
  }
  if (walls[wallIndex]) applyWall(walls[wallIndex]);
}

function applyUserSettings(settings, options) {
  const title = settings ? plainText(settings.title || "", TITLE_MAX) : "";
  const wall = settings ? shareableUrl(settings.wall || "") : "";
  rackSettings = (title || wall) ? { title, wall } : null;
  applyPageTitle(title);
  if (wall && !(options && options.skipWall)) loadSettingsWall(wall);
  else if (!wall) clearSettingsWall();
}

const WALL_PROBE_MS = 15000;

// Loads one image as a wall texture. It resolves with the texture, or null
// when the image does not load, is empty, or takes too long.
function loadWallTexture(target) {
  return new Promise((resolve) => {
    let done = false;
    let timer = 0;
    const finish = (texture) => {
      if (done) {
        if (texture) texture.dispose();
        return;
      }
      done = true;
      clearTimeout(timer);
      resolve(texture);
    };
    timer = setTimeout(() => finish(null), WALL_PROBE_MS);
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    loader.load(target, (texture) => {
      const image = texture.image;
      if (!image || !image.width || !image.height) {
        texture.dispose();
        finish(null);
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
      finish(texture);
    }, undefined, () => finish(null));
  });
}

// Checks that a wall link is an image this page can use. The link itself is
// tried first. A host without CORS, or a Drive page, fails that way, so the
// Worker image route is tried next, when it is turned on.
async function probeWall(href) {
  const share = shareableUrl(href);
  if (!share) return null;
  const direct = await loadWallTexture(share);
  if (direct) return { texture: direct, target: share };
  const config = await playerConfig();
  if (!config.ok || !config.remoteRack) return null;
  const target = wallFetchUrl(share);
  const proxied = target ? await loadWallTexture(target) : null;
  return proxied ? { texture: proxied, target } : null;
}

function showSettingsWall(found) {
  const quoted = cssQuotedUrl(found.target);
  if (!quoted) {
    found.texture.dispose();
    return false;
  }
  settingsWallOn = true;
  document.documentElement.style.setProperty("--wall-color", "#825634");
  document.documentElement.style.setProperty("--wall-image", quoted);
  if (wallTexture) wallTexture.dispose();
  wallTexture = found.texture;
  return true;
}

// Resolves true when the wall changed. A wall that will not load leaves the
// wall that is showing in place.
function loadSettingsWall(href) {
  const token = ++wallRequest;
  return probeWall(href).then((found) => {
    if (!found) return false;
    if (token !== wallRequest) {
      found.texture.dispose();
      return false;
    }
    return showSettingsWall(found);
  });
}

function applyRackSettings(settings) {
  if (!settings) return;
  const title = plainText(settings.title || "", TITLE_MAX);
  const wall = shareableUrl(settings.wall || "");
  rackSettings = { title: title, wall: wall };
  if (title) {
    document.title = title;
    const el = document.getElementById("rack-page-title");
    el.textContent = title;
    el.hidden = false;
  }
  if (wall) loadSettingsWall(wall);
}

function applyWall(wall) {
  if (settingsWallOn) return;
  const root = document.documentElement;
  root.style.setProperty("--wall-color", wall.color);
  root.style.setProperty("--wall-image", "url(\"images/wall/" + wall.file + "\")");
}

function showWallName() {
  const wall = walls[wallIndex];
  if (!wall) return;
  wallNameEl.hidden = false;
  wallNameEl.textContent = wall.name;
}

function rememberWall() {
  try { localStorage.setItem(WALL_KEY, walls[wallIndex].file); } catch (e) { /* the wall still changes */ }
}

async function bootWall() {
  let text = "";
  try {
    const response = await fetch(WALL_LIST);
    if (response.ok) text = await response.text();
  } catch (e) { /* the painted wall stays */ }
  walls = parseWalls(text);
  if (!walls.length) return;
  let saved = "";
  try { saved = localStorage.getItem(WALL_KEY) || ""; } catch (e) { saved = ""; }
  let index = walls.findIndex((wall) => wall.file.toLowerCase() === saved.toLowerCase());
  if (index < 0) index = 0;
  wallIndex = index;
  applyWall(walls[index]);
  if (saved && index === 0 && walls[0].file.toLowerCase() !== saved.toLowerCase()) rememberWall();
}

document.getElementById("wall-next").addEventListener("click", () => {
  if (!walls.length) return;
  if (settingsWallOn) {
    wallRequest += 1;
    settingsWallOn = false;
    wallNamed = true;
    wallIndex = (wallIndex + 1) % walls.length;
    applyWall(walls[wallIndex]);
    rememberWall();
    if (!sharedMode) setWallOverride(true);
    showWallName();
    return;
  }
  // The first press of a visit only names the wall already showing.
  if (!wallNamed) {
    wallNamed = true;
    showWallName();
    return;
  }
  wallIndex = (wallIndex + 1) % walls.length;
  applyWall(walls[wallIndex]);
  rememberWall();
  showWallName();
});

playerConfig();
rackScale();
bootRack();
bootWall();
bindSlider("hit-volume", false, () => volume, (v) => { volume = v; });
bindSlider("hit-tone", true, () => tone, (v) => { tone = v; });

window.addEventListener("keydown", (event) => {
  if (event.repeat) return;
  if (event.target === linkField || event.target === rackLabel) return;
  if (event.target && event.target.closest && event.target.closest("button")) return;
  if (event.target && event.target.getAttribute && event.target.getAttribute("role") === "slider") return;
  if (event.target && event.target.closest && event.target.closest("#menu-panel")) return;
  if (event.code === "Space") {
    event.preventDefault();
    document.getElementById("hit-play").click();
  } else if (event.code === "ArrowRight") step(1);
  else if (event.code === "ArrowLeft") step(-1);
});

function selfTestFrame() {
  const failures = [];
  camera.updateMatrixWorld(true);
  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);
  if (dir.distanceTo(new THREE.Vector3(0, 0, -1)) > 1e-4) failures.push("camera direction " + dir.toArray());
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  if (right.distanceTo(new THREE.Vector3(1, 0, 0)) > 1e-4) failures.push("screen right " + right.toArray());
  if (up.distanceTo(new THREE.Vector3(0, 1, 0)) > 1e-4) failures.push("screen up " + up.toArray());

  const pos = disc.geometry.attributes.position;
  let maxZ = 0;
  for (let i = 0; i < pos.count; i++) maxZ = Math.max(maxZ, Math.abs(pos.getZ(i)));
  if (maxZ > 1e-6) failures.push("disc is not in the XY plane");
  // Negative z rotation is clockwise as seen from +z: +y moves toward +x.
  const mark = new THREE.Vector3(0, 1, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), -0.35);
  if (!(mark.x > 0.2 && mark.y > 0.8)) failures.push("clockwise spin moved " + mark.toArray());

  const worldHub = new THREE.Vector3();
  hub.getWorldPosition(worldHub);
  const expect = toWorld(ART.hub.x, ART.hub.y);
  if (Math.abs(worldHub.x - expect.x) > 0.01 || Math.abs(worldHub.y - expect.y) > 0.01) {
    failures.push("hub is not on the art coordinate");
  }
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(disc.quaternion);
  if (normal.z < 0.99) failures.push("disc does not face the camera");
  return { ok: failures.length === 0, detail: failures.join("; ") || "pass" };
}

function discRps() {
  let progress = 0;
  if (tracks.length) {
    let before = 0;
    let total = 0;
    let known = true;
    for (let i = 0; i < tracks.length; i++) {
      const duration = Number(tracks[i].duration) || 0;
      if (duration <= 0) known = false;
      if (i < index) before += duration;
      total += duration;
    }
    if (known && total > 0) {
      const here = Math.min(mediaTime(), Number(tracks[index].duration) || 0);
      progress = (before + here) / total;
    } else {
      const duration = mediaDuration();
      const frac = duration > 0.2 ? Math.min(1, Math.max(0, mediaTime() / duration)) : 0;
      progress = (index + frac) / tracks.length;
    }
  }
  progress = Math.min(1, Math.max(0, progress));
  const radius = Math.sqrt(
    CD_RADIUS_IN * CD_RADIUS_IN +
    progress * (CD_RADIUS_OUT * CD_RADIUS_OUT - CD_RADIUS_IN * CD_RADIUS_IN)
  );
  return CD_LINEAR_M_S / (Math.PI * 2 * radius);
}

function frame(now) {
  const dt = Math.min(0.05, (frame.last ? now - frame.last : 16) / 1000);
  frame.last = now;
  document.documentElement.dataset.mode = screenMode;
  document.documentElement.dataset.yt = String(ytState);
  const playing = playingNow();
  const target = playing ? -discRps() * Math.PI * 2 : 0;
  omega += (target - omega) * (1 - Math.exp(-dt / 0.28));
  if (Math.abs(omega) < 0.01 && !playing) omega = 0;
  spin += omega * dt;
  disc.rotation.z = spin;
  if (seeking && library === "youtube") {
    seekMedia(mediaTime() + seeking * 8 * dt);
  }
  paintLcd();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

const DAY_CARD = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTH_CARD = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const LIGHT_KEY = "cdplayer-wall-clock-light";

function paintHalf(el, group, frame) {
  const sheetW = group.sheet_size[0];
  const sheetH = group.sheet_size[1];
  el.style.backgroundImage = "url(\"/images/flipclock/" + group.sheet + "\")";
  el.style.backgroundSize = (sheetW / frame.w) * 100 + "% " + (sheetH / frame.h) * 100 + "%";
  const x = sheetW === frame.w ? 0 : (frame.x / (sheetW - frame.w)) * 100;
  const y = sheetH === frame.h ? 0 : (frame.y / (sheetH - frame.h)) * 100;
  el.style.backgroundPosition = x + "% " + y + "%";
}

function resetFlap(win) {
  win.classList.remove("play");
  win.querySelector(".fold-down").style.visibility = "";
  win.querySelector(".fold-up").style.visibility = "";
}

// The old top folds up and away, then the new bottom folds down. Each leaf
// has one face, so the two digits never sit on top of each other.
function setCard(win, group, value, animate) {
  const frame = group.frames[value];
  if (!frame) return;
  const upper = win.querySelector(".upper");
  const lower = win.querySelector(".lower");
  const down = win.querySelector(".fold-down");
  const up = win.querySelector(".fold-up");
  const prev = win.dataset.value;
  if (prev === value) return;
  if (!animate || !prev || win.classList.contains("play")) {
    paintHalf(upper, group, frame.top);
    paintHalf(lower, group, frame.bottom);
    win.dataset.value = value;
    resetFlap(win);
    return;
  }
  const old = group.frames[prev];
  paintHalf(upper, group, frame.top);
  paintHalf(lower, group, old.bottom);
  paintHalf(down, group, old.top);
  paintHalf(up, group, frame.bottom);
  const mine = Number(win.dataset.flip || "0") + 1;
  win.dataset.flip = String(mine);
  const done = () => {
    if (win.dataset.flip !== String(mine)) return;
    win.dataset.flip = String(mine + 1);
    paintHalf(lower, group, frame.bottom);
    win.dataset.value = value;
    resetFlap(win);
  };
  up.addEventListener("animationend", (event) => {
    if (event.animationName === "fold-up") done();
  });
  win.classList.remove("play");
  void win.offsetWidth;
  win.classList.add("play");
  setTimeout(done, 620);
}

function clockParts(date) {
  return {
    hour: String(date.getHours()).padStart(2, "0"),
    min: String(date.getMinutes()).padStart(2, "0"),
    day: DAY_CARD[date.getDay()],
    date: String(date.getDate()).padStart(2, "0"),
    month: MONTH_CARD[date.getMonth()],
  };
}

function applyLight(brightness, save) {
  const b = Math.min(1, Math.max(0.2, brightness));
  document.getElementById("clock-dim").style.opacity = String((1 - b) * 0.65);
  document.getElementById("clock-led").style.opacity = String(b);
  const knobY = 435 - b * (435 - 234);
  document.getElementById("clock-knob").style.top = (knobY / 608) * 100 + "%";
  document.getElementById("hit-light").setAttribute("aria-valuenow", String(Math.round(b * 100)));
  if (save) {
    try { localStorage.setItem(LIGHT_KEY, String(b)); } catch (e) { /* private mode */ }
  }
  return b;
}

function bindLight(clock) {
  const hit = document.getElementById("hit-light");
  let brightness = 0.8;
  try {
    const saved = localStorage.getItem(LIGHT_KEY);
    const number = saved == null ? NaN : Number(saved);
    if (Number.isFinite(number)) brightness = number;
  } catch (e) { /* default */ }
  applyLight(brightness, false);
  const fromY = (clientY) => {
    const rect = clock.getBoundingClientRect();
    const bodyY = ((clientY - rect.top) / rect.height) * 608 - 61 / 2;
    const knobY = Math.min(435 - 0.2 * (435 - 234), Math.max(234, bodyY));
    return (435 - knobY) / (435 - 234);
  };
  hit.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    applyLight(fromY(event.clientY), false);
    try { hit.setPointerCapture(event.pointerId); } catch (e) { /* pointer already gone */ }
    const move = (e) => applyLight(fromY(e.clientY), false);
    const up = () => {
      hit.removeEventListener("pointermove", move);
      hit.removeEventListener("pointerup", up);
      applyLight(Number(hit.getAttribute("aria-valuenow")) / 100, true);
    };
    hit.addEventListener("pointermove", move);
    hit.addEventListener("pointerup", up);
  });
  hit.addEventListener("keydown", (event) => {
    const now = Number(hit.getAttribute("aria-valuenow")) / 100;
    if (event.key === "ArrowUp" || event.key === "ArrowRight") applyLight(now + 0.05, true);
    else if (event.key === "ArrowDown" || event.key === "ArrowLeft") applyLight(now - 0.05, true);
    else return;
    event.preventDefault();
  });
}

async function mountClock(loadImage) {
  const clock = document.getElementById("clock");
  const photo = await loadImage("/images/flipclock/body.png");
  const scratch = document.createElement("canvas");
  scratch.width = photo.naturalWidth;
  scratch.height = photo.naturalHeight;
  scratch.getContext("2d").drawImage(photo, 0, 0);
  clock._ink = opaqueBounds(scratch);
  // Same width as the player. 2160/608 keeps the clock's own shape.
  const unit = "min(44vh, 32vw, 640px)";
  const share = ART.w / SHEET;
  clock.style.width = "calc(" + share.toFixed(4) + " * " + unit + ")";
  clock.style.height = "calc(" + (share * photo.naturalHeight / photo.naturalWidth).toFixed(4) + " * " + unit + ")";
  const spot = () => {
    const player = fit.getBoundingClientRect();
    const unit = player.width * SHEET / ART.w;
    const width = clock.getBoundingClientRect().width;
    return {
      x: player.left + (player.width - width) / 2,
      y: player.bottom + (70 / SHEET) * unit,
    };
  };
  // Shove tests the axis against where the clock already sits. Park it under
  // the player first, or the empty origin overlaps the player and throws it aside.
  const first = spot();
  clock.style.left = first.x + "px";
  clock.style.top = first.y + "px";
  bindDrag(clock, "cdplayer-wall-clock", spot);
  bindLight(clock);
  let layout;
  let atlas;
  try {
    layout = await fetch("/images/flipclock/layout.json").then((r) => r.json());
    atlas = await fetch("/images/flipclock/cards_atlas.json").then((r) => r.json());
  } catch (error) {
    console.error(error);
    return;
  }
  const face = document.getElementById("clock-cards");
  const bodyW = layout.body.size[0];
  const bodyH = layout.body.size[1];
  const wins = {};
  for (const name of layout.window_order) {
    const box = layout.windows[name];
    const win = document.createElement("div");
    win.className = "flap-win";
    win.style.left = (box.x / bodyW) * 100 + "%";
    win.style.top = (box.y / bodyH) * 100 + "%";
    win.style.width = (box.w / bodyW) * 100 + "%";
    win.style.height = (box.h / bodyH) * 100 + "%";
    win.innerHTML = "<div class=\"half upper\"></div><div class=\"half lower\"></div><div class=\"fold-down\"></div><div class=\"fold-up\"></div>";
    face.appendChild(win);
    wins[name] = win;
  }
  const colon = document.getElementById("clock-colon");
  const paint = (animate) => {
    const date = new Date();
    const parts = clockParts(date);
    for (const name of layout.window_order) setCard(wins[name], atlas[name], parts[name], animate);
    colon.style.opacity = date.getSeconds() % 2 === 0 ? "1" : "0";
    const label = parts.hour + ":" + parts.min + " " + parts.day + " " + parts.date + " " + parts.month;
    clock.dataset.time = label;
    clock.setAttribute("aria-label", label);
  };
  paint(false);
  const wait = 1000 - (Date.now() % 1000);
  setTimeout(() => {
    paint(true);
    setInterval(() => paint(true), 1000);
  }, wait);
}

async function boot() {
  layoutHits();
  placeDisc();
  restoreFront();
  const monitor = document.getElementById("monitor");
  bindDrag(fit, "cdplayer-wall-place", () => ({
    x: window.innerWidth * 0.016,
    y: window.innerHeight * 0.02,
  }));
  resize();
  paintScreen();
  window.addEventListener("resize", resize);
  applyCd(null);

  const loadImage = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
  photo = clearSpindle(await loadImage("/images/cdplayer/ver2_clean_lcdgreen_alpha.png"));
  plate.width = ART.w;
  plate.height = ART.h;
  const ink = opaqueBounds(photo);
  fit._ink = ink;
  const monitorPlate = document.getElementById("monitor-plate");
  const monitorPhoto = await loadImage("/images/monitor/monitor_clean_alpha.png");
  monitorPlate.width = monitorPhoto.naturalWidth;
  monitorPlate.height = monitorPhoto.naturalHeight;
  monitorPlate.getContext("2d").drawImage(monitorPhoto, 0, 0);
  const monInk = opaqueBounds(monitorPlate);
  const unit = "min(44vh, 32vw, 640px)";
  const scale = (photo.height / SHEET).toFixed(4);
  fit.style.width = "calc(" + (photo.width / SHEET).toFixed(4) + " * " + unit + ")";
  fit.style.height = "calc(" + scale + " * " + unit + ")";
  monitor.style.height = fit.style.height;
  monitor.style.width = "calc(" + scale + " * " + (monitorPhoto.naturalWidth / monitorPhoto.naturalHeight).toFixed(4) + " * " + unit + ")";
  monitor._ink = monInk;
  resize();
  bindDrag(monitor, "cdplayer-wall-monitor", () => {
    const player = fit.getBoundingClientRect();
    return {
      x: player.right + 16,
      y: player.top + player.height * (ink.top - monInk.top),
    };
  });
  await mountClock(loadImage);
  settleLayout();
  const lifted = liftKnobs(photo);
  cleanPlate = lifted.plate;
  knobSprites = lifted.sprites;
  volumeHome = volume = knobValue(ART.volume, false);
  toneHome = tone = knobValue(ART.tone, true);
  paintPlate();
  applyMix();

  const test = selfTestFrame();
  document.documentElement.dataset.frame = test.ok ? "pass" : "fail";
  document.documentElement.dataset.frameDetail = test.detail;
  document.documentElement.dataset.tracks = "0";
  if (!test.ok) console.error(test.detail);

  requestAnimationFrame(frame);
}

boot().catch((error) => {
  console.error(error);
  document.documentElement.dataset.frame = "fail";
  document.documentElement.dataset.frameDetail = String(error);
});
