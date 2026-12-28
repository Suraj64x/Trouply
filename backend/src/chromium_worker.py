"""
Chromium worker for Trouply: drives a Chrome or another Chromium over raw CDP (nodriver launches the browser and holds the websocket; no chromedriver, no
automation flags). Speaks exactly the JSON-lines protocol of browser_worker.py — see ENGINE.md.

The browser runs on the profile's own --user-data-dir, so cookies and logins persist
natively; they are also dumped to --cookies-file for export, history and counts.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import itertools
import json
import os
import re
import secrets
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List, Optional

# First: it re-wraps the standard streams as UTF-8 before anything else can print.
from worker_common import (WinCtl, emit, end_processes, kill_with_worker, known_geo, languages_for, log_err, process_tree, proxy_url, read_proxy,
                           read_stdin, real_screen, resolve_geo, still_running, taskbar_identity)

# stdout is the protocol. nodriver (and anything it imports) may print: send that to stderr.
sys.stdout = sys.stderr

try:
    import nodriver
except ImportError:
    emit("error", error="the Chromium engine (nodriver) is missing from this install — reinstall Trouply")
    os._exit(1)

START_WAIT_S = 30
MANUAL_CLOSE = "closed by user"
WORKERS = ("worker", "shared_worker", "service_worker")


def _raw(method: str, params: Dict[str, Any]):
    """A CDP command in the generator shape nodriver's Connection.send expects; returns raw JSON."""
    result = yield {"method": method, "params": params}
    return result


class ChromeConfig(nodriver.Config):
    """nodriver's arguments minus two it always adds: `--remote-allow-origins=*` (would let any
    web page drive the DevTools port) and its site-isolation opt-out (a real Chrome keeps it)."""

    DROP = {"--remote-allow-origins=*", "--disable-features=IsolateOrigins,site-per-process"}

    def __call__(self):
        return [a for a in super().__call__() if a not in self.DROP]


def webrtc_policy(proxied: bool) -> str:
    """Behind a proxy WebRTC may only use the proxy: no direct UDP. Without one, the route every page
    takes anyway and no other (a VPN stays a VPN): no answer at all is what no normal Chrome gives."""
    return "disable_non_proxied_udp" if proxied else "default_public_interface_only"


def write_prefs(profile_dir: Path, languages: Optional[List[str]], proxied: bool, windowed: bool = False):
    """Profile prefs a flag can't set: the WebRTC policy, navigator.languages / Accept-Language
    (which come from this pref, not from any CDP call, so workers agree) and the first window's size."""
    f = profile_dir / "Default" / "Preferences"
    try:
        prefs = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    except Exception:
        return log_err("Preferences unreadable; WebRTC and language prefs not written")
    prefs.setdefault("webrtc", {}).update(ip_handling_policy=webrtc_policy(proxied),
                                          multiple_routes_enabled=False, nonproxied_udp_enabled=not proxied)
    if languages:
        prefs.setdefault("intl", {})["accept_languages"] = ",".join(languages)
    if windowed and "window_placement" not in prefs.setdefault("browser", {}):
        # Chrome opens a new profile over half of a wide screen, almost square. Ours fills the screen, and
        # restored it keeps the screen's shape. From then on the browser remembers what its user does.
        s, _ = real_screen()
        w, h = s["availWidth"], s["availHeight"]
        prefs["browser"]["window_placement"] = {
            "maximized": True, "left": w // 10, "top": h // 10, "right": w - w // 10, "bottom": h - h // 10,
            "work_area_left": 0, "work_area_top": 0, "work_area_right": w, "work_area_bottom": h}
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_suffix(".smp.tmp")
    tmp.write_text(json.dumps(prefs), encoding="utf-8")
    tmp.replace(f)


# ------------------------------------------------------------------ fingerprint (Chrome dumps only)

# Runs first in every document, frame and worker. Only what CDP can't set natively; each patched
# function keeps the native name, length, no-prototype shape and toString. What a page could replace
# later to watch it (Reflect.apply, WeakMap.get) is taken at the start.
FP_JS = r"""(() => {
  'use strict';
  const fp = __FP__;
  const { apply } = Reflect;
  const { get, set } = WeakMap.prototype;
  const nativeToString = Function.prototype.toString;
  const toString = { toString() { return this === fp.key ? real : apply(nativeToString, apply(get, real, [this]) || this, []); } }.toString;
  // Frames of one site share one register of patches, or a fresh iframe's own toString would show
  // its parent's. The key is only handed to a toString with exactly this source, never to a page's.
  const up = (() => { try { return (parent !== self ? parent : opener).Function.prototype.toString; } catch { return null; } })();
  const ours = up && (() => { try { return apply(nativeToString, up, []) === apply(nativeToString, toString, []); } catch { return false; } })();
  const real = ours ? apply(up, fp.key, []) : new WeakMap();
  const hide = (fake, native) => apply(set, real, [fake, native]);
  hide(toString, nativeToString);
  Object.defineProperty(Function.prototype, 'toString', { ...Object.getOwnPropertyDescriptor(Function.prototype, 'toString'), value: toString });
  const getter = (type, prop, value) => {
    const proto = self[type] && self[type].prototype;
    const d = proto && Object.getOwnPropertyDescriptor(proto, prop);
    if (!d || !d.get || value === undefined || value === null) return;
    const native = d.get;
    // The native getter runs first, so a wrong receiver still throws "Illegal invocation".
    const fake = Object.getOwnPropertyDescriptor({ get [prop]() { apply(native, this, []); return value; } }, prop).get;
    hide(fake, native);
    Object.defineProperty(proto, prop, { ...d, get: fake });
  };
  for (const type of fp.webgl ? ['WebGLRenderingContext', 'WebGL2RenderingContext'] : []) {
    const proto = self[type] && self[type].prototype;
    const d = proto && Object.getOwnPropertyDescriptor(proto, 'getParameter');
    if (!d) continue;
    const native = d.value;
    const fake = { getParameter(p) {
      const v = apply(native, this, arguments);
      return v === null ? v : p === 0x9245 ? fp.webgl.vendor : p === 0x9246 ? fp.webgl.renderer : v;
    } }.getParameter;
    hide(fake, native);
    Object.defineProperty(proto, 'getParameter', { ...d, value: fake });
  }
  for (const k of ['vendor', 'architecture']) getter('GPUAdapterInfo', k, fp.adapter && fp.adapter[k]);
  for (const type of ['Navigator', 'WorkerNavigator']) getter(type, 'deviceMemory', fp.deviceMemory);
  if (fp.screen) for (const k of ['availWidth', 'availHeight', 'colorDepth', 'pixelDepth']) getter('Screen', k, fp.screen[k]);
  // The charge of this PC's battery is the same in every profile: they all show a PC on mains.
  if (fp.battery) for (const [k, v] of [['charging', true], ['chargingTime', 0], ['dischargingTime', Infinity], ['level', 1]]) getter('BatteryManager', k, v);
})();"""

# The real graphics card, asked before any patch. WebGPU takes ~0.7 s, WebGL 0.02-0.3 s.
CARD_JS = """(() => {
  const gl = new OffscreenCanvas(1, 1).getContext('webgl');
  return gl && gl.getExtension('WEBGL_debug_renderer_info') && [gl.getParameter(0x9245), gl.getParameter(0x9246)];
})()"""
FAMILY_JS = "Promise.resolve(navigator.gpu && navigator.gpu.requestAdapter()).then((a) => (a ? a.info.vendor + '/' + a.info.architecture : ''))"


def windows_hint() -> str:
    """This Windows in Chrome's Sec-CH-UA-Platform-Version ("19.0.0"), read where Chrome reads it."""
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\WindowsRuntime\WellKnownContracts") as k:
            v = winreg.QueryValueEx(k, "Windows.Foundation.UniversalApiContract")[0]
        return f"{v >> 16}.{v & 0xFFFF}.0"
    except OSError:
        return ""


def chrome_brands(brands: List[Dict[str, str]], major: int) -> List[Dict[str, str]]:
    """The brand list as Chrome sends it: "Google Chrome" beside the two a plain Chromium has, in
    the order Chromium shuffles them into for that version (GenerateBrandVersionList)."""
    if len(brands) != 2 or not any(b["brand"] == "Chromium" for b in brands):
        return brands
    chromium, other = sorted(brands, key=lambda b: b["brand"] != "Chromium")
    order = list(itertools.permutations(range(3)))[major % 6]
    placed = zip(order, (other, chromium, {**chromium, "brand": "Google Chrome"}))
    return [b for _, b in sorted(placed, key=lambda p: p[0])]


ABS_FILE = "abs-device.json"  # in the profile folder: what ABS reads at its start
SANE_DPR = {1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3}


# ------------------------------------------------------------------ cookies (Playwright shape <-> CDP)


def pw_cookie(c: Dict[str, Any]) -> Dict[str, Any]:
    return {"name": c["name"], "value": c["value"], "domain": c["domain"], "path": c.get("path", "/"),
            "expires": -1 if c.get("session") else c.get("expires", -1),
            "httpOnly": bool(c.get("httpOnly")), "secure": bool(c.get("secure")),
            "sameSite": c.get("sameSite") or "Lax"}


def cdp_cookie(c: Dict[str, Any]) -> Dict[str, Any]:
    out = {k: c[k] for k in ("name", "url", "domain", "path", "secure", "httpOnly") if c.get(k) is not None}
    out["value"] = str(c.get("value", ""))
    if c.get("sameSite") in ("Strict", "Lax", "None"):
        out["sameSite"] = c["sameSite"]
    if isinstance(c.get("expires"), (int, float)) and c["expires"] > 0:
        out["expires"] = c["expires"]
    return out


# ------------------------------------------------------------------ keyboard

NAMED_KEYS = {
    "Enter": (13, "\r"), "Tab": (9, "\t"), "Backspace": (8, ""), "Delete": (46, ""), "Escape": (27, ""),
    "ArrowLeft": (37, ""), "ArrowUp": (38, ""), "ArrowRight": (39, ""), "ArrowDown": (40, ""),
    "Home": (36, ""), "End": (35, ""), "PageUp": (33, ""), "PageDown": (34, ""), "Insert": (45, ""),
    "Space": (32, " "), **{f"F{i}": (111 + i, "") for i in range(1, 13)},
}
MODIFIERS = {"Alt": (1, 18), "Control": (2, 17), "Meta": (4, 91), "Shift": (8, 16), "ControlOrMeta": (2, 17)}


def key_event(key: str) -> Dict[str, Any]:
    """CDP fields for one key: key, code, virtual key code, text (and Shift for capitals)."""
    key = {"\n": "Enter", "\r": "Enter", "\t": "Tab", " ": "Space"}.get(key, key)
    if key in NAMED_KEYS:
        vk, text = NAMED_KEYS[key]
        return {"key": " " if key == "Space" else key, "code": key, "windowsVirtualKeyCode": vk, "text": text}
    if len(key) != 1:
        raise ValueError(f'unknown key "{key}"')
    up = key.upper()
    if key.isascii() and key.isalpha():
        return {"key": key, "code": f"Key{up}", "windowsVirtualKeyCode": ord(up), "text": key,
                "modifiers": 8 if key == up else 0}
    if key.isdigit():
        return {"key": key, "code": f"Digit{key}", "windowsVirtualKeyCode": ord(key), "text": key}
    return {"key": key, "code": "", "windowsVirtualKeyCode": 0, "text": key}


# In-page element helper, run through evaluate(): one query, shared by every selector op.
FIND_JS = """(a) => {
  const el = document.querySelector(a.sel);
  const vis = !!el && (() => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'; })();
  const ok = { attached: !!el, detached: !el, visible: vis, hidden: !vis }[a.state];
  if (!ok || !a.act) return ok;
  if (a.act === 'focus') { el.focus(); return true; }
  if (a.act === 'center') { el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  if (a.act === 'select') {
    const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
    if (!field && !el.isContentEditable) throw new Error('Element is not an <input>, <textarea> or [contenteditable] element');
    el.focus();
    if (field) el.select(); else { const r = document.createRange(); r.selectNodeContents(el);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    return true;
  }
}"""


class Tab:
    def __init__(self, pid: int, target_id: str, session: str, url: str, title: str):
        self.pid, self.target_id, self.session = pid, target_id, session
        self.url, self.title = url, title
        self.closed = False
        self.ready = asyncio.get_running_loop().create_future()
        self.frame_id: Optional[str] = None
        self.loader: Optional[str] = None
        self.lifecycle: Dict[str, set] = {}  # loaderId -> lifecycle event names seen
        self.changed = asyncio.Condition()


class ChromiumWorker:
    quit_grace = 7  # seconds more to quit by itself before it is ended (worker_runner.js ends us 15 s after "close")

    def __init__(self, args: argparse.Namespace):
        self.session_id = args.id
        self.browser_path = args.browser_path
        self.profile_dir = Path(args.profile_dir).resolve()
        self.seed = args.seed
        self.headless = args.headless
        self.initial_urls = [u for u in (args.url or []) if u]
        self.cookies_file = Path(args.cookies_file).resolve() if args.cookies_file else None
        self.init_scripts_file = Path(args.init_scripts).resolve() if args.init_scripts else None
        self.cookies_import_file = Path(args.cookies_import).resolve() if args.cookies_import else None
        self.proxy = read_proxy()
        # "block" (default): no page gets a position. "spoof": granted, at the exit IP's coordinates.
        self.geolocation = args.geolocation if args.geolocation in ("block", "spoof") else "block"
        self.geo_arg = args.geo
        self.fp: Dict[str, Any] = {}
        if args.fingerprint:
            try:
                self.fp = json.loads(args.fingerprint) or {}
            except Exception as e:
                log_err(f"Failed to parse fingerprint: {e}")
        self.abs: Optional[Dict[str, Any]] = json.loads(args.abs) if args.abs else None
        self.chrome_brand = args.chrome_brand
        self.chrome_major = args.chrome_major
        self.browser = None
        self.geo: Dict[str, Any] = {}
        self.languages: Optional[List[str]] = None
        self.patch = ""  # the fingerprint patch, for documents and workers
        self.scripts: List[str] = []  # that patch + auto-run scripts, every document
        self.ua_override: Optional[Dict[str, Any]] = None
        self.tabs: Dict[int, Tab] = {}
        self.by_session: Dict[str, Tab] = {}
        self.by_target: Dict[str, Tab] = {}
        self.target_waiters: Dict[str, asyncio.Future] = {}
        self.page_seq = 0
        self.last_page: Optional[Tab] = None
        self.started = False
        self.start_task = None
        self.winctl: Optional[WinCtl] = None
        self.closing = False
        self.closed_by_user = False
        self.done = asyncio.Event()
        self.queue: asyncio.Queue[str] = asyncio.Queue()

    # -------------------------------------------------------------- CDP plumbing

    async def cdp(self, method: str, session: Optional[str] = None, **params):
        kw = {"sessionId": session} if session else {}
        try:
            return await self.browser.send(_raw(method, params), **kw)
        except nodriver.ProtocolException as e:
            raise RuntimeError(getattr(e, "message", None) or str(e).strip().splitlines()[0]) from None

    async def quiet(self, coro):
        try:
            return await coro
        except Exception:
            return None

    async def on_cdp(self, message: Dict[str, Any], tx_id=None):
        """Every CDP event, raw (replaces nodriver's typed parsing, which drops events whose
        enums are newer than its protocol snapshot). Runs on the socket reader: never await
        a command here — spawn a task instead."""
        method, p, sid = message.get("method"), message.get("params") or {}, message.get("sessionId")
        tab = self.by_session.get(sid) if sid else None
        try:
            if method == "Target.attachedToTarget":
                info, child = p["targetInfo"], p["sessionId"]
                if info.get("type") == "page" and not info.get("subtype"):
                    asyncio.create_task(self.adopt(child, info, p.get("waitingForDebugger")))
                elif info.get("type") == "iframe":
                    asyncio.create_task(self.adopt_frame(child, p.get("waitingForDebugger")))
                elif info.get("type") in WORKERS and not info.get("url", "").startswith("chrome-extension:"):
                    asyncio.create_task(self.adopt_worker(child))
                elif p.get("waitingForDebugger"):
                    asyncio.create_task(self.release(child))
            elif method == "Target.targetInfoChanged":
                info = p["targetInfo"]
                t = self.by_target.get(info["targetId"])
                if t:
                    t.url, t.title = info.get("url", t.url), info.get("title", t.title)
            elif method in ("Target.targetDestroyed", "Target.detachedFromTarget"):
                t = self.by_target.get(p.get("targetId")) or self.by_session.get(p.get("sessionId"))
                if t:
                    self.forget(t)
            elif method == "Debugger.paused":
                asyncio.create_task(self.patch_paused(sid))
            elif tab is None:
                return
            elif method == "Page.frameNavigated" and not p["frame"].get("parentId"):
                f = p["frame"]
                tab.frame_id, tab.loader = f["id"], f.get("loaderId")
                tab.url = f["url"] + (f.get("urlFragment") or "")
                self.last_page = tab
                if self.started and not self.closing:
                    emit("tabs", tabs=self.collect_tabs(), currentUrl=tab.url)
                asyncio.create_task(self.notify(tab))
            elif method == "Page.navigatedWithinDocument" and p.get("frameId") == tab.frame_id:
                tab.url = p["url"]
            elif method == "Page.lifecycleEvent" and (tab.frame_id is None or p.get("frameId") == tab.frame_id):
                tab.lifecycle.setdefault(p["loaderId"], set()).add(p["name"])
                asyncio.create_task(self.notify(tab))
            elif method == "Fetch.requestPaused":
                asyncio.create_task(self.quiet(self.cdp("Fetch.continueRequest", sid, requestId=p["requestId"])))
            elif method == "Fetch.authRequired":
                asyncio.create_task(self.quiet(self.answer_auth(sid, p)))
            elif method == "Page.javascriptDialogOpening" and self.headless:
                # Nobody can click a headless dialog, and it would block every script on the tab.
                asyncio.create_task(self.quiet(self.cdp("Page.handleJavaScriptDialog", sid, accept=False)))
        except Exception as e:
            log_err(f"event {method}: {e}")

    async def notify(self, tab: Tab):
        async with tab.changed:
            tab.changed.notify_all()

    async def answer_auth(self, sid: str, p: Dict[str, Any]):
        """Proxy credentials go through CDP, never onto the command line. Site logins are left to the browser."""
        proxy = self.proxy or {}
        if p.get("authChallenge", {}).get("source") == "Proxy" and proxy.get("username"):
            resp = {"response": "ProvideCredentials", "username": proxy["username"], "password": proxy["password"]}
        else:
            resp = {"response": "Default"}
        await self.cdp("Fetch.continueWithAuth", sid, requestId=p["requestId"], authChallengeResponse=resp)

    async def release(self, sid: str):
        """A paused target that is not a tab or frame: let it run, then let go of it."""
        await self.quiet(self.cdp("Runtime.runIfWaitingForDebugger", sid))
        await self.quiet(self.cdp("Target.detachFromTarget", sessionId=sid))

    def overrides(self, sid: str) -> list:
        """Everything a document must see before its first script: geo, identity, patches."""
        out = []
        g = self.geo
        if g:
            out.append(self.cdp("Emulation.setTimezoneOverride", sid, timezoneId=g["timezone"]))
            if self.geolocation == "spoof" and g.get("lat") is not None and g.get("lon") is not None:
                out.append(self.cdp("Emulation.setGeolocationOverride", sid, latitude=g["lat"], longitude=g["lon"], accuracy=50))
        if self.languages:
            out.append(self.cdp("Emulation.setLocaleOverride", sid, locale=self.languages[0]))
        out += self.device(sid)
        for source in self.scripts:
            out.append(self.cdp("Page.addScriptToEvaluateOnNewDocument", sid, source=source))
        # Cross-site iframes and workers are their own targets: they get the same treatment, paused until then.
        out.append(self.attach_children(sid))
        return out

    def attach_children(self, sid: str):
        return self.cdp("Target.setAutoAttach", sid, autoAttach=True, waitForDebuggerOnStart=True, flatten=True,
                        filter=[{"type": "iframe", "exclude": False}, {"type": "worker", "exclude": False}])

    def device(self, sid: str) -> list:
        """What pages and workers alike take natively: brand, version and CPU cores."""
        out = []
        if self.ua_override:
            out.append(self.cdp("Emulation.setUserAgentOverride", sid, **self.ua_override))
        if self.fp.get("hardwareConcurrency"):
            out.append(self.cdp("Emulation.setHardwareConcurrencyOverride", sid, hardwareConcurrency=int(self.fp["hardwareConcurrency"])))
        return out

    async def run_all(self, what: str, coros: list):
        for r in await asyncio.gather(*coros, return_exceptions=True):
            if isinstance(r, Exception):
                log_err(f"{what}: {r}")

    # -------------------------------------------------------------- tabs

    async def adopt(self, sid: str, info: Dict[str, Any], waiting: bool):
        """A new tab: overrides, scripts and proxy auth are in place before its first document
        runs (it is paused until then when it was opened after launch)."""
        if info["targetId"] in self.by_target:
            return
        self.page_seq += 1
        tab = Tab(self.page_seq, info["targetId"], sid, info.get("url", ""), info.get("title", ""))
        self.tabs[tab.pid] = tab
        self.by_session[sid] = tab
        self.by_target[tab.target_id] = tab
        setup = [self.cdp("Page.enable", sid), self.cdp("Page.setLifecycleEventsEnabled", sid, enabled=True),
                 *self.overrides(sid)]
        if self.proxy and self.proxy["username"]:
            setup.append(self.cdp("Fetch.enable", sid, handleAuthRequests=True, patterns=[{"urlPattern": "*"}]))
        await self.run_all("tab setup", setup)
        try:
            frame = (await self.cdp("Page.getFrameTree", sid))["frameTree"]["frame"]
            tab.frame_id, tab.loader = frame["id"], frame.get("loaderId")
        except Exception:
            pass
        if waiting:
            await self.quiet(self.cdp("Runtime.runIfWaitingForDebugger", sid))
        self.last_page = tab
        if not tab.ready.done():
            tab.ready.set_result(True)
        w = self.target_waiters.pop(tab.target_id, None)
        if w and not w.done():
            w.set_result(tab)

    async def adopt_frame(self, sid: str, waiting: bool):
        await self.run_all("frame setup", [self.cdp("Page.enable", sid), *self.overrides(sid)])
        if waiting:
            await self.quiet(self.cdp("Runtime.runIfWaitingForDebugger", sid))

    async def adopt_worker(self, sid: str):
        """A worker (dedicated, shared or service) shows the device its page shows. It stays attached:
        letting go would drop the CPU cores and the brand. ponytail: that also keeps a site's service
        worker awake, which Chrome would put to sleep after 30 s idle."""
        g = self.geo
        steps = [*self.device(sid), self.attach_children(sid)]
        if g:
            steps.append(self.cdp("Emulation.setTimezoneOverride", sid, timezoneId=g["timezone"]))
        # WebGPU is put into a worker only just before its first script runs. With another make's card
        # to show, the worker stops there once more (Debugger.paused) and is patched then.
        late = self.fp.get("adapter") and None not in [
            await self.quiet(self.cdp("Debugger.enable", sid)),
            await self.quiet(self.cdp("Debugger.setInstrumentationBreakpoint", sid, instrumentation="beforeScriptExecution"))]
        if self.patch and not late:
            steps.append(self.cdp("Runtime.evaluate", sid, expression=self.patch))
        await asyncio.gather(*steps, return_exceptions=True)  # some don't apply to every kind of worker
        await self.quiet(self.cdp("Runtime.runIfWaitingForDebugger", sid))

    async def patch_paused(self, sid: str):
        await self.quiet(self.cdp("Runtime.evaluate", sid, expression=self.patch))
        await self.quiet(self.cdp("Debugger.disable", sid))  # goes on, and `debugger;` stops nothing

    def forget(self, tab: Tab):
        if tab.closed:
            return
        tab.closed = True
        self.tabs.pop(tab.pid, None)
        self.by_session.pop(tab.session, None)
        self.by_target.pop(tab.target_id, None)
        if not self.started or self.closing:
            return
        if self.tabs:
            emit("tabs", tabs=self.collect_tabs())
        else:
            # Closing the last tab closes the profile, as in the Firefox engine. The saved tabs
            # are not overwritten with an empty list.
            self.closed_by_user = True
            emit("disconnected", reason=MANUAL_CLOSE)
            asyncio.create_task(self.shutdown())

    def open_tabs(self) -> List[Tab]:
        return [t for t in self.tabs.values() if not t.closed]

    def collect_tabs(self) -> List[str]:
        return [t.url for t in self.open_tabs() if t.url and t.url != "about:blank"]

    def active_page(self) -> Tab:
        tabs = self.open_tabs()
        if not tabs:
            raise RuntimeError("no open tab")
        if self.last_page is not None and not self.last_page.closed:
            return self.last_page
        return tabs[-1]

    def page_for(self, cmd: Dict[str, Any]) -> Tab:
        pid = cmd.get("pageId")
        if pid is not None:
            tab = self.tabs.get(int(pid))
            if tab is None or tab.closed:
                raise RuntimeError("the tab this script was driving has been closed")
            return tab
        return self.active_page()

    async def create_tab(self, url: Optional[str] = None, timeout: float = 30000, background: bool = False) -> Tab:
        target = (await self.cdp("Target.createTarget", url="about:blank", background=background))["targetId"]
        tab = self.by_target.get(target)
        if tab is None:
            fut = self.target_waiters.setdefault(target, asyncio.get_running_loop().create_future())
            tab = await asyncio.wait_for(fut, 15)
        if not (await asyncio.wait([tab.ready], timeout=10))[0]:
            # A browser's first tab now and then never answers (1 start in 50 with four at once), and the start
            # hung until its 90 s were over. The next tab does.
            new = await self.create_tab(url, timeout, background)
            await self.close_tab(tab)
            return new
        if url:
            await self.navigate(tab, url, "domcontentloaded", timeout)
        if not background:
            self.last_page = tab
        return tab

    async def close_tab(self, tab: Tab):
        await self.quiet(self.cdp("Target.closeTarget", targetId=tab.target_id))
        self.forget(tab)

    # -------------------------------------------------------------- navigation

    async def wait_lifecycle(self, tab: Tab, loader: Optional[str], wait_until: str, timeout_ms: float, left: Optional[str] = None):
        """Until document `loader` (the current one when None) reached `wait_until`. A page may
        forward itself before it has loaded (a login or language redirect in script), so any later
        document counts too; `left` is the one the tab still shows until `loader` arrives."""
        if wait_until == "commit":
            return
        names = {"load": "load", "domcontentloaded": "DOMContentLoaded", "networkidle": "networkIdle"}
        if wait_until not in names:
            raise ValueError(f"waitUntil must be load, domcontentloaded, networkidle or commit, not {wait_until}")

        def reached():
            if tab.closed:
                raise RuntimeError("the tab was closed while it was loading")
            doc = loader if tab.loader == left else tab.loader
            return names[wait_until] in tab.lifecycle.get(doc or "", ())

        async def wait():
            async with tab.changed:
                await tab.changed.wait_for(reached)

        await asyncio.wait_for(wait(), timeout_ms / 1000 if timeout_ms else None)

    async def navigate(self, tab: Tab, url: str, wait_until: str, timeout_ms: float):
        left = tab.loader
        try:
            r = await asyncio.wait_for(self.cdp("Page.navigate", tab.session, url=url), timeout_ms / 1000 if timeout_ms else None)
            if r.get("errorText"):
                raise RuntimeError(f"{r['errorText']} at {url}")
            if r.get("loaderId"):  # none: a same-document navigation, already done
                await self.wait_lifecycle(tab, r["loaderId"], wait_until, timeout_ms, left)
        except asyncio.TimeoutError:
            raise RuntimeError(f"goto: timeout {int(timeout_ms)}ms exceeded navigating to {url}") from None

    # -------------------------------------------------------------- page helpers

    async def evaluate(self, tab: Tab, code: str, arg: Any = None, timeout_ms: float = 0, gesture: bool = False):
        """Playwright's evaluate: `code` is an expression, or a function source called with `arg`.
        Not as a user gesture unless asked: that would hand the page user activation
        (`navigator.userActivation`) with no input event behind it, for every internal read."""
        expr = ("(async () => { const __smpFn = (\n" + code + "\n);\n"
                "return typeof __smpFn === 'function' ? await __smpFn(" + ("undefined" if arg is None else json.dumps(arg)) +
                ") : await __smpFn; })()")
        call = self.cdp("Runtime.evaluate", tab.session, expression=expr, awaitPromise=True,
                        returnByValue=True, userGesture=gesture)
        r = await (asyncio.wait_for(call, timeout_ms / 1000) if timeout_ms else call)
        if r.get("exceptionDetails"):
            d = r["exceptionDetails"]
            text = (d.get("exception") or {}).get("description") or d.get("text") or "page error"
            raise RuntimeError(text.strip().splitlines()[0])
        res = r.get("result") or {}
        if "unserializableValue" in res:
            raise ValueError("result is not JSON-serialisable (NaN, Infinity or a circular value)")
        return res.get("value")

    async def eval_retry(self, tab: Tab, code: str, arg: Any, timeout_ms: float, gesture: bool = False):
        left = tab.loader
        try:
            return await self.evaluate(tab, code, arg, gesture=gesture)
        except RuntimeError as e:
            # A navigation replaced the document mid-call: once the new page has a DOM, run again.
            msg = str(e).lower()
            if not any(m in msg for m in ("context was destroyed", "cannot find context", "target navigated")):
                raise
            await self.wait_lifecycle(tab, None, "domcontentloaded", timeout_ms, left)
            return await self.evaluate(tab, code, arg, gesture=gesture)

    async def element(self, tab: Tab, selector: str, state: str = "visible", act: Optional[str] = None,
                      timeout_ms: float = 30000, op: str = "wait_for"):
        """Poll until `selector` is in `state`, then optionally act on it. `timeout_ms` 0 waits forever."""
        if state not in ("attached", "detached", "visible", "hidden"):
            raise ValueError("state must be attached, detached, visible or hidden")
        loop = asyncio.get_running_loop()
        end = loop.time() + timeout_ms / 1000 if timeout_ms else None
        while True:
            try:
                out = await self.evaluate(tab, FIND_JS, {"sel": selector, "state": state, "act": act}, 10000)
            except RuntimeError as e:
                if "context" not in str(e).lower():  # a navigation in between: just poll again
                    raise
                out = None
            if out:
                return out
            if end is not None and loop.time() >= end:
                raise RuntimeError(f'{op}: timeout {int(timeout_ms)}ms exceeded waiting for "{selector}" to be {state}')
            await asyncio.sleep(0.1)

    async def mouse(self, tab: Tab, type_: str, x: float, y: float, **extra):
        await self.cdp("Input.dispatchMouseEvent", tab.session, type=type_, x=x, y=y, **extra)
        tab.mouse_xy = (x, y)  # where the pointer is now: human_* paths start here (human_input.py)

    async def key(self, tab: Tab, spec: str):
        """One press, e.g. "Enter", "a", "Control+a"."""
        *mods, main = spec.split("+") if spec != "+" else ["+"]
        bits = 0
        for m in mods:
            if m not in MODIFIERS:
                raise ValueError(f'unknown modifier "{m}" in "{spec}"')
            bits |= MODIFIERS[m][0]
            await self.cdp("Input.dispatchKeyEvent", tab.session, type="rawKeyDown", key=m, windowsVirtualKeyCode=MODIFIERS[m][1], modifiers=bits)
        await self.press_one(tab, key_event(main), bits)
        for m in reversed(mods):
            bits &= ~MODIFIERS[m][0]
            await self.cdp("Input.dispatchKeyEvent", tab.session, type="keyUp", key=m, windowsVirtualKeyCode=MODIFIERS[m][1], modifiers=bits)

    async def press_one(self, tab: Tab, ev: Dict[str, Any], mods: int = 0):
        mods |= ev.pop("modifiers", 0)
        text = ev.pop("text", "")
        if mods & 7:
            text = ""  # a Ctrl/Alt/Meta chord types nothing
        common = {**ev, "modifiers": mods, "nativeVirtualKeyCode": ev["windowsVirtualKeyCode"]}
        down = {**common, "type": "keyDown" if text else "rawKeyDown"}
        if text:
            down.update(text=text, unmodifiedText=text)
        await self.cdp("Input.dispatchKeyEvent", tab.session, **down)
        await self.cdp("Input.dispatchKeyEvent", tab.session, **common, type="keyUp")

    async def type_text(self, tab: Tab, text: str, delay_ms: float):
        for i, ch in enumerate(text):
            if i and delay_ms:
                await asyncio.sleep(delay_ms / 1000)
            await self.press_one(tab, key_event(ch))

    async def title_of(self, tab: Tab) -> str:
        try:
            return await self.evaluate(tab, "document.title", None, 3000)
        except Exception:
            return tab.title

    # -------------------------------------------------------------- cookies

    async def all_cookies(self) -> List[Dict[str, Any]]:
        return [pw_cookie(c) for c in (await self.cdp("Storage.getCookies")).get("cookies", [])]

    async def set_cookies(self, cookies: List[Dict[str, Any]]) -> int:
        """One by one, so a single cookie the browser refuses does not sink the batch."""
        results = await asyncio.gather(*(self.cdp("Storage.setCookies", cookies=[cdp_cookie(c)]) for c in cookies),
                                       return_exceptions=True)
        return sum(1 for r in results if not isinstance(r, Exception))

    async def dump_cookies(self, force: bool = False) -> int:
        if not self.browser or (self.closing and not force):
            return 0
        try:
            cookies = await asyncio.wait_for(self.all_cookies(), 5)
            if self.cookies_file:
                self.cookies_file.parent.mkdir(parents=True, exist_ok=True)
                tmp = self.cookies_file.with_suffix(".tmp")
                tmp.write_text(json.dumps(cookies, indent=2), encoding="utf-8")
                tmp.replace(self.cookies_file)
            emit("cookies", count=len(cookies))
            return len(cookies)
        except Exception:
            return 0

    # -------------------------------------------------------------- RPC

    async def handle_command(self, raw: str):
        if raw == "__EOF__":
            log_err("Parent pipe closed. Shutting down worker.")
            return await self.shutdown()
        try:
            cmd = json.loads(raw)
            action = cmd.get("cmd")
            if cmd.get("reqId") is not None:
                asyncio.create_task(self.handle_rpc(cmd["reqId"], action, cmd))
            elif action == "close":
                await self.shutdown()
            elif action == "new_page" and not self.closing:
                await self.create_tab(cmd.get("url"))
            elif action == "get_state":
                emit("state", tabs=self.collect_tabs(), cookieCount=await self.dump_cookies())
        except Exception as e:
            log_err(f"Error executing command: {e}")

    async def handle_rpc(self, req_id, op: str, cmd: Dict[str, Any]):
        try:
            result = await self.run_op(op, cmd)
            try:
                json.dumps(result, default=str, allow_nan=False)
            except ValueError:
                raise ValueError("result is not JSON-serialisable (NaN, Infinity or a circular value)")
            emit("reply", reqId=req_id, ok=True, result=result)
        except Exception as e:
            text = str(e) or ("timed out" if isinstance(e, asyncio.TimeoutError) else type(e).__name__)
            emit("reply", reqId=req_id, ok=False, error=text.strip().splitlines()[0][:500])

    async def run_op(self, op: str, cmd: Dict[str, Any]):
        if self.closing or not self.browser:
            raise RuntimeError("browser is closing")
        if self.start_task is not None and not self.start_task.done():
            try:
                await asyncio.wait_for(asyncio.shield(self.start_task), timeout=START_WAIT_S)
            except Exception:
                pass

        def num(key, default):
            value = cmd.get(key)
            return float(default if value is None else value)

        timeout = num("timeout", 30000)

        if op == "new_tab":
            tab = await self.create_tab(cmd.get("url"), timeout)
            return {"url": tab.url, "pageId": tab.pid}
        if op == "close_tab":
            if cmd.get("pageId") is None:
                raise ValueError("close_tab needs the pageId of the tab to close")
            tab = self.page_for(cmd)
            if len(self.open_tabs()) <= 1:
                raise RuntimeError("close_tab refuses to close the last open tab (the profile would close with it)")
            await self.close_tab(tab)
            return True
        if op == "cookies":
            return await self.all_cookies()
        if op == "add_cookies":
            await self.set_cookies(cmd.get("cookies") or [])
            return await self.dump_cookies()

        tab = self.page_for(cmd)
        await tab.ready
        s = tab.session
        if op == "eval":
            return await self.eval_retry(tab, cmd["code"], cmd.get("arg"), timeout, bool(cmd.get("userGesture")))
        if op == "goto":
            await self.navigate(tab, cmd["url"], cmd.get("waitUntil") or "domcontentloaded", timeout)
            self.last_page = tab
            return tab.url
        if op == "reload":
            old = tab.loader
            await self.cdp("Page.reload", s)
            async with tab.changed:
                await asyncio.wait_for(tab.changed.wait_for(lambda: tab.loader != old or tab.closed), timeout / 1000 or None)
            await self.wait_lifecycle(tab, tab.loader, cmd.get("waitUntil") or "domcontentloaded", timeout)
            return tab.url
        if op == "click":
            pt = await self.element(tab, cmd["selector"], "visible", "center", timeout, "click")
            await self.mouse(tab, "mouseMoved", pt["x"], pt["y"])
            await self.mouse(tab, "mousePressed", pt["x"], pt["y"], button="left", clickCount=1)
            await self.mouse(tab, "mouseReleased", pt["x"], pt["y"], button="left", clickCount=1)
            return None
        if op == "fill":
            await self.element(tab, cmd["selector"], "visible", "select", timeout, "fill")
            value = str(cmd.get("value", ""))
            if value:
                await self.cdp("Input.insertText", s, text=value)
            else:
                await self.evaluate(tab, "document.execCommand('delete')")
            return None
        if op == "type":
            await self.element(tab, cmd["selector"], "visible", "focus", timeout, "type")
            await self.type_text(tab, str(cmd.get("text", "")), num("delay", 70))
            return None
        if op == "press":
            if cmd.get("selector"):
                await self.element(tab, cmd["selector"], "visible", "focus", timeout, "press")
            await self.key(tab, cmd["key"])
            return None
        if op == "keyboard_type":
            await self.type_text(tab, str(cmd.get("text", "")), num("delay", 80))
            return True
        if op == "wait_for":
            await self.element(tab, cmd["selector"], cmd.get("state") or "visible", None, timeout)
            return None
        if op == "scroll":
            size = await self.evaluate(tab, "({ w: innerWidth, h: innerHeight })")
            await self.mouse(tab, "mouseWheel", size["w"] / 2, size["h"] / 2, deltaX=0, deltaY=num("dy", 600))
            return None
        if op == "screenshot":
            path = Path(cmd["path"])
            path.parent.mkdir(parents=True, exist_ok=True)
            opts: Dict[str, Any] = {"format": "png"}
            if cmd.get("fullPage"):
                size = (await self.cdp("Page.getLayoutMetrics", s))["cssContentSize"]
                opts.update(captureBeyondViewport=True,
                            clip={"x": 0, "y": 0, "width": size["width"], "height": size["height"], "scale": 1})
            shot = await asyncio.wait_for(self.cdp("Page.captureScreenshot", s, **opts), timeout / 1000 or None)
            path.write_bytes(base64.b64decode(shot["data"]))
            return str(path)
        if op == "info":
            return {"url": tab.url, "title": await self.title_of(tab), "pageId": tab.pid,
                    "headless": self.headless, **self.public_geo()}
        if op == "tabs":
            active = self.active_page()
            return [{"pageId": t.pid, "url": t.url, "title": await self.title_of(t), "active": t is active}
                    for t in self.open_tabs()]
        if op == "close_other_tabs":
            others = [t for t in self.open_tabs() if t is not tab]
            for t in others:
                await self.close_tab(t)
            self.last_page = tab
            return len(others)
        if op == "window":
            if self.headless or sys.platform != "win32":
                raise RuntimeError("no browser window found (headless)")
            if self.winctl is None:
                self.winctl = WinCtl()
            return self.winctl.run(str(cmd.get("action") or "bounds"), cmd.get("rect"))
        if op.startswith("human_"):
            import human_input  # human_move/click/type/scroll/wander/scroll_burst: one model for both engines
            return await human_input.run(tab, lambda: human_input.CdpInput(self, tab), op, cmd, self.seed, timeout)
        raise ValueError(f"unknown op: {op}")

    def public_geo(self) -> Dict[str, Any]:
        return {k: self.geo[k] for k in ("exitIp", "country") if self.geo.get(k)}

    # -------------------------------------------------------------- lifecycle

    async def identity(self):
        """The device: headless says "HeadlessChrome", a Chrome fingerprint brings its OS parts, and a
        profile without one gets a graphics card of this PC's own family. Version and brand always
        stay the real binary's: they are read from the browser itself, on a secure page
        (userAgentData needs one)."""
        if self.abs:  # shows its device by itself, without a window too: nothing to patch
            self.fp = {}
            return
        product = await self.cdp("Browser.getVersion")
        ua = product.get("userAgent", "")
        gpus = self.fp.pop("gpus", None)
        self.fp.pop("screen", None)  # native already: launch_args without a window, else the real monitor
        if self.fp:
            self.fp["battery"] = True
        elif "HeadlessChrome" not in ua:
            return
        # `hidden`: no tab that flashes up in the window. (Chromium before 136 ignores it and opens one.)
        url = f"http://127.0.0.1:{self.browser.config.port}/json/version"
        target = (await self.cdp("Target.createTarget", hidden=True, url=url))["targetId"]
        try:
            tab = SimpleNamespace(session=(await self.cdp("Target.attachToTarget", targetId=target, flatten=True))["sessionId"])
            low, loop = None, asyncio.get_running_loop()
            end, again = loop.time() + 20, loop.time() + 5
            while not low and loop.time() < end:  # until the secure document is in: seconds on a busy PC
                low = await self.quiet(self.evaluate(tab, "location.protocol === 'http:' && (navigator.userAgentData ? navigator.userAgentData.toJSON() : 'none')", None, 2000))
                if not low and loop.time() > again:
                    again += 5
                    await self.quiet(asyncio.wait_for(self.cdp("Page.navigate", tab.session, url=url), 2))
                await asyncio.sleep(0 if low else 0.1)
            if not low:
                raise TimeoutError("the page to read it on did not open")
            if low == "none":
                raise RuntimeError("this browser has no userAgentData")
            high, _ = await asyncio.gather(
                self.quiet(self.evaluate(tab, "navigator.userAgentData.getHighEntropyValues(['fullVersionList', "
                                              "'uaFullVersion', 'platformVersion', 'architecture', 'bitness', "
                                              "'model', 'wow64', 'formFactors'])", None, 3000)),
                self.own_card(tab, gpus or {}))
            high = high or {}
            full = str(product.get("product", "")).split("/")[-1]
            meta = {"brands": low["brands"], "platform": low.get("platform", "Windows"), "mobile": bool(low.get("mobile")),
                    # Some builds never answer high-entropy hints: then the real full version from
                    # the browser itself, and GREASE brands as <major>.0.0.0 like Chrome does.
                    "fullVersionList": high.get("fullVersionList") or [
                        {"brand": b["brand"], "version": f"{b['version']}.0.0.0" if "not" in b["brand"].lower() else full}
                        for b in low["brands"]],
                    "fullVersion": high.get("uaFullVersion") or full,
                    # Empty when the user agent came as an argument (launch_args).
                    "platformVersion": high.get("platformVersion") or windows_hint(), "architecture": high.get("architecture") or "x86",
                    "bitness": high.get("bitness") or "64", "model": high.get("model", ""), "wow64": bool(high.get("wow64")),
                    "formFactors": high.get("formFactors") or ["Desktop"]}
            if self.chrome_brand:
                major = int(full.split(".")[0])
                meta.update({k: chrome_brands(meta[k], major) for k in ("brands", "fullVersionList")})
            meta.update({k: v for k, v in (self.fp.get("uad") or {}).items() if v is not None})
            self.ua_override = {"userAgent": ua.replace("HeadlessChrome/", "Chrome/"),
                                "platform": self.fp.get("platform") or "Win32", "userAgentMetadata": meta}
        except asyncio.TimeoutError as e:
            # Going on would show sites this PC's own device, and another one than at the last start.
            log_err(f"identity: {e!r}")
            raise RuntimeError("this PC was too busy to set up the profile's device. Close some programs and start it again") from None
        except Exception as e:
            log_err(f"could not read the browser's own client hints, UA left as is: {e!r}")
        finally:
            await self.quiet(self.cdp("Target.closeTarget", targetId=target))
        if self.ua_override:
            await self.run_all("UA override", [self.cdp("Emulation.setUserAgentOverride", t.session, **self.ua_override)
                                               for t in self.open_tabs()])

    async def own_card(self, tab, gpus: Dict[str, List[str]]):
        """Another graphics card of the real one's family (device.js); an unknown one stays real."""
        vendor, renderer = (gpus and await self.evaluate(tab, CARD_JS, None, 20000)) or ("", "")
        family = next((cards for cards in gpus.values() for g in cards
                       if g[-12:] in renderer or (g.startswith("NVIDIA") and g[:-11] in renderer)), None)
        if renderer and not family:
            name = await self.evaluate(tab, FAMILY_JS, None, 20000)
            # A PC with two cards may answer with the other one here.
            family = gpus.get(name) if name.split("/")[0] in renderer.lower() else None
        if family:
            self.fp["webgl"] = {"vendor": vendor, "renderer": re.sub(r"^ANGLE \(.*?\(0x[0-9A-Fa-f]{8}\)", lambda _: f"ANGLE ({family[0]}", renderer)}

    async def install_scripts(self, auto_run: List[str]):
        """The fingerprint patch, then the auto-run scripts, in every document from now on."""
        if self.fp:
            self.patch = FP_JS.replace("__FP__", json.dumps({**self.fp, "key": secrets.token_hex(16)}))
        self.scripts = [*([self.patch] if self.patch else []), *auto_run]
        for t in self.open_tabs():
            for source in self.scripts:
                await self.quiet(self.cdp("Page.addScriptToEvaluateOnNewDocument", t.session, source=source))

    async def apply_launch_extras(self):
        if self.cookies_import_file and self.cookies_import_file.exists():
            try:
                cookies = json.loads(self.cookies_import_file.read_text(encoding="utf-8"))
                await self.set_cookies(cookies)
                key = lambda c: (c.get("name"), str(c.get("domain", "")).lstrip("."), c.get("path") or "/")
                have = {key(c) for c in await self.all_cookies()}
                emit("cookies_imported", count=sum(1 for c in cookies if key(c) in have), total=len(cookies))
                self.cookies_import_file.unlink(missing_ok=True)
            except Exception as e:
                failed = self.cookies_import_file.with_suffix(".failed.json")
                try:
                    self.cookies_import_file.replace(failed)
                except Exception:
                    pass
                emit("cookies_import_failed", error=f"{str(e)[:250]} (kept as {failed.name})")

    async def open_start_urls(self):
        for i, url in enumerate(self.initial_urls):
            if self.closing:
                return
            try:
                tabs = self.open_tabs()
                if i == 0 and tabs:
                    await self.navigate(tabs[0], url, "domcontentloaded", 30000)
                    self.last_page = tabs[0]
                else:
                    await self.create_tab(url)
            except Exception as e:
                log_err(f"Start URL failed ({url}): {e}")

    async def periodic(self):
        while not self.closing:
            await asyncio.sleep(6)
            if self.closing:
                break
            await self.dump_cookies()
            emit("tabs", tabs=self.collect_tabs())

    async def commands(self):
        while not self.closing:
            await self.handle_command(await self.queue.get())

    async def watch_process(self):
        await self.browser._process.wait()
        if not self.closing:
            # The browser went away on its own: the user quit it (or it crashed).
            self.closed_by_user = True
            emit("disconnected", reason="browser closed")
            await self.shutdown()

    async def shutdown(self):
        if self.closing:
            return
        self.closing = True
        left = []
        try:
            if self.browser:
                await self.dump_cookies(force=True)
                proc = self.browser._process
                if proc and proc.returncode is None:
                    left = process_tree(proc.pid)
                    await self.quiet(asyncio.wait_for(self.cdp("Browser.close"), 2))
                    left = await asyncio.to_thread(still_running, left, 2)
        except Exception as e:
            log_err(f"Error during browser close: {e}")
        finally:
            emit("closed", reason=MANUAL_CLOSE if self.closed_by_user else "normal termination")
        # A busy PC needs up to 12 s for the rest. The next start of this profile waits for this process to
        # end (handle.exited), so it ends only when the browser has let go of the profile's files.
        if left:
            await asyncio.to_thread(end_processes, left, self.quit_grace)
        self.done.set()

    def launch_args(self) -> List[str]:
        args = [
            "--no-first-run", "--no-default-browser-check",
            f"--force-webrtc-ip-handling-policy={webrtc_policy(bool(self.proxy))}",
            f"--webrtc-ip-handling-policy={webrtc_policy(bool(self.proxy))}",
            "--disable-quic",
            # A build that isn't Google's own Chrome turns on the experiments of Chromium's developers. Then it had
            # features, and a TLS hello, that no Chrome of its version has.
            "--disable-field-trial-config",
            # Occlusion: a page that loads while other windows cover its own (several profiles started at
            # once) would read outerWidth 0, a bot tell, and its timers and scripts would crawl.
            # Sandboxed iframes: with srcdoc, one in a process of its own starts without waiting for us and
            # showed this PC's real card, cores, memory and time zone. In its page's process it is covered.
            "--disable-features=Translate,Prerender2,CalculateNativeWinOcclusion,IsolateSandboxedIframes",
        ]
        if self.proxy:
            if self.proxy["scheme"].startswith("socks") and self.proxy["username"]:
                raise RuntimeError("Chromium browsers can't log in to a SOCKS proxy with a password — "
                                   "use an HTTP proxy or Stealth Firefox for this profile")
            args.append(f"--proxy-server={proxy_url(self.proxy, with_auth=False).replace('socks5h://', 'socks5://')}")
            # No local DNS at all, v4 or v6: every name is resolved by the proxy. Only the proxy's
            # own host (and loopback, which never goes through a proxy) may be looked up here.
            args.append(f"--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE {self.proxy['host']} , EXCLUDE localhost")
        if self.languages:
            args.append(f"--lang={self.languages[0]}")
        if self.fp.get("text"):
            contrast, gamma = self.fp["text"]
            args += [f"--text-contrast={contrast}", f"--text-gamma={gamma}"]
        if self.headless:
            # A hidden browser has no monitor (800x600, a bot tell): it gets the fingerprint's screen,
            # else this PC's, so the profile looks the same with and without a window.
            s, dpr = self.fp.get("screen") or {}, self.fp.get("dpr")
            if not (s.get("width") and s.get("height")):
                s, dpr = real_screen()
            dpr = dpr if dpr in SANE_DPR else 1
            w, h = int(s["width"]), int(s["height"])
            aw, ah = int(s.get("availWidth") or w), int(s.get("availHeight") or h)
            args += ["--window-position=0,0", f"--window-size={aw},{ah}"]
            if self.chrome_major:
                # The override of identity() misses worker scripts and what shared and service workers read.
                args.append(f"--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{self.chrome_major}.0.0.0 Safari/537.36")
            args.append(f"--screen-info={{{round(w * dpr)}x{round(h * dpr)} devicePixelRatio={dpr} "
                        f"workAreaRight={round((w - aw) * dpr)} workAreaBottom={round((h - ah) * dpr)}}}")
        if self.abs:
            args.append(f"--fingerprint-config={self.profile_dir / ABS_FILE}")
        # Never the new-tab page, which loads remote content before we attach. A window the browser opens by
        # itself shows a warning bar about --host-resolver-rules, so run() opens the first one, which create_tab()
        # replaces when it does not answer.
        args.append("--no-startup-window")
        return args

    async def start_browser(self):
        """The running browser, connected."""
        write_prefs(self.profile_dir, self.languages, bool(self.proxy), not self.headless)
        if self.abs:
            where = {"timezone": self.geo.get("timezone"), "locale": self.languages and self.languages[0]}
            device = {k: v for k, v in {**self.abs, **where}.items() if v is not None}
            gpus, file = device.pop("gpus", None), self.profile_dir / ABS_FILE
            try:
                before = json.loads(file.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                before = None
            if gpus and before and before.get("gpu_renderer"):
                device["gpu_renderer"] = before["gpu_renderer"]
            file.write_text(json.dumps(device), encoding="utf-8")
            # Only at the very first start: a profile from before 1.7 keeps the real card it has always shown.
            card = await self.abs_card(gpus) if gpus and before is None else None
            if card:
                file.write_text(json.dumps({**device, "gpu_renderer": card}), encoding="utf-8")
        return await self.open_browser()

    async def abs_card(self, gpus: Dict[str, List[str]]) -> Optional[str]:
        """The card a new ABS profile shows. ABS reads it before it starts, so it is started once without
        a window (~1 s) to see this PC's real one; own_card() picks another of its family."""
        left = []
        try:
            self.browser = await self.open_browser()
            kill_with_worker(self.browser._process.pid)
            self.browser.process_event = self.ignore_cdp
            url = f"http://127.0.0.1:{self.browser.config.port}/json/version"  # WebGPU needs a secure page
            target = (await self.cdp("Target.createTarget", hidden=True, url=url))["targetId"]
            tab = SimpleNamespace(session=(await self.cdp("Target.attachToTarget", targetId=target, flatten=True))["sessionId"])
            for _ in range(100):
                if await self.quiet(self.evaluate(tab, "location.protocol === 'http:'", None, 2000)):
                    break
                await asyncio.sleep(0.1)
            await self.own_card(tab, gpus)
            return self.fp.pop("webgl", {}).get("renderer")
        except Exception as e:
            log_err(f"could not read the graphics card, the profile shows the real one: {e!r}")
        finally:
            if self.browser:
                left = process_tree(self.browser._process.pid)
                await self.quiet(asyncio.wait_for(self.cdp("Browser.close"), 2))
                await asyncio.to_thread(end_processes, left, self.quit_grace)
                self.browser = None

    async def ignore_cdp(self, message, tx_id=None):
        pass

    async def open_browser(self):
        return await nodriver.Browser.create(ChromeConfig(
            user_data_dir=str(self.profile_dir), headless=self.headless,
            browser_executable_path=self.browser_path, browser_args=self.launch_args()))

    async def run(self):
        loop = asyncio.get_running_loop()
        read_stdin(loop, self.queue, lambda: not self.closing)
        self.profile_dir.mkdir(parents=True, exist_ok=True)
        emit("starting", id=self.session_id, profileDir=str(self.profile_dir), python=sys.version.split()[0])
        try:
            if not self.browser_path or not Path(self.browser_path).exists():
                raise RuntimeError(f"browser not found at {self.browser_path}")
            self.launch_args()  # refuses what Chrome can't do (a SOCKS password) before any network
            if self.proxy:
                self.geo = known_geo(self.geo_arg) or await asyncio.to_thread(resolve_geo, self.proxy)
                self.languages = languages_for(self.geo["locale"])
            elif self.fp.get("languages"):
                self.languages = list(self.fp["languages"])
            init_scripts = []
            if self.init_scripts_file and self.init_scripts_file.exists():
                try:
                    init_scripts = json.loads(self.init_scripts_file.read_text(encoding="utf-8"))
                except Exception as e:
                    log_err(f"Failed to read init scripts: {e}")
            if not self.headless:
                # Its own taskbar button, not one shared by every profile of this browser (worker_common).
                taskbar_identity(self.session_id, lambda: not self.closing)
            self.browser = await self.start_browser()
            kill_with_worker(self.browser._process.pid)
            self.browser.process_event = self.on_cdp
            await self.cdp("Target.setDiscoverTargets", discover=True)
            # Geolocation is denied to every origin unless the profile opts in to a spoofed position.
            spoof = self.geolocation == "spoof" and self.geo.get("lat") is not None
            await self.quiet(self.cdp("Browser.setPermission", permission={"name": "geolocation"},
                                      setting="granted" if spoof else "denied"))
            await self.cdp("Target.setAutoAttach", autoAttach=True, waitForDebuggerOnStart=True, flatten=True,
                           filter=[{"type": t, "exclude": False} for t in ("page", "shared_worker", "service_worker")])
            if init_scripts:
                emit("init_scripts", count=len(init_scripts))
            if not self.open_tabs():
                await self.create_tab()
            await asyncio.gather(*(t.ready for t in self.open_tabs()))
            await self.identity()
            await self.install_scripts(init_scripts)
            await self.apply_launch_extras()
            self.started = True
            # cdpPort: nodriver's DevTools port on 127.0.0.1, for POST /api/sessions/:id/cdp (ENGINE.md §7).
            emit("ready", id=self.session_id, seed=self.seed, tabs=self.collect_tabs(),
                 cookieCount=await self.dump_cookies(), headless=self.headless,
                 cdpPort=self.browser.config.port, **self.public_geo())
        except Exception as e:
            msg = str(e).strip() or type(e).__name__
            if "Failed to connect to browser" in msg:
                msg = "the browser did not start — is this profile already open in it?"
            log_err(f"Session launch error: {msg}")
            emit("error", error=msg)
            if self.browser and self.browser._process and self.browser._process.returncode is None:
                self.browser._process.kill()
            raise
        if self.initial_urls:
            self.start_task = asyncio.create_task(self.open_start_urls())
        tasks = [asyncio.create_task(c) for c in (self.periodic(), self.commands(), self.watch_process())]
        await self.done.wait()
        for t in tasks:
            t.cancel()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Chromium browser worker")
    parser.add_argument("--id", required=True)
    parser.add_argument("--profile-dir", required=True)
    parser.add_argument("--browser-path", required=True)
    parser.add_argument("--seed", type=int, default=None)
    parser.add_argument("--url", action="append", default=None)
    parser.add_argument("--headless", action="store_true")
    parser.add_argument("--cookies-file", default=None)
    parser.add_argument("--init-scripts", default=None)
    parser.add_argument("--cookies-import", default=None)
    parser.add_argument("--fingerprint", default=None, help="JSON: the coherent part of a Chrome fingerprint")
    parser.add_argument("--geolocation", default="block", help="block | spoof")
    parser.add_argument("--geo", default=None, help="JSON {ip, country, timezone, lat, lon} of the proxy exit")
    parser.add_argument("--prefs", default=None, help="Firefox prefs: ignored by Chromium")
    parser.add_argument("--chrome-brand", action="store_true", help="A Chrome build that calls itself only Chromium: name it as Chrome does")
    parser.add_argument("--chrome-major", type=int, default=None, help="This Chrome's version, for its user agent without a window")
    parser.add_argument("--abs", default=None, help="JSON: the device for an ABS build, in its own keys")
    return parser.parse_known_args()[0]


def main():
    try:
        asyncio.run(ChromiumWorker(parse_args()).run())
        os._exit(0)
    except BaseException:
        os._exit(1)


if __name__ == "__main__":
    main()
