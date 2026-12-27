// POST /api/sessions/:id/leakcheck on real headless Stealth Firefox profiles: canvas, graphics card
// and audio are steady, the same after a restart, and another profile looks like another device.
// In-process server on port 3021; the qa- records live in memory, the profiles in os.tmpdir().
//
//   node backend/test/profile_check.js
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
process.chdir(ROOT);
process.argv.push("--no-open", "--no-terminal");
const PORT = 3021;
process.env.PORT = String(PORT);
const { server } = require(path.join(ROOT, "backend/src/server.js"));
const orchestrator = require(path.join(ROOT, "backend/src/orchestrator.js"));
const manager = require(path.join(ROOT, "backend/src/manager.js"));
const { launchWorker } = require(path.join(ROOT, "backend/src/worker_runner.js"));

const FAKE = {};
for (const [i, id] of ["qa-check-one", "qa-check-two"].entries()) FAKE[id] = { id, seed: 4001 + i * 977, tabs: [], userDataDir: path.join(os.tmpdir(), id) };
const real = { getSession: manager.getSession, listSessions: manager.listSessions, saveSessionPatch: manager.saveSessionPatch };
manager.getSession = (id) => FAKE[id] || real.getSession(id);
manager.listSessions = () => Object.values(FAKE);
manager.saveSessionPatch = async (id, patch) => Object.assign(FAKE[id], patch);

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? "  — " + detail : ""}`);
};
const DEVICE = ["canvas", "webgl", "audio"];

async function runOnce(id) {
  const handle = await launchWorker(FAKE[id], { headless: true, url: "about:blank" });
  orchestrator.live.set(id, { id, handle, startedAt: new Date().toISOString(), url: "about:blank" });
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/sessions/${id}/leakcheck`, { method: "POST", headers: { Host: `127.0.0.1:${PORT}`, "X-SMP": "1" } });
    const json = await res.json();
    if (!json.rows) throw new Error(JSON.stringify(json));
    if (process.argv.includes("-v")) for (const r of json.rows) console.log(`      ${r.status}  ${r.label}: ${r.value}  ${r.note}`);
    return { ...Object.fromEntries(json.rows.map((r) => [r.key, r])), ids: FAKE[id].leakCheck.device };
  } finally {
    orchestrator.live.delete(id);
    await handle.close();
    await handle.exited;
  }
}

server.listen(PORT, "127.0.0.1", async () => {
  try {
    const [first, other] = await Promise.all([runOnce("qa-check-one"), runOnce("qa-check-two")]);
    check("no proxy: the real IP is reported as visible", first.ipv4.status === "fail", first.ipv4.note);
    for (const k of DEVICE) check(`${k}: read, and steady when read twice`, first[k].status === "pass" && first.ids[k], `${first[k].value} ${first[k].note}`);
    check("device: page and background scripts agree", first.device.status === "pass", first.device.note);
    check("another profile is another device", DEVICE.some((k) => first.ids[k] !== other.ids[k]) && !/Looks the same/.test(other.device.note), JSON.stringify([first.ids, other.ids]));

    const again = await runOnce("qa-check-one");
    for (const k of DEVICE) check(`${k}: the same after a restart`, again.ids[k] === first.ids[k] && again[k].note === "Same as last time", `${first.ids[k]} → ${again.ids[k]} (${again[k].note})`);

    FAKE["qa-check-two"].leakCheck.device = { ...again.ids };
    FAKE["qa-check-one"].leakCheck.device.canvas = "0000000000";
    const changed = await runOnce("qa-check-one");
    check("a changed canvas is pointed out", changed.canvas.status === "warn" && /Not the same/.test(changed.canvas.note), changed.canvas.note);
    check("a profile that looks like another is pointed out", changed.device.status === "warn" && /qa-check-two/.test(changed.device.note), changed.device.note);
  } catch (e) {
    check("UNCAUGHT", false, e.stack);
  } finally {
    Object.assign(manager, real);
    for (const f of Object.values(FAKE)) {
      try {
        fs.rmSync(path.join(ROOT, "data", "cookies", `${f.id}.json`), { force: true });
        fs.rmSync(f.userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
      } catch (e) {
        check(`cleanup of ${f.id}`, false, e.message); // its browser is still closing
      }
    }
    process.exit(failed ? 1 : 0);
  }
});
