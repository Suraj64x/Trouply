const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const gunzip = require("util").promisify(zlib.gunzip);
const { writeFileAtomic } = require("./fsutil");

// Point to root resources/fpts
const FPTS_DIR = path.resolve(__dirname, "..", "..", "resources", "fpts");

function listFptFiles() {
  if (!fs.existsSync(FPTS_DIR)) return [];
  return fs
    .readdirSync(FPTS_DIR)
    .filter((f) => f.endsWith(".json.gz") || f.endsWith(".json"));
}

function loadFptRaw(file) {
  const buf = fs.readFileSync(path.join(FPTS_DIR, file));
  const raw = file.endsWith(".gz") ? zlib.gunzipSync(buf) : buf;
  return JSON.parse(raw.toString("utf8"));
}

function parseLang(lang) {
  const parts = String(lang || "en-US")
    .split(",")
    .map((s) => s.split(";")[0].trim())
    .filter(Boolean);
  return {
    locale: parts[0] || "en-US",
    languages: parts.length ? parts : ["en-US", "en"],
  };
}

function decodeUserAgentData(b64) {
  if (!b64) return null;
  try {
    return JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

/** What the app needs from a dump (~4 MB of JSON): about 1 KB, read once and kept in the cache file. */
function digest(file, raw) {
  const attr = raw.attr || {};
  const ua = raw.ua || attr["navigator.userAgent"] || "";
  const { locale, languages } = parseLang(raw.lang);
  const width = Number(attr["screen.width"] || raw.width || 1920);
  const height = Number(attr["screen.height"] || raw.height || 1080);
  return {
    file,
    chromeVersion: (ua.match(/(?:Chrome|Firefox)\/([\d.]+)/) || [])[1] || "",
    userAgent: ua,
    platform: attr["navigator.platform"] || "Win32",
    locale,
    languages,
    hardwareConcurrency: Number(attr.hardwareConcurrency || 8),
    deviceMemory: Number(attr.deviceMemory || 8),
    maxTouchPoints: Number(attr.maxTouchPoints || 0),
    vendor: attr["navigator.vendor"] || "Google Inc.",
    appVersion: attr["navigator.appVersion"] || "",
    viewport: { width, height, deviceScaleFactor: Number(attr["window.devicePixelRatio"] || 1) || 1 },
    screen: {
      width,
      height,
      availWidth: Number(attr["screen.availWidth"] || width),
      availHeight: Number(attr["screen.availHeight"] || height),
      colorDepth: Number(attr["screen.colorDepth"] || 24),
      pixelDepth: Number(attr["screen.pixelDepth"] || 24),
    },
    webgl: {
      vendor: raw.webgl_properties?.unmaskedVendor || "Google Inc. (Intel)",
      renderer:
        raw.webgl_properties?.unmaskedRenderer ||
        "ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    },
    userAgentData: decodeUserAgentData(raw.useragentdata),
  };
}

/** A dump that can't be read: listed with its error, never given to a profile. */
const damaged = (file, err) => ({ ...digest(file, {}), error: err.message });

/** A dump's digest: from the cache, or read from the file once. */
function readDigest(file) {
  const cache = loadCache();
  if (!cache.has(file)) {
    try {
      cache.set(file, digest(file, loadFptRaw(file)));
    } catch (err) {
      cache.set(file, damaged(file, err));
    }
    scheduleSaveCache();
  }
  return cache.get(file);
}

/**
 * The fingerprint a record stores. It holds no timezone: looking one up through the proxy took up
 * to 5 s per profile with the store locked, and nothing read it. Every launch asks the proxy's
 * exit for the real one (worker_runner.js exitGeo).
 */
function buildFingerprint(file) {
  const fp = readDigest(file);
  if (fp.error) throw new Error(`${file} can't be read: ${fp.error}`);
  return structuredClone(fp);
}

const CACHE_FILE = path.resolve(__dirname, "..", "..", "data", "fingerprints.json");
let memoryCache = null;
let saveTimer = null;

function loadCache() {
  if (memoryCache) return memoryCache;
  memoryCache = new Map();
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const data = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
      for (const [k, v] of Object.entries(data)) {
        memoryCache.set(k, v);
      }
    }
  } catch {}
  return memoryCache;
}

function scheduleSaveCache() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      // A damaged dump is tried again next start: it may have been half copied.
      writeFileAtomic(CACHE_FILE, JSON.stringify(Object.fromEntries([...memoryCache].filter(([, fp]) => !fp.error))));
    } catch {
      // only a cache
    }
  }, 1000);
  saveTimer.unref();
}

function parseFilenameMeta(file) {
  const parts = file.replace(/\.json(\.gz)?$/, "").split("_");
  const hash = parts[0] || file;
  const country = parts[1] || "GLOBAL";
  const browserCode = parts[2] || "C";
  const browserName = browserCode === "F" ? "Firefox" : "Chrome";
  return {
    shortId: hash.slice(0, 8),
    country,
    browserName,
  };
}

/** A software renderer (SwiftShader, llvmpipe, Basic Render): real computers almost never show one. */
const softwareGpu = (renderer) => /swiftshader|llvmpipe|basic render|software/i.test(renderer || "");

/** One row of the fingerprint list. */
function inspectFingerprint(file) {
  const fp = readDigest(file);
  return {
    file,
    ...parseFilenameMeta(file),
    format: file.endsWith(".gz") ? "json.gz" : "json",
    userAgent: fp.userAgent,
    chromeVersion: fp.chromeVersion,
    platform: fp.platform,
    viewport: `${fp.viewport.width}x${fp.viewport.height}`,
    webglVendor: fp.webgl.vendor,
    webglRenderer: fp.webgl.renderer,
    softwareGpu: softwareGpu(fp.webgl.renderer),
    hardwareConcurrency: fp.hardwareConcurrency,
    deviceMemory: fp.deviceMemory,
    lang: fp.languages.join(","),
    ...(fp.error && { error: fp.error }),
  };
}

/** Deletes dumps for good. Only names the list has, so no path leads out of the folder. */
async function deleteFingerprints(files) {
  const listed = new Set(listFptFiles());
  const failed = [];
  let deleted = 0;
  for (const file of new Set(files)) {
    if (!listed.has(file)) continue;
    try {
      await fs.promises.unlink(path.join(FPTS_DIR, file));
      loadCache().delete(file);
      deleted += 1;
    } catch (err) {
      failed.push({ file, error: err.message });
    }
  }
  if (deleted) scheduleSaveCache();
  return { deleted, failed };
}

let warming = null;

/**
 * Reads every dump not in the cache yet, unzipping off the main thread, so the server answers
 * meanwhile. Resolves at once when there is nothing to read; calls share one run.
 */
function warmFingerprintsCache() {
  const cache = loadCache();
  const todo = listFptFiles().filter((f) => !cache.has(f));
  if (!todo.length) return warming || Promise.resolve();
  const next = async () => {
    for (let file; (file = todo.pop()); ) {
      try {
        const buf = await fs.promises.readFile(path.join(FPTS_DIR, file));
        cache.set(file, digest(file, JSON.parse(file.endsWith(".gz") ? await gunzip(buf) : buf)));
      } catch (err) {
        cache.set(file, damaged(file, err));
      }
      scheduleSaveCache();
    }
  };
  return (warming ??= Promise.all([next(), next(), next(), next()]).finally(() => (warming = null)));
}

module.exports = {
  FPTS_DIR,
  listFptFiles,
  loadFptRaw,
  inspectFingerprint,
  softwareGpu,
  warmFingerprintsCache,
  buildFingerprint,
  deleteFingerprints,
};
