// Trouply updates itself from the releases of its GitHub repository. See README.md in this folder for deps.
//
//   GET  /api/updates           { current, installed, state, latest, done, total, checkedAt, error }
//   POST /api/updates/check     asks GitHub now; with the autoUpdate setting on it also starts the download
//   POST /api/updates/download  starts the download
//   POST /api/updates/install   { stopRunning? } closes the app; the setup installs and opens it again
//
// `state`: idle | available | download | check | ready | installing. Each change goes out as an `update` broadcast.
// Only an installed copy updates itself; one that runs from its source folder is updated with git.
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { appDataDir } = require("../fsutil");
const { download, sha256 } = require("../browser_downloads");

const REPO = "Suraj64x/Trouply";
const CURRENT = require("../../package.json").version;
const EVERY_MS = 6 * 60 * 60 * 1000;

/** "1.6" is newer than "1.5" and "1.5.1"; "1.5" and "1.5.0" are the same. */
function newer(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

/** GitHub's answer about a release → what we use of it. Its checksum of the setup is a must: the file gets run. */
function readRelease(r) {
  const version = /^v?(\d+(?:\.\d+){0,3})$/.exec(r?.tag_name || "")?.[1];
  if (!version) throw new Error("the latest release has no version number");
  const a = (r.assets || []).find((x) => x.name === `Trouply-Setup-${version}.exe`);
  const sum = /^sha256:([0-9a-f]{64})$/.exec(a?.digest || "")?.[1];
  if (!sum || !(a.size > 0) || !String(a.browser_download_url).startsWith(`https://github.com/${REPO}/releases/download/`)) {
    throw new Error(`release ${version} has no setup file that can be checked`);
  }
  return {
    info: { version, notes: String(r.body || "").slice(0, 20_000), url: `https://github.com/${REPO}/releases/tag/${r.tag_name}`, bytes: a.size },
    file: { url: a.browser_download_url, bytes: a.size, sha256: sum },
  };
}

async function latestRelease() {
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Trouply" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error("GitHub can't be reached, check your internet connection");
  }
  if (res.status === 403 || res.status === 429) throw new Error("GitHub got too many requests from your connection, try again in an hour");
  if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
  return readRelease(await res.json());
}

function register(app, deps) {
  const { orchestrator, appSettings, readApp, ROOT } = deps;
  // The setup leaves its uninstaller beside the app.
  const installed = fs.readdirSync(ROOT).some((f) => /^unins\d+\.exe$/i.test(f));
  const dir = path.join(appDataDir(), "updates");
  const setupOf = (version) => path.join(dir, `Trouply-Setup-${version}.exe`);

  const now = { state: "idle", latest: null, done: 0, total: 0, checkedAt: null, error: null };
  let file = null; // { url, bytes, sha256 } of now.latest
  const status = () => ({ current: CURRENT, installed, ...now });
  const set = (next) => {
    Object.assign(now, next);
    deps.broadcast("update", status());
  };
  const busy = () => ["download", "check", "installing"].includes(now.state);

  appSettings.register("autoUpdate", true, (v) => {
    if (typeof v !== "boolean") throw new Error("autoUpdate must be true or false");
    return v;
  });

  async function check() {
    if (busy()) return;
    try {
      const r = await latestRelease();
      if (busy()) return;
      const found = newer(r.info.version, CURRENT);
      const same = found && now.state === "ready" && r.file.sha256 === file.sha256;
      file = r.file;
      set({ latest: found ? r.info : null, state: same ? "ready" : found ? "available" : "idle", checkedAt: Date.now(), error: null });
    } catch (err) {
      set({ error: err.message });
      throw err;
    }
  }

  /** Goes on where an interrupted download stopped; a whole one is only checked again. */
  async function fetchSetup() {
    if (now.state !== "available" || !installed) return;
    const { version } = now.latest;
    const job = { state: "download", done: 0, abort: new AbortController() };
    const tell = () => set({ state: job.state, done: job.done, total: file.bytes });
    set({ error: null });
    tell();
    try {
      fs.mkdirSync(dir, { recursive: true });
      await download(file, setupOf(version), job, tell);
      set({ state: "ready" });
      deps.log("success", "UPDATE", `Trouply ${version} is ready to install`);
    } catch (err) {
      set({ state: "available", error: `The update was not downloaded: ${err.message}` });
      deps.log("warn", "UPDATE", now.error);
    }
  }

  async function auto() {
    await check();
    if (readApp().autoUpdate) fetchSetup();
  }

  app.get("/api/updates", (req, res) => res.json(status()));

  app.post("/api/updates/check", async (req, res) => {
    try {
      await auto();
    } catch (err) {
      return res.status(502).json({ error: err.message });
    }
    res.json(status());
  });

  app.post("/api/updates/download", (req, res) => {
    if (!installed) return res.status(409).json({ error: "this copy runs from its source folder, update it with git" });
    if (now.state !== "available") return res.status(409).json({ error: "there is nothing to download" });
    fetchSetup();
    res.json(status());
  });

  app.post("/api/updates/install", async (req, res) => {
    if (now.state !== "ready") return res.status(409).json({ error: "no update is ready to install" });
    const running = orchestrator.live.size + orchestrator.starting.size + orchestrator.queue.length;
    if (running && req.body?.stopRunning !== true) {
      return res.status(409).json({ error: `${running} profile${running > 1 ? "s are" : " is"} running, stop ${running > 1 ? "them" : "it"} first` });
    }
    const { version } = now.latest;
    const setup = setupOf(version);
    set({ state: "installing", error: null });
    try {
      // Once more: the file may have been lying there for days.
      if ((await sha256(setup)) !== file.sha256) {
        fs.rmSync(setup, { force: true });
        throw new Error("the downloaded setup was changed, so it was deleted. Download it again");
      }
      // It starts before anything closes, so a setup that Windows blocks costs no running profile. With
      // /UPDATE=1 it waits until Trouply is gone, and opens it again at the end (installer/Trouply.iss).
      await new Promise((resolve, reject) => {
        const p = spawn(setup, ["/SILENT", "/NOCANCEL", "/NORESTART", "/UPDATE=1", `/DIR=${ROOT}`], { detached: true, stdio: "ignore" });
        p.once("error", reject);
        p.once("spawn", () => (p.unref(), resolve()));
      });
    } catch (err) {
      set({ state: "available", error: `The update was not installed: ${err.message}` });
      deps.log("error", "UPDATE", now.error);
      return res.status(500).json({ error: now.error });
    }
    deps.log("info", "UPDATE", `Installing Trouply ${version}`);
    res.json({ ok: true });
    deps.quit({ update: version });
  });

  // Setups of versions that are installed by now. One that is still running stays until the next start.
  try {
    for (const f of fs.readdirSync(dir)) {
      const v = /^Trouply-Setup-([\d.]+)\.exe$/.exec(f)?.[1];
      if (v && !newer(v, CURRENT)) fs.rmSync(path.join(dir, f), { force: true });
    }
  } catch {
    // no folder yet, or a file in use
  }

  if (installed) {
    const tick = () => readApp().autoUpdate && auto().catch(() => {}); // offline: the next one tries again
    setTimeout(tick, 5000).unref();
    setInterval(tick, EVERY_MS).unref();
  }
}

module.exports = register;
Object.assign(module.exports, { newer, readRelease });
