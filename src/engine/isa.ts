import type { InstrClass, LatencyKey, MemKind, Opcode, RegKind, RegRef, StationGroup, Val } from './types';

/** Operand layout of an instruction, used by the parser. */
export type OperandFormat = 'fp3' | 'intImm' | 'load' | 'store' | 'branch' | 'branchZ';

export interface OpcodeInfo {
  opcode: Opcode;
  cls: InstrClass;
  latencyKey: LatencyKey | null;
  format: OperandFormat;
  /** Register file used for the data register of loads/stores. */
  dataReg?: RegKind;
  memKind?: MemKind;
  description: string;
}

export const OPCODES: Record<Opcode, OpcodeInfo> = {
  'ADD.D': { opcode: 'ADD.D', cls: 'fpAdd', latencyKey: 'fpAdd', format: 'fp3', description: 'FP add: Fd = Fs + Ft' },
  'SUB.D': { opcode: 'SUB.D', cls: 'fpAdd', latencyKey: 'fpSub', format: 'fp3', description: 'FP subtract: Fd = Fs - Ft' },
  'MUL.D': { opcode: 'MUL.D', cls: 'fpMul', latencyKey: 'fpMul', format: 'fp3', description: 'FP multiply: Fd = Fs * Ft' },
  'DIV.D': { opcode: 'DIV.D', cls: 'fpMul', latencyKey: 'fpDiv', format: 'fp3', description: 'FP divide: Fd = Fs / Ft' },
  ADDI: { opcode: 'ADDI', cls: 'int', latencyKey: 'intAlu', format: 'intImm', description: 'Integer add immediate: Rd = Rs + imm' },
  SUBI: { opcode: 'SUBI', cls: 'int', latencyKey: 'intAlu', format: 'intImm', description: 'Integer subtract immediate: Rd = Rs - imm' },
  LW: { opcode: 'LW', cls: 'load', latencyKey: null, format: 'load', dataReg: 'R', memKind: 'word', description: 'Load 32-bit word into an integer register' },
  LD: { opcode: 'LD', cls: 'load', latencyKey: null, format: 'load', dataReg: 'R', memKind: 'dword', description: 'Load 64-bit doubleword into an integer register' },
  'L.D': { opcode: 'L.D', cls: 'load', latencyKey: null, format: 'load', dataReg: 'F', memKind: 'double', description: 'Load a double (8 bytes) into an FP register' },
  SW: { opcode: 'SW', cls: 'store', latencyKey: null, format: 'store', dataReg: 'R', memKind: 'word', description: 'Store the low 32 bits of an integer register' },
  SD: { opcode: 'SD', cls: 'store', latencyKey: null, format: 'store', dataReg: 'R', memKind: 'dword', description: 'Store a 64-bit integer register' },
  'S.D': { opcode: 'S.D', cls: 'store', latencyKey: null, format: 'store', dataReg: 'F', memKind: 'double', description: 'Store an FP register as a double (8 bytes)' },
  BNE: { opcode: 'BNE', cls: 'branch', latencyKey: 'branch', format: 'branch', description: 'Branch to label if Rs != Rt' },
  BEQ: { opcode: 'BEQ', cls: 'branch', latencyKey: 'branch', format: 'branch', description: 'Branch to label if Rs == Rt' },
  BNEZ: { opcode: 'BNEZ', cls: 'branch', latencyKey: 'branch', format: 'branchZ', description: 'Branch to label if Rs != 0 (same as BNE Rs, R0)' },
  BEQZ: { opcode: 'BEQZ', cls: 'branch', latencyKey: 'branch', format: 'branchZ', description: 'Branch to label if Rs == 0 (same as BEQ Rs, R0)' },
};

/** MIPS64 spellings used in the lectures, accepted as ADDI (e.g. DADDUI R1, R1, #-8). */
export const ALIASES: Record<string, Opcode> = {
  DADDI: 'ADDI',
  DADDUI: 'ADDI',
};

export const MEM_WIDTH: Record<MemKind | 'byte', number> = {
  byte: 1,
  word: 4,
  dword: 8,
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
  fpAdd: 'FP add (ADD.D)',
  fpSub: 'FP subtract (SUB.D)',
  fpMul: 'FP multiply (MUL.D)',
  fpDiv: 'FP divide (DIV.D)',
  intAlu: 'Integer ALU (ADDI / SUBI)',
  branch: 'Branch (BNE / BEQ / BNEZ / BEQZ)',
};

export function regName(r: RegRef | undefined): string {
  return r ? `${r.kind}${r.index}` : '';
}

/**
 * Integer values are exact 64-bit two's-complement numbers (BigInt), like the
 * 64-bit integer registers of MIPS64. A result that does not fit in 64 bits
 * wraps around, as in 64-bit hardware.
 */
export function toInt64(v: Val): bigint {
  return BigInt.asIntN(64, typeof v === 'bigint' ? v : BigInt(Math.trunc(v)));
}

/** Effective address = base register + offset. */
export function effectiveAddress(base: Val, offset: number): number {
  return Number(toInt64(base) + BigInt(offset));
}

export function computeAlu(opcode: Opcode, a: Val, b: Val): Val {
  switch (opcode) {
    case 'ADD.D': return Number(a) + Number(b);
    case 'SUB.D': return Number(a) - Number(b);
    case 'MUL.D': return Number(a) * Number(b);
    case 'DIV.D': return Number(a) / Number(b);
    case 'ADDI': return toInt64(toInt64(a) + toInt64(b));
    case 'SUBI': return toInt64(toInt64(a) - toInt64(b));
    default:
      throw new Error(`computeAlu: ${opcode} is not an ALU operation`);
  }
}

/** BNEZ/BEQZ are parsed with R0 as the second operand, so they compare with 0. */
export function branchTaken(opcode: Opcode, a: Val, b: Val): boolean {
  const equal = toInt64(a) === toInt64(b);
  if (opcode === 'BNE' || opcode === 'BNEZ') return !equal;
  if (opcode === 'BEQ' || opcode === 'BEQZ') return equal;
  throw new Error(`branchTaken: ${opcode} is not a branch`);
}
