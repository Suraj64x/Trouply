# Trouply guide

The details behind the [README](../README.md).

[Scripts](#-scripts) · [Connect your own code](#-connect-your-own-code) · [How we tested](#-how-we-tested) · [Commands](#-commands) · [How it is built](#-how-it-is-built)

## 📜 Scripts

Open **Automation**, write or pick a script, choose the profiles and press **Run**. The results come in per profile.

A **Page** script runs inside the current tab, like the DevTools console:

```js
return { title: document.title, links: document.links.length };
```

An **Automation** script drives the tab across pages:

```js
await page.goto('https://example.com');
await page.waitFor('h1');
await page.scroll(random(250, 700));
log('opened by', profile.id);
return await page.screenshot();   // shown as a small picture in the results
```

| Name | What is in it |
|---|---|
| `page` | `goto` `click` `fill` `type` `press` `waitFor` `scroll` `evaluate` `newTab` `screenshot` `url` `title` `cookies` (each takes `{ timeout }`) |
| `profile` | `id` `email` `notes` `tags` `proxy` |
| Helpers | `log(...)` `sleep(ms)` `random(min, max)`, also in page scripts |

An automation script stops after 10 minutes. A page script can also run on every page from the start, limited to the addresses and tags you choose.

> [!WARNING]
> Scripts have the same access to your PC as the app itself. Only run scripts you understand.

## 🔌 Connect your own code

Start a profile, ask for its address, and drive it with Playwright:

```js
import { chromium } from 'playwright';

const r = await fetch('http://127.0.0.1:47301/api/sessions/Shop%20North/cdp', {
  method: 'POST',
  headers: { 'X-SMP': '1' },
});
const { wsEndpoint } = await r.json();

const browser = await chromium.connectOverCDP(wsEndpoint);
const page = browser.contexts()[0].pages()[0];
console.log(await page.title());
```

The **API** page in the app has this example for your own profiles, also for cURL, Node.js and Selenium. The panel only accepts requests from this computer, so do not open it to a network.

## 🧪 How we tested

- **When:** 27 December 2026, through a US proxy.
- **Browsers:** Trouply Chromium 159.0.8154.112 and ABS 159.0.8154.113-6, both running without a visible window.
- **Picture:** the proxy's city is covered. Nothing else on the page was changed.
- **CreepJS:** both also got 0% stealth.
- **Our own leak test:** 19 of 19 checks for Trouply Chromium, 21 of 21 for ABS.
- **Not listed:** BrowserScan and EFF Cover Your Tracks did not finish loading in our runs.

What these results do not say:

- **Still shared:** two profiles on one PC can show the same 3D picture (WebGL), audio, fonts and screen size.
- **Canvas:** each profile draws in its own way, and BrowserLeaks calls that drawing unique. It keeps your profiles apart from each other. It does not make them blend in with everybody else.
- **No promise:** a good result today does not count for tomorrow or for another site.

## 💻 Commands

| Command | What it does |
|---|---|
| `npm run app` | Starts the Windows app |
| `npm start` | Starts the server and opens the panel in your browser, at `http://127.0.0.1:47301` |
| `npm run cli` | Opens the old terminal menu |
| `npm run build` | Builds the panel and `Trouply.exe` |
| `npm run build:ui` | Builds only the panel |
| `npm run build:exe` | Builds only `Trouply.exe` |
| `npm run selfcheck` | Checks that everything needed is there |
| `npm run build:setup` | Builds the setup into `release/` (needs [Inno Setup 6](https://jrsoftware.org/isinfo.php)) |

## 🧱 How it is built

Window → local server → one worker per profile → Chromium → local tunnel → your proxy. The tunnel holds the proxy password, so the browser never sees it.

```text
Trouply/
├── launcher/     the Windows app (C#, WebView2)
├── frontend/     the panel (React 19, Vite)
├── backend/      the server, the workers and their tests
├── installer/    the setup (Inno Setup)
├── scripts/      build scripts
├── resources/    your proxies and fingerprints (never committed)
└── data/         your profiles and cookies (never committed)
```
