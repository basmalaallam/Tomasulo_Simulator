import type { InstrClass, LatencyKey, MemKind, Opcode, RegKind, RegRef, StationGroup } from './types';

export type OperandFormat = 'fp3' | 'intImm' | 'load' | 'store' | 'branch';

export interface OpcodeInfo {
  opcode: Opcode;
  cls: InstrClass;
  latencyKey: LatencyKey;
  format: OperandFormat;
  /** Register file used for the data register of loads/stores. */
  dataReg?: RegKind;
  memKind?: MemKind;
  single?: boolean;
  description: string;
}

const fp = (opcode: Opcode, cls: InstrClass, latencyKey: LatencyKey, single: boolean, description: string): OpcodeInfo => ({
  opcode, cls, latencyKey, format: 'fp3', single, description,
});

export const OPCODES: Record<Opcode, OpcodeInfo> = {
  'ADD.D': fp('ADD.D', 'fpAdd', 'fpAdd', false, 'Double-precision FP add: Fd = Fs + Ft'),
  'SUB.D': fp('SUB.D', 'fpAdd', 'fpSub', false, 'Double-precision FP subtract: Fd = Fs - Ft'),
  'MUL.D': fp('MUL.D', 'fpMul', 'fpMul', false, 'Double-precision FP multiply: Fd = Fs * Ft'),
  'DIV.D': fp('DIV.D', 'fpMul', 'fpDiv', false, 'Double-precision FP divide: Fd = Fs / Ft'),
  'ADD.S': fp('ADD.S', 'fpAdd', 'fpAdd', true, 'Single-precision FP add: Fd = Fs + Ft'),
  'SUB.S': fp('SUB.S', 'fpAdd', 'fpSub', true, 'Single-precision FP subtract: Fd = Fs - Ft'),
  'MUL.S': fp('MUL.S', 'fpMul', 'fpMul', true, 'Single-precision FP multiply: Fd = Fs * Ft'),
  'DIV.S': fp('DIV.S', 'fpMul', 'fpDiv', true, 'Single-precision FP divide: Fd = Fs / Ft'),
  ADDI: { opcode: 'ADDI', cls: 'int', latencyKey: 'intAlu', format: 'intImm', description: 'Integer add immediate: Rd = Rs + imm' },
  SUBI: { opcode: 'SUBI', cls: 'int', latencyKey: 'intAlu', format: 'intImm', description: 'Integer subtract immediate: Rd = Rs - imm' },
  LW: { opcode: 'LW', cls: 'load', latencyKey: 'load', format: 'load', dataReg: 'R', memKind: 'word', description: 'Load 32-bit signed word into an integer register' },
  LD: { opcode: 'LD', cls: 'load', latencyKey: 'load', format: 'load', dataReg: 'R', memKind: 'dword', description: 'Load 64-bit doubleword into an integer register' },
  'L.S': { opcode: 'L.S', cls: 'load', latencyKey: 'load', format: 'load', dataReg: 'F', memKind: 'single', description: 'Load single-precision float (4 bytes) into an FP register' },
  'L.D': { opcode: 'L.D', cls: 'load', latencyKey: 'load', format: 'load', dataReg: 'F', memKind: 'double', description: 'Load double-precision float (8 bytes) into an FP register' },
  SW: { opcode: 'SW', cls: 'store', latencyKey: 'store', format: 'store', dataReg: 'R', memKind: 'word', description: 'Store low 32 bits of an integer register' },
  SD: { opcode: 'SD', cls: 'store', latencyKey: 'store', format: 'store', dataReg: 'R', memKind: 'dword', description: 'Store 64-bit integer register' },
  'S.S': { opcode: 'S.S', cls: 'store', latencyKey: 'store', format: 'store', dataReg: 'F', memKind: 'single', description: 'Store single-precision float (4 bytes)' },
  'S.D': { opcode: 'S.D', cls: 'store', latencyKey: 'store', format: 'store', dataReg: 'F', memKind: 'double', description: 'Store double-precision float (8 bytes)' },
  BNE: { opcode: 'BNE', cls: 'branch', latencyKey: 'branch', format: 'branch', description: 'Branch to label if Rs != Rt' },
  BEQ: { opcode: 'BEQ', cls: 'branch', latencyKey: 'branch', format: 'branch', description: 'Branch to label if Rs == Rt' },
};

/**
 * Mnemonic aliases accepted for compatibility with the MIPS64 forms used in
 * the lectures (DADDUI R1,R1,#-8 is the textbook loop decrement). They are
 * translated to ADDI and documented as such.
 */
export const ALIASES: Record<string, Opcode> = {
  DADDI: 'ADDI',
  DADDUI: 'ADDI',
};

export const MEM_WIDTH: Record<MemKind | 'byte', number> = {
  byte: 1,
  word: 4,
  dword: 8,
  single: 4,
  double: 8,
};

export const GROUP_OF_CLASS: Record<InstrClass, StationGroup> = {
  fpAdd: 'fpAdd',
  fpMul: 'fpMul',
  int: 'int',
  branch: 'int',
  load: 'load',
  store: 'store',
};

export const GROUP_LABEL: Record<StationGroup, string> = {
  fpAdd: 'FP Add/Sub',
  fpMul: 'FP Mul/Div',
  int: 'Integer / Branch',
  load: 'Load Buffer',
  store: 'Store Buffer',
};

export const GROUP_TAG_PREFIX: Record<StationGroup, string> = {
  fpAdd: 'Add',
  fpMul: 'Mul',
  int: 'Int',
  load: 'Load',
  store: 'Store',
};

export const LATENCY_LABEL: Record<LatencyKey, string> = {
  fpAdd: 'FP add (ADD.D / ADD.S)',
  fpSub: 'FP subtract (SUB.D / SUB.S)',
  fpMul: 'FP multiply (MUL.D / MUL.S)',
  fpDiv: 'FP divide (DIV.D / DIV.S)',
  intAlu: 'Integer ALU (ADDI / SUBI)',
  load: 'Load address stage (LW/LD/L.S/L.D)',
  store: 'Store address stage (SW/SD/S.S/S.D)',
  branch: 'Branch compare (BNE / BEQ)',
};

export function regName(r: RegRef | undefined): string {
  return r ? `${r.kind}${r.index}` : '';
}

export function computeAlu(opcode: Opcode, a: number, b: number): number {
  const f = Math.fround;
  switch (opcode) {
    case 'ADD.D': return a + b;
    case 'SUB.D': return a - b;
    case 'MUL.D': return a * b;
    case 'DIV.D': return a / b;
    case 'ADD.S': return f(f(a) + f(b));
    case 'SUB.S': return f(f(a) - f(b));
    case 'MUL.S': return f(f(a) * f(b));
    case 'DIV.S': return f(f(a) / f(b));
    case 'ADDI': return Math.trunc(a + b);
    case 'SUBI': return Math.trunc(a - b);
    default:
      throw new Error(`computeAlu: ${opcode} is not an ALU operation`);
  }
}

export function branchTaken(opcode: Opcode, a: number, b: number): boolean {
  if (opcode === 'BNE') return a !== b;
  if (opcode === 'BEQ') return a === b;
  throw new Error(`branchTaken: ${opcode} is not a branch`);
}
