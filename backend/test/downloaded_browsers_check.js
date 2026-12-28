// Trouply Chromium and ABS, as the panel downloaded them (Settings → Browsers), launched the way the
// app does it behind a test proxy that claims a New York exit: what a page sees, every socket the
// browser opens, WebRTC, name lookups, a restart, a second profile, scripts and the bound
// fingerprint. One run without a proxy shows that those traps do catch something.
// Needs the internet (example.com). A browser that is not downloaded is skipped.
//
//   node backend/test/downloaded_browsers_check.js [trouply-chromium|abs] [-v] [--window]
//
// --window also opens Trouply Chromium and ABS with their window, once.
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
process.chdir(path.resolve(__dirname, "..", ".."));
const { launchWorker, findPythonExe } = require("../src/worker_runner.js");
const browsers = require("../src/browsers.js");

const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const verbose = process.argv.includes("-v");
const EXIT = { ip: "203.0.113.7", tz: "America/New_York", lat: 40.71, lon: -74.01 };
let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok && !verbose ? "" : `  — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
};

/** A proxy whose exit is EXIT for the geo services, and that writes down every host asked for. */
function testProxy(geo) {
  const hosts = [];
  const server = http.createServer((req, res) => {
    const host = new URL(req.url).hostname;
    if (host === "ip-api.com") return res.end(JSON.stringify({ status: "success", query: geo.ip, countryCode: "US", timezone: geo.tz, lat: geo.lat, lon: geo.lon }));
    hosts.push(host);
    res.writeHead(502).end();
  });
  server.on("connect", (req, sock) => {
    const [host, port] = req.url.split(":");
    sock.on("error", () => {});
    if (host === "ipinfo.io") return sock.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    hosts.push(host);
    if (host.endsWith(".bash.ws")) return sock.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    const up = net.connect(Number(port), host, () => (sock.write("HTTP/1.1 200 OK\r\n\r\n"), up.pipe(sock), sock.pipe(up)));
    up.on("error", () => sock.destroy());
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ hosts, server, port: server.address().port })));
}

/** Every address outside this PC that a process called one of `names`, run from a path with `folder`
 *  in it, connects to, until stopped. */
function watchSockets(names, folder = "") {
  const code = `
import psutil, time
names, folder, seen, owner = ${JSON.stringify(names)}, ${JSON.stringify(folder)}, set(), {}
while True:
    for c in psutil.net_connections("inet"):
        if c.raddr and c.pid and not c.raddr.ip.startswith("127.") and c.raddr.ip != "::1":
            if c.pid not in owner:
                try:
                    p = psutil.Process(c.pid); owner[c.pid] = p.name() if folder in p.exe() else ""
                except psutil.Error: continue
            k = f"{owner[c.pid]} -> {c.raddr.ip}:{c.raddr.port}"
            if owner[c.pid] in names and k not in seen: seen.add(k); print(k, flush=True)
    time.sleep(0.03)`;
  const p = spawn(findPythonExe(), ["-c", code], { windowsHide: true });
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => console.log(`      socket watch: ${d}`));
  return () => (p.kill(), out.trim().split(/\r?\n/).filter(Boolean));
}

/** The resolvers that asked for <n>.<id>.bash.ws. The test proxy refuses those names without looking
 *  them up, so behind it anyone who asked was sent by this PC. */
const lookups = async (id) => {
  const seen = await (await fetch(`https://bash.ws/dnsleak/test/${id}?json`)).json();
  return Array.isArray(seen) ? seen.filter((x) => x.type === "dns").map((x) => x.ip) : []; // it answers { error } when nobody asked
};

const PAGE = `async (name) => {
  const o = {};
  const t = async (k, f) => { try { o[k] = await Promise.race([f(), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 7000))]); } catch (e) { o[k] = 'ERR ' + e.message; } };
  const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].slice(0, 5).map((b) => b.toString(16)).join('');
  const who = 'JSON.stringify([navigator.userAgent, navigator.platform, navigator.hardwareConcurrency, navigator.languages, Intl.DateTimeFormat().resolvedOptions().timeZone, new Date(2026, 0, 1).getTimezoneOffset()])';
  await t('page', () => JSON.parse(eval(who)));
  await t('worker', () => new Promise((r, j) => { const w = new Worker(URL.createObjectURL(new Blob(['postMessage(' + who + ')']))); w.onmessage = (e) => r(JSON.parse(e.data)); w.onerror = () => j(new Error('worker')); }));
  await t('screen', () => [screen.width, screen.height, devicePixelRatio, innerWidth, innerHeight]);
  await t('canvas', async () => { const c = document.createElement('canvas'); c.width = 260; c.height = 60; const g = c.getContext('2d'); g.font = '17px Arial'; g.fillText('Profile check', 4, 20); return [await hash(c.toDataURL()), await hash(c.toDataURL())]; });
  await t('gpu', () => { const g = document.createElement('canvas').getContext('webgl'); const i = g && g.getExtension('WEBGL_debug_renderer_info'); return g ? g.getParameter(i ? i.UNMASKED_RENDERER_WEBGL : g.RENDERER) : null; });
  await t('fonts', async () => { const c = document.createElement('canvas').getContext('2d'); const w = (f) => { c.font = '40px ' + f; return c.measureText('mmmmmmmmmmlli').width; }; const b = w('monospace'); return ['Arial', 'Calibri', 'Cambria', 'Gadugi', 'Bahnschrift', 'Ebrima', 'Javanese Text', 'Leelawadee UI', 'Aptos', 'Meiryo', 'SimSun'].filter((f) => w("'" + f + "', monospace") !== b).join(); });
  await t('position', () => new Promise((r) => navigator.geolocation.getCurrentPosition((p) => r([p.coords.latitude, p.coords.longitude]), (e) => r('denied ' + e.code))));
  await t('webdriver', () => navigator.webdriver);
  await t('features', () => ('fence' in window) + ' ' + ('globalPrivacyControl' in navigator)); // Chrome 159 without experiments: true false
  for (const [rel, n] of [['dns-prefetch', '1'], ['preconnect', '2']]) { const l = document.createElement('link'); l.rel = rel; l.href = 'https://' + n + '.' + name; document.head.append(l); }
  await t('lookup', () => Promise.all(['3', '4', '5'].map((n) => fetch('https://' + n + '.' + name + '/', { mode: 'no-cors' }).catch(() => {}))).then(() => 'ok'));
  await t('rtc', async () => {
    if (typeof RTCPeerConnection === 'undefined') return [];
    const c = []; const p = new RTCPeerConnection({ iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] }); p.createDataChannel('x');
    p.onicecandidate = (e) => e.candidate && c.push(e.candidate.candidate);
    await p.setLocalDescription(await p.createOffer());
    await new Promise((r) => { setTimeout(r, 5000); p.onicegatheringstatechange = () => p.iceGatheringState === 'complete' && r(); });
    p.close(); return c;
  });
  return o;
}`;

const LAN = Object.values(os.networkInterfaces()).flat().find((a) => a.family === "IPv4" && !a.internal)?.address || "127.0.0.1";

async function run(record, { proxy, extra, headless = true } = {}) {
  const t = Date.now();
  const rec = { ...record, ...(proxy && { proxy: { scheme: "http", host: "127.0.0.1", port: proxy.port } }) };
  let handle;
  try {
    handle = await launchWorker(rec, { headless });
  } catch (err) {
    return { refused: err.message };
  }
  try {
    const ready = Date.now() - t;
    await handle.rpc("goto", { url: "https://example.com/" }, 40000);
    const id = crypto.randomBytes(8).toString("hex");
    const seen = await handle.rpc("eval", { code: PAGE, arg: `${id}.bash.ws` }, 60000);
    const more = extra ? await extra(handle) : {};
    return { ...seen, ...more, ready, dns: await lookups(id), exitIp: handle.exitIp };
  } finally {
    const c = Date.now();
    await handle.close();
    await handle.exited;
    if (verbose) console.log(`      closed in ${Date.now() - c} ms`);
  }
}

/** What scripts of the app rely on. */
const SCRIPTS = async (h) => {
  const out = {};
  await h.rpc("eval", { code: "() => { document.body.innerHTML = '<input id=a><button id=b onclick=\"window.hit=(window.hit||0)+1\">Go</button>'; }" });
  await h.rpc("fill", { selector: "#a", value: "one" });
  await h.rpc("human_type", { selector: "#a", text: " two", forceCorrect: true }).catch((e) => (out.humanType = e.message));
  await h.rpc("click", { selector: "#b" }).catch((e) => (out.click = e.message));
  await h.rpc("human_click", { selector: "#b" }).catch((e) => (out.humanClick = e.message));
  out.typed = await h.rpc("eval", { code: "() => document.querySelector('#a').value" });
  out.hits = await h.rpc("eval", { code: "() => window.hit" });
  await h.rpc("add_cookies", { cookies: [{ name: "smp", value: "1", domain: "example.com", path: "/", expires: Math.floor(Date.now() / 1000) + 86400 }] });
  out.cookies = (await h.rpc("cookies")).map((c) => c.name);
  out.wrote = await h.rpc("eval", { code: "() => { const b = localStorage.getItem('k'); localStorage.setItem('k', 'v'); return b; }" });
  const shot = path.join(os.tmpdir(), "qa-shot.png");
  out.shot = await h.rpc("screenshot", { path: shot }).then(() => fs.statSync(shot).size, (e) => e.message);
  fs.rmSync(shot, { force: true });
  return out;
};

const profile = (id, seed, browser, more = {}) => ({ id, seed, browser, tabs: [], userDataDir: path.join(os.tmpdir(), id), ...more });
const FPT = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36", screen: { width: 1536, height: 864 }, viewport: { width: 1536, height: 730, deviceScaleFactor: 1.25 }, hardwareConcurrency: 8, deviceMemory: 8, languages: ["en-US", "en"] };

let realIp = null;
async function common(name, one, again, other, sockets, bare, bareSockets) {
  realIp ||= (await (await fetch("https://api.ipify.org?format=json")).json()).ip;
  check(`${name}: without a proxy the socket and lookup traps do catch it`, bareSockets.length && bare.dns.length, [bare.refused, bareSockets.length, bare.dns.length]);
  check(`${name}: names are looked up by the proxy only`, !one.dns.length && !again.dns.length && !other.dns.length, [one.dns, again.dns, other.dns]);
  check(`${name}: nothing leaves this PC around the proxy`, !sockets.length, sockets);
  check(`${name}: WebRTC names no address of this PC`, ![LAN, realIp].some((ip) => JSON.stringify(one.rtc).includes(ip)) && !/ERR/.test(one.rtc), one.rtc);
  check(`${name}: page and worker tell the same story`, JSON.stringify(one.page) === JSON.stringify(one.worker), [one.page, one.worker]);
  check(`${name}: canvas is steady when read twice`, one.canvas[0] === one.canvas[1], one.canvas);
  check(`${name}: navigator.webdriver is off`, one.webdriver === false, one.webdriver);
  check(`${name}: scripts fill, type, click, set cookies and take pictures`, one.typed === "one two" && one.hits === 2 && one.cookies.includes("smp") && one.shot > 1000, [one.typed, one.hits, one.cookies, one.shot, one.humanType, one.click, one.humanClick]);
  check(`${name}: the same device after a restart`, ["page", "screen", "gpu", "fonts"].every((k) => JSON.stringify(one[k]) === JSON.stringify(again[k])), ["page", "screen", "gpu", "fonts"].map((k) => [one[k], again[k]]));
  check(`${name}: cookies and storage are there after a restart`, again.cookies.includes("smp") && again.wrote === "v", [again.cookies, again.wrote]);
  check(`${name}: another profile is another device`, ["screen", "canvas", "fonts", "page"].some((k) => JSON.stringify(one[k]) !== JSON.stringify(other[k])), [one.screen, other.screen, one.fonts, other.fonts]);
}

/** What only ABS changes by itself: brands, memory, sound. */
const ABS_PAGE = `async () => {
  const c = new OfflineAudioContext(1, 5000, 44100), o = c.createOscillator(), d = c.createDynamicsCompressor();
  o.type = 'triangle'; o.frequency.value = 1e4; o.connect(d); d.connect(c.destination); o.start(0);
  const sound = (await c.startRendering()).getChannelData(0).slice(4500).reduce((a, x) => a + Math.abs(x), 0);
  const gpu = navigator.gpu && (await navigator.gpu.requestAdapter());
  return { sound, memory: navigator.deviceMemory, brands: navigator.userAgentData.brands.map((b) => b.brand), webgpu: gpu && [gpu.info.vendor, gpu.info.architecture] };
}`;
const ABS_GPU = { vendor: "Google Inc. (NVIDIA)", renderer: "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 (0x00002184) Direct3D11 vs_5_0 ps_5_0, D3D11)" };

/** What the window's own bars take: ~95 px at 125 %, 151 with a warning bar (2026-12-27). */
const BARS = (h) => h.rpc("eval", { code: "({ bars: outerHeight - innerHeight })" });

const TESTS = {
  async "trouply-chromium"() {
    const id = "trouply-chromium";
    const exe = ["chrome.exe"]; // the user's own Chrome has the same name: only this folder counts
    const proxy = await testProxy(EXIT);
    const a = profile("qa-trouply-a", 5101, id);
    let stopWatch = watchSockets(exe, "TrouplyChromium");
    const [one, other] = await Promise.all([run(a, { proxy, extra: SCRIPTS }), run(profile("qa-trouply-b", 7202, id), { proxy })]);
    if (verbose) console.log(one);
    if (one.refused) return check(`${id}: starts`, false, one.refused);
    check(`${id}: timezone and language are the proxy's`, one.page[4] === EXIT.tz && one.page[5] === 300 && one.page[3][0] === "en-US", one.page);
    check(`${id}: WebRTC gives no address at all`, JSON.stringify(one.rtc) === "[]", one.rtc);
    check(`${id}: the features of Chrome ${one.page[0].match(/Chrome\/(\d+)/)[1]}, not the experiments of Chromium's developers`, one.features === "true false", one.features);
    check(`${id}: location is denied by default`, /^denied 1/.test(one.position), one.position);
    const [again, bound] = await Promise.all([run({ ...a, geolocation: "spoof" }, { proxy, extra: SCRIPTS }), run(profile("qa-trouply-c", 9303, id, { fingerprint: FPT }), { proxy })]);
    const sockets = stopWatch();
    stopWatch = watchSockets(exe, "TrouplyChromium");
    const bare = await run(profile("qa-trouply-d", 404, id));
    await common(id, one, again, other, sockets, bare, stopWatch());
    check(`${id}: without a proxy the WebRTC test does show the real IP`, JSON.stringify(bare.rtc).includes(realIp), bare.rtc);
    check(`${id}: location is the proxy's when allowed`, Math.abs(again.position[0] - EXIT.lat) < 0.2 && Math.abs(again.position[1] - EXIT.lon) < 0.2, again.position);
    check(`${id}: a bound fingerprint sets screen, scale and cores`, JSON.stringify(bound.screen?.slice(0, 3)) === "[1536,864,1.25]" && bound.page[2] === 8 && bound.worker[2] === 8, [bound.refused, bound.screen, bound.page]);
    console.log(`      ready in ${one.ready} ms, then ${again.ready} ms`);
    if (process.argv.includes("--window")) {
      const shown = await run(a, { proxy, headless: false, extra: BARS });
      const same = ["page", "screen", "gpu", "fonts", "canvas"].filter((k) => JSON.stringify(shown[k]?.slice(0, k === "screen" ? 3 : 99)) !== JSON.stringify(one[k]?.slice(0, k === "screen" ? 3 : 99)));
      check(`${id}: no warning bar about our flags in its window`, shown.bars < 125, shown.bars);
      check(`${id}: the same device with a window as without`, !same.length, same.map((k) => [one[k], shown[k]]));
      console.log(`      ready in ${shown.ready} ms with its window`);
    }
    proxy.server.close();
  },
  async abs() {
    const exe = ["chrome.exe"];
    const folder = path.join("engines", "ABS");
    const proxy = await testProxy(EXIT);
    const a = profile("qa-abs-a", 5101, "abs");
    const more = async (h) => ({ ...(await SCRIPTS(h)), ...(await h.rpc("eval", { code: ABS_PAGE }, 30000)) });
    let stopWatch = watchSockets(exe, folder);
    const [one, other] = await Promise.all([run(a, { proxy, extra: more }), run(profile("qa-abs-b", 7202, "abs"), { proxy, extra: more })]);
    if (verbose) console.log(one, other);
    if (one.refused) return check("abs: starts", false, one.refused);
    check("abs: timezone and language are the proxy's", one.page[4] === EXIT.tz && one.page[5] === 300 && one.page[3][0] === "en-US", one.page);
    check("abs: WebRTC gives no address at all", JSON.stringify(one.rtc) === "[]", one.rtc);
    check("abs: location is denied by default", /^denied 1/.test(one.position), one.position);
    check("abs: it calls itself Chrome, also without a window", /Chrome\/159\.0\.0\.0/.test(one.page[0]) && one.brands.includes("Google Chrome"), [one.page[0], one.brands]);
    check("abs: every profile draws in its own way", one.canvas[0] !== other.canvas[0], [one.canvas, other.canvas]);
    check("abs: every profile has a graphics card of its own, of this PC's family", one.gpu !== other.gpu && one.webgpu + "" === other.webgpu + "", [one.gpu, other.gpu, one.webgpu]);
    const [again, bound] = await Promise.all([run({ ...a, geolocation: "spoof" }, { proxy, extra: more }), run(profile("qa-abs-c", 9303, "abs", { fingerprint: { ...FPT, webgl: ABS_GPU } }), { proxy })]);
    const sockets = stopWatch();
    stopWatch = watchSockets(exe, folder);
    // From before 1.7: started without a card of its own, so it keeps showing the real one.
    const old = profile("qa-abs-d", 404, "abs");
    const oldFile = path.join(old.userDataDir, "abs-device.json");
    fs.mkdirSync(old.userDataDir, { recursive: true });
    fs.writeFileSync(oldFile, "{}");
    const bare = await run(old);
    check("abs: a profile that ran before keeps the card it had", bare.gpu && !JSON.parse(fs.readFileSync(oldFile, "utf8")).gpu_renderer, bare.gpu);
    await common("abs", one, again, other, sockets, bare, stopWatch());
    check("abs: canvas and sound come back after a restart", one.canvas[0] === again.canvas[0] && one.sound === again.sound, [one.canvas, again.canvas, one.sound, again.sound]);
    check("abs: location is the proxy's when allowed", Math.abs(again.position[0] - EXIT.lat) < 0.2 && Math.abs(again.position[1] - EXIT.lon) < 0.2, again.position);
    check("abs: a bound fingerprint sets screen, scale, cores and graphics card", JSON.stringify(bound.screen?.slice(0, 3)) === "[1536,864,1.25]" && bound.page[2] === 8 && bound.worker[2] === 8 && bound.gpu === ABS_GPU.renderer, [bound.refused, bound.screen, bound.page, bound.gpu]);
    console.log(`      ready in ${one.ready} ms, then ${again.ready} ms`);
    if (process.argv.includes("--window")) {
      const shown = await run(a, { proxy, headless: false, extra: BARS });
      const same = ["page", "screen", "gpu", "fonts", "canvas"].filter((k) => JSON.stringify(shown[k]?.slice(0, k === "screen" ? 3 : 99)) !== JSON.stringify(one[k]?.slice(0, k === "screen" ? 3 : 99)));
      check("abs: no warning bar about our flags in its window", shown.bars < 125, shown.bars);
      check("abs: the same device with a window as without", !same.length, same.map((k) => [one[k], shown[k]]));
      console.log(`      ready in ${shown.ready} ms with its window`);
    }
    proxy.server.close();
  },
};

(async () => {
  for (const id of only.length ? only : Object.keys(TESTS)) {
    const b = await browsers.find(id);
    if (!b?.installed) {
      console.log(`SKIP  ${id} is not downloaded`);
      continue;
    }
    await TESTS[id]().catch((e) => check(`${id}: UNCAUGHT`, false, e.stack));
    await new Promise((r) => setTimeout(r, 1500)); // its last files are let go
  }
  for (const f of fs.readdirSync(os.tmpdir()).filter((n) => /^qa-(trouply|abs)-[abcd]$/.test(n))) {
    fs.rmSync(path.join(os.tmpdir(), f), { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
    fs.rmSync(path.join("data", "cookies", `${f}.json`), { force: true });
  }
  process.exit(failed ? 1 : 0);
})();
