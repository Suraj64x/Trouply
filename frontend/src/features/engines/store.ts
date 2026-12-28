import { useSyncExternalStore } from 'react';

/* The browser engines a profile can run on (GET /api/browsers), shared by Settings, the drawer
   and the New profile dialog. Fetched once and refreshed after a change. */

export interface DownloadProgress {
  state: 'download' | 'check' | 'unpack';
  done: number;
  total: number;
}

/** The `browsers` live event: a download moving on, or its end. */
export type DownloadEvent = { id: string; error?: string } & (DownloadProgress | { state: 'done' | 'stopped' | 'error' | 'removed' });

export interface BrowserEntry {
  id: string;
  name: string;
  /** 'firefox' only for the engine of profiles from before browsers could be picked. */
  family: 'chromium' | 'firefox';
  /** Picks the worker (browsers.js). */
  kind: 'stealth' | 'chromium' | 'abs' | string;
  path?: string;
  version?: string | null;
  automation: boolean;
  installed: boolean;
  /** Fingerprint dump types (fingerprint browserName) this engine applies. */
  fingerprintBrowsers: string[];
  note?: string;
  /** Runs, but with a known problem that `note` explains (e.g. a Bablosoft build outside its host). */
  limited?: boolean;
  builtin?: boolean;
  custom?: boolean;
  engineFolder?: boolean;
  /** The panel can download it; `progress` while it does. */
  download?: { bytes: number; unpacked: number; progress: DownloadProgress | null };
  versions?: string[];
}

export interface BrowserList {
  default: string;
  browsers: BrowserEntry[];
}

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'X-SMP': '1', ...options?.headers },
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      msg = (await res.json()).error || msg;
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  return res.json();
}

export const browsersApi = {
  list: () => fetchJson<BrowserList>('/api/browsers'),
  addCustom: (path: string, name?: string) =>
    fetchJson<BrowserEntry>('/api/browsers/custom', { method: 'POST', body: JSON.stringify({ path, name }) }),
  removeCustom: (id: string) => fetchJson<{ ok: boolean }>(`/api/browsers/custom/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  install: (id: string) => fetchJson<{ ok: boolean }>(`/api/browsers/${encodeURIComponent(id)}/install`, { method: 'POST' }),
  /** Stops a running download, or deletes the downloaded browser. */
  uninstall: (id: string) => fetchJson<{ ok: boolean }>(`/api/browsers/${encodeURIComponent(id)}/install`, { method: 'DELETE' }),
};

let state: { data: BrowserList | null; error: string | null } = { data: null, error: null };
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const refreshBrowsers = (): Promise<void> => {
  loading = browsersApi.list().then(
    (data) => {
      state = { data, error: null };
      emit();
    },
    (err) => {
      state = { ...state, error: err.message };
      emit();
    }
  );
  return loading;
};

/** Moves one download on without asking the server for the whole list again. */
export const setDownload = (id: string, progress: DownloadProgress) => {
  if (!state.data) return;
  const browsers = state.data.browsers.map((b) => (b.id === id && b.download ? { ...b, download: { ...b.download, progress } } : b));
  state = { ...state, data: { ...state.data, browsers } };
  emit();
};

export const getBrowsers = () => {
  if (!state.data && !loading) refreshBrowsers();
  return state;
};
export const subscribeBrowsers = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** A profile record without `browser` runs on the original engine. */
export const DEFAULT_ENGINE = 'stealth-firefox';

const KIND_LABELS: Record<string, string> = {
  stealth: 'Stealth',
  abs: 'Stealth',
};
export const kindLabel = (b: BrowserEntry) => KIND_LABELS[b.kind] || 'Chromium';

/** The letter a browser goes by in lists: T(rouply Chromium), like the T on its taskbar icon, A(BS), else C(hromium). */
export const markOf = (b: Pick<BrowserEntry, 'id' | 'kind'>) => (b.kind === 'stealth' ? 'F' : b.kind === 'abs' ? 'A' : b.id === 'trouply-chromium' ? 'T' : 'C');

export const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

/** Whether a fingerprint dump suits the engine (a Firefox dump on a Chromium is a tell). */
export const fitsEngine = (engine: BrowserEntry | undefined, fingerprintBrowser: string | undefined) => {
  if (!engine) return true;
  if (!engine.fingerprintBrowsers.length) return false;
  if (!fingerprintBrowser) return true;
  return engine.fingerprintBrowsers.some((b) => b.toLowerCase() === fingerprintBrowser.toLowerCase());
};

/** The engine list, loading on first use; `data` is null until it arrives. */
export const useBrowsers = () => useSyncExternalStore(subscribeBrowsers, getBrowsers);
