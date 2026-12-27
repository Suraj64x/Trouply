// A page may forward itself before it has loaded (a login or language redirect in script). goto
// must end on the page the tab lands on, and a script reading the tab meanwhile must get the new
// page. Stealth Firefox and Chrome, headless, scratch profiles without a proxy, a local server.
//
//   node backend/test/forward_check.js
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { launchWorker } = require("../src/worker_runner");

const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smp-forward-"));

const pages = {
  "/now": "<title>first</title><script>location.replace('/landed')</script><script src='/never.js'></script>",
  "/soon": "<title>first</title><script>setTimeout(() => location.replace('/landed'), 300)</script>",
  "/stuck": "<title>stuck</title><script src='/never.js'></script>",
};
const server = http.createServer((req, res) => {
  if (req.url === "/never.js") return; // its page never finishes
  res.setHeader("content-type", "text/html");
  if (req.url !== "/landed") return res.end(pages[req.url] || "");
  res.write("<title>landed</title>" + " ".repeat(2000)); // there at once, complete a bit later
  setTimeout(() => res.end("<p id=end>end</p>"), 700);
});
const READ = "document.title + ' ' + !!document.querySelector('#end')";

async function run(browser, site) {
  const name = browser || "stealth firefox";
  const profile = path.join(dir, name);
  const h = await launchWorker({ id: `qa-forward-${browser || "firefox"}`, seed: 4242, tabs: [], userDataDir: profile, ...(browser && { browser }) }, { headless: true, url: "about:blank" });
  const goto = (page, opts) => h.rpc("goto", { url: site + page, timeout: 15000, ...opts }, 30000).catch((e) => `ERROR ${e.message}`);
  try {
    for (const waitUntil of ["domcontentloaded", "load", "networkidle"]) {
      const at = await goto("/now", { waitUntil });
      const seen = await h.rpc("eval", { code: READ });
      check(`${name}: goto (${waitUntil}) ends on the page it was forwarded to`, at === `${site}/landed` && seen === "landed true", `${at} ${seen}`);
    }
    await goto("/soon");
    const read = await h.rpc("eval", { code: `() => new Promise((r) => setTimeout(() => r(${READ}), 600))` }).catch((e) => e.message);
    check(`${name}: a script reading the tab while it is forwarded gets the new page`, read === "landed true", read);
    const stuck = await goto("/stuck", { timeout: 2000 });
    check(`${name}: a page that never finishes is still an error`, /^ERROR/.test(stuck), stuck);
    const after = await goto("/landed");
    check(`${name}: the tab works normally afterwards`, after === `${site}/landed`, after);
  } finally {
    await h.close();
    await h.exited;
    fs.rmSync(path.join(__dirname, "../../data/cookies", `${h.id}.json`), { force: true }); // its shutdown cookie dump
  }
}

(async () => {
  try {
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    for (const browser of [undefined, "chrome"]) await run(browser, `http://127.0.0.1:${server.address().port}`);
  } catch (e) {
    check("UNCAUGHT", false, e.stack);
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
    } catch {}
    for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${!r.ok && r.detail ? "  — " + r.detail : ""}`);
    console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
    process.exit(results.every((r) => r.ok) ? 0 : 1);
  }
})();
