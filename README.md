<p align="center">
  <a href="https://github.com/Suraj64x/Trouply/releases/latest"><img src="docs/images/hero.png" width="100%" alt="Trouply. One PC, a separate browser for every profile. Below it, the app with twelve profiles."></a>
</p>

<p align="center">
  <a href="https://github.com/Suraj64x/Trouply/releases/latest"><img src="docs/images/badges/download.svg" alt="Download the latest release"></a>
  <img src="docs/images/badges/windows.svg" alt="Windows 10 and 11">
  <img src="docs/images/badges/chromium.svg" alt="Chromium 159">
  <a href="LICENSE"><img src="docs/images/badges/license.svg" alt="AGPL-3.0 license"></a>
</p>

<p align="center"><b>🎭 Many browsers, one calm window.</b><br>Every profile gets its own cookies, its own proxy and its own device. It all runs on your PC.</p>

<p align="center"><a href="#-get-started">Get started</a> · <a href="#-tested-on-real-sites">Test results</a> · <a href="#-pick-your-browser">Browsers</a> · <a href="#-questions">Questions</a> · <a href="docs/GUIDE.md">Full guide</a></p>

## ✨ What it does

<table>
<tr><td nowrap>🍪 <b>Keeps profiles apart</b></td><td>Cookies, logins, tabs and history never mix.</td></tr>
<tr><td nowrap>🧬 <b>A device for each one</b></td><td>Graphics card, cores and memory differ per profile, and stay the same at every start.</td></tr>
<tr><td nowrap>🌍 <b>Follows the proxy</b></td><td>Timezone, language, location, DNS and WebRTC match the proxy's address.</td></tr>
<tr><td nowrap>🔒 <b>No proxy, no traffic</b></td><td>If the proxy fails, nothing goes out over your own connection.</td></tr>
<tr><td nowrap>✅ <b>Checks itself</b></td><td>One click shows whether a profile leaks your real address.</td></tr>
<tr><td nowrap>🔄 <b>Updates itself</b></td><td>New versions download from this repo, and one click installs them. Your profiles stay.</td></tr>
<tr><td nowrap>📁 <b>Stays tidy</b></td><td>Folders, tags, notes, templates, bulk actions, and a trash you can restore from.</td></tr>
</table>

## 🎬 See it move

<img src="docs/images/tour.gif" width="100%" alt="A tour of the app: home, profiles, a profile's details, proxies, fingerprints and settings, in dark and light">

<sub>The profiles, proxies and addresses in the app pictures are made up.</sub>

## 🚀 Get started

1. 📥 Download the setup from the [latest release](https://github.com/Suraj64x/Trouply/releases/latest) and run it. It needs no admin rights.
2. 🌐 Open **Settings → Browsers** and add a browser.
3. 🌍 Paste your proxies in **Proxies**. Each profile uses one of its own.
4. 🎭 Press **New profile**, give it a name, then **Start**.

> [!NOTE]
> The setup isn't signed yet, so Windows may say it *protected your PC*. If you downloaded it from this page, choose **More info → Run anyway**.

## 🧪 Tested on real sites

Real Trouply profiles, opened through a US proxy on 27 December 2026.

<img src="docs/images/test-pixelscan.png" width="100%" alt="Pixelscan: your browser fingerprint is consistent, no proxy, masking or automated behavior detected. The city is covered.">

| Test | Trouply Chromium | ABS |
|---|---|---|
| [Pixelscan](https://pixelscan.net/fingerprint-check) | ✅ Consistent | ✅ Consistent |
| [BrowserLeaks WebRTC](https://browserleaks.com/webrtc) | ✅ No leak | ✅ No leak |
| [BrowserLeaks DNS](https://browserleaks.com/dns) | ✅ Only Google and Cloudflare | ✅ Only Google and Cloudflare |
| [SannySoft](https://bot.sannysoft.com) | ✅ No failed lines | ✅ No failed lines |
| [CreepJS](https://abrahamjuliot.github.io/creepjs/) | ⚠️ 0% headless, 25% "like headless" | ⚠️ 0% headless, 19% "like headless" |

Sites change their checks, so this is no promise for tomorrow. The guide says [how we tested and what profiles still share](docs/GUIDE.md#-how-we-tested).

## 🌐 Pick your browser

| | Trouply Chromium | ABS | Your own Chrome |
|---|---|---|---|
| **What it is** | Google's Chrome for Testing | A Chromium build that changes the device inside the browser | The Chrome already on your PC |
| **Download** | 218 MB | 149 MB | Nothing |
| **Good to know** | Netflix and other protected video don't play | From [one developer](https://github.com/MaestroOfAutomation/AntidetectBrowserSolution), not signed, changes not public | Plays protected video |

## 🤖 Scripts and API

Write a script once and run it on every open profile, now or on a schedule.

<img src="docs/images/run.gif" width="100%" alt="Running one script on three profiles at once, with a result for each">

```js
await page.goto('https://example.com');
await page.waitFor('h1');
return await page.title();
```

Prefer your own code? Playwright, Selenium and Node.js can [connect to a running profile](docs/GUIDE.md#-connect-your-own-code).

## ❓ Questions

<details>
<summary><b>Where is my data?</b></summary>
<br>

On your PC, in the `data` folder where Trouply is installed. Browsers you download go to `%LOCALAPPDATA%\Trouply`.

</details>

<details>
<summary><b>How do I update?</b></summary>
<br>

Click **Update** in the sidebar when it shows up, or look in **Settings → Updates**. Versions before 1.6 can't do that yet: run the new setup once, your profiles stay.

</details>

<details>
<summary><b>Do I need proxies?</b></summary>
<br>

Yes, one per profile. HTTP and SOCKS5 both work. Trouply doesn't come with any.

</details>

<details>
<summary><b>Does it solve captchas?</b></summary>
<br>

No. When a site shows one, you solve it yourself in the profile's window.

</details>

<details>
<summary><b>ABS doesn't start. Why?</b></summary>
<br>

Windows 11 with Smart App Control turned on may block it, because it isn't signed. Trouply Chromium is the one to use then.

</details>

<details>
<summary><b>Is there a Mac or Linux version?</b></summary>
<br>

No, only Windows.

</details>

<details>
<summary><b>🔨 Build it yourself</b></summary>
<br>

Needs 64-bit Windows, [Node.js](https://nodejs.org) 18 or newer, [Python 3.11](https://www.python.org/downloads/) and the [Visual C++ runtime](https://aka.ms/vs/17/release/vc_redist.x64.exe).

```powershell
git clone https://github.com/Suraj64x/Trouply.git
cd Trouply\backend
npm ci
cd ..\frontend
npm ci
cd ..
py -3.11 -m venv .venv
.venv\Scripts\pip install -r requirements.txt
npm run build:ui
npm run app
```

All other commands are in the [guide](docs/GUIDE.md#-commands).

</details>

## 🤝 Use it fairly

Trouply is for work that needs separate browsers: client accounts, testing your shop in other countries, checking your own ads, or keeping work and private life apart. Follow the rules of the sites you visit and the law where you live.

## 💬 Feedback

🐞 Found a bug or have an idea? **[Open an issue](https://github.com/Suraj64x/Trouply/issues/new)**.

## 📄 License

[AGPL-3.0](LICENSE). Use it, change it, share it. If you share a changed version, or let others use it over a network, offer them its source code under the same license. The packages and browsers it uses keep their own licenses.

<sub>Not affiliated with Google. Other names belong to their owners.</sub>
