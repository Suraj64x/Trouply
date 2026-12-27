// Checks how backend/src/manager.js saves: many changes at once share a few writes and none is
// lost, every profile gets its own proxy and fingerprint, and a fingerprint without a real
// graphics card is given out last. Runs on a copy of backend/src in a temp folder, never on data/.
//
//   node backend/test/store_check.js
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smp-store-"));
const at = (...p) => path.join(dir, ...p);
const REAL = 60; // fingerprints with a real graphics card
const WEAK = 3;

(async () => {
  try {
    fs.cpSync(path.resolve(__dirname, "..", "src"), at("backend", "src"), { recursive: true });
    for (const d of ["data", "resources/fpts", "resources/proxies"]) fs.mkdirSync(at(d), { recursive: true });
    fs.writeFileSync(at("resources/proxies/proxies.txt"), Array.from({ length: 100 }, (_, i) => `203.0.113.${i + 1}:8080:qa:qa`).join("\n"));
    for (let i = 0; i < REAL + WEAK; i++) {
      const card = i < REAL ? "NVIDIA, NVIDIA GeForce RTX 3060" : "Microsoft, Microsoft Basic Render Driver";
      const dump = { ua: "Mozilla/5.0 Chrome/140.0.0.0", webgl_properties: { unmaskedRenderer: `ANGLE (${card} Direct3D11 vs_5_0 ps_5_0, D3D11)` } };
      fs.writeFileSync(at("resources/fpts", `${i < REAL ? "real" : "weak"}${i}_US_C.json.gz`), zlib.gzipSync(JSON.stringify(dump)));
    }

    const fsutil = require(at("backend/src/fsutil.js"));
    const write = fsutil.writeFileAtomic;
    let saves = 0;
    fsutil.writeFileAtomic = (file, ...rest) => (file.endsWith("sessions.json") && saves++, write(file, ...rest));
    const m = require(at("backend/src/manager.js"));
    const saved = () => Object.values(JSON.parse(fs.readFileSync(m.STORE_PATH, "utf8")).sessions);
    const unique = (list) => new Set(list).size === list.length;
    check("works on the copy, not on the real data", m.STORE_PATH.startsWith(dir), m.STORE_PATH);

    // 1. As many profiles at once as there are good fingerprints.
    const names = Array.from({ length: REAL }, (_, i) => `qa-${i}`);
    await Promise.all(names.map((n) => m.createSessionRecord(n, { mustBeNew: true })));
    let all = saved();
    check("60 profiles made at once are all on disk", all.length === REAL && names.every((n) => all.some((r) => r.id === n)), `${all.length}`);
    check("they share a few saves", saves < REAL / 2, `${saves} saves`);
    check("each has its own proxy", unique(all.map((r) => r.proxy.host)));
    check("each has its own fingerprint", unique(all.map((r) => r.fingerprintFile)));
    check("no weak fingerprint while a good one is free", all.every((r) => r.fingerprintFile.startsWith("real")));

    // 2. Then the weak ones, then a profile gets a device of its own from its seed (device.js).
    await Promise.all([1, 2, 3].map((i) => m.createSessionRecord(`qa-weak-${i}`)));
    check("weak fingerprints are used once nothing else is left", saved().filter((r) => r.fingerprintFile.startsWith("weak")).length === WEAK);
    const own = await m.createSessionRecord("qa-own-device");
    check("out of fingerprints: the profile is made without a file", own.id && !own.fingerprintFile && !own.fingerprint && saved().length === REAL + WEAK + 1, own);

    // 3. Changes to the same profiles from several callers at once, one of them wrong.
    saves = 0;
    const changes = await Promise.allSettled([
      ...names.map((n) => m.saveSessionPatch(n, { tags: ["ready"] })),
      m.saveSessionPatch("qa-nobody", { tags: ["x"] }),
      ...names.map((n, i) => m.saveSessionPatch(n, { notes: `note ${i}` })),
    ]);
    all = saved();
    check("120 changes at once: none lost", names.every((n, i) => { const r = all.find((x) => x.id === n); return r.tags?.[0] === "ready" && r.notes === `note ${i}`; }));
    check("a wrong one fails alone", changes.filter((c) => c.status === "rejected").length === 1);
    check("the changes share a few saves too", saves < REAL / 2, `${saves} saves`);

    // 4. One proxy per profile holds when two callers ask for the same one at once.
    const proxy = { scheme: "http", host: "198.51.100.9", port: 8080 };
    const twice = await Promise.allSettled([m.saveSessionPatch("qa-0", { proxy }), m.saveSessionPatch("qa-1", { proxy })]);
    check("the same proxy for two profiles at once: only one gets it", twice.map((t) => t.status).sort().join() === "fulfilled,rejected");

    // 5. Deleting fingerprints: the files go, profiles keep their values, nothing outside the folder is touched.
    const f = require(at("backend/src/fingerprint.js"));
    fs.writeFileSync(at("resources/keep.json"), "{}");
    const gone = await f.deleteFingerprints([...f.listFptFiles(), "../keep.json", "no-such.json"]);
    check("delete all fingerprints: every file is gone", gone.deleted === REAL + WEAK && !gone.failed.length && !f.listFptFiles().length, JSON.stringify(gone));
    check("a path out of the folder is ignored", fs.existsSync(at("resources/keep.json")));
    check("a profile keeps its fingerprint", m.getSession("qa-1").fingerprint.webgl.renderer.includes("NVIDIA"));

    // 6. The app's folder was renamed: the store still names the old place, the profiles are found in the new one.
    await m.trashSession("qa-2");
    const moved = JSON.parse(fs.readFileSync(m.STORE_PATH, "utf8"));
    const elsewhere = (p) => p.replace(dir, "D:\\old name");
    for (const r of [...Object.values(moved.sessions), ...Object.values(moved.trash)]) r.userDataDir = elsewhere(r.userDataDir);
    moved.trash["qa-2"].trashDir = elsewhere(moved.trash["qa-2"].trashDir);
    fs.writeFileSync(m.STORE_PATH, JSON.stringify(moved));
    check("app folder renamed: a profile keeps its browser data", m.getSession("qa-1").userDataDir === at("data/profiles/qa-1"), m.getSession("qa-1").userDataDir);
    await m.restoreSession("qa-2");
    check("app folder renamed: one from the trash comes back", fs.existsSync(at("data/profiles/qa-2")) && saved().every((r) => r.userDataDir.startsWith(dir)));
  } catch (e) {
    check("UNCAUGHT", false, e.stack);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${!r.ok && r.detail ? "  — " + r.detail : ""}`);
    console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
    process.exit(results.every((r) => r.ok) ? 0 : 1);
  }
})();
