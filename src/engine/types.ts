/**
 * Core type definitions shared by the parser, the Tomasulo engine and the
 * regular pipeline engine. Nothing in src/engine depends on React.
 */

export type Opcode =
  | 'ADD.D' | 'SUB.D' | 'MUL.D' | 'DIV.D'
  | 'ADDI' | 'SUBI'
  | 'LW' | 'LD' | 'L.D'
  | 'SW' | 'SD' | 'S.D'
  | 'BNE' | 'BEQ' | 'BNEZ' | 'BEQZ';

/** Functional class of an instruction (decides the reservation-station group). */
export type InstrClass = 'fpAdd' | 'fpMul' | 'int' | 'load' | 'store' | 'branch';

/**
 * User-configurable execution latencies. Loads and stores have no entry here:
 * their execution time is the cache time (hit latency, plus the miss penalty
 * on a miss), as required by the project clarifications.
 */
export type LatencyKey = 'fpAdd' | 'fpSub' | 'fpMul' | 'fpDiv' | 'intAlu' | 'branch';

/** Reservation station / buffer groups. Branches use the integer stations. */
export type StationGroup = 'fpAdd' | 'fpMul' | 'int' | 'load' | 'store';

/** Memory access kinds: LW/SW = word (4 B), LD/SD = dword (8 B), L.D/S.D = double (8 B). */
export type MemKind = 'word' | 'dword' | 'double';
export type MemInitKind = MemKind | 'byte';

export type RegKind = 'R' | 'F';
export interface RegRef {
  kind: RegKind;
  index: number;
}

export interface Instruction {
  /** Static index in the program (the "PC" in instruction units). */
  pc: number;
  /** 1-based source line. */
  line: number;
  /** Assembly text as displayed, e.g. "L.D F0, 0(R1)". */
  text: string;
  opcode: Opcode;
  cls: InstrClass;
  /** Latency key for ALU and branch instructions (loads/stores use the cache time). */
  latencyKey: LatencyKey | null;
  /** Destination register (ALU ops and loads). */
  dest?: RegRef;
  /** ALU source 1 / memory base register / branch first operand. */
  src1?: RegRef;
  /** FP source 2 / store data register / branch second operand (R0 for BEQZ/BNEZ). */
  src2?: RegRef;
  /** Immediate (ADDI/SUBI) or memory offset (loads/stores). */
  imm?: number;
  /** Branch target as a static index. */
  target?: number;
  targetLabel?: string;
  /** Labels attached to this instruction. */
  labels: string[];
  memKind?: MemKind;
}

export interface Program {
  instructions: Instruction[];
  labels: Record<string, number>;
}

export interface Diagnostic {
  line: number;
  message: string;
  severity: 'error' | 'warning';
}

export type SimMode = 'tomasulo' | 'pipeline';

export interface MemInit {
  address: number;
  kind: MemInitKind;
  value: number;
}

export interface CacheConfig {
  /** Total data-cache capacity in bytes. */
  size: number;
  /** Block (line) size in bytes. */
  blockSize: number;
  /** Cycles for a cache hit. */
  hitLatency: number;
  /** Extra cycles added on a miss (per missing block). */
  missPenalty: number;
}

/**
 * How memory is filled before the run:
 *  - 'course': the updated clarifications: bytes 0..79 hold the 10 doubles
 *              4, 2, 3, 6, 5, 10, 7, 8, 9, 9 (8 bytes each); the rest is 0
 *  - 'double': every 8-byte aligned slot holds a random double 1..10 (for L.D)
 *  - 'word':   every 4-byte aligned slot holds a random integer 1..10 (for LW)
 *  - 'zero':   all bytes are 0
 */
export type RandomMemoryMode = 'course' | 'double' | 'word' | 'zero';

export interface SimConfig {
  latencies: Record<LatencyKey, number>;
  stations: Record<StationGroup, number>;
  queueSize: number;
  cache: CacheConfig;
  memorySize: number;
  randomMemory: RandomMemoryMode;
  /** Seed of the random generator, so a run can be repeated exactly. */
  memorySeed: number;
  /** Initial value of the 2-bit prediction counter: 0=SNT 1=WNT 2=WT 3=ST (required: 3 = 11). */
  predictorInitial: number;
  maxCycles: number;
  initialRegisters: { R: Record<number, number>; F: Record<number, number> };
  /** Explicit memory values; they override the random fill. */
  initialMemory: MemInit[];
}

/**
 * A register or result value. Integer (R) registers hold exact 64-bit
 * two's-complement integers as BigInt (MIPS64: 64-bit GPRs); FP (F)
 * registers hold JavaScript numbers (IEEE-754 doubles).
 */
export type Val = number | bigint;

export interface RegisterEntry {
  value: Val;
  /** Tag of the reservation station that will produce this register (Tomasulo Qi). */
  qi: string | null;
}

export interface RegisterFile {
  R: RegisterEntry[];
  F: RegisterEntry[];
}

export type PhaseKind =
  // Tomasulo phases
  | 'stall-issue'
  | 'issue'
  | 'wait-operands'
  | 'wait-branch'
  | 'mem-wait'
  | 'mem'
  | 'exec'
  | 'wait-cdb'
  | 'write'
  | 'commit'
  | 'flushed'
  // Pipeline phases
  | 'IF'
  | 'ID'
  | 'EX'
  | 'MEM'
  | 'WB'
  | 'stall';

export interface PhaseEntry {
  cycle: number;
  kind: PhaseKind;
  detail?: string;
}

export interface SourceDep {
  /** Register name, e.g. "F2". */
  reg: string;
  /** Producer tag at issue (null = value was available). */
  tag: string | null;
  /** Dynamic id of the producing instruction, if any. */
  producerId: number | null;
  role: 'j' | 'k';
}

export type InstState = 'waiting' | 'executing' | 'memory' | 'completed' | 'finished' | 'flushed';

/** One dynamic instance of a static instruction. */
export interface DynInst {
  id: number;
  pc: number;
  text: string;
  opcode: Opcode;
  cls: InstrClass;
  tag: string | null;
  fetchCycle: number | null;
  issueCycle: number | null;
  execStart: number | null;
  execEnd: number | null;
  memStart: number | null;
  memEnd: number | null;
  /** Cycle in which the result became ready (end of execution). */
  completedCycle: number | null;
  /** CDB broadcast (Tomasulo), store commit, or WB (pipeline). */
  writeCycle: number | null;
  /** Cycle the instruction left the machine. */
  finishedCycle: number | null;
  flushedCycle: number | null;
  flushedBy: number | null;
  state: InstState;
  result: Val | null;
  address: number | null;
  cacheHit: boolean | null;
  predictedTaken: boolean | null;
  actualTaken: boolean | null;
  mispredicted: boolean | null;
  sources: SourceDep[];
  dest: string | null;
  phases: PhaseEntry[];
  /** Cycles spent stalled before issue (Tomasulo) or in the pipeline (pipeline). */
  stallCycles: number;
  waitReason: string | null;
}

export type EventType =
  | 'info'
  | 'fetch'
  | 'issue'
  | 'stall'
  | 'exec-start'
  | 'exec-end'
  | 'address'
  | 'mem-start'
  | 'cache-hit'
  | 'cache-miss'
  | 'evict'
  | 'forward'
  | 'mem-stall'
  | 'cdb'
  | 'cdb-conflict'
  | 'commit'
  | 'branch'
  | 'mispredict'
  | 'flush'
  | 'writeback'
  | 'error'
  | 'done';

export interface SimEvent {
  cycle: number;
  type: EventType;
  message: string;
  instId?: number;
}

export interface CacheLine {
  index: number;
  valid: boolean;
  /** Block number = floor(address / blockSize); the tag of a fully associative cache. */
  block: number;
  lastUsed: number;
  loadedCycle: number;
  /** Cycle in which the block fill completes (the line is "filling" until then). */
  readyCycle: number;
  hits: number;
  lastAccess: 'hit' | 'miss' | null;
  lastAccessCycle: number;
}

export interface CacheState {
  numLines: number;
  blockSize: number;
  lines: CacheLine[];
  accesses: number;
  hits: number;
  misses: number;
  evictions: number;
}

/** The single 2-bit prediction counter (no PHT needed, per the clarifications). */
export interface PredictorState {
  initial: number;
  counter: number;
  predictions: number;
  mispredictions: number;
  lastOutcome: boolean | null;
  lastTransition: { from: number; to: number; cycle: number } | null;
}

export type StationStatus = 'free' | 'waiting' | 'ready' | 'executing' | 'memory' | 'completed';

export interface StationEntry {
  tag: string;
  group: StationGroup;
  busy: boolean;
  instId: number | null;
  op: Opcode | null;
  text: string | null;
  vj: Val | null;
  vk: Val | null;
  qj: string | null;
  qk: string | null;
  /** Effective address (loads/stores), immediate is in Vk for ADDI/SUBI, target for branches. */
  a: number | null;
  /** Cycle in which Vj / Vk became available. */
  rj: number;
  rk: number;
  freedCycle: number;
  status: StationStatus;
  note: string | null;
  remaining: number | null;
}

export interface QueueEntry {
  fetchId: number;
  pc: number;
  text: string;
  fetchedCycle: number;
  predictedTaken: boolean | null;
  /** One entry per cycle the instruction could not issue, with the reason. */
  stalls: { cycle: number; reason: string }[];
}

export interface CdbRecord {
  cycle: number;
  published: { tag: string; instId: number; value: Val; text: string }[];
  waiting: { tag: string; instId: number; text: string }[];
}

/** One of the two Tomasulo memory ports while it is busy. */
export interface MemPort {
  instId: number;
  text: string;
  address: number;
  blocks: number[];
  start: number;
  end: number;
  hit: boolean;
}

export type PipeStage = 'IF' | 'ID' | 'EX' | 'MEM' | 'WB';
export interface StageSlot {
  instId: number;
  text: string;
  /** Functional unit for EX (INT, FP-ADD, FP-MUL, FP-DIV). */
  unit: string | null;
  /** Cycles left in this stage after the current one. */
  remaining: number;
  stalled: boolean;
  note: string | null;
}

interface BaseSnapshot {
  cycle: number;
  regs: RegisterFile;
  memory: Uint8Array;
  cache: CacheState;
  predictor: PredictorState;
  fetchPC: number;
  done: boolean;
  error: string | null;
}

export interface TomasuloSnapshot extends BaseSnapshot {
  mode: 'tomasulo';
  stations: Record<StationGroup, StationEntry[]>;
  queue: QueueEntry[];
  cdb: CdbRecord | null;
  memPorts: MemPort[];
}

export interface PipelineSnapshot extends BaseSnapshot {
  mode: 'pipeline';
  /** Several instructions can be in EX (pipelined units) and in MEM at once. */
  stages: Record<PipeStage, StageSlot[]>;
}

export type Snapshot = TomasuloSnapshot | PipelineSnapshot;

export interface SimStats {
  mode: SimMode;
  cycles: number;
  completed: number;
  issued: number;
  flushed: number;
  cpi: number;
  ipc: number;
  stallCycles: number;
  stallBreakdown: Record<string, number>;
  cacheAccesses: number;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRate: number;
  branches: number;
  mispredictions: number;
  predictionAccuracy: number;
  /** Operands taken from a forwarding path (pipeline only). */
  forwards: number;
  cdbConflicts: number;
  utilization: { name: string; value: number }[];
}

/** Common interface implemented by both simulation engines. */
export interface Simulator {
  readonly mode: SimMode;
  readonly program: Program;
  readonly config: SimConfig;
  readonly insts: DynInst[];
  readonly events: SimEvent[];
  readonly cycle: number;
  readonly done: boolean;
  readonly error: string | null;
  readonly haltReason: string | null;
  step(): void;
  snapshot(): Snapshot;
  stats(): SimStats;
}

export class SimulationError extends Error {}
