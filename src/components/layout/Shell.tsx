import {
  BarChart3,
  BookOpen,
  Cpu,
  Database,
  FileCode2,
  FlaskConical,
  LayoutDashboard,
  Moon,
  PanelLeft,
  Settings2,
  SlidersHorizontal,
  Sun,
  X,
  CheckCircle2,
  AlertTriangle,
  Info,
  XCircle,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useSim, type PageId } from '../../store/simStore';
import { Badge } from '../common/ui';

const NAV: { section: string; items: { id: PageId; label: string; icon: ReactNode }[] }[] = [
  {
    section: 'Simulate',
    items: [
      { id: 'workspace', label: 'Simulator workspace', icon: <LayoutDashboard size={16} /> },
      { id: 'editor', label: 'Program editor', icon: <FileCode2 size={16} /> },
      { id: 'config', label: 'Configuration', icon: <SlidersHorizontal size={16} /> },
    ],
  },
  {
    section: 'Inspect',
    items: [
      { id: 'architecture', label: 'Architecture state', icon: <Cpu size={16} /> },
      { id: 'memory', label: 'Cache & memory', icon: <Database size={16} /> },
      { id: 'compare', label: 'Performance', icon: <BarChart3 size={16} /> },
    ],
  },
  {
    section: 'Learn',
    items: [
      { id: 'programs', label: 'Test programs', icon: <FlaskConical size={16} /> },
      { id: 'docs', label: 'Documentation', icon: <BookOpen size={16} /> },
    ],
  },
];

export function StatusBadge() {
  const status = useSim((s) => s.status);
  const cycle = useSim((s) => s.viewCycle);
  const map = {
    idle: { tone: 'neutral' as const, label: 'Not started' },
    paused: { tone: 'amber' as const, label: `Paused · cycle ${cycle}` },
    running: { tone: 'accent' as const, label: `Running · cycle ${cycle}` },
    done: { tone: 'green' as const, label: `Completed · cycle ${cycle}` },
    error: { tone: 'red' as const, label: `Halted · cycle ${cycle}` },
  }[status];
  return (
    <Badge tone={map.tone} dot pulse={status === 'running'}>
      {map.label}
    </Badge>
  );
}

export function TopBar() {
  const { theme, toggleTheme, programName, mode, setPage, toggleSidebar } = useSim();
  return (
    <header className="topbar">
      <button className="icon-btn" onClick={toggleSidebar} aria-label="Toggle sidebar">
        <PanelLeft size={17} />
      </button>
      <div className="brand">
        <div className="brand-mark">
          <Cpu size={16} />
        </div>
        <div>
          <div className="brand-name">Tomasulo Studio</div>
          <div className="brand-sub">CSEN 702 · Microprocessors</div>
        </div>
      </div>
      <div className="topbar-sep hide-sm" />
      <div className="topbar-program">
        <FileCode2 size={15} />
        <b title={programName}>{programName || 'Untitled program'}</b>
      </div>
      <div className="topbar-spacer" />
      <Badge tone={mode === 'tomasulo' ? 'accent' : 'purple'}>{mode === 'tomasulo' ? 'Tomasulo · out-of-order' : 'Regular pipeline · in-order'}</Badge>
      <span className="hide-sm">
        <StatusBadge />
      </span>
      <button className="icon-btn" onClick={toggleTheme} aria-label="Toggle light/dark theme" title="Toggle theme">
        {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
      </button>
      <button className="icon-btn" onClick={() => setPage('config')} aria-label="Settings" title="Configuration">
        <Settings2 size={17} />
      </button>
    </header>
  );
}

export function Sidebar() {
  const page = useSim((s) => s.page);
  const setPage = useSim((s) => s.setPage);
  const status = useSim((s) => s.status);
  return (
    <nav className="sidebar" aria-label="Main navigation">
      {NAV.map((g) => (
        <div key={g.section}>
          <div className="nav-section">{g.section}</div>
          {g.items.map((it) => (
            <button key={it.id} className={`nav-item ${page === it.id ? 'active' : ''}`} onClick={() => setPage(it.id)} title={it.label}>
              {it.icon}
              <span>{it.label}</span>
              {it.id === 'workspace' && status === 'running' && (
                <span className="nav-badge">
                  <Badge tone="accent" dot pulse>
                    live
                  </Badge>
                </span>
              )}
            </button>
          ))}
        </div>
      ))}
      <div className="sidebar-foot">
        Shortcuts: <span className="kbd">Space</span> play/pause · <span className="kbd">→</span> next · <span className="kbd">←</span> back
      </div>
    </nav>
  );
}

export function Toasts() {
  const toasts = useSim((s) => s.toasts);
  const dismiss = useSim((s) => s.dismissToast);
  const icon = {
    info: <Info size={16} color="var(--accent)" />,
    success: <CheckCircle2 size={16} color="var(--green)" />,
    warn: <AlertTriangle size={16} color="var(--amber)" />,
    error: <XCircle size={16} color="var(--red)" />,
  };
  return (
    <div className="toast-host" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          {icon[t.kind]}
          <div style={{ flex: 1 }}>{t.text}</div>
          <button className="icon-btn sm" onClick={() => dismiss(t.id)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
