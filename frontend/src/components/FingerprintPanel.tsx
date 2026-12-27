import React, { useMemo, useState } from 'react';
import { Eye, Search, Trash2 } from 'lucide-react';
import type { FingerprintResource } from '../types';
import { api } from '../api';
import { CopyButton, Empty, Pager, Toolbar, Waiting, usePaged, useUI, type Pending } from '../ui';
import { FaceHuddle } from '../faces';

type Filter = 'all' | 'free' | 'bound' | 'chrome' | 'firefox';

const flag = (cc: string) => (/^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '');

/**
 * Dump filenames come as `<hash>_<CC>_<C|F>` or `<capture-ip>__<hash>`.
 * Pick the hash from either, rather than labelling every print with a truncated IP.
 */
export function fptShort(file: string) {
  const segments = file.replace(/\.json(\.gz)?$/, '').split(/_+/).filter(Boolean);
  const hash = segments.find((s) => /^[0-9a-f]{8,}$/i.test(s));
  return (hash || segments[0] || file).slice(0, 8);
}

/** "ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 (0x00001F82) Direct3D11 …)" → "NVIDIA GeForce GTX 1650". */
const gpuName = (renderer = '') =>
  (renderer.match(/^ANGLE \([^,]+, (.+?)(?: \(0x| Direct3D| vs_|, |\)$)/)?.[1] || renderer).replace(/ ?\((?:R|TM)\)/g, '');
const OS: Record<string, string> = { Win32: 'Windows', MacIntel: 'macOS' };

export function fptMeta(f: FingerprintResource) {
  const segments = f.file.replace(/\.json(\.gz)?$/, '').split(/_+/).filter(Boolean);
  const country = f.country || segments.find((s) => /^[A-Za-z]{2}$/.test(s))?.toUpperCase();
  const gpu = f.softwareGpu ? 'No real graphics card' : gpuName(f.webglRenderer);
  const screen = f.viewport?.replace('x', '×');
  return {
    shortId: fptShort(f.file),
    country: !country || country === 'GLOBAL' ? '' : country,
    browserName: f.browserName || (segments.includes('F') ? 'Firefox' : 'Chrome'),
    os: OS[f.platform] || f.platform,
    gpu,
    screen,
    /** One line for a dropdown: what the device is. */
    label: [gpu, f.hardwareConcurrency && `${f.hardwareConcurrency} cores`, screen].filter(Boolean).join(', '),
  };
}

export const FingerprintPanel: React.FC<{
  fingerprints: FingerprintResource[];
  pending: Pending;
  query: string;
  onQuery: (q: string) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  onInspect: (f: FingerprintResource) => void;
  onRefresh: () => void;
  pageSize: number;
  onPageSize: (n: number) => void;
}> = ({ fingerprints, pending, query, onQuery, searchRef, onInspect, onRefresh, pageSize, onPageSize }) => {
  const { toast, confirm } = useUI();
  const [filter, setFilter] = useState<Filter>('all');
  const free = fingerprints.filter((f) => !f.isAssigned && !f.error).length;

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return fingerprints.filter((f) => {
      const m = fptMeta(f);
      if (filter === 'free' && (f.isAssigned || f.error)) return false;
      if (filter === 'bound' && !f.isAssigned) return false;
      if (filter === 'chrome' && m.browserName !== 'Chrome') return false;
      if (filter === 'firefox' && m.browserName !== 'Firefox') return false;
      if (!q) return true;
      return [f.file, m.country, m.browserName, m.os, m.gpu, f.viewport, f.assignedTo]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [fingerprints, query, filter]);

  // Most dumps carry no region; the column shows up once one does.
  const regions = useMemo(() => fingerprints.some((f) => fptMeta(f).country), [fingerprints]);
  const paged = usePaged(rows, pageSize, `${filter}|${query}`);
  const narrowed = filter !== 'all' || query.trim() !== '';

  const remove = async () => {
    const n = rows.length;
    const used = rows.filter((f) => f.isAssigned).length;
    const ok = await confirm({
      title: n === 1 ? `Delete fingerprint ${fptShort(rows[0].file)}?` : `Delete ${n} fingerprints?`,
      body: `${n === 1 ? 'The file is' : 'The files are'} deleted from this computer. This can’t be undone.${
        used ? ` ${n === 1 ? 'It is' : `${used} ${used === 1 ? 'is' : 'are'}`} in use: profiles keep working with their own copy, but exporting them no longer includes the file.` : ''
      }`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      const r = await api.deleteFingerprints(rows.map((f) => f.file));
      if (r.failed.length) toast('error', `${r.failed.length} not deleted: ${r.failed[0].error}`);
      else toast('success', `Deleted ${r.deleted} ${r.deleted === 1 ? 'fingerprint' : 'fingerprints'}`);
    } catch (err: any) {
      toast('error', err.message);
    }
    onRefresh();
  };

  return (
    <>
      <Toolbar title="Fingerprints" count={pending ? undefined : fingerprints.length}>
        <div className="seg" role="group" aria-label="Filter">
          {(['all', 'free', 'bound', 'chrome', 'firefox'] as Filter[]).map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === 'bound' ? 'In use' : f[0].toUpperCase() + f.slice(1)}
              {f === 'free' && <span className="n">{free}</span>}
            </button>
          ))}
        </div>
        <div className="field search">
          <Search size={14} />
          <input
            ref={searchRef}
            type="search"
            data-search=""
            className="input"
            placeholder="Graphics card, id, profile…"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            aria-label="Search fingerprints"
          />
        </div>
        <button className="btn" onClick={remove} disabled={!rows.length}>
          <Trash2 size={13} /> {narrowed ? `Delete ${rows.length}` : 'Delete all'}
        </button>
      </Toolbar>

      <div className="view">
        {pending ? (
          <Waiting what="fingerprints" state={pending} />
        ) : !fingerprints.length ? (
          <div className="table-wrap">
            <Empty
              icon={<FaceHuddle mood="calm" />}
              text="No fingerprints yet"
              hint="Drop .json or .json.gz fingerprint dumps into resources/fpts/, then rescan."
              action={
                <button className="btn" onClick={onRefresh}>
                  Rescan
                </button>
              }
            />
          </div>
        ) : !rows.length ? (
          <div className="table-wrap">
            <Empty icon={<FaceHuddle mood="puzzled" />} text="Nothing matches" />
          </div>
        ) : (
          <div className="table-wrap">
            <div className="table-scroll">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Id</th>
                    <th>Graphics card</th>
                    <th>Hardware</th>
                    <th>Screen</th>
                    <th>Browser</th>
                    {regions && <th>Region</th>}
                    <th>Used by</th>
                    <th className="tight" />
                  </tr>
                </thead>
                <tbody>
                  {paged.slice.map((f) => {
                    const m = fptMeta(f);
                    return (
                      <tr key={f.file}>
                        <td>
                          <span className="inline" style={{ gap: 2 }}>
                            <span className="mono">{m.shortId}</span>
                            <CopyButton value={f.file} label="Copy filename" className="reveal" />
                          </span>
                        </td>
                        <td>
                          {f.error ? (
                            <span className="badge error" title={f.error}>
                              Can’t be read
                            </span>
                          ) : f.softwareGpu ? (
                            <span className="badge warn" title="Few real computers look like this. New profiles take it only when nothing else is free.">
                              {m.gpu}
                            </span>
                          ) : (
                            <span className="name">{m.gpu || '—'}</span>
                          )}
                        </td>
                        <td>
                          {f.error ? '—' : `${f.hardwareConcurrency} cores, ${f.deviceMemory} GB`}
                        </td>
                        <td>{(!f.error && m.screen) || '—'}</td>
                        <td>{f.error ? '—' : `${m.browserName} ${f.chromeVersion?.split('.')[0] || ''} on ${m.os}`}</td>
                        {regions && <td>{m.country ? `${flag(m.country)} ${m.country}` : <span className="dim">—</span>}</td>}
                        <td>
                          {f.isAssigned ? (
                            <span className="name" style={{ maxWidth: '22ch' }} title={f.assignedTo || ''}>
                              {f.assignedTo}
                            </span>
                          ) : f.error ? (
                            <span className="dim">—</span>
                          ) : (
                            <span className="badge live">Free</span>
                          )}
                        </td>
                        <td className="tight">
                          <button
                            className="icon-btn xs reveal"
                            onClick={() => onInspect(f)}
                            aria-label={`Inspect ${m.shortId}`}
                            title="Inspect"
                          >
                            <Eye size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager paged={paged} total={rows.length} noun="prints" pageSize={pageSize} onPageSize={onPageSize} />
          </div>
        )}
      </div>
    </>
  );
};
