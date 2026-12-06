import { accessCache, createCache } from '../cache/cache';
import { createPredictor, predict, updatePredictor, PREDICTOR_STATE_SHORT } from '../branchPredictor/predictor';
import { cloneRegs, createRegisterFile, fmtNum, hex, newDynInst, setPhase } from '../common';
import {
  GROUP_LABEL,
  GROUP_OF_CLASS,
  GROUP_TAG_PREFIX,
  MEM_WIDTH,
  branchTaken,
  computeAlu,
  regName,
} from '../isa';
import { checkRange, createMemory, forwardValue, rangeContains, rangesOverlap, readValue, writeValue } from '../memory/memory';
import {
  SimulationError,
  type CacheState,
  type CdbRecord,
  type DynInst,
  type EventType,
  type Instruction,
  type PhaseKind,
  type PredictorState,
  type Program,
  type QueueEntry,
  type RegRef,
  type RegisterFile,
  type SimConfig,
  type SimEvent,
  type SimStats,
  type Simulator,
  type StationEntry,
  type StationGroup,
  type TomasuloSnapshot,
} from '../types';

/**
 * Cycle-accurate Tomasulo simulator.
 *
 * ORDER OF WORK INSIDE ONE CYCLE c (deterministic):
 *   1. Write Result
 *        a. Stores whose memory access finished in a cycle <= c-1 commit their
 *           data to memory and free their buffer.
 *        b. Results that finished executing in a cycle <= c-1 compete for the
 *           CDB. Up to `cdbCount` winners (default 1) are chosen by the CDB
 *           policy (default: oldest instruction first). Each winner updates all
 *           waiting stations (Qj/Qk), the register file (Qi), and the branch
 *           checkpoints, then frees its station. Losers retry next cycle.
 *   2. Execute (instructions visited oldest first)
 *        - An instruction may start executing in cycle c only if all its
 *          operands were available *before* c (issued earlier, or received
 *          from the CDB in a cycle < c) and no older branch is unresolved.
 *        - ALU / branch ops run for their configured latency.
 *        - Loads/stores: address stage (load/store latency) then memory stage
 *          (cache hitLatency [+ missPenalty per missing block]) after the
 *          address-clash checks pass. Loads may forward from an older store.
 *        - A branch resolves in its last execute cycle; on a misprediction all
 *          younger instructions are flushed and fetch is redirected.
 *   3. Issue: the head of the instruction queue issues if a station of the
 *      right group is free (a station freed in cycle c is reusable in c+1).
 *      Issue is skipped in a cycle in which a misprediction was detected.
 *   4. Fetch: the instruction queue is refilled along the predicted path.
 */

interface Checkpoint {
  branchId: number;
  regs: RegisterFile;
}

type Disamb =
  | { kind: 'cache' }
  | { kind: 'forward'; store: DynInst }
  | { kind: 'wait'; reason: string };

export class TomasuloEngine implements Simulator {
  readonly mode = 'tomasulo' as const;
  readonly insts: DynInst[] = [];
  readonly events: SimEvent[] = [];
  cycle = 0;
  done = false;
  error: string | null = null;
  haltReason: string | null = null;

  private regs: RegisterFile;
  private memory: Uint8Array;
  private cache: CacheState;
  private predictor: PredictorState;
  private stations: Record<StationGroup, StationEntry[]>;
  private queue: QueueEntry[] = [];
  private fetchPC = 0;
  private fetchSeq = 0;
  private live: DynInst[] = [];
  private checkpoints: Checkpoint[] = [];
  private cdb: CdbRecord | null = null;

  // statistics
  private issueStallCycles = 0;
  private operandWaitCycles = 0;
  private branchWaitCycles = 0;
  private memStallCycles = 0;
  private cdbWaitCycles = 0;
  private cdbConflicts = 0;
  private forwards = 0;
  private busyAccum: Record<StationGroup, number> = { fpAdd: 0, fpMul: 0, int: 0, load: 0, store: 0 };

  constructor(
    readonly program: Program,
    readonly config: SimConfig,
  ) {
    this.regs = createRegisterFile(config);
    this.memory = createMemory(config.memorySize, config.initialMemory);
    this.cache = createCache(config.cache);
    this.predictor = createPredictor(config.predictorInitial);
    const groups: StationGroup[] = ['fpAdd', 'fpMul', 'int', 'load', 'store'];
    this.stations = {} as Record<StationGroup, StationEntry[]>;
    for (const g of groups) {
      this.stations[g] = Array.from({ length: config.stations[g] }, (_, i) => this.emptyEntry(`${GROUP_TAG_PREFIX[g]}${i + 1}`, g));
    }
    this.fetch(0);
    this.log(0, 'info', `Simulation initialised: ${program.instructions.length} static instructions, data cache with ${this.cache.numLines} lines of ${config.cache.blockSize} bytes (empty).`);
  }

  // ------------------------------------------------------------------ helpers

  private emptyEntry(tag: string, group: StationGroup): StationEntry {
    return {
      tag, group, busy: false, instId: null, op: null, text: null,
      vj: null, vk: null, qj: null, qk: null, a: null, rj: 0, rk: 0,
      freedCycle: -1, status: 'free', note: null, remaining: null,
    };
  }

  private log(cycle: number, type: EventType, message: string, instId?: number) {
    this.events.push({ cycle, type, message, instId });
  }

  private inst(id: number): DynInst {
    return this.insts[id - 1];
  }

  private static instr(p: Program, pc: number): Instruction {
    return p.instructions[pc];
  }

  private entryOf(inst: DynInst): StationEntry {
    for (const g of Object.values(this.stations)) {
      for (const e of g) if (e.busy && e.instId === inst.id) return e;
    }
    throw new Error(`No station for instruction #${inst.id}`);
  }

  private freeEntry(e: StationEntry, cycle: number) {
    const tag = e.tag;
    Object.assign(e, this.emptyEntry(tag, e.group));
    e.freedCycle = cycle;
  }

  private removeLive(inst: DynInst) {
    this.live = this.live.filter((i) => i !== inst);
  }

  private label(i: DynInst) {
    return `#${i.id} ${i.text}`;
  }

  private latencyOf(inst: DynInst): number {
    const instr = TomasuloEngine.instr(this.program, inst.pc);
    return this.config.latencies[instr.latencyKey];
  }

  private readOperand(ref: RegRef | undefined): { v: number | null; q: string | null } {
    if (!ref) return { v: null, q: null };
    if (ref.kind === 'R' && ref.index === 0) return { v: 0, q: null };
    const r = this.regs[ref.kind][ref.index];
    return r.qi ? { v: null, q: r.qi } : { v: r.value, q: null };
  }

  private producerOfTag(tag: string): number | null {
    for (const g of Object.values(this.stations)) for (const e of g) if (e.busy && e.tag === tag) return e.instId;
    return null;
  }

  private static opReady(q: string | null, r: number, c: number) {
    return q === null && r < c;
  }

  private addrKnown(i: DynInst, c: number) {
    return i.addrEnd !== null && i.addrEnd < c;
  }

  private wait(inst: DynInst, c: number, kind: PhaseKind, reason: string) {
    setPhase(inst, c, kind, reason);
    if (inst.waitReason !== reason) {
      inst.waitReason = reason;
      const type: EventType = kind === 'mem-wait' ? 'mem-stall' : 'stall';
      this.log(c, type, `${this.label(inst)} waits: ${reason}.`, inst.id);
    }
    if (kind === 'wait-operands') this.operandWaitCycles++;
    else if (kind === 'wait-branch') this.branchWaitCycles++;
    else if (kind === 'mem-wait') this.memStallCycles++;
  }

  // ------------------------------------------------------------------- cycle

  step(): void {
    if (this.done) return;
    const c = ++this.cycle;
    this.cdb = null;
    try {
      this.writeResult(c);
      const redirected = this.execute(c);
      if (redirected) {
        this.log(c, 'info', 'Issue suppressed this cycle: fetch is being redirected after the misprediction.');
      } else {
        this.issue(c);
      }
      this.fetch(c);
      this.finishCycle(c);
    } catch (e) {
      if (e instanceof SimulationError) {
        this.error = e.message;
        this.haltReason = 'error';
        this.done = true;
        this.log(c, 'error', `Runtime error: ${e.message}`);
      } else {
        throw e;
      }
    }
  }

  // ------------------------------------------------------- 1. write result

  private writeResult(c: number) {
    // a. store commits (stores do not use the CDB)
    for (const inst of [...this.live]) {
      if (inst.cls !== 'store' || inst.state !== 'completed' || inst.memEnd === null || inst.memEnd > c - 1) continue;
      const e = this.entryOf(inst);
      const instr = TomasuloEngine.instr(this.program, inst.pc);
      writeValue(this.memory, inst.address!, instr.memKind!, e.vk!);
      inst.writeCycle = c;
      inst.finishedCycle = c;
      inst.state = 'finished';
      inst.waitReason = null;
      setPhase(inst, c, 'commit', `Wrote ${fmtNum(e.vk)} to ${hex(inst.address)}`);
      this.log(c, 'commit', `${this.label(inst)} writes ${fmtNum(e.vk)} to memory [${hex(inst.address)}..${hex(inst.address! + MEM_WIDTH[instr.memKind!] - 1)}] and frees ${e.tag}.`, inst.id);
      this.freeEntry(e, c);
      this.removeLive(inst);
    }

    // b. CDB arbitration
    const candidates = this.live.filter(
      (i) => i.cls !== 'store' && i.cls !== 'branch' && i.state === 'completed' && i.completedCycle !== null && i.completedCycle <= c - 1,
    );
    if (candidates.length === 0) return;
    candidates.sort((a, b) =>
      this.config.cdbPolicy === 'first-completed' ? a.completedCycle! - b.completedCycle! || a.id - b.id : a.id - b.id,
    );
    const winners = candidates.slice(0, this.config.cdbCount);
    const losers = candidates.slice(this.config.cdbCount);
    this.cdb = {
      cycle: c,
      policy: this.config.cdbPolicy,
      published: winners.map((w) => ({ tag: w.tag!, instId: w.id, value: w.result!, text: w.text })),
      waiting: losers.map((l) => ({ tag: l.tag!, instId: l.id, text: l.text })),
    };
    for (const w of winners) this.broadcast(w, c);
    for (const l of losers) {
      this.cdbConflicts++;
      this.cdbWaitCycles++;
      const reason = `CDB granted to ${winners.map((w) => `#${w.id} (${w.tag})`).join(', ')} (${this.config.cdbPolicy === 'oldest' ? 'oldest first' : 'first completed first'})`;
      setPhase(l, c, 'wait-cdb', reason);
      this.log(c, 'cdb-conflict', `${this.label(l)} is ready but loses CDB arbitration: ${reason}. Retries next cycle.`, l.id);
    }
  }

  private broadcast(inst: DynInst, c: number) {
    const tag = inst.tag!;
    const value = inst.result!;
    const consumers: string[] = [];
    for (const g of Object.values(this.stations)) {
      for (const e of g) {
        if (!e.busy) continue;
        if (e.qj === tag) {
          e.vj = value;
          e.qj = null;
          e.rj = c;
          consumers.push(`${e.tag}.Vj`);
        }
        if (e.qk === tag) {
          e.vk = value;
          e.qk = null;
          e.rk = c;
          consumers.push(`${e.tag}.Vk`);
        }
      }
    }
    const updateRegs = (rf: RegisterFile, record: boolean) => {
      for (const kind of ['R', 'F'] as const) {
        rf[kind].forEach((r, idx) => {
          if (r.qi === tag) {
            r.value = value;
            r.qi = null;
            if (record) consumers.push(`${kind}${idx}`);
          }
        });
      }
    };
    updateRegs(this.regs, true);
    for (const cp of this.checkpoints) updateRegs(cp.regs, false);

    const e = this.entryOf(inst);
    this.freeEntry(e, c);
    inst.writeCycle = c;
    inst.finishedCycle = c;
    inst.state = 'finished';
    inst.waitReason = null;
    setPhase(inst, c, 'write', `CDB: ${tag} = ${fmtNum(value)}`);
    this.removeLive(inst);
    this.log(
      c,
      'cdb',
      `${this.label(inst)} broadcasts ${tag} = ${fmtNum(value)} on the CDB${consumers.length ? ` → ${consumers.join(', ')}` : ' (no waiting consumers)'}.`,
      inst.id,
    );
  }

  // ------------------------------------------------------------- 2. execute

  /** Returns true when a branch misprediction redirected fetch in this cycle. */
  private execute(c: number): boolean {
    const unresolved = this.live.filter((i) => i.cls === 'branch' && i.actualTaken === null);
    const oldestBranch = unresolved.length ? unresolved[0].id : Infinity;

    for (const inst of [...this.live]) {
      if (inst.state === 'completed') continue; // waiting for CDB / commit (handled in write result)
      const e = this.entryOf(inst);
      const blocked = inst.id > oldestBranch;
      const branchReason = `older branch #${oldestBranch} is unresolved (no speculative execution)`;

      if (inst.cls === 'load' || inst.cls === 'store') {
        this.executeMemory(inst, e, c, blocked, branchReason);
        continue;
      }

      // ALU and branch instructions
      if (inst.execStart === null) {
        if (!TomasuloEngine.opReady(e.qj, e.rj, c) || !TomasuloEngine.opReady(e.qk, e.rk, c)) {
          const pending = [e.qj, e.qk].filter(Boolean);
          this.wait(inst, c, 'wait-operands', pending.length ? `waiting for operand${pending.length > 1 ? 's' : ''} from ${pending.join(' and ')}` : 'operand arrived on the CDB this cycle; execution starts next cycle');
          continue;
        }
        if (blocked) {
          this.wait(inst, c, 'wait-branch', branchReason);
          continue;
        }
        inst.execStart = c;
        inst.execEnd = c + this.latencyOf(inst) - 1;
        inst.state = 'executing';
        inst.waitReason = null;
        this.log(c, 'exec-start', `${this.label(inst)} starts executing in ${e.tag} (${this.latencyOf(inst)} cycle${this.latencyOf(inst) > 1 ? 's' : ''}, ends cycle ${inst.execEnd}).`, inst.id);
      }
      setPhase(inst, c, 'exec', `${inst.execEnd! - c} cycle(s) remaining`);
      if (c === inst.execEnd) {
        if (inst.cls === 'branch') {
          if (this.resolveBranch(inst, e, c)) return true;
        } else {
          inst.result = computeAlu(inst.opcode, e.vj!, e.vk!);
          inst.completedCycle = c;
          inst.state = 'completed';
          this.log(c, 'exec-end', `${this.label(inst)} completed execution (result ${fmtNum(inst.result)}) and is waiting for the Common Data Bus.`, inst.id);
        }
      }
    }
    return false;
  }

  private executeMemory(inst: DynInst, e: StationEntry, c: number, blocked: boolean, branchReason: string) {
    const instr = TomasuloEngine.instr(this.program, inst.pc);
    const kind = instr.memKind!;
    const width = MEM_WIDTH[kind];

    // Address stage
    if (inst.addrStart === null) {
      if (!TomasuloEngine.opReady(e.qj, e.rj, c)) {
        this.wait(inst, c, 'wait-operands', e.qj ? `waiting for base register value from ${e.qj}` : 'base register arrived on the CDB this cycle');
        return;
      }
      if (blocked) {
        this.wait(inst, c, 'wait-branch', branchReason);
        return;
      }
      const lat = this.latencyOf(inst);
      inst.addrStart = c;
      inst.execStart = c;
      inst.addrEnd = c + lat - 1;
      inst.state = 'executing';
      inst.waitReason = null;
    }
    if (c <= inst.addrEnd!) {
      setPhase(inst, c, 'addr', 'effective address calculation');
      if (c === inst.addrEnd) {
        const addr = e.vj! + e.a!;
        checkRange(this.memory, addr, width);
        inst.address = addr;
        this.log(c, 'address', `${this.label(inst)} effective address = ${fmtNum(e.vj)} + ${e.a} = ${addr} (${hex(addr)}).`, inst.id);
        e.a = addr;
      }
      return;
    }

    // Memory stage
    if (inst.memStart === null) {
      if (inst.cls === 'store' && !TomasuloEngine.opReady(e.qk, e.rk, c)) {
        this.wait(inst, c, 'wait-operands', e.qk ? `waiting for store data from ${e.qk}` : 'store data arrived on the CDB this cycle');
        return;
      }
      const d = inst.cls === 'load' ? this.loadDisambiguation(inst, c, width) : this.storeDisambiguation(inst, c, width);
      if (d.kind === 'wait') {
        this.wait(inst, c, 'mem-wait', d.reason);
        return;
      }
      inst.memStart = c;
      inst.state = 'memory';
      inst.waitReason = null;
      if (d.kind === 'forward') {
        const se = this.entryOf(d.store);
        const sInstr = TomasuloEngine.instr(this.program, d.store.pc);
        inst.result = forwardValue(sInstr.memKind!, d.store.address!, se.vk!, kind, inst.address!);
        inst.memEnd = c;
        inst.forwardedFrom = d.store.id;
        this.forwards++;
        this.log(c, 'forward', `${this.label(inst)} receives ${fmtNum(inst.result)} forwarded from older store #${d.store.id} (${d.store.text}) at ${hex(inst.address)}; no cache access needed.`, inst.id);
      } else {
        const res = accessCache(this.cache, this.config.cache, inst.address!, width, c);
        inst.memEnd = res.endCycle;
        inst.cacheHit = res.hit;
        if (inst.cls === 'load') inst.result = readValue(this.memory, inst.address!, kind);
        this.logCache(inst, res, c);
      }
    }
    setPhase(inst, c, 'mem', inst.forwardedFrom !== null ? `forwarded from #${inst.forwardedFrom}` : inst.cacheHit ? 'cache hit' : 'cache miss');
    if (c === inst.memEnd) {
      inst.execEnd = c;
      inst.completedCycle = c;
      inst.state = 'completed';
      if (inst.cls === 'load') {
        this.log(c, 'exec-end', `${this.label(inst)} finished its memory access (value ${fmtNum(inst.result)}) and is waiting for the CDB.`, inst.id);
      } else {
        this.log(c, 'exec-end', `${this.label(inst)} finished its cache access; it commits to memory next cycle.`, inst.id);
      }
    }
  }

  private logCache(inst: DynInst, res: ReturnType<typeof accessCache>, c: number) {
    const bs = this.config.cache.blockSize;
    for (const b of res.blocks) {
      const range = `${hex(b.block * bs)}-${hex(b.block * bs + bs - 1)}`;
      if (b.hit) {
        this.log(c, 'cache-hit', `${this.label(inst)}: cache HIT on block ${b.block} [${range}] (line ${b.line}).`, inst.id);
      } else {
        this.log(c, 'cache-miss', `${this.label(inst)}: cache MISS on block ${b.block} [${range}] → filled into line ${b.line} (+${this.config.cache.missPenalty} cycles).`, inst.id);
        if (b.evictedBlock !== null) {
          this.log(c, 'evict', `Cache line ${b.line} evicted block ${b.evictedBlock} (LRU) to make room for block ${b.block}.`, inst.id);
        }
      }
    }
    this.log(c, 'mem-start', `${this.label(inst)} accesses the data cache at ${hex(inst.address)}: ${res.hit ? 'hit' : 'miss'}, completes in cycle ${res.endCycle} (${res.latency} cycle${res.latency > 1 ? 's' : ''}).`, inst.id);
  }

  /**
   * Load ordering: a load may access memory only when every older store has a
   * known address. If older in-flight stores overlap the load's byte range:
   *   - the youngest overlapping store fully covers the load and its data is
   *     ready  → store-to-load forwarding;
   *   - otherwise the load waits until that store commits.
   */
  private loadDisambiguation(inst: DynInst, c: number, width: number): Disamb {
    const olderStores = this.live.filter((s) => s.cls === 'store' && s.id < inst.id);
    for (const s of olderStores) {
      if (!this.addrKnown(s, c)) return { kind: 'wait', reason: `older store #${s.id} (${s.text}) has not computed its address yet` };
    }
    const overlapping = olderStores.filter((s) => {
      const sw = MEM_WIDTH[TomasuloEngine.instr(this.program, s.pc).memKind!];
      return rangesOverlap(s.address!, sw, inst.address!, width);
    });
    if (overlapping.length === 0) return { kind: 'cache' };
    const y = overlapping[overlapping.length - 1];
    const yw = MEM_WIDTH[TomasuloEngine.instr(this.program, y.pc).memKind!];
    const ye = this.entryOf(y);
    const covers = rangeContains(y.address!, yw, inst.address!, width);
    if (covers && TomasuloEngine.opReady(ye.qk, ye.rk, c)) return { kind: 'forward', store: y };
    return {
      kind: 'wait',
      reason: `address clash with older store #${y.id} (${y.text}) at ${hex(y.address)}: ${covers ? 'waiting for its data' : 'partial overlap, waiting for it to commit'}`,
    };
  }

  /**
   * Store ordering: a store may write only when all older loads/stores have
   * known addresses, every older overlapping load has already read memory
   * (WAR through memory) and every older overlapping store has committed (WAW).
   */
  private storeDisambiguation(inst: DynInst, c: number, width: number): Disamb {
    const older = this.live.filter((x) => (x.cls === 'load' || x.cls === 'store') && x.id < inst.id);
    for (const x of older) {
      if (!this.addrKnown(x, c)) return { kind: 'wait', reason: `older ${x.cls} #${x.id} (${x.text}) has not computed its address yet` };
    }
    for (const x of older) {
      const xw = MEM_WIDTH[TomasuloEngine.instr(this.program, x.pc).memKind!];
      if (!rangesOverlap(x.address!, xw, inst.address!, width)) continue;
      if (x.cls === 'load' && !(x.memStart !== null && x.memStart < c)) {
        return { kind: 'wait', reason: `address clash (WAR) with older load #${x.id} at ${hex(x.address)}: the load must read memory first` };
      }
      if (x.cls === 'store') {
        return { kind: 'wait', reason: `address clash (WAW) with older store #${x.id} at ${hex(x.address)}: waiting for it to commit` };
      }
    }
    return { kind: 'cache' };
  }

  /** Returns true on a misprediction (younger instructions flushed). */
  private resolveBranch(inst: DynInst, e: StationEntry, c: number): boolean {
    const instr = TomasuloEngine.instr(this.program, inst.pc);
    const taken = branchTaken(inst.opcode, e.vj!, e.vk!);
    inst.actualTaken = taken;
    inst.mispredicted = taken !== inst.predictedTaken;
    const { from, to } = updatePredictor(this.predictor, inst.pc, taken, inst.mispredicted, c);
    inst.completedCycle = c;
    inst.finishedCycle = c;
    inst.state = 'finished';
    inst.result = taken ? 1 : 0;
    this.log(
      c,
      'branch',
      `${this.label(inst)} resolved: ${fmtNum(e.vj)} vs ${fmtNum(e.vk)} → ${taken ? 'TAKEN' : 'NOT TAKEN'} (predicted ${inst.predictedTaken ? 'taken' : 'not taken'}). Predictor ${PREDICTOR_STATE_SHORT[from]} → ${PREDICTOR_STATE_SHORT[to]}.`,
      inst.id,
    );
    this.freeEntry(e, c);
    this.removeLive(inst);
    const cpIdx = this.checkpoints.findIndex((cp) => cp.branchId === inst.id);
    if (!inst.mispredicted) {
      if (cpIdx >= 0) this.checkpoints.splice(cpIdx, 1);
      return false;
    }

    // ---- misprediction: flush everything younger than the branch
    const victims = this.live.filter((i) => i.id > inst.id);
    for (const v of victims) {
      v.state = 'flushed';
      v.flushedCycle = c;
      v.flushedBy = inst.id;
      v.waitReason = null;
      setPhase(v, c, 'flushed', `flushed by misprediction of #${inst.id}`);
      const ve = this.entryOf(v);
      this.freeEntry(ve, c);
    }
    this.live = this.live.filter((i) => i.id < inst.id);
    if (cpIdx >= 0) {
      this.regs = this.checkpoints[cpIdx].regs;
      this.checkpoints = this.checkpoints.slice(0, cpIdx);
    }
    const queued = this.queue.length;
    this.queue = [];
    this.fetchPC = taken ? instr.target! : inst.pc + 1;
    this.log(
      c,
      'mispredict',
      `MISPREDICTION on ${this.label(inst)}: flushed ${victims.length} issued instruction${victims.length === 1 ? '' : 's'}${victims.length ? ` (${victims.map((v) => '#' + v.id).join(', ')})` : ''} and ${queued} queued; register status restored from the branch checkpoint; fetch redirected to ${this.fetchPC >= this.program.instructions.length ? 'program end' : `instruction ${this.fetchPC}`}.`,
      inst.id,
    );
    for (const v of victims) this.log(c, 'flush', `${this.label(v)} flushed (wrong path of #${inst.id}); ${v.tag} freed.`, v.id);
    return true;
  }

  // --------------------------------------------------------------- 3. issue

  private issue(c: number) {
    if (this.queue.length === 0) return;
    const head = this.queue[0];
    const instr = TomasuloEngine.instr(this.program, head.pc);
    const group = GROUP_OF_CLASS[instr.cls];
    const entry = this.stations[group].find((e) => !e.busy && e.freedCycle < c);
    if (!entry) {
      head.stallCycles++;
      this.issueStallCycles++;
      const freedNow = this.stations[group].some((e) => !e.busy);
      this.log(
        c,
        'stall',
        `${instr.text} cannot issue: ${freedNow ? `the ${GROUP_LABEL[group]} station freed this cycle is usable next cycle` : `all ${this.stations[group].length} ${GROUP_LABEL[group]} stations are busy`} (structural hazard).`,
      );
      return;
    }
    this.queue.shift();
    const id = this.insts.length + 1;
    const inst = newDynInst(id, instr);
    inst.fetchCycle = head.fetchedCycle;
    inst.issueCycle = c;
    inst.tag = entry.tag;
    inst.stallCycles = head.stallCycles;
    inst.predictedTaken = head.predictedTaken;
    for (let k = head.stallCycles; k >= 1; k--) {
      inst.phases.push({ cycle: c - k, kind: 'stall-issue', detail: `no free ${GROUP_LABEL[group]} station` });
    }

    entry.busy = true;
    entry.instId = id;
    entry.op = instr.opcode;
    entry.text = instr.text;
    entry.rj = c;
    entry.rk = c;

    const take = (ref: RegRef | undefined, role: 'j' | 'k') => {
      const o = this.readOperand(ref);
      if (role === 'j') {
        entry.vj = o.v;
        entry.qj = o.q;
      } else {
        entry.vk = o.v;
        entry.qk = o.q;
      }
      if (ref) inst.sources.push({ reg: regName(ref), tag: o.q, producerId: o.q ? this.producerOfTag(o.q) : null, role });
    };

    switch (instr.cls) {
      case 'fpAdd':
      case 'fpMul':
        take(instr.src1, 'j');
        take(instr.src2, 'k');
        break;
      case 'int':
        take(instr.src1, 'j');
        entry.vk = instr.imm!;
        break;
      case 'load':
        take(instr.src1, 'j');
        entry.a = instr.imm!;
        break;
      case 'store':
        take(instr.src1, 'j');
        take(instr.src2, 'k');
        entry.a = instr.imm!;
        break;
      case 'branch':
        take(instr.src1, 'j');
        take(instr.src2, 'k');
        entry.a = instr.target!;
        break;
    }

    let renamed = '';
    if (instr.dest) {
      inst.dest = regName(instr.dest);
      if (!(instr.dest.kind === 'R' && instr.dest.index === 0)) {
        const reg = this.regs[instr.dest.kind][instr.dest.index];
        const prev = reg.qi;
        reg.qi = entry.tag;
        renamed = ` ${inst.dest} renamed to ${entry.tag}${prev ? ` (replaces pending ${prev}: WAW resolved by renaming)` : ''}.`;
      } else {
        renamed = ' Destination is R0: result will be discarded.';
      }
    }
    if (instr.cls === 'branch') {
      this.checkpoints.push({ branchId: id, regs: cloneRegs(this.regs) });
    }

    setPhase(inst, c, 'issue', `issued to ${entry.tag}`);
    this.insts.push(inst);
    this.live.push(inst);
    const waits = inst.sources.filter((s) => s.tag).map((s) => `${s.reg}←${s.tag}`);
    this.log(
      c,
      'issue',
      `Issued ${this.label(inst)} to ${entry.tag}.${waits.length ? ` Waiting on ${waits.join(', ')} (RAW).` : ' All operands available.'}${renamed}${instr.cls === 'branch' ? ` Predicted ${head.predictedTaken ? 'TAKEN' : 'NOT TAKEN'}.` : ''}`,
      id,
    );
  }

  // --------------------------------------------------------------- 4. fetch

  private fetch(c: number) {
    const n = this.program.instructions.length;
    while (this.queue.length < this.config.queueSize && this.fetchPC < n) {
      const instr = this.program.instructions[this.fetchPC];
      const entry: QueueEntry = {
        fetchId: ++this.fetchSeq,
        pc: instr.pc,
        text: instr.text,
        fetchedCycle: c,
        predictedTaken: null,
        stallCycles: 0,
      };
      if (instr.cls === 'branch') {
        const taken = predict(this.predictor, instr.pc);
        entry.predictedTaken = taken;
        this.fetchPC = taken ? instr.target! : instr.pc + 1;
      } else {
        this.fetchPC++;
      }
      this.queue.push(entry);
    }
  }

  // ----------------------------------------------------------- end of cycle

  private finishCycle(c: number) {
    for (const g of Object.keys(this.stations) as StationGroup[]) {
      for (const e of this.stations[g]) {
        if (!e.busy) {
          e.status = 'free';
          e.note = null;
          e.remaining = null;
          continue;
        }
        this.busyAccum[g]++;
        const inst = this.inst(e.instId!);
        e.note = inst.waitReason;
        switch (inst.state) {
          case 'completed':
            e.status = 'completed';
            e.remaining = null;
            e.note = inst.cls === 'store' ? 'commits to memory next cycle' : 'result ready, waiting for the CDB';
            break;
          case 'memory':
            e.status = 'memory';
            e.remaining = inst.memEnd! - c;
            break;
          case 'executing':
            e.status = 'executing';
            e.remaining = (inst.addrEnd !== null && inst.memStart === null && c <= inst.addrEnd ? inst.addrEnd : inst.execEnd ?? c) - c;
            if (inst.addrEnd !== null && c >= inst.addrEnd && inst.memStart === null) {
              e.status = e.qk && inst.cls === 'store' ? 'waiting' : 'ready';
              e.remaining = null;
            }
            break;
          default:
            e.status = e.qj || e.qk ? 'waiting' : 'ready';
            e.remaining = null;
        }
      }
    }

    const n = this.program.instructions.length;
    if (this.queue.length === 0 && this.fetchPC >= n && this.live.length === 0) {
      this.done = true;
      this.haltReason = 'completed';
      this.log(c, 'done', `Program completed in ${c} cycles.`);
    } else if (c >= this.config.maxCycles) {
      this.done = true;
      this.haltReason = 'cycle-limit';
      this.error = `Stopped after the safety limit of ${this.config.maxCycles} cycles. The program may contain an infinite loop (check the branch condition and loop counter), or the limit is too low for this program.`;
      this.log(c, 'error', this.error);
    }
  }

  // ------------------------------------------------------------- outputs

  snapshot(): TomasuloSnapshot {
    return structuredClone({
      mode: 'tomasulo' as const,
      cycle: this.cycle,
      regs: this.regs,
      memory: this.memory,
      cache: this.cache,
      predictor: this.predictor,
      fetchPC: this.fetchPC,
      done: this.done,
      error: this.error,
      stations: this.stations,
      queue: this.queue,
      cdb: this.cdb,
    });
  }

  stats(): SimStats {
    const completed = this.insts.filter((i) => i.state === 'finished').length;
    const flushed = this.insts.filter((i) => i.state === 'flushed').length;
    const branches = this.insts.filter((i) => i.cls === 'branch' && i.actualTaken !== null);
    const mispredictions = branches.filter((b) => b.mispredicted).length;
    const cycles = this.cycle;
    return {
      mode: 'tomasulo',
      cycles,
      completed,
      issued: this.insts.length,
      flushed,
      cpi: completed ? cycles / completed : 0,
      ipc: cycles ? completed / cycles : 0,
      stallCycles: this.issueStallCycles,
      stallBreakdown: {
        'Issue stalls (station full)': this.issueStallCycles,
        'Operand waiting (RAW)': this.operandWaitCycles,
        'Waiting for branch': this.branchWaitCycles,
        'Memory ordering / clash': this.memStallCycles,
        'CDB contention': this.cdbWaitCycles,
      },
      cacheAccesses: this.cache.accesses,
      cacheHits: this.cache.hits,
      cacheMisses: this.cache.misses,
      cacheHitRate: this.cache.accesses ? this.cache.hits / this.cache.accesses : 0,
      branches: branches.length,
      mispredictions,
      predictionAccuracy: branches.length ? (branches.length - mispredictions) / branches.length : 0,
      forwards: this.forwards,
      cdbConflicts: this.cdbConflicts,
      utilization: (Object.keys(this.stations) as StationGroup[]).map((g) => ({
        name: GROUP_LABEL[g],
        value: cycles && this.stations[g].length ? this.busyAccum[g] / (cycles * this.stations[g].length) : 0,
      })),
    };
  }
}
