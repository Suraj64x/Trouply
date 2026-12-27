// Renders assets/logo.svg into the app icon (assets/Trouply.ico) and, with
// assets/logo-stacked.svg, the setup wizard's pictures (installer/Wizard*.png), with headless
// Microsoft Edge — a throwaway profile, no window. Run after changing the logo:
//   node scripts/make-brand.js
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { execFileSync } = require("child_process");
const { pathToFileURL } = require("url");

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "assets");
const LOGO = fs.readFileSync(path.join(ASSETS, "logo.svg"), "utf8");
const EDGE = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
].find((p) => fs.existsSync(p));
if (!EDGE) throw new Error("Microsoft Edge is needed to render the icons");

// Every picture is drawn on one page, in one browser run, and cut out of the screenshot: a run
// per size took a minute, and Edge sometimes hangs on the first run of a new profile.
const items = [];
const draw = (w, h, html, use) => items.push({ w, h, html, use });

function renderAll() {
  const width = 2600;
  let x = 0;
  let y = 0;
  let row = 0;
  for (const it of items) {
    if (x + it.w > width) [x, y, row] = [0, y + row, 0];
    [it.x, it.y] = [x, y];
    x += it.w;
    row = Math.max(row, it.h);
  }
  const height = y + row;
  const cells = items.map((i) => `<div style="position:absolute;left:${i.x}px;top:${i.y}px;width:${i.w}px;height:${i.h}px;overflow:hidden">${i.html}</div>`);
  const sheet = screenshot(`<!doctype html><html><body style="margin:0;background:transparent">${cells.join("")}</body></html>`, width, height);
  for (const it of items) {
    const px = Buffer.alloc(it.w * it.h * 4);
    for (let r = 0; r < it.h; r++) sheet.px.copy(px, r * it.w * 4, ((it.y + r) * sheet.w + it.x) * 4, ((it.y + r) * sheet.w + it.x + it.w) * 4);
    it.use({ w: it.w, h: it.h, px });
  }
}

/** The page at exactly w×h pixels, transparent, as raw RGBA. */
function screenshot(html, w, h) {
  for (let attempt = 1; ; attempt++) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "smp-brand-"));
    const page = path.join(tmp, "page.html");
    const out = path.join(tmp, "shot.png");
    fs.writeFileSync(page, html);
    try {
      execFileSync(
        EDGE,
        [
          "--headless=new",
          "--disable-gpu",
          "--no-first-run",
          "--hide-scrollbars",
          "--force-device-scale-factor=1",
          "--default-background-color=00000000",
          `--user-data-dir=${path.join(tmp, "profile")}`,
          `--window-size=${w},${h}`,
          `--screenshot=${out}`,
          pathToFileURL(page).href,
        ],
        { stdio: "ignore", timeout: 30_000 }
      );
      // msedge.exe can return before its child process has written the file.
      const until = Date.now() + 10_000;
      while (!fs.existsSync(out) || fs.statSync(out).size === 0) {
        if (Date.now() > until) throw new Error("Edge wrote no screenshot");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); // let the write finish
      const shot = decodePng(fs.readFileSync(out));
      if (shot.w !== w || shot.h !== h) throw new Error(`rendered ${shot.w}x${shot.h} instead of ${w}x${h}`);
      return shot;
    } catch (err) {
      if (attempt === 3) throw err;
      console.log(`Edge failed (${err.code || err.message}), trying again`);
    } finally {
      try {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      } catch {} // a lingering Edge still holds it: only a temp folder
    }
  }
}

/** Decodes an 8-bit RGBA, non-interlaced PNG (what Chromium writes) into raw RGBA rows. */
function decodePng(png) {
  const w = png.readUInt32BE(16);
  const h = png.readUInt32BE(20);
  if (png[24] !== 8 || png[25] !== 6 || png[28] !== 0) throw new Error("expected 8-bit RGBA, non-interlaced PNG");
  const idat = [];
  for (let at = 8; at < png.length; ) {
    const len = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") idat.push(png.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * 4;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? px[y * stride + x - 4] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? px[(y - 1) * stride + x - 4] : 0;
      const p = a + b - c;
      const pred = [0, a, b, (a + b) >> 1, Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c][filter];
      px[y * stride + x] = (line[x] + pred) & 0xff;
    }
  }
  return { w, h, px };
}

/** RGBA pixels as a PNG file (needs Node 22.2 for zlib.crc32). */
function encodePng({ w, h, px }) {
  const rows = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) px.copy(rows, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

/** A classic 32-bit DIB icon image (BGRA, bottom-up, plus an all-zero AND mask). */
function dib({ w, h, px }) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(w, 4);
  header.writeInt32LE(h * 2, 8); // colour + mask
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const colour = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const d = ((h - 1 - y) * w + x) * 4;
      colour[d] = px[s + 2];
      colour[d + 1] = px[s + 1];
      colour[d + 2] = px[s];
      colour[d + 3] = px[s + 3];
    }
  }
  const mask = Buffer.alloc((Math.ceil(w / 32) * 4) * h);
  return Buffer.concat([header, colour, mask]);
}

function ico(images) {
  const dir = Buffer.alloc(6 + 16 * images.length);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(images.length, 4);
  let offset = dir.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    dir[e] = size >= 256 ? 0 : size;
    dir[e + 1] = size >= 256 ? 0 : size;
    dir.writeUInt16LE(1, e + 4);
    dir.writeUInt16LE(32, e + 6);
    dir.writeUInt32LE(data.length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([dir, ...images.map((i) => i.data)]);
}

const logoAt = (size) => LOGO.replace(/width="36" height="36"/, `width="${size}" height="${size}"`);

// 256 stays PNG (Explorer's large views); the small sizes are DIBs, which every Windows
// API — including the tray's System.Drawing.Icon — reads.
const images = [];
for (const size of [16, 20, 24, 32, 40, 48, 64, 256]) draw(size, size, logoAt(size), (p) => images.push({ size, data: size >= 256 ? encodePng(p) : dib(p) }));

// Inno Setup picks one of each per display scale: the side panel and the small corner icon.
const stacked = fs.readFileSync(path.join(ASSETS, "logo-stacked.svg"), "utf8");
const save = (name) => (p) => fs.writeFileSync(path.join(ROOT, "installer", name), encodePng(p));
for (const n of [58, 77, 97, 116, 124, 143, 159]) draw(n, n, logoAt(n), save(`WizardSmallImage-${n}.png`));
for (const [w, h] of [[202, 386], [269, 515], [336, 643], [403, 772], [430, 824], [498, 953], [534, 1022]]) {
  const mark = `<div style="width:${Math.round(w * 0.66)}px;margin-top:${Math.round(h * 0.26)}px">${stacked}</div>`;
  draw(w, h, `<div style="width:${w}px;height:${h}px;background:#17181b;display:flex;justify-content:center;align-items:flex-start">${mark}</div>`, save(`WizardImage-${w}x${h}.png`));
}

renderAll();
fs.writeFileSync(path.join(ASSETS, "Trouply.ico"), ico(images));
console.log(`assets/Trouply.ico — ${images.map((i) => i.size).join(", ")} px; installer/Wizard*.png — 14 pictures`);
