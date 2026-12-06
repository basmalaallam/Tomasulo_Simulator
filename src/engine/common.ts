import type { DynInst, Instruction, PhaseEntry, PhaseKind, RegisterFile, SimConfig, Val } from './types';

/** 32 integer and 32 FP registers. R0 is always 0. */
export function createRegisterFile(config: SimConfig): RegisterFile {
  const mk = (kind: 'R' | 'F') =>
    Array.from({ length: 32 }, (_, i) => ({
      value: (kind === 'R' ? BigInt(i === 0 ? 0 : Math.trunc(config.initialRegisters.R[i] ?? 0)) : (config.initialRegisters.F[i] ?? 0)) as Val,
      qi: null as string | null,
    }));
  return { R: mk('R'), F: mk('F') };
}

export function cloneRegs(r: RegisterFile): RegisterFile {
  return { R: r.R.map((e) => ({ ...e })), F: r.F.map((e) => ({ ...e })) };
}

export function newDynInst(id: number, instr: Instruction): DynInst {
  return {
    id,
    pc: instr.pc,
    text: instr.text,
    opcode: instr.opcode,
    cls: instr.cls,
    tag: null,
    fetchCycle: null,
    issueCycle: null,
    execStart: null,
    execEnd: null,
    memStart: null,
    memEnd: null,
    completedCycle: null,
    writeCycle: null,
    finishedCycle: null,
    flushedCycle: null,
    flushedBy: null,
    state: 'waiting',
    result: null,
    address: null,
    cacheHit: null,
    predictedTaken: null,
    actualTaken: null,
    mispredicted: null,
    sources: [],
    dest: null,
    phases: [],
    stallCycles: 0,
    waitReason: null,
  };
}

/** Records what an instruction did in a cycle (one entry per cycle; a later call overwrites). */
export function setPhase(inst: DynInst, cycle: number, kind: PhaseKind, detail?: string): void {
  const last: PhaseEntry | undefined = inst.phases[inst.phases.length - 1];
  if (last && last.cycle === cycle) {
    last.kind = kind;
    last.detail = detail;
  } else {
    inst.phases.push({ cycle, kind, detail });
  }
}

export function fmtNum(v: Val | null | undefined): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'bigint') return v.toString(); // exact 64-bit integer
  if (Number.isNaN(v)) return 'NaN';
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '-∞';
  if (Number.isInteger(v)) return String(v);
  const s = v.toPrecision(6);
  return String(Number(s));
}

export function hex(addr: number | null | undefined): string {
  if (addr === null || addr === undefined) return '—';
  return '0x' + addr.toString(16).toUpperCase().padStart(4, '0');
}
