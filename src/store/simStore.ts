import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { configForExample, EXAMPLES } from '../data/programs';
import { cloneConfig, DEFAULT_CONFIG, validateConfig } from '../engine/config';
import { parseProgram } from '../engine/parser/parser';
import { createSimulator, runToEnd } from '../engine/simulator';
import type { DynInst, SimConfig, SimMode, SimStats, Simulator, Snapshot } from '../engine/types';

export type PageId = 'workspace' | 'editor' | 'architecture' | 'memory' | 'compare' | 'programs' | 'config' | 'docs';
export type SimStatus = 'idle' | 'paused' | 'running' | 'done' | 'error';

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'warn' | 'error';
  text: string;
}

export interface ModeResult {
  stats: SimStats;
  insts: DynInst[];
  error: string | null;
  haltReason: string | null;
}

export interface ComparisonResult {
  programName: string;
  ranAt: number;
  tomasulo: ModeResult;
  pipeline: ModeResult;
}

interface StoreState {
  page: PageId;
  theme: 'dark' | 'light';
  sidebarCollapsed: boolean;
  source: string;
  programName: string;
  activeExampleId: string | null;
  config: SimConfig;
  mode: SimMode;
  speed: number;

  sim: Simulator | null;
  snapshots: Snapshot[];
  viewCycle: number;
  status: SimStatus;
  selectedInstId: number | null;
  version: number;
  comparison: ComparisonResult | null;
  toasts: Toast[];

  setPage: (p: PageId) => void;
  toggleTheme: () => void;
  toggleSidebar: () => void;
  setSource: (s: string) => void;
  setProgramName: (n: string) => void;
  loadFile: (name: string, text: string) => void;
  loadExample: (id: string) => void;
  updateConfig: (fn: (c: SimConfig) => void) => void;
  resetConfig: (section?: 'latencies' | 'stations' | 'cache' | 'other' | 'registers' | 'memory' | 'all') => void;
  setMode: (m: SimMode) => void;
  setSpeed: (s: number) => void;
  start: () => boolean;
  stepForward: () => void;
  stepBack: () => void;
  goto: (c: number) => void;
  play: () => void;
  pause: () => void;
  runAll: () => void;
  reset: () => void;
  select: (id: number | null) => void;
  runComparison: () => void;
  toast: (kind: Toast['kind'], text: string) => void;
  dismissToast: (id: number) => void;
}

const OFFICIAL = EXAMPLES[0];
let toastSeq = 0;

function statusFor(sim: Simulator, view: number, last: number, running: boolean): SimStatus {
  if (view >= last && sim.done) return sim.error ? 'error' : 'done';
  return running ? 'running' : 'paused';
}

export const useSim = create<StoreState>()(
  persist(
    (set, get) => ({
      page: 'workspace',
      theme: 'dark',
      sidebarCollapsed: false,
      source: OFFICIAL.code,
      programName: OFFICIAL.title,
      activeExampleId: OFFICIAL.id,
      config: configForExample(OFFICIAL),
      mode: 'tomasulo',
      speed: 4,

      sim: null,
      snapshots: [],
      viewCycle: 0,
      status: 'idle',
      selectedInstId: null,
      version: 0,
      comparison: null,
      toasts: [],

      setPage: (page) => set({ page }),
      toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

      setSource: (source) => {
        if (get().sim) return;
        set({ source, activeExampleId: null, comparison: null });
      },
      setProgramName: (programName) => set({ programName }),
      loadFile: (name, text) => {
        get().reset();
        set({ source: text, programName: name.replace(/\.[^.]+$/, ''), activeExampleId: null, comparison: null });
        const r = parseProgram(text);
        if (r.ok) get().toast('success', `Loaded "${name}" (${r.program!.instructions.length} instructions).`);
        else get().toast('warn', `Loaded "${name}" with ${r.diagnostics.filter((d) => d.severity === 'error').length} error(s). See the editor.`);
      },
      loadExample: (id) => {
        const ex = EXAMPLES.find((e) => e.id === id);
        if (!ex) return;
        get().reset();
        set({ source: ex.code, programName: ex.title, activeExampleId: ex.id, config: configForExample(ex), comparison: null });
        get().toast('info', `Loaded "${ex.title}" with its register/memory initialisation.`);
      },

      updateConfig: (fn) => {
        if (get().sim) {
          get().toast('warn', 'Reset the simulation before changing the configuration.');
          return;
        }
        const c = cloneConfig(get().config);
        fn(c);
        set({ config: c, comparison: null });
      },
      resetConfig: (section = 'all') => {
        if (get().sim) return;
        const c = cloneConfig(get().config);
        const d = cloneConfig(DEFAULT_CONFIG);
        if (section === 'all') {
          set({ config: { ...d, initialRegisters: c.initialRegisters, initialMemory: c.initialMemory } });
          return;
        }
        if (section === 'latencies') c.latencies = d.latencies;
        if (section === 'stations') {
          c.stations = d.stations;
          c.queueSize = d.queueSize;
        }
        if (section === 'cache') c.cache = d.cache;
        if (section === 'other') {
          c.memorySize = d.memorySize;
          c.randomMemory = d.randomMemory;
          c.memorySeed = d.memorySeed;
          c.predictorInitial = d.predictorInitial;
          c.maxCycles = d.maxCycles;
        }
        if (section === 'registers') c.initialRegisters = { R: {}, F: {} };
        if (section === 'memory') c.initialMemory = [];
        set({ config: c, comparison: null });
      },

      setMode: (mode) => {
        if (mode === get().mode) return;
        get().reset();
        set({ mode });
      },
      setSpeed: (speed) => set({ speed }),

      start: () => {
        const { source, config, mode } = get();
        const parsed = parseProgram(source);
        if (!parsed.ok || !parsed.program) {
          get().toast('error', 'The program has errors. Fix them in the editor before simulating.');
          set({ page: 'editor' });
          return false;
        }
        const issues = validateConfig(config);
        if (issues.length) {
          get().toast('error', `Invalid configuration: ${issues[0].message}`);
          set({ page: 'config' });
          return false;
        }
        const sim = createSimulator(mode, parsed.program, cloneConfig(config));
        set({ sim, snapshots: [sim.snapshot()], viewCycle: 0, status: 'paused', selectedInstId: null, version: get().version + 1 });
        return true;
      },

      stepForward: () => {
        let { sim } = get();
        if (!sim) {
          if (!get().start()) return;
          sim = get().sim!;
        }
        const { snapshots, viewCycle, status } = get();
        const running = status === 'running';
        if (viewCycle < snapshots.length - 1) {
          const v = viewCycle + 1;
          set({ viewCycle: v, status: statusFor(sim, v, snapshots.length - 1, running) });
          return;
        }
        if (sim.done) {
          set({ status: sim.error ? 'error' : 'done' });
          return;
        }
        sim.step();
        const snaps = [...snapshots, sim.snapshot()];
        const v = snaps.length - 1;
        set({ snapshots: snaps, viewCycle: v, status: statusFor(sim, v, v, running && !sim.done), version: get().version + 1 });
        if (sim.done) {
          if (sim.error) get().toast(sim.haltReason === 'cycle-limit' ? 'warn' : 'error', sim.error);
          else get().toast('success', `Simulation finished in ${sim.cycle} cycles.`);
        }
      },
      stepBack: () => {
        const { sim, viewCycle, snapshots } = get();
        if (!sim) return;
        const v = Math.max(0, viewCycle - 1);
        set({ viewCycle: v, status: statusFor(sim, v, snapshots.length - 1, false) });
      },
      goto: (c) => {
        const { sim, snapshots } = get();
        if (!sim) return;
        const v = Math.max(0, Math.min(snapshots.length - 1, Math.round(c)));
        set({ viewCycle: v, status: statusFor(sim, v, snapshots.length - 1, false) });
      },
      play: () => {
        if (!get().sim && !get().start()) return;
        const { sim, viewCycle, snapshots } = get();
        if (sim!.done && viewCycle >= snapshots.length - 1) {
          set({ viewCycle: 0 });
        }
        set({ status: 'running' });
      },
      pause: () => {
        const { sim, viewCycle, snapshots } = get();
        if (!sim) return;
        set({ status: statusFor(sim, viewCycle, snapshots.length - 1, false) });
      },
      runAll: () => {
        if (!get().sim && !get().start()) return;
        const sim = get().sim!;
        const snaps = [...get().snapshots];
        while (!sim.done) {
          sim.step();
          snaps.push(sim.snapshot());
        }
        const v = snaps.length - 1;
        set({ snapshots: snaps, viewCycle: v, status: sim.error ? 'error' : 'done', version: get().version + 1 });
        if (sim.error) get().toast(sim.haltReason === 'cycle-limit' ? 'warn' : 'error', sim.error);
        else get().toast('success', `Simulation finished in ${sim.cycle} cycles.`);
      },
      reset: () => set({ sim: null, snapshots: [], viewCycle: 0, status: 'idle', selectedInstId: null }),
      select: (selectedInstId) => set({ selectedInstId }),

      runComparison: () => {
        const { source, config, programName } = get();
        const parsed = parseProgram(source);
        if (!parsed.ok || !parsed.program) {
          get().toast('error', 'Fix the program errors before comparing.');
          return;
        }
        const issues = validateConfig(config);
        if (issues.length) {
          get().toast('error', `Invalid configuration: ${issues[0].message}`);
          return;
        }
        const one = (mode: SimMode): ModeResult => {
          const s = runToEnd(createSimulator(mode, parsed.program!, cloneConfig(config)));
          return { stats: s.stats(), insts: s.insts, error: s.error, haltReason: s.haltReason };
        };
        set({ comparison: { programName, ranAt: Date.now(), tomasulo: one('tomasulo'), pipeline: one('pipeline') } });
      },

      toast: (kind, text) => {
        const id = ++toastSeq;
        set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text }] }));
        setTimeout(() => get().dismissToast(id), kind === 'error' || kind === 'warn' ? 6500 : 3500);
      },
      dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    }),
    {
      name: 'tomasulo-studio',
      // Version 2: new configuration format (predictor starts at 11, random memory,
      // no CDB/forwarding options). Older saved settings are replaced by the defaults.
      // Version 3: updated clarifications - memory starts with the course values.
      version: 3,
      migrate: (persisted, version) => {
        const p = persisted as Partial<StoreState>;
        if (version < 2) return { ...p, config: cloneConfig(DEFAULT_CONFIG), source: p.source, activeExampleId: null } as StoreState;
        if (version < 3 && p.config) p.config = { ...p.config, randomMemory: 'course' };
        return p as StoreState;
      },
      partialize: (s) => ({
        theme: s.theme,
        source: s.source,
        programName: s.programName,
        activeExampleId: s.activeExampleId,
        config: s.config,
        mode: s.mode,
        speed: s.speed,
        sidebarCollapsed: s.sidebarCollapsed,
      }),
    },
  ),
);

/** Convenience selector: the snapshot for the cycle being viewed. */
export function useSnapshot(): Snapshot | null {
  return useSim((s) => s.snapshots[s.viewCycle] ?? null);
}
