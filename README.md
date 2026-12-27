<div align="center">

<img src="docs/images/hero.png" width="100%" alt="Trouply: one PC, a separate browser for every profile" />

<br/><br/>

<img src="https://img.shields.io/badge/version-1.4.0-FF5B4A?style=for-the-badge&labelColor=1B1C1F" alt="Version 1.4.0" />
<img src="https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-3BC26E?style=for-the-badge&labelColor=1B1C1F" alt="Windows 10 and 11, 64-bit" />
<img src="https://img.shields.io/badge/Chromium-159-56A8F5?style=for-the-badge&labelColor=1B1C1F" alt="Chromium 159" />
<img src="https://img.shields.io/badge/runs-on%20your%20PC-FFB43B?style=for-the-badge&labelColor=1B1C1F" alt="Runs on your PC" />
<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-B9BDC6?style=for-the-badge&labelColor=1B1C1F" alt="License: AGPL-3.0" /></a>

### 🎭 A browser profile manager for Windows

Every profile gets its own cookies, its own proxy and its own device.<br/>
You run them all from one window.

**[✨ Features](#-what-it-does)** &nbsp;•&nbsp; **[🎬 In action](#-see-it-in-action)** &nbsp;•&nbsp; **[🧪 Test results](#-tested-on-real-sites)** &nbsp;•&nbsp; **[⬇️ Download](https://github.com/Suraj64x/Trouply/releases/latest)** &nbsp;•&nbsp; **[🚀 Get started](#-get-started)** &nbsp;•&nbsp; **[🤖 Scripts and API](#-scripts-and-api)** &nbsp;•&nbsp; **[❓ FAQ](#-faq)**

</div>

<br/>

## ✨ What it does

| Feature | What you get |
| :--- | :--- |
| 🍪 **Separate profiles** | Cookies, logins, tabs and history never mix between profiles. |
| 🧬 **A device of its own** | Graphics card, cores, memory and the way text is drawn differ per profile, and stay the same at every start. |
| 🌍 **Follows the proxy** | Timezone, language, location, DNS and WebRTC match the address the proxy comes out at. |
| 🔒 **No proxy, no traffic** | If the proxy fails, nothing goes out over your own connection. The browser never holds the proxy password. |
| ✅ **Profile check** | One click shows whether a profile leaks your real address and whether its device stays the same. |
| 🗂️ **Built for many profiles** | Folders, statuses, tags, notes, templates, filters, bulk actions, and a trash you can restore from for 48 hours. |
| 🤖 **Scripts and an API** | Run a script on one profile or on all running ones, or connect Playwright, Selenium or Node.js. |
| 🌗 **Dark and light** | Eight accent colours, a resizable window and a tray icon. |

<br/>

## 🎬 See it in action

### 👀 A quick tour

<img src="docs/images/tour.gif" width="100%" alt="Going through Home, Profiles, a profile's details, Proxies, Fingerprints and Settings" />

### ➕ A new profile in a few seconds

Give it a name, pick a browser, press **Create**. Trouply adds a free proxy and a device by itself.

<img src="docs/images/create.gif" width="100%" alt="Creating a profile and choosing its browser" />

### ▶️ One script, every running profile

<img src="docs/images/run.gif" width="100%" alt="Running a script on three profiles at once" />

<br/>

## 🖼️ Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/home.png" alt="Home page" /><br/><b>🏠 Home</b><br/>What runs now, recent runs and problems.</td>
    <td width="50%"><img src="docs/images/profile.png" alt="Profile details" /><br/><b>🎭 Profile details</b><br/>Notes, status, tags, start pages, browser and proxy.</td>
  </tr>
  <tr>
    <td><img src="docs/images/proxies.png" alt="Proxies page" /><br/><b>🌍 Proxies</b><br/>Exit address, place, speed and which profile uses it.</td>
    <td><img src="docs/images/fingerprints.png" alt="Fingerprints page" /><br/><b>🧬 Fingerprints</b><br/>The devices you can give to a profile.</td>
  </tr>
  <tr>
    <td><img src="docs/images/automation.png" alt="Automation page" /><br/><b>🤖 Automation</b><br/>Write a script, run it, put it on a schedule.</td>
    <td><img src="docs/images/api.png" alt="API page" /><br/><b>🔌 API</b><br/>Ready examples for cURL, Node.js, Selenium and Playwright.</td>
  </tr>
  <tr>
    <td><img src="docs/images/browsers.png" alt="Browsers in Settings" /><br/><b>🌐 Browsers</b><br/>Download one, or use the Chrome you already have.</td>
    <td><img src="docs/images/light.png" alt="Profiles page in the light theme" /><br/><b>☀️ Light theme</b><br/>The same app, for daytime.</td>
  </tr>
</table>

<sub>📌 The profiles, proxies and addresses in these pictures are made up.</sub>

<br/>

## 🧪 Tested on real sites

Real pages, opened by real Trouply profiles through a US proxy on 27 December 2026.

### 🔬 Pixelscan, live

<img src="docs/images/pixelscan.gif" width="100%" alt="Pixelscan checking a Trouply profile and calling its fingerprint consistent" />

### 📋 Results

| Test | 🟠 Trouply Chromium | 🟢 ABS |
| :--- | :--- | :--- |
| **[Pixelscan](https://pixelscan.net/fingerprint-check)** | ✅ Consistent, no masking, proxy or automation detected | ✅ Consistent, no masking, proxy or automation detected |
| **[BrowserLeaks WebRTC](https://browserleaks.com/webrtc)** | ✅ No leak | ✅ No leak |
| **[BrowserLeaks DNS](https://browserleaks.com/dns)** | ✅ Only Google and Cloudflare servers seen | ✅ Only Google and Cloudflare servers seen |
| **[SannySoft](https://bot.sannysoft.com)** | ✅ No failed lines | ✅ No failed lines |
| **[CreepJS](https://abrahamjuliot.github.io/creepjs/)** | ✅ 0% headless, 0% stealth<br/>⚠️ 25% "like headless" | ✅ 0% headless, 0% stealth<br/>⚠️ 19% "like headless" |
| **Our own leak test** | ✅ 19 of 19 checks | ✅ 21 of 21 checks |

<details>
<summary><b>📸 Open the full-size pictures</b></summary>

<br/>

**Pixelscan**

<img src="docs/images/test-pixelscan.png" width="100%" alt="Pixelscan result: fingerprint is consistent" />

**BrowserLeaks WebRTC**

<img src="docs/images/test-webrtc.png" width="100%" alt="BrowserLeaks WebRTC result: no leak" />

**CreepJS**

<img src="docs/images/test-creep.png" width="100%" alt="CreepJS result" />

**SannySoft**

<img src="docs/images/test-sanny.png" width="60%" alt="SannySoft result: all lines green" />

</details>

### 🎭 One PC, two devices

Two profiles on the same computer, as BrowserLeaks sees their graphics cards.

<img src="docs/images/two-devices.png" width="100%" alt="Profile A shows an RTX 4060 with 28 cores, profile B shows a T1000 with 16 cores" />

<details>
<summary><b>🔎 How we tested, and what these results do not say</b></summary>

<br/>

- **Browsers:** Trouply Chromium 159.0.8154.112 and ABS 159.0.8154.113-6, both running without a visible window.
- **Pictures:** the proxy's address and city are covered. Nothing else on the pages was changed.
- **Not listed:** BrowserScan and EFF Cover Your Tracks did not finish loading in our runs.
- **Canvas:** each profile draws in its own way, and BrowserLeaks calls that drawing unique. It keeps your profiles apart from each other. It does not make them blend in with everybody else.
- **Still shared:** two profiles on one PC can show the same 3D picture (WebGL), audio, fonts and screen size.
- **No promise:** sites change their checks all the time. A good result today is not a promise for tomorrow or for another site.

</details>

<br/>

## 🌐 Pick your browser

Set a default in **Settings → Browsers**, or choose one per profile.

| | 🟠 Trouply Chromium | 🟢 ABS | 🔵 Your own Chrome |
| :--- | :--- | :--- | :--- |
| **What it is** | Google's Chrome for Testing, kept apart from your own Chrome | A Chromium build that changes the device inside the browser itself | The Chrome already on your PC |
| **Download** | 218 MB (480 MB on disk) | 149 MB (470 MB on disk) | Nothing |
| **Good to know** | Netflix and other protected video do not play | Made by [one developer](https://github.com/MaestroOfAutomation/AntidetectBrowserSolution), not signed, and its changes are not public | Plays protected video |

> [!IMPORTANT]
> Windows 11 with Smart App Control turned on may refuse to start ABS, because it is not signed.

<br/>

## 🚀 Get started

### ⬇️ The easy way: the setup file

1. Download `Trouply-Setup-1.4.0.exe` from the **[latest release](https://github.com/Suraj64x/Trouply/releases/latest)** and run it. It needs no admin rights and brings its own Node.js and Python.
2. The file is not signed, so Windows may say "Windows protected your PC". Choose **More info**, then **Run anyway**. The release page lists the file's SHA-256 so you can check your copy.
3. Add a browser in **Settings → Browsers**, paste your proxies in **Proxies** (one per profile), and create your first profile 🎉

### 🛠️ Or run it from the code

**🧰 You need:** Windows 10 or 11 (64-bit), [Node.js](https://nodejs.org) 18 or newer, [Python 3.11](https://www.python.org/downloads/) and the [Visual C++ runtime](https://aka.ms/vs/17/release/vc_redist.x64.exe).

**1️⃣ Get the code and its packages**

```powershell
git clone https://github.com/Suraj64x/Trouply.git
cd Trouply\backend
npm ci
cd ..\frontend
npm ci
cd ..
py -3.11 -m venv .venv
.venv\Scripts\pip install -r requirements.txt
```

**2️⃣ Build the panel**

```powershell
npm run build:ui
```

**3️⃣ Start it**

```powershell
npm run app
```

You can also double-click `Trouply.exe`, or run `npm start` to open the panel in your own browser at `http://127.0.0.1:47301`.

**4️⃣ Add a browser** in **Settings → Browsers**, paste your proxies in **Proxies** (one per profile), and create your first profile 🎉

<br/>

## 🤖 Scripts and API

### 📜 Scripts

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

<details>
<summary><b>📚 Everything a script can use</b></summary>

<br/>

| Name | What is in it |
| :--- | :--- |
| `page` | `goto` `click` `fill` `type` `press` `waitFor` `scroll` `evaluate` `newTab` `screenshot` `url` `title` `cookies` (each takes `{ timeout }`) |
| `profile` | `id` `email` `notes` `tags` `proxy` |
| Helpers | `log(...)` `sleep(ms)` `random(min, max)`, also in page scripts |

An automation script stops after 10 minutes. A page script can also run on every page from the start, limited to the addresses and tags you choose.

</details>

### 🔌 Connect Playwright

Start a profile, ask for its address, and drive it from your own code:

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

The **API** page in the app has the same example for your own profiles, also for cURL, Node.js and Selenium.

> [!WARNING]
> Scripts have the same access to your PC as the app itself. The panel only accepts requests from this computer, so do not open it to a network.

<br/>

## 🏗️ How it is built

<div align="center">

🖥️ **Window** → ⚙️ **Local server** → 🎭 **One worker per profile** → 🌐 **Chromium** → 🔒 **Local tunnel** → 🌍 **Your proxy**

</div>

```text
Trouply/
├── 🖥️ launcher/     the Windows app (C#, WebView2)
├── 🎨 frontend/     the panel (React 19, Vite)
├── ⚙️ backend/      the server, the workers and their tests
├── 📦 installer/    the Setup program (Inno Setup)
├── 🛠️ scripts/      build scripts
├── 🗃️ resources/    your proxies and fingerprints (never committed)
└── 💾 data/         your profiles and cookies (never committed)
```

<details>
<summary><b>🛠️ All commands</b></summary>

<br/>

| Command | What it does |
| :--- | :--- |
| `npm run app` | Starts the Windows app |
| `npm start` | Starts the server and opens the panel in your browser |
| `npm run cli` | Opens the old terminal menu |
| `npm run build` | Builds the panel and `Trouply.exe` |
| `npm run build:ui` | Builds only the panel |
| `npm run build:exe` | Builds only `Trouply.exe` |
| `npm run selfcheck` | Checks that everything needed is there |
| `npm run build:setup` | Builds the Setup program into `release/` (needs [Inno Setup 6](https://jrsoftware.org/isinfo.php)) |

</details>

<br/>

## ❓ FAQ

<details>
<summary><b>💾 Where is my data?</b></summary>
<br/>

On your PC, in the `data` folder. Browsers you download go to `%LOCALAPPDATA%\Trouply`.

</details>

<details>
<summary><b>🌍 Do I need proxies?</b></summary>
<br/>

Yes. Every new profile takes one free proxy from your list, and a proxy belongs to one profile only. HTTP and SOCKS5 proxies work. Trouply does not come with any.

</details>

<details>
<summary><b>🧩 Does it solve captchas?</b></summary>
<br/>

No. When a site shows one, you solve it yourself in the profile's window.

</details>

<details>
<summary><b>🚪 What happens when I close the window?</b></summary>
<br/>

Trouply quits and closes every browser, after saving its cookies. If profiles are still running, it asks first. In **Settings → App** you can choose to keep it in the tray instead.

</details>

<details>
<summary><b>🍎 Is there a Mac or Linux version?</b></summary>
<br/>

No, only Windows.

</details>

<br/>

## 🤝 Use it fairly

Trouply is for work where you need separate browsers: client accounts, testing your own shop in other countries, checking your own ads, or keeping work and private life apart. Follow the rules of the sites you visit and the law where you live.

<br/>

## ⚖️ Licence

Trouply is under the [GNU AGPL-3.0](LICENSE). You may use, change and share it. If you share a changed version, or let others use it over a network, you have to offer them its source code under the same licence. The packages and browsers it uses keep their own licences.

<br/>

<div align="center">

<img src="assets/logo.svg" width="72" alt="Trouply" />

**Made with 🧡 by the Trouply team**

⭐ If it helps you, leave a star.

</div>
