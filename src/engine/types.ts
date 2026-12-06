/**
 * Core type definitions shared by the parser, the Tomasulo engine and the
 * regular in-order pipeline engine. Nothing in src/engine depends on React.
 */

export type Opcode =
  | 'ADD.D' | 'SUB.D' | 'MUL.D' | 'DIV.D'
  | 'ADD.S' | 'SUB.S' | 'MUL.S' | 'DIV.S'
  | 'ADDI' | 'SUBI'
  | 'LW' | 'LD' | 'L.S' | 'L.D'
  | 'SW' | 'SD' | 'S.S' | 'S.D'
  | 'BNE' | 'BEQ';

/** Functional class of an instruction (decides the reservation-station group). */
export type InstrClass = 'fpAdd' | 'fpMul' | 'int' | 'load' | 'store' | 'branch';

/** User-configurable latency categories. */
export type LatencyKey = 'fpAdd' | 'fpSub' | 'fpMul' | 'fpDiv' | 'intAlu' | 'load' | 'store' | 'branch';

/** Reservation station / buffer groups. Branches use the integer stations. */
export type StationGroup = 'fpAdd' | 'fpMul' | 'int' | 'load' | 'store';

/** Memory access kinds (width + interpretation). */
export type MemKind = 'word' | 'dword' | 'single' | 'double';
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
  /** Canonical assembly text, e.g. "L.D F0, 0(R1)". */
  text: string;
  opcode: Opcode;
  cls: InstrClass;
  latencyKey: LatencyKey;
  /** Destination register (ALU ops and loads). */
  dest?: RegRef;
  /** ALU source 1 / memory base register / branch first operand. */
  src1?: RegRef;
  /** ALU source 2 / store data register / branch second operand. */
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
  /** Extra cycles added for every missing block. */
  missPenalty: number;
}

export type CdbPolicy = 'oldest' | 'first-completed';

export interface SimConfig {
  latencies: Record<LatencyKey, number>;
  stations: Record<StationGroup, number>;
  queueSize: number;
  /** Number of results that may be broadcast per cycle (1 = single CDB). */
  cdbCount: number;
  cdbPolicy: CdbPolicy;
  cache: CacheConfig;
  memorySize: number;
  /** Initial 2-bit counter value for every branch: 0=SNT 1=WNT 2=WT 3=ST. */
  predictorInitial: number;
  pipelineForwarding: boolean;
  maxCycles: number;
  initialRegisters: { R: Record<number, number>; F: Record<number, number> };
  initialMemory: MemInit[];
}

export interface RegisterEntry {
  value: number;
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
  | 'addr'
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
  /** Role of the operand. */
  role: 'j' | 'k';
}

export type InstState =
  | 'waiting'
  | 'executing'
  | 'memory'
  | 'completed'
  | 'finished'
  | 'flushed';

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
  addrStart: number | null;
  addrEnd: number | null;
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
  result: number | null;
  address: number | null;
  forwardedFrom: number | null;
  cacheHit: boolean | null;
  predictedTaken: boolean | null;
  actualTaken: boolean | null;
  mispredicted: boolean | null;
  sources: SourceDep[];
  dest: string | null;
  phases: PhaseEntry[];
  /** Cycles spent stalled before issue (Tomasulo) or in IF/ID (pipeline). */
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
  /** Block number = floor(address / blockSize). */
  block: number;
  lastUsed: number;
  loadedCycle: number;
  /** Cycle in which the block fill completes. */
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

export interface PredictorEntry {
  pc: number;
  counter: number;
  predictions: number;
  mispredictions: number;
  lastOutcome: boolean | null;
  lastTransition: { from: number; to: number; cycle: number } | null;
}

export interface PredictorState {
  initial: number;
  entries: Record<number, PredictorEntry>;
}

export type StationStatus = 'free' | 'waiting' | 'ready' | 'executing' | 'memory' | 'completed';

export interface StationEntry {
  tag: string;
  group: StationGroup;
  busy: boolean;
  instId: number | null;
  op: Opcode | null;
  text: string | null;
  vj: number | null;
  vk: number | null;
  qj: string | null;
  qk: string | null;
  /** Immediate / offset, then effective address (memory) or branch target. */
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
  stallCycles: number;
}

export interface CdbRecord {
  cycle: number;
  policy: CdbPolicy;
  published: { tag: string; instId: number; value: number; text: string }[];
  waiting: { tag: string; instId: number; text: string }[];
}

export type PipeStage = 'IF' | 'ID' | 'EX' | 'MEM' | 'WB';
export interface StageSlot {
  instId: number;
  text: string;
  enteredCycle: number;
  doneCycle: number;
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
}

export interface PipelineSnapshot extends BaseSnapshot {
  mode: 'pipeline';
  stages: Record<PipeStage, StageSlot | null>;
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
