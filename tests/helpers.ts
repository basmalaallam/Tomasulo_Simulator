import { cloneConfig, DEFAULT_CONFIG } from '../src/engine/config';
import { readValue } from '../src/engine/memory/memory';
import { simulateSource } from '../src/engine/simulator';
import type { DynInst, SimConfig, SimMode, Simulator } from '../src/engine/types';

export function cfg(mut?: (c: SimConfig) => void): SimConfig {
  const c = cloneConfig(DEFAULT_CONFIG);
  mut?.(c);
  return c;
}

export function run(source: string, config: SimConfig = cfg(), mode: SimMode = 'tomasulo'): Simulator {
  return simulateSource(mode, source, config);
}

/** Integer register as a number (exact for the small values used in most tests). */
export function R(sim: Simulator, i: number): number {
  return Number(sim.snapshot().regs.R[i].value);
}
/** Integer register exactly, as a 64-bit BigInt. */
export function Rbig(sim: Simulator, i: number): bigint {
  return sim.snapshot().regs.R[i].value as bigint;
}
export function F(sim: Simulator, i: number): number {
  return Number(sim.snapshot().regs.F[i].value);
}
export function mem(sim: Simulator, address: number, kind: 'word' | 'dword' | 'double'): number {
  return readValue(sim.snapshot().memory, address, kind);
}
export function byText(sim: Simulator, text: string, nth = 0): DynInst {
  const list = sim.insts.filter((i) => i.text === text && i.state !== 'flushed');
  if (!list[nth]) throw new Error(`instruction "${text}" #${nth} not found`);
  return list[nth];
}
