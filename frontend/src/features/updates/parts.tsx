import React, { useEffect, useState } from 'react';
import { ArrowUpCircle, Download, Loader2, RefreshCw } from 'lucide-react';
import { useApp, useEvent } from '../../app-context';
import { useUI } from '../../ui';

/** GET /api/updates and the `update` live event. */
interface UpdateStatus {
  current: string;
  /** false: runs from its source folder, which git updates. */
  installed: boolean;
  state: 'idle' | 'available' | 'download' | 'check' | 'ready' | 'installing';
  latest: { version: string; notes: string; url: string; bytes: number } | null;
  done: number;
  total: number;
  checkedAt: number | null;
  error: string | null;
}

async function call(path = '', body?: unknown): Promise<UpdateStatus> {
  const res = await fetch(`/api/updates${path}`, {
    method: path ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-SMP': '1' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

function useUpdates() {
  const { pool } = useApp();
  const { toast, confirm } = useUI();
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    call().then(setStatus, () => {});
  }, []);
  useEvent('update', setStatus);

  const act = async (path: string, body?: unknown) => {
    try {
      await call(path, body);
    } catch (err) {
      toast('error', (err as Error).message);
    }
  };
  const install = async () => {
    const live = pool?.activeCount ?? 0;
    const ok = await confirm({
      title: `Update to Trouply ${status?.latest?.version}?`,
      body:
        (live ? `${live} running browser${live > 1 ? 's' : ''} will close, cookies are saved first. ` : '') +
        'Trouply closes, installs the update and opens again by itself.',
      confirmLabel: 'Update',
    });
    if (ok) await act('/install', { stopRunning: live > 0 });
  };
  return { status, act, install };
}

/** In the sidebar, only while there is a newer version. */
export const UpdateButton: React.FC<{ collapsed: boolean }> = ({ collapsed }) => {
  const { setTab } = useApp();
  const { status, install } = useUpdates();
  if (!status?.latest || status.state === 'installing') return null;
  const ready = status.state === 'ready';
  const label = ready ? `Update to ${status.latest.version}` : `${status.latest.version} is out`;
  return (
    <button className="rail-btn upd-btn" aria-label={label} data-tip={collapsed ? label : undefined} onClick={ready ? install : () => setTab('settings')}>
      <ArrowUpCircle size={20} aria-hidden />
      {!collapsed && <span className="rail-label">{label}</span>}
    </button>
  );
};

/** The points under the release's "New…" and "Fixed…" headings; the rest (how to install) is for new users. */
function newsOf(notes: string): string[] {
  let on = false;
  const out: string[] = [];
  for (const line of notes.split(/\r?\n/)) {
    if (line.startsWith('#')) on = /\b(new|fixed)\b/i.test(line);
    else if (on && /^[-*] /.test(line)) out.push(line.slice(2).trim());
  }
  return out;
}

/** `**bold**` and `[links](…)`; everything else as written. */
const Rich: React.FC<{ text: string }> = ({ text }) => (
  <>
    {text
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .split('**')
      .map((s, i) => (i % 2 ? <b key={i}>{s}</b> : s))}
  </>
);

/** Settings → Updates. */
export const UpdatesSection: React.FC = () => {
  const { app, changeApp } = useApp();
  const { status, act, install } = useUpdates();
  const [checking, setChecking] = useState(false);
  if (!status) return null;
  const { current, installed, state, latest, done, total, checkedAt, error } = status;
  const working = state === 'download' || state === 'check';
  const news = latest ? newsOf(latest.notes) : [];

  const check = async () => {
    setChecking(true);
    await act('/check');
    setChecking(false);
  };

  return (
    <>
      <div className="setting">
        <div>
          <div className="row-label">{latest ? `Trouply ${latest.version} is out, you have ${current}` : `Trouply ${current}`}</div>
          <div className="hint" aria-live="polite">
            {error ||
              (state === 'ready'
                ? 'Downloaded and checked, ready to install.'
                : latest
                  ? installed
                    ? 'Trouply closes, installs it and opens again by itself.'
                    : 'This copy runs from its source folder. Update it with git pull.'
                  : checkedAt
                    ? `This is the newest version. Checked at ${new Date(checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
                    : 'Not checked yet.')}
          </div>
        </div>
        {working ? (
          <span className="upd-progress" role="status">
            {state === 'download' ? (
              <>
                <progress value={done} max={total} aria-label="Downloading the update" /> {Math.floor((done / total) * 100)}%
              </>
            ) : (
              <>
                <Loader2 size={14} className="spin" /> Checking…
              </>
            )}
          </span>
        ) : state === 'ready' ? (
          <button className="btn primary" onClick={install}>
            <ArrowUpCircle size={14} /> Update now
          </button>
        ) : state === 'available' && installed ? (
          <button className="btn" onClick={() => act('/download')}>
            <Download size={14} /> Download {Math.ceil(latest!.bytes / 1e6)} MB
          </button>
        ) : (
          <button className="btn" onClick={check} disabled={checking || state === 'installing'}>
            <RefreshCw size={14} className={checking ? 'spin' : undefined} /> Check now
          </button>
        )}
      </div>
      {latest && (
        <div className="upd-news">
          {news.length > 0 && (
            <ul>
              {news.map((n, i) => (
                <li key={i}>
                  <Rich text={n} />
                </li>
              ))}
            </ul>
          )}
          <a href={latest.url} target="_blank" rel="noreferrer">
            All release notes
          </a>
        </div>
      )}
      {installed && (
        <div className="setting">
          <div>
            <div className="row-label">Download new versions by itself</div>
            <div className="hint">Looks on GitHub at the start and every 6 hours, over your own connection. It always asks before it installs.</div>
          </div>
          <label className="switch">
            <input
              type="checkbox"
              checked={app?.autoUpdate !== false}
              onChange={(e) => changeApp({ autoUpdate: e.target.checked })}
              aria-label="Download new versions by itself"
            />
          </label>
        </div>
      )}
    </>
  );
};
