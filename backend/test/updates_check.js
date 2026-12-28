// The app's own updater (features/updates.js) against made-up GitHub releases: what counts as newer, that only
// a setup with GitHub's checksum is kept and run, and when it refuses. Nothing real is downloaded or installed:
// the "setup" is a copy of Windows' where.exe. Works in a temp folder of its own.
//
//   node backend/test/updates_check.js
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const express = require("express");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qa-updates-"));
process.env.LOCALAPPDATA = path.join(tmp, "local");
const updates = require("../src/features/updates.js");
const { appDataDir } = require("../src/fsutil");
const CURRENT = require("../package.json").version;

const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });

const EXE = fs.readFileSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "where.exe"));
const sum = crypto.createHash("sha256").update(EXE).digest("hex");
const release = (version, over = {}) => ({
  tag_name: `v${version}`,
  body: "### Fixed\n- one",
  assets: [{ name: `Trouply-Setup-${version}.exe`, size: EXE.length, digest: `sha256:${sum}`, browser_download_url: `https://github.com/Suraj64x/Trouply/releases/download/v${version}/Trouply-Setup-${version}.exe`, ...over }],
});

// GitHub, played here.
let onGithub = release("99.1");
let served = EXE;
let asked = 0;
const realFetch = global.fetch;
global.fetch = async (url, opts) => {
  if (String(url).startsWith("http://127.0.0.1")) return realFetch(url, opts);
  asked++;
  if (onGithub === null) throw new TypeError("fetch failed");
  return String(url).startsWith("https://api.github.com/") ? Response.json(onGithub) : new Response(served);
};

/** The feature on a server of its own. */
async function start({ installed = true, autoUpdate = true } = {}) {
  const ROOT = fs.mkdtempSync(path.join(tmp, "app "));
  if (installed) fs.writeFileSync(path.join(ROOT, "unins000.exe"), "");
  const app = express();
  app.use(express.json());
  const it = { quits: [], orchestrator: { live: new Map(), starting: new Set(), queue: [] } };
  updates(app, {
    orchestrator: it.orchestrator,
    ROOT,
    appSettings: { register: () => {} },
    readApp: () => ({ autoUpdate }),
    broadcast: () => {},
    log: () => {},
    quit: (info) => it.quits.push(info),
  });
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  it.call = async (p = "", body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/updates${p}`, { method: p ? "POST" : "GET", headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return { code: res.status, ...(await res.json()) };
  };
  it.settled = async () => {
    for (let i = 0; i < 100; i++) {
      const s = await it.call();
      if (!["download", "check"].includes(s.state)) return s;
      await new Promise((r) => setTimeout(r, 30));
    }
  };
  it.stop = () => server.close();
  return it;
}

async function main() {
  const { newer, readRelease } = updates;
  check("1.6 is newer than 1.5, 1.5.1 and 1.4.0; 1.10 than 1.9; 2 than 1.9", newer("1.6", "1.5") && newer("1.6", "1.5.1") && newer("1.6", "1.4.0") && newer("1.10", "1.9") && newer("2", "1.9"));
  check("1.5 and 1.5.0 are the same, older is not newer", !newer("1.5", "1.5.0") && !newer("1.5.0", "1.5") && !newer("1.4.9", "1.5"));
  const refused = (r) => { try { readRelease(r); return false; } catch { return true; } };
  check("a good release is read", readRelease(release("1.6")).info.version === "1.6");
  check("refused: no checksum, another host, no setup, a tag that is no version",
    refused(release("1.6", { digest: null })) && refused(release("1.6", { browser_download_url: "https://example.com/Trouply-Setup-1.6.exe" })) &&
    refused({ ...release("1.6"), assets: [] }) && refused({ ...release("1.6"), tag_name: "v1.6\\..\\x" }) && refused({ message: "Not Found" }));

  const dir = path.join(appDataDir(), "updates");
  const file = path.join(dir, "Trouply-Setup-99.1.exe");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `Trouply-Setup-${CURRENT}.exe`), "old");

  const a = await start();
  check("the setup of the version that runs now is deleted at the start", !fs.existsSync(path.join(dir, `Trouply-Setup-${CURRENT}.exe`)));
  check("nothing to install before a check", (await a.call("/install", {})).code === 409);
  await a.call("/check");
  let s = await a.settled();
  check("a check finds, downloads and checks the new version", s.state === "ready" && s.latest.version === "99.1" && !s.error && fs.readFileSync(file).equals(EXE), s);
  await a.call("/check");
  check("a second check keeps it ready", (await a.settled()).state === "ready");
  a.orchestrator.live.set("p", {});
  s = await a.call("/install", {});
  check("a running profile is not closed unasked", s.code === 409 && /1 profile is running/.test(s.error) && !a.quits.length, s);
  s = await a.call("/install", { stopRunning: true });
  check("install starts the setup, then quits the app", s.code === 200 && a.quits.length === 1 && a.quits[0].update === "99.1", s);
  a.stop();

  const b = await start();
  await b.call("/check");
  await b.settled();
  fs.appendFileSync(file, "x");
  s = await b.call("/install", {});
  check("a setup changed after the download is deleted, not run", s.code === 500 && !b.quits.length && !fs.existsSync(file), s);
  served = Buffer.from(EXE).fill(0, 100, 200);
  await b.call("/check");
  s = await b.settled();
  check("a damaged download is deleted and says so", s.state === "available" && /damaged/.test(s.error) && !fs.existsSync(file), s);
  served = EXE;
  await b.call("/download");
  check("the next try works", (await b.settled()).state === "ready");
  onGithub = null;
  s = await b.call("/check");
  check("offline: a readable error, and the downloaded update stays", s.code === 502 && /can't be reached/.test(s.error) && (await b.call()).state === "ready", s);
  onGithub = release(CURRENT);
  s = await b.call("/check");
  check("the version that runs now is not an update", s.state === "idle" && s.latest === null && s.checkedAt, s);
  b.stop();

  fs.rmSync(dir, { recursive: true, force: true });
  onGithub = release("99.1");
  const c = await start({ autoUpdate: false });
  await c.call("/check");
  s = await c.settled();
  check("autoUpdate off: a check only tells", s.state === "available" && !fs.existsSync(file), s);
  await c.call("/download");
  check("and the button downloads", (await c.settled()).state === "ready");
  c.stop();

  asked = 0;
  const d = await start({ installed: false });
  await d.call("/check");
  s = await d.settled();
  check("a copy that runs from its source folder only tells", s.state === "available" && s.installed === false && (await d.call("/download")).code === 409 && asked === 1, s);
  d.stop();
}

main()
  .catch((e) => check("UNCAUGHT", false, e.stack))
  .finally(() => {
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); } catch {}
    for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${!r.ok && r.detail ? "  — " + r.detail : ""}`);
    console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
    process.exit(results.every((r) => r.ok) ? 0 : 1);
  });
