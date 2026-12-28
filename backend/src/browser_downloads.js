// The browsers the panel can download for its user (Settings → Browsers). They come straight from
// their makers' release pages, never with Trouply itself. One pinned version each: a new one is
// tested here first, then its four values below change together. See ENGINE.md §7.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { appDataDir } = require("./fsutil");

const CATALOG = [
  {
    // Chrome for Testing: Google's build of Chromium with the codecs, for programs that drive a browser
    // (Playwright downloads the same one). Setup and ENGINE.md say where it differs from Chrome.
    id: "trouply-chromium",
    name: "Trouply Chromium",
    kind: "chromium",
    folder: "TrouplyChromium",
    exe: "chrome-win64\\chrome.exe",
    version: "159.0.8154.112",
    url: "https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.112/win64/chrome-win64.zip",
    bytes: 218390088,
    unpacked: 480_000_000,
    sha256: "15213afbf51b58d415731ad42d53fac7e2151b534c4325c2b14c5899e9ca9f31",
  },
  {
    // Free for any use, but copies may only come from its maker's releases; its changes to Chromium
    // are not published and it is not signed (docs/abs.md in that repository).
    id: "abs",
    name: "ABS",
    kind: "abs",
    folder: "ABS",
    exe: "abs-159.0.8154.113-windows-x64\\chrome.exe",
    version: "159.0.8154.113-6",
    url: "https://github.com/MaestroOfAutomation/AntidetectBrowserSolution/releases/download/abs-159.0.8154.113-6/abs-159.0.8154.113-6-windows-x64.tar.xz",
    bytes: 149011920,
    unpacked: 470_000_000,
    sha256: "e72dbfd5f0999d6404be6985b5344c5db30879fcfc97e7728d74cf3845ce0154",
  },
];

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const gb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.ceil(n / 1e6)} MB`);

// Read at every call: the tests point LOCALAPPDATA somewhere else.
const enginesDir = () => path.join(appDataDir(), "engines");
const homeOf = (b) => path.join(enginesDir(), b.folder);
const dirOf = (b) => path.join(homeOf(b), b.version);
const exeOf = (b) => path.join(dirOf(b), b.exe);
const get = (id) => {
  const b = CATALOG.find((x) => x.id === id);
  if (!b) throw bad("no downloadable browser with that id", 404);
  return b;
};

const jobs = new Map(); // id -> { state: "download" | "check" | "unpack", done, total, abort }

/** Where a download stands, or null. */
function progress(id) {
  const j = jobs.get(id);
  return j ? { state: j.state, done: j.done, total: j.total } : null;
}

async function sha256(file) {
  const hash = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(file, { highWaterMark: 1 << 20 }), hash);
  return hash.digest("hex");
}

/** Fetches `b.url` into `part`, going on where an interrupted download stopped. */
async function download(b, part, job, tell) {
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (have > b.bytes) have = 0;
  if (have < b.bytes) {
    const res = await fetch(b.url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: job.abort.signal });
    if (!res.ok) throw new Error(`the download server answered HTTP ${res.status}`);
    if (res.status !== 206) have = 0; // it sends the whole file again
    job.done = have;
    let last = 0;
    await pipeline(
      Readable.fromWeb(res.body),
      async function* (chunks) {
        for await (const c of chunks) {
          job.done += c.length;
          if (job.done > b.bytes) throw new Error("the file is larger than it should be");
          if (Date.now() - last > 500) tell((last = Date.now()));
          yield c;
        }
      },
      fs.createWriteStream(part, { flags: have ? "a" : "w" }),
      { signal: job.abort.signal }
    );
  }
  job.state = "check";
  tell();
  if ((await sha256(part)) !== b.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error("the downloaded file is damaged or not the expected one, so it was deleted. Try again");
  }
}

/** A .zip with Windows' own tar.exe, a .tar.xz with our Python: the tar.exe of older Windows can't read xz. */
const unpack = (b, file, dir) =>
  new Promise((resolve, reject) => {
    const [exe, args] = b.url.endsWith(".tar.xz")
      ? [require("./worker_runner").findPythonExe(), ["-I", "-c", "import sys, tarfile; tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter='data')", file, dir]]
      : [path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-xf", file, "-C", dir]];
    if (!exe) return reject(new Error("could not unpack: the Python runtime is missing (reinstall Trouply)"));
    execFile(exe, args, { windowsHide: true, timeout: 10 * 60_000 }, (err, _out, stderr) =>
      err ? reject(new Error(`could not unpack: ${String(stderr || err.message).trim().slice(-200)}`)) : resolve()
    );
  });

/**
 * Chrome's sandboxed processes may only read its folder with a right that its own installer sets. A
 * zip has none, so its setup.exe does it here (what Puppeteer does too). ABS comes without one: icacls gives
 * the same two rights. Best effort: without it Chrome runs the same, with an error in its log.
 */
const SANDBOXES = [
  "S-1-15-3-1024-3424233489-972189580-2057154623-747635277-1604371224-316187997-3786583170-1043257646",
  "S-1-15-3-1024-2302894289-466761758-1166120688-1039016420-2430351297-4240214049-4028510897-3317428798",
];
const allowSandbox = (dir) =>
  new Promise((resolve) => {
    const setup = path.join(dir, "setup.exe");
    if (!fs.existsSync(setup)) {
      if (!fs.existsSync(path.join(dir, "chrome.dll"))) return resolve();
      const icacls = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "icacls.exe");
      return execFile(icacls, [dir, "/grant", ...SANDBOXES.map((s) => `*${s}:(OI)(CI)(RX)`)], { windowsHide: true, timeout: 60_000 }, () => resolve());
    }
    execFile(setup, [`--configure-browser-in-directory=${dir}`], { windowsHide: true, timeout: 60_000 }, () => resolve());
  });

/**
 * Downloads, checks and unpacks a browser. `onProgress(progress)` about twice a second. The version
 * folder appears in one rename, so a browser is either whole or not there.
 */
async function install(id, onProgress = () => {}) {
  const b = get(id);
  if (jobs.has(id)) throw bad(`${b.name} is already being installed`, 409);
  if (fs.existsSync(exeOf(b))) throw bad(`${b.name} is already installed`, 409);
  const job = { state: "download", done: 0, total: b.bytes, abort: new AbortController() };
  jobs.set(id, job);
  const tell = () => onProgress(progress(id));
  const home = homeOf(b);
  const part = path.join(home, `${b.version}.zip.part`);
  const fresh = path.join(home, `${b.version}.unpacking`);
  try {
    fs.mkdirSync(home, { recursive: true });
    const have = fs.existsSync(part) ? fs.statSync(part).size : 0;
    const need = b.bytes - Math.min(have, b.bytes) + b.unpacked;
    const { bavail, bsize } = fs.statfsSync(home);
    if (bavail * bsize < need) throw bad(`${b.name} needs ${gb(need)} free on drive ${path.parse(home).root}, and there is ${gb(bavail * bsize)}`);
    tell();
    await download(b, part, job, tell);
    job.state = "unpack";
    tell();
    fs.rmSync(fresh, { recursive: true, force: true });
    fs.mkdirSync(fresh);
    await unpack(b, part, fresh);
    if (!fs.existsSync(path.join(fresh, b.exe))) throw new Error(`${b.exe} is not in the download`);
    const dir = dirOf(b);
    fs.rmSync(dir, { recursive: true, force: true });
    // Antivirus holds new files for a moment.
    for (let i = 0; ; i++) {
      try {
        fs.renameSync(fresh, dir);
        break;
      } catch (err) {
        if (i >= 20) throw err;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    fs.rmSync(part, { force: true });
    await allowSandbox(path.dirname(exeOf(b)));
  } catch (err) {
    fs.rmSync(fresh, { recursive: true, force: true });
    if (job.abort.signal.aborted) throw bad("stopped", 409);
    throw err;
  } finally {
    jobs.delete(id);
  }
}

/** Stops a running download; what it has so far stays, and the next try goes on from there. */
function cancel(id) {
  const job = jobs.get(get(id).id);
  if (!job) throw bad("nothing is being downloaded", 409);
  if (job.state !== "download") throw bad("almost done, it can't be stopped now", 409);
  job.abort.abort();
}

/** Deletes the browser's files. Profiles keep their data and work again after a new download. */
function remove(id) {
  const b = get(id);
  if (jobs.has(id)) throw bad(`${b.name} is being installed`, 409);
  const home = homeOf(b);
  if (!fs.existsSync(home)) throw bad(`${b.name} is not installed`, 404);
  try {
    // The .exe first: Windows refuses it while the browser runs, and then nothing is deleted.
    fs.rmSync(exeOf(b), { force: true });
  } catch {
    throw bad(`${b.name} is running, stop its profiles first`, 409);
  }
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

module.exports = { CATALOG, exeOf, enginesDir, install, cancel, remove, progress, download, sha256 };
