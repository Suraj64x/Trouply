// The device a Chromium profile shows (chromium_worker.py): a bound Chrome fingerprint's, else one
// made from the profile's seed, the same at every start. See ENGINE.md §7 "Fingerprints on Chromium".
const os = require("os");
const crypto = require("crypto");
const { softwareGpu } = require("./fingerprint");

// Real cards by WebGPU architecture, from Chrome-on-Windows fingerprints. A profile without a
// fingerprint file shows another card of the PC's own family, so what the card really draws and
// supports still fits its name; on a card that isn't here it shows the real one.
const GPUS = {
  nvidia: {
    pascal: ["GeForce GT 1030 (0x00001D01)", "GeForce GTX 1050 (0x00001C81)", "GeForce GTX 1050 Ti (0x00001C82)", "GeForce GTX 1060 3GB (0x00001C02)", "GeForce GTX 1060 6GB (0x00001C03)", "GeForce GTX 1070 Ti (0x00001B82)"],
    turing: ["GeForce GTX 1650 (0x00001F82)", "GeForce GTX 1650 (0x00002188)", "GeForce GTX 1650 (0x00001F91)", "GeForce GTX 1650 (0x00001F99)", "GeForce GTX 1650 Ti (0x00001F95)", "GeForce GTX 1660 (0x00002184)", "GeForce GTX 1660 SUPER (0x000021C4)", "GeForce GTX 1660 Ti (0x00002182)", "GeForce RTX 2060 (0x00001F08)", "GeForce RTX 2060 (0x00001F15)", "GeForce RTX 2070 SUPER (0x00001E84)"],
    ampere: ["GeForce RTX 3050 (0x00002584)", "GeForce RTX 3050 Laptop GPU (0x000025A2)", "GeForce RTX 3060 (0x00002504)", "GeForce RTX 3060 (0x00002544)", "GeForce RTX 3060 Laptop GPU (0x00002520)", "GeForce RTX 3060 Ti (0x00002489)", "GeForce RTX 3070 (0x00002484)", "GeForce RTX 3070 (0x00002488)", "GeForce RTX 3080 (0x00002206)"],
    lovelace: ["GeForce RTX 4050 Laptop GPU (0x000028E1)", "GeForce RTX 4060 (0x00002882)", "GeForce RTX 4060 Laptop GPU (0x000028A0)", "GeForce RTX 4060 Ti (0x00002803)", "GeForce RTX 4070 (0x00002786)", "GeForce RTX 4070 SUPER (0x00002783)", "GeForce RTX 4070 Ti (0x00002782)", "GeForce RTX 4070 Laptop GPU (0x00002860)"],
    blackwell: ["GeForce RTX 5060 (0x00002D05)", "GeForce RTX 5060 Ti (0x00002D04)", "GeForce RTX 5080 (0x00002C02)"],
  },
  intel: {
    "gen-9": ["HD Graphics 520 (0x00001916)", "HD Graphics 530 (0x00001912)", "HD Graphics 620 (0x00005916)", "HD Graphics 630 (0x00005912)", "UHD Graphics (0x00009B41)", "UHD Graphics (0x00009BC4)", "UHD Graphics 620 (0x00003EA0)", "UHD Graphics 620 (0x00005917)", "UHD Graphics 630 (0x00003E92)", "UHD Graphics 630 (0x00009BC5)", "UHD Graphics 630 (0x00009BC8)"],
    "gen-12lp": ["Iris(R) Xe Graphics (0x000046A6)", "Iris(R) Xe Graphics (0x000046A8)", "Iris(R) Xe Graphics (0x00009A49)", "Iris(R) Xe Graphics (0x0000A7A0)", "Iris(R) Xe Graphics (0x0000A7A1)", "UHD Graphics (0x000046A3)", "UHD Graphics (0x00009A68)", "UHD Graphics (0x00009A78)", "UHD Graphics (0x0000A78B)", "UHD Graphics 730 (0x00004692)", "UHD Graphics 770 (0x00004680)"],
  },
  amd: {
    "gcn-5": ["AMD Radeon(TM) Graphics (0x00001636)", "AMD Radeon(TM) Graphics (0x00001638)", "AMD Radeon(TM) Graphics (0x0000164C)", "AMD Radeon (TM) Graphics (0x000015E7)", "AMD Radeon(TM) Vega 3 Graphics (0x000015D8)", "AMD Radeon(TM) Vega 8 Graphics (0x000015D8)", "AMD Radeon(TM) Vega 11 Graphics (0x000015D8)"],
    "rdna-2": ["AMD Radeon(TM) Graphics (0x00001506)", "AMD Radeon(TM) Graphics (0x0000164E)", "AMD Radeon(TM) Graphics (0x00001681)", "AMD Radeon(TM) 680M (0x00001681)", "AMD Radeon RX 6600 (0x000073FF)", "AMD Radeon RX 6600 XT (0x000073FF)"],
    "rdna-3": ["AMD Radeon 760M Graphics (0x000015BF)", "AMD Radeon(TM) 780M (0x000015BF)", "AMD Radeon(TM) 780M (0x00001900)"],
  },
};
const PREFIX = { nvidia: "NVIDIA, NVIDIA ", intel: "Intel, Intel(R) ", amd: "AMD, " };
const CORES = [4, 6, 8, 8, 12, 12, 16, 16, 20];

/** The parts of the WebGPU adapter a renderer string tells: { vendor, architecture } ("" = not known, as Chrome says it). */
function adapterOf(renderer) {
  const maker = /NVIDIA/i.test(renderer) ? "nvidia" : /Intel/i.test(renderer) ? "intel" : /AMD|Radeon/i.test(renderer) ? "amd" : "";
  const id = /\(0x[0-9A-F]{8}\)/i.exec(renderer)?.[0];
  const architecture = Object.keys(GPUS[maker] || {}).find((a) => id && GPUS[maker][a].some((g) => g.endsWith(id))) || "";
  return { vendor: maker, architecture };
}

/**
 * The parts of a bound fingerprint a Chromium browser can wear coherently, or null. Only a
 * Chrome-on-Windows dump qualifies (this host is Windows); the browser brand and version always
 * stay the real binary's, so the UA string and brands never come from here.
 */
function chromiumFingerprint(record) {
  const fp = record.fingerprint;
  const ua = String(fp?.userAgent || "");
  if (!/Chrome\//.test(ua) || /Firefox\//.test(ua) || !/Windows/.test(ua)) return null;
  const uad = fp.userAgentData && fp.userAgentData.platform === "Windows" ? fp.userAgentData : null;
  const gpu = fp.webgl?.renderer || "";
  // Never claim a software renderer.
  const webgl = fp.webgl?.vendor && gpu && !softwareGpu(gpu) ? fp.webgl : undefined;
  return {
    platform: fp.platform || "Win32",
    uad: uad && {
      platform: "Windows",
      platformVersion: uad.platformVersion,
      architecture: uad.architecture,
      bitness: uad.bitness,
      model: uad.model || "",
      mobile: Boolean(uad.mobile),
      wow64: Boolean(uad.wow64),
    },
    hardwareConcurrency: Number(fp.hardwareConcurrency) || undefined,
    // The values a real Chrome can report.
    deviceMemory: [0.25, 0.5, 1, 2, 4, 8, 16, 32].includes(Number(fp.deviceMemory)) ? Number(fp.deviceMemory) : undefined,
    screen: fp.screen,
    dpr: fp.viewport?.deviceScaleFactor,
    languages: fp.languages,
    webgl,
    adapter: webgl && adapterOf(gpu),
  };
}

/** What a profile shows: its fingerprint's device, or its own, and always its own text rendering. */
function deviceOf(record, seed) {
  const byte = crypto.createHash("sha256").update(`device:${seed}`).digest();
  // How Windows' ClearType tuner may be set (contrast 0.2-1, gamma 1.4-2.2): the browser itself then
  // draws text, and with it the canvas, a little differently, in pages and workers alike.
  const text = [(20 + (byte[0] % 17) * 5) / 100, (140 + (byte[1] % 17) * 5) / 100];
  const fp = chromiumFingerprint(record);
  if (fp) return { ...fp, text };
  return {
    hardwareConcurrency: CORES[byte[2] % CORES.length],
    // performance.memory tells 16 GB and more from less, so a smaller PC keeps its own.
    deviceMemory: os.totalmem() > 15 * 2 ** 30 ? [16, 32][byte[3] % 2] : undefined,
    // Every family with this profile's card first: the worker takes the one of the family the real
    // card belongs to (chromium_worker.py own_card()).
    gpus: Object.fromEntries(
      Object.entries(GPUS).flatMap(([maker, archs]) =>
        Object.entries(archs).map(([a, list]) => {
          const at = byte[4] % list.length;
          return [`${maker}/${a}`, [...list.slice(at), ...list.slice(0, at)].map((g) => PREFIX[maker] + g)];
        })
      )
    ),
    text,
  };
}

module.exports = { chromiumFingerprint, deviceOf };
