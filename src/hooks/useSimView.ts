import { useMemo } from 'react';
import { useSim } from '../store/simStore';
import type { DynInst } from '../engine/types';
import { visibleInsts } from '../utils/view';

/** Everything a visualization needs for the cycle being viewed. */
export function useSimView() {
  const sim = useSim((s) => s.sim);
  const snapshots = useSim((s) => s.snapshots);
  const c = useSim((s) => s.viewCycle);
  const version = useSim((s) => s.version);
  const mode = useSim((s) => s.mode);
  const selectedId = useSim((s) => s.selectedInstId);
  const snap = snapshots[c] ?? null;
  const prev = c > 0 ? snapshots[c - 1] : null;
  const insts = useMemo(() => (sim ? visibleInsts(sim.insts, sim.mode, c) : []), [sim, c, version]);
  const selected: DynInst | null = sim && selectedId ? sim.insts[selectedId - 1] ?? null : null;
  const relations = useMemo(() => {
    const producers = new Set<number>();
    const consumers = new Set<number>();
    if (selected && sim) {
      for (const s of selected.sources) if (s.producerId) producers.add(s.producerId);
      for (const i of sim.insts) if (i.sources.some((s) => s.producerId === selected.id)) consumers.add(i.id);
    }
    return { producers, consumers };
  }, [selected, sim, version]);
  return { sim, snap, prev, c, insts, mode: sim?.mode ?? mode, selected, relations, lastCycle: snapshots.length - 1 };
}
