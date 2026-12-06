import type { DynInst, PhaseEntry, PhaseKind, SimMode } from '../engine/types';

/** Human-readable meaning of every timeline phase. */
export const PHASE_META: Record<PhaseKind, { label: string; desc: string }> = {
  'stall-issue': { label: 'Issue stall', desc: 'Waiting at the head of the instruction queue: no free reservation station of the required type (structural hazard).' },
  issue: { label: 'Issue', desc: 'Allocated a reservation station/buffer; operands read from the register file or tagged with their producer.' },
  'wait-operands': { label: 'Waiting for operands', desc: 'At least one operand is still a tag (Qj/Qk): waiting for the producer to broadcast on the CDB (RAW).' },
  'wait-branch': { label: 'Waiting for branch', desc: 'Operands are ready but an older branch is unresolved, so execution is held (no speculative execution).' },
  addr: { label: 'Address calc', desc: 'Effective address = base register + offset.' },
  'mem-wait': { label: 'Memory ordering stall', desc: 'Address known but an older load/store may touch the same bytes (address clash) or has an unknown address.' },
  mem: { label: 'Memory access', desc: 'Accessing the data cache (hit latency, plus miss penalty for every missing block) or receiving forwarded store data.' },
  exec: { label: 'Executing', desc: 'Running in the functional unit for the configured latency.' },
  'wait-cdb': { label: 'Waiting for CDB', desc: 'Result is ready but another instruction won CDB arbitration this cycle.' },
  write: { label: 'Write result (CDB)', desc: 'Result broadcast on the Common Data Bus to waiting stations and the register file; station freed.' },
  commit: { label: 'Store commit', desc: 'Store data written to memory (write-through); store buffer freed. Stores do not use the CDB.' },
  flushed: { label: 'Flushed', desc: 'Issued on a mispredicted path and removed without any side effect.' },
  IF: { label: 'IF', desc: 'Instruction fetch (branch prediction happens here).' },
  ID: { label: 'ID', desc: 'Decode and hazard detection.' },
  EX: { label: 'EX', desc: 'Execute (single non-pipelined unit, configured latency).' },
  MEM: { label: 'MEM', desc: 'Data cache access for loads/stores; 1 cycle pass-through otherwise.' },
  WB: { label: 'WB', desc: 'Register write-back (first half of the cycle).' },
  stall: { label: 'Stall', desc: 'The instruction cannot advance (data hazard, busy next stage).' },
};

export const TOMASULO_LEGEND: PhaseKind[] = ['stall-issue', 'issue', 'wait-operands', 'wait-branch', 'exec', 'addr', 'mem-wait', 'mem', 'wait-cdb', 'write', 'commit', 'flushed'];
export const PIPELINE_LEGEND: PhaseKind[] = ['IF', 'ID', 'EX', 'MEM', 'WB', 'stall', 'flushed'];

export function startCycle(inst: DynInst, mode: SimMode): number {
  return (mode === 'tomasulo' ? inst.issueCycle : inst.fetchCycle) ?? Infinity;
}

export function visibleInsts(insts: DynInst[], mode: SimMode, cycle: number): DynInst[] {
  return insts.filter((i) => startCycle(i, mode) <= cycle);
}

export function phaseAt(inst: DynInst, cycle: number): PhaseEntry | undefined {
  for (let k = inst.phases.length - 1; k >= 0; k--) {
    if (inst.phases[k].cycle === cycle) return inst.phases[k];
    if (inst.phases[k].cycle < cycle) return undefined;
  }
  return undefined;
}

/** A cycle-stamped field is only "known" at view cycle c if it happened by c. */
export function at(v: number | null, c: number): number | null {
  return v !== null && v <= c ? v : null;
}

export type Tone = 'accent' | 'green' | 'amber' | 'red' | 'purple' | 'teal' | 'neutral';

export function instStatusAt(inst: DynInst, c: number): { label: string; tone: Tone } {
  if (inst.flushedCycle !== null && inst.flushedCycle <= c) return { label: 'Flushed', tone: 'red' };
  if (inst.finishedCycle !== null && inst.finishedCycle <= c) {
    if (inst.cls === 'branch') return { label: inst.mispredicted ? 'Resolved · mispredicted' : 'Resolved', tone: inst.mispredicted ? 'red' : 'green' };
    return { label: 'Done', tone: 'green' };
  }
  const p = phaseAt(inst, c);
  if (!p) return { label: 'Waiting', tone: 'neutral' };
  const toneOf: Partial<Record<PhaseKind, Tone>> = {
    issue: 'purple', exec: 'accent', addr: 'accent', mem: 'teal', 'wait-operands': 'amber', 'wait-branch': 'amber',
    'mem-wait': 'amber', 'wait-cdb': 'amber', 'stall-issue': 'amber', write: 'green', commit: 'green', IF: 'purple', ID: 'purple',
    EX: 'accent', MEM: 'teal', WB: 'green', stall: 'amber',
  };
  return { label: PHASE_META[p.kind].label, tone: toneOf[p.kind] ?? 'neutral' };
}

export function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
