import React from 'react';
import { ChevronsLeft, ChevronsRight, RefreshCw, ScrollText } from 'lucide-react';
import { Logo } from '../logo';
import { UpdateButton } from '../features/updates';
import type { Tab } from '../app-context';

export type { Tab };

const MAIN: Tab[] = ['home', 'profiles', 'automation', 'proxies', 'fingerprints'];
const BOTTOM: Tab[] = ['api', 'settings'];
/** Shift+1…7 switches sections in this order. */
export const TAB_ORDER: Tab[] = [...MAIN, ...BOTTOM];

const LABEL: Record<Tab, string> = {
  home: 'Home',
  profiles: 'Profiles',
  automation: 'Automation',
  proxies: 'Proxies',
  fingerprints: 'Fingerprints',
  api: 'API',
  settings: 'Settings',
};

/* The section signs are split down the middle like the mask: the left half dim, the right half
   its mirror image at full strength. `line` draws strokes; `turn` rotates instead of mirroring. */
const SIGN: Record<Tab, { d: string; line?: number; turn?: true }> = {
  home: { d: 'M10 2 2.7 8.4A2 2 0 0 0 2 9.9V17a1 1 0 0 0 1 1h7Z' },
  profiles: {
    d: 'M10 3.1C7.3 3.1 4.6 2.6 2.6 1.6 1.3.9 0 1.7 0 3.2v4.9c0 5.8 4.9 10.7 10 10.7ZM2.2 8.9a3.1 3.1 0 0 1 6.2 0 .8.8 0 0 1-1.6 0 1.5 1.5 0 0 0-3 0 .8.8 0 0 1-1.6 0ZM10 11.4H5.9a.7.7 0 0 0-.7.9A4.9 4.9 0 0 0 10 16.3Z',
  },
  automation: { d: 'M7.6 4.2 2.2 10l5.4 5.8', line: 2.6 },
  proxies: { d: 'M10 1.6a6.7 6.7 0 0 0-6.7 6.7c0 4.4 4.4 7.8 6.7 10.1v-7.7a2.4 2.4 0 0 1 0-4.8Z' },
  fingerprints: { d: 'M10 2.4A7.6 7.6 0 0 0 2.4 10v3.6M10 6.3A3.7 3.7 0 0 0 6.3 10v6.6M10 10.4V18', line: 2 },
  api: { d: 'M10 7.2H4v2.6a6 6 0 0 0 4.9 5.9v3H10ZM5.6 1.6h2.2v4.2H5.6Z' },
  settings: { d: 'M2 4.9h16v2.2H2ZM3.6 6a3.3 3.3 0 0 1 6.6 0 3.3 3.3 0 0 1-6.6 0Z', turn: true },
};

const Sign: React.FC<{ id: Tab }> = ({ id }) => {
  const { d, line, turn } = SIGN[id];
  const ink = line
    ? { fill: 'none', stroke: 'currentColor', strokeWidth: line }
    : { fill: 'currentColor', fillRule: turn ? ('nonzero' as const) : ('evenodd' as const) };
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" {...ink}>
      <path d={d} opacity="0.5" />
      <path d={d} transform={turn ? 'rotate(180 10 10)' : 'matrix(-1 0 0 1 20 0)'} />
    </svg>
  );
};

/** The left wing: the logo, the sections, and the panel's own tools. Icons only when collapsed. */
export const Rail: React.FC<{
  tab: Tab;
  onTab: (t: Tab) => void;
  liveCount: number;
  connected: boolean;
  logOpen: boolean;
  onToggleLog: () => void;
  onRefresh: () => void;
  collapsed: boolean;
  onCollapse: (collapsed: boolean) => void;
  /** Theme, shortcuts and zoom: wired up in App. */
  tools: React.ReactNode;
}> = ({ tab, onTab, liveCount, connected, logOpen, onToggleLog, onRefresh, collapsed, onCollapse, tools }) => {
  const item = (id: Tab, index: number) => (
    <button
      key={id}
      className="rail-btn"
      aria-current={tab === id ? 'page' : undefined}
      aria-label={id === 'profiles' && liveCount ? `${LABEL[id]}, ${liveCount} running` : LABEL[id]}
      aria-keyshortcuts={`Shift+${index + 1}`}
      data-tip={collapsed ? LABEL[id] : undefined}
      onClick={() => onTab(id)}
    >
      <Sign id={id} />
      {!collapsed && <span className="rail-label">{LABEL[id]}</span>}
      {id === 'profiles' && liveCount > 0 && <span className="rail-count">{liveCount}</span>}
    </button>
  );
  const Fold = collapsed ? ChevronsRight : ChevronsLeft;

  return (
    <nav className={`rail${collapsed ? ' collapsed' : ''}`} aria-label="Sections">
      <div className="brand">
        <Logo mark={collapsed} />
      </div>
      {MAIN.map(item)}
      <span className="rail-sep" />
      {BOTTOM.map((id, i) => item(id, MAIN.length + i))}
      <span className="rail-gap" />
      <UpdateButton collapsed={collapsed} />
      {!connected && (
        <span className="rail-off" role="status">
          {collapsed ? <span className="sr-only">Reconnecting</span> : 'Reconnecting…'}
        </span>
      )}
      <div className="rail-tools">
        <button
          className="icon-btn"
          aria-pressed={logOpen}
          aria-label={connected ? 'Log' : 'Log, connection lost'}
          data-tip="Log"
          onClick={onToggleLog}
        >
          <ScrollText size={17} />
        </button>
        <button className="icon-btn" aria-label="Reload data" data-tip="Reload" onClick={onRefresh}>
          <RefreshCw size={16} />
        </button>
        {tools}
        <button
          className="icon-btn"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          data-tip={collapsed ? 'Expand' : 'Collapse'}
          onClick={() => onCollapse(!collapsed)}
        >
          <Fold size={17} />
        </button>
      </div>
    </nav>
  );
};
