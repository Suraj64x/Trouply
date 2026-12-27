// The browsers a profile can run on. See README.md in this folder for deps, ENGINE.md §7.
//
//   GET    /api/browsers              { default, browsers: [entry] }   (detection cached 60 s)
//   POST   /api/browsers/custom       { path, name? } → the new entry (400 bad path/not a browser, 409 duplicate)
//   DELETE /api/browsers/custom/:id   → { ok } (404 unknown, 409 "used by N profiles")
//   POST   /api/browsers/:id/install  starts a download (browser_downloads.js CATALOG); it goes on as
//                                     `browsers` broadcasts { id, state: download|check|unpack|done|error, done?, total?, error? }
//   DELETE /api/browsers/:id/install  stops that download, or deletes the installed browser
const browsers = require("../browsers");
const downloads = require("../browser_downloads");

module.exports = function register(app, deps) {
  const { orchestrator, manager, appSettings, readApp } = deps;

  // The last detected list, for the synchronous settings validator below.
  let known = null;
  const listing = () => browsers.list().then((l) => (known = l));
  listing().catch(() => {});

  // The engine new profiles start on (Settings → Browsers). manager.createSessionRecord reads it,
  // so every way of creating a profile — single, batch, CSV, templates, imports — follows it.
  appSettings.register("defaultBrowser", browsers.fallbackBrowser(), (v) => {
    const id = String(v || "").trim();
    if (!id || id.length > 80) throw new Error("defaultBrowser must be a browser id from GET /api/browsers");
    if (known) {
      const b = known.find((x) => x.id === id);
      if (!b) throw new Error(`unknown browser "${id}"`);
      if (!b.installed) throw new Error(`${b.name} is not installed`);
    }
    return id;
  });

  app.get("/api/browsers", async (req, res) => {
    const list = await listing();
    const wanted = readApp().defaultBrowser;
    // A default that was uninstalled falls back to one that is here rather than failing creates.
    const def = list.some((b) => b.id === wanted && b.installed) ? wanted : browsers.fallbackBrowser();
    res.json({ default: def, browsers: list });
  });

  // Bulk "Browser…": same rules as PATCH — a known, installed engine, and never while running.
  deps.bulk.browser = async (rec, value) => {
    const id = await browsers.validId(value);
    if (orchestrator.live.has(rec.id) || orchestrator.queue.includes(rec.id) || orchestrator.starting.has(rec.id)) {
      throw new Error("running — stop it before changing its browser");
    }
    if ((rec.browser || browsers.DEFAULT_BROWSER) === id) return rec;
    return manager.saveSessionPatch(rec.id, { browser: id });
  };

  app.post("/api/browsers/custom", async (req, res) => {
    try {
      const added = await browsers.addCustom({ path: req.body?.path, name: req.body?.name });
      deps.log("info", "BROWSER", `Added custom browser: ${added.name} (${added.path})`);
      res.json(added);
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  app.post("/api/browsers/:id/install", async (req, res) => {
    const b = downloads.CATALOG.find((x) => x.id === req.params.id);
    if (!b) return res.status(404).json({ error: "that browser can't be downloaded from here" });
    // Refusals (already there, no space) come out before the first await that takes time.
    let answered = false;
    const answer = (code, body) => !answered && ((answered = true), res.status(code).json(body));
    try {
      await downloads.install(b.id, (p) => {
        if (!answered) deps.log("info", "BROWSER", `Downloading ${b.name} ${b.version}`);
        answer(200, { ok: true });
        deps.broadcast("browsers", { id: b.id, ...p });
      });
      deps.log("success", "BROWSER", `${b.name} ${b.version} is installed`);
      deps.broadcast("browsers", { id: b.id, state: "done" });
    } catch (err) {
      if (answered) {
        const stopped = err.status === 409;
        deps.log(stopped ? "info" : "error", "BROWSER", stopped ? `${b.name} download stopped` : `${b.name} was not installed: ${err.message}`);
        deps.broadcast("browsers", { id: b.id, state: stopped ? "stopped" : "error", error: err.message });
      }
      answer(err.status || 500, { error: err.message });
    }
  });

  app.delete("/api/browsers/:id/install", (req, res) => {
    const { id } = req.params;
    try {
      if (downloads.progress(id)) downloads.cancel(id);
      else {
        if ([...orchestrator.live.keys(), ...orchestrator.starting.keys()].some((s) => manager.getSession(s)?.browser === id)) {
          return res.status(409).json({ error: `${browsers.nameOf(id)} is running, stop its profiles first` });
        }
        downloads.remove(id);
        if (readApp().defaultBrowser === id) appSettings.write({ defaultBrowser: browsers.fallbackBrowser() });
        deps.log("info", "BROWSER", `Deleted ${browsers.nameOf(id)}`);
        deps.broadcast("browsers", { id, state: "removed" });
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  app.delete("/api/browsers/custom/:id", async (req, res) => {
    const id = req.params.id;
    const usedBy = [...deps.manager.listSessions(), ...deps.manager.listTrash()].filter((s) => s.browser === id).length;
    try {
      await browsers.removeCustom(id, usedBy);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
    deps.log("info", "BROWSER", `Removed custom browser ${id}`);
    res.json({ ok: true });
  });
};
