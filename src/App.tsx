import { useEffect } from 'react';
import { Sidebar, Toasts, TopBar } from './components/layout/Shell';
import { useSim } from './store/simStore';
import { WorkspacePage } from './pages/WorkspacePage';
import { EditorPage } from './pages/EditorPage';
import { ConfigPage } from './pages/ConfigPage';
import { ArchitecturePage } from './pages/ArchitecturePage';
import { MemoryPage } from './pages/MemoryPage';
import { ComparePage } from './pages/ComparePage';
import { ProgramsPage } from './pages/ProgramsPage';
import { DocsPage } from './pages/DocsPage';
import { InstDrawer } from './components/simulation/InstDrawer';

function usePlayback() {
  const status = useSim((s) => s.status);
  const speed = useSim((s) => s.speed);
  useEffect(() => {
    if (status !== 'running') return;
    const id = window.setInterval(() => {
      const s = useSim.getState();
      if (s.status !== 'running') return;
      s.stepForward();
    }, 1000 / speed);
    return () => window.clearInterval(id);
  }, [status, speed]);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const s = useSim.getState();
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (s.status === 'running') s.pause();
        s.stepForward();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        s.stepBack();
      } else if (e.key === ' ') {
        e.preventDefault();
        if (s.status === 'running') s.pause();
        else s.play();
      } else if (e.key === 'Escape') {
        s.select(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function App() {
  const page = useSim((s) => s.page);
  const theme = useSim((s) => s.theme);
  const collapsed = useSim((s) => s.sidebarCollapsed);
  usePlayback();
  useShortcuts();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    document.querySelector('.main')?.scrollTo({ top: 0 });
  }, [page]);

  return (
    <div className={`app ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <TopBar />
      <div className="app-body">
        <Sidebar />
        <main className="main">
          {page === 'workspace' && <WorkspacePage />}
          {page === 'editor' && <EditorPage />}
          {page === 'config' && <ConfigPage />}
          {page === 'architecture' && <ArchitecturePage />}
          {page === 'memory' && <MemoryPage />}
          {page === 'compare' && <ComparePage />}
          {page === 'programs' && <ProgramsPage />}
          {page === 'docs' && <DocsPage />}
        </main>
      </div>
      <InstDrawer />
      <Toasts />
    </div>
  );
}
