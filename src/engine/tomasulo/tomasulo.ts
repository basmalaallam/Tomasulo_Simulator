import { accessCache, blocksOf, createCache } from '../cache/cache';
import { bits, createPredictor, predict, updatePredictor } from '../branchPredictor/predictor';
import { cloneRegs, createRegisterFile, fmtNum, hex, newDynInst, setPhase } from '../common';
import { GROUP_LABEL, GROUP_OF_CLASS, GROUP_TAG_PREFIX, MEM_WIDTH, branchTaken, computeAlu, effectiveAddress, regName } from '../isa';
import { checkRange, createMemory, loadValue, rangesOverlap, writeValue } from '../memory/memory';
import {
  SimulationError,
  type CacheState,
  type CdbRecord,
  type DynInst,
  type EventType,
  type Instruction,
  type MemPort,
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
  type Val,
} from '../types';

/**
 * Tomasulo simulator.
 *
 * Every clock cycle c runs these four steps, in this order:
 *
 *  1. WRITE RESULT
 *     a. A store whose cache access ended in an earlier cycle writes memory
 *        and frees its store buffer (stores do not use the CDB).
 *     b. ONE result is put on the single CDB: the oldest instruction (program
 *        order) among those that finished executing in an earlier cycle. All
 *        stations waiting for that tag take the value, the register file is
 *        updated only if its Qi still equals the tag, and the station is
 *        freed. The others keep their result and try again next cycle.
 *
 *  2. EXECUTE (oldest instruction first)
 *     - An instruction starts when its operands arrived in an EARLIER cycle
 *       (a value broadcast in cycle w can be used from cycle w+1) and no older
 *       branch is still unresolved (no speculation).
 *     - ALU / branch instructions run for their configured latency.
 *     - Loads/stores run for the cache time (hit latency, + miss penalty on a
 *       miss). At most TWO memory accesses run at the same time, and they
 *       must use DIFFERENT cache blocks.
 *     - A branch resolves in its last execute cycle. On a misprediction all
 *       younger instructions are flushed and fetch is redirected.
 *
 *  3. ISSUE (in order, at most one per cycle, from the head of the queue)
 *     - Needs a free station of the right type (a station freed in cycle c
 *       can be reused from cycle c+1).
 *     - Loads/stores (Lecture 13): the effective address is computed now, in
 *       program order, so the base register must be ready. Then the address
 *       is compared with the A field of the active buffers:
 *         load  vs older stores           -> RAW through memory
 *         store vs older loads and stores -> WAR / WAW through memory
 *       On a clash the instruction is NOT issued and waits (and because issue
 *       is in order, everything behind it waits too).
 *
 *  4. FETCH: the instruction queue is filled following the branch predictor.
 */

interface Checkpoint {
  branchId: number;
  regs: RegisterFile;
}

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
  /** Issued instructions that have not finished yet, in program order. */
  private live: DynInst[] = [];
  /** Register status saved when each unresolved branch issued. */
  private checkpoints: Checkpoint[] = [];
  private cdb: CdbRecord | null = null;

  // statistics
  private stallCount: Record<string, number> = {
    'Issue: no free station': 0,
    'Issue: base register not ready': 0,
    'Issue: address clash': 0,
    'Waiting for operands (RAW)': 0,
    'Waiting for branch': 0,
    'Waiting for memory port / block': 0,
    'Waiting for CDB': 0,
  };
  private busyAccum: Record<StationGroup, number> = { fpAdd: 0, fpMul: 0, int: 0, load: 0, store: 0 };

  constructor(
    readonly program: Program,
    readonly config: SimConfig,
  ) {
    this.regs = createRegisterFile(config);
    this.memory = createMemory(config.memorySize, config.initialMemory, config.randomMemory, config.memorySeed);
    this.cache = createCache(config.cache);
    this.predictor = createPredictor(config.predictorInitial);
    this.stations = {} as Record<StationGroup, StationEntry[]>;
    for (const g of ['fpAdd', 'fpMul', 'int', 'load', 'store'] as StationGroup[]) {
      this.stations[g] = Array.from({ length: config.stations[g] }, (_, i) => this.emptyEntry(`${GROUP_TAG_PREFIX[g]}${i + 1}`, g));
    }
    this.fetch(0);
    this.log(0, 'info', `Simulation initialised: ${program.instructions.length} instructions, empty cache with ${this.cache.numLines} lines of ${config.cache.blockSize} bytes, predictor = ${bits(config.predictorInitial)}.`);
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

  private instrOf(inst: { pc: number }): Instruction {
    return this.program.instructions[inst.pc];
  }

  private entryOf(inst: DynInst): StationEntry {
    for (const g of Object.values(this.stations)) for (const e of g) if (e.busy && e.instId === inst.id) return e;
    throw new Error(`No station for instruction #${inst.id}`);
  }

  private freeEntry(e: StationEntry, cycle: number) {
    Object.assign(e, this.emptyEntry(e.tag, e.group));
    e.freedCycle = cycle;
  }

  private label(i: DynInst) {
    return `#${i.id} ${i.text}`;
  }

  private width(inst: { pc: number }): number {
    return MEM_WIDTH[this.instrOf(inst).memKind!];
  }

  /** Reads a register for issue: its value, or the tag (Qi) of the station that will produce it. */
  private readOperand(ref: RegRef | undefined): { v: Val | null; q: string | null } {
    if (!ref) return { v: null, q: null };
    if (ref.kind === 'R' && ref.index === 0) return { v: 0n, q: null };
    const r = this.regs[ref.kind][ref.index];
    return r.qi ? { v: null, q: r.qi } : { v: r.value, q: null };
  }

  private producerOfTag(tag: string): number | null {
    for (const g of Object.values(this.stations)) for (const e of g) if (e.busy && e.tag === tag) return e.instId;
    return null;
  }

  /** An operand is usable in cycle c when it has no tag and arrived before c. */
  private static ready(q: string | null, arrived: number, c: number) {
    return q === null && arrived < c;
  }

  private wait(inst: DynInst, c: number, kind: PhaseKind, reason: string, statKey: string) {
    setPhase(inst, c, kind, reason);
    this.stallCount[statKey]++;
    if (inst.waitReason !== reason) {
      inst.waitReason = reason;
      this.log(c, kind === 'mem-wait' ? 'mem-stall' : 'stall', `${this.label(inst)} waits: ${reason}.`, inst.id);
    }
  }

  /** Memory accesses that occupy a port in cycle c. */
  private activeAccesses(c: number): DynInst[] {
    return this.live.filter((i) => i.memStart !== null && i.memStart <= c && i.memEnd! >= c);
  }

  // ------------------------------------------------------------------- cycle

  step(): void {
    if (this.done) return;
    const c = ++this.cycle;
    this.cdb = null;
    try {
      this.writeResult(c);
      const mispredicted = this.execute(c);
      if (mispredicted) this.log(c, 'info', 'No issue this cycle: fetch is being redirected after the misprediction.');
      else this.issue(c);
      this.fetch(c);
      this.finishCycle(c);
    } catch (e) {
      if (!(e instanceof SimulationError)) throw e;
      this.error = e.message;
      this.haltReason = 'error';
      this.done = true;
      this.log(c, 'error', `Runtime error: ${e.message}`);
    }
  }

  // ------------------------------------------------------- 1. write result

  private writeResult(c: number) {
    // a. Stores write memory one cycle after their cache access ends.
    for (const inst of [...this.live]) {
      if (inst.cls !== 'store' || inst.state !== 'completed' || inst.memEnd! >= c) continue;
      const e = this.entryOf(inst);
      writeValue(this.memory, inst.address!, this.instrOf(inst).memKind!, e.vk!);
      inst.writeCycle = c;
      inst.finishedCycle = c;
      inst.state = 'finished';
      inst.waitReason = null;
      setPhase(inst, c, 'commit', `wrote ${fmtNum(e.vk)} to ${hex(inst.address)}`);
      this.log(c, 'commit', `${this.label(inst)} writes ${fmtNum(e.vk)} to memory at ${hex(inst.address)} and frees ${e.tag}.`, inst.id);
      this.freeEntry(e, c);
      this.live = this.live.filter((i) => i !== inst);
    }

    // b. One CDB: the oldest finished instruction publishes, the rest wait.
    const ready = this.live.filter((i) => i.cls !== 'store' && i.cls !== 'branch' && i.state === 'completed' && i.completedCycle! < c);
    if (ready.length === 0) return;
    const [winner, ...losers] = ready; // `live` is in program order, so ready[0] is the oldest
    this.cdb = {
      cycle: c,
      published: [{ tag: winner.tag!, instId: winner.id, value: winner.result!, text: winner.text }],
      waiting: losers.map((l) => ({ tag: l.tag!, instId: l.id, text: l.text })),
    };
    this.broadcast(winner, c);
    for (const l of losers) {
      const reason = `CDB is used by #${winner.id} (${winner.tag}), the oldest ready instruction`;
      setPhase(l, c, 'wait-cdb', reason);
      this.stallCount['Waiting for CDB']++;
      this.log(c, 'cdb-conflict', `${this.label(l)} has its result but loses the CDB to older #${winner.id}; it tries again next cycle.`, l.id);
    }
  }

  private broadcast(inst: DynInst, c: number) {
    const tag = inst.tag!;
    const value = inst.result!;
    const receivers: string[] = [];
    for (const g of Object.values(this.stations)) {
      for (const e of g) {
        if (!e.busy) continue;
        if (e.qj === tag) {
          e.vj = value;
          e.qj = null;
          e.rj = c;
          receivers.push(`${e.tag}.Vj`);
        }
        if (e.qk === tag) {
          e.vk = value;
          e.qk = null;
          e.rk = c;
          receivers.push(`${e.tag}.Vk`);
        }
      }
    }
    // Register file (and saved branch checkpoints): update only if Qi still points to this tag.
    const update = (rf: RegisterFile, record: boolean) => {
      for (const kind of ['R', 'F'] as const) {
        rf[kind].forEach((r, idx) => {
          if (r.qi !== tag) return;
          r.value = value;
          r.qi = null;
          if (record) receivers.push(`${kind}${idx}`);
        });
      }
    };
    update(this.regs, true);
    for (const cp of this.checkpoints) update(cp.regs, false);

    this.freeEntry(this.entryOf(inst), c);
    inst.writeCycle = c;
    inst.finishedCycle = c;
    inst.state = 'finished';
    inst.waitReason = null;
    setPhase(inst, c, 'write', `CDB: ${tag} = ${fmtNum(value)}`);
    this.live = this.live.filter((i) => i !== inst);
    this.log(c, 'cdb', `${this.label(inst)} puts ${tag} = ${fmtNum(value)} on the CDB${receivers.length ? ` → ${receivers.join(', ')}` : ''}.`, inst.id);
  }

  // ------------------------------------------------------------- 2. execute

  /** Returns true if a branch was mispredicted in this cycle. */
  private execute(c: number): boolean {
    const firstBranch = this.live.find((i) => i.cls === 'branch' && i.actualTaken === null);
    for (const inst of [...this.live]) {
      if (inst.state === 'completed') continue; // waiting for the CDB or to commit
      const e = this.entryOf(inst);

      if (inst.execStart === null && inst.memStart === null) {
        // Not started yet: check whether it may start in this cycle.
        if (firstBranch && inst.id > firstBranch.id) {
          this.wait(inst, c, 'wait-branch', `older branch #${firstBranch.id} is not resolved yet (no speculation)`, 'Waiting for branch');
          continue;
        }
        if (inst.cls === 'load' || inst.cls === 'store') {
          if (!this.startMemory(inst, e, c)) continue;
        } else {
          if (!TomasuloEngine.ready(e.qj, e.rj, c) || !TomasuloEngine.ready(e.qk, e.rk, c)) {
            const tags = [e.qj, e.qk].filter(Boolean);
            this.wait(inst, c, 'wait-operands', tags.length ? `waiting for ${tags.join(' and ')}` : 'operand arrived on the CDB this cycle, starts next cycle', 'Waiting for operands (RAW)');
            continue;
          }
          const lat = this.config.latencies[this.instrOf(inst).latencyKey!];
          inst.execStart = c;
          inst.execEnd = c + lat - 1;
          inst.state = 'executing';
          inst.waitReason = null;
          this.log(c, 'exec-start', `${this.label(inst)} starts executing in ${e.tag} (${lat} cycle${lat > 1 ? 's' : ''}).`, inst.id);
        }
      }

      if (inst.cls === 'load' || inst.cls === 'store') {
        setPhase(inst, c, 'mem', inst.cacheHit ? 'cache hit' : 'cache miss');
        if (c === inst.memEnd) {
          inst.execEnd = c;
          inst.completedCycle = c;
          inst.state = 'completed';
          this.log(c, 'exec-end', inst.cls === 'load'
            ? `${this.label(inst)} read ${fmtNum(inst.result)} and waits for the CDB.`
            : `${this.label(inst)} finished its cache access; it writes memory next cycle.`, inst.id);
        }
        continue;
      }

      setPhase(inst, c, 'exec', `${inst.execEnd! - c} cycle(s) left`);
      if (c === inst.execEnd) {
        if (inst.cls === 'branch') {
          if (this.resolveBranch(inst, e, c)) return true;
        } else {
          inst.result = computeAlu(inst.opcode, e.vj!, e.vk!);
          inst.completedCycle = c;
          inst.state = 'completed';
          this.log(c, 'exec-end', `${this.label(inst)} finished: result ${fmtNum(inst.result)}, waiting for the CDB.`, inst.id);
        }
      }
    }
    return false;
  }

  /**
   * Starts the cache access of a load/store if allowed. Its address was
   * computed at issue and the clash checks were done then.
   * Conditions: (store) data ready, a free memory port (max 2), and no other
   * active access on the same cache block.
   */
  private startMemory(inst: DynInst, e: StationEntry, c: number): boolean {
    if (inst.cls === 'store' && !TomasuloEngine.ready(e.qk, e.rk, c)) {
      this.wait(inst, c, 'wait-operands', e.qk ? `waiting for store data from ${e.qk}` : 'store data arrived on the CDB this cycle', 'Waiting for operands (RAW)');
      return false;
    }
    const active = this.activeAccesses(c);
    if (active.length >= 2) {
      this.wait(inst, c, 'mem-wait', `both memory ports are busy (#${active[0].id}, #${active[1].id})`, 'Waiting for memory port / block');
      return false;
    }
    const width = this.width(inst);
    checkRange(this.memory, inst.address!, width);
    const myBlocks = blocksOf(inst.address!, width, this.config.cache.blockSize);
    const busyBlocks = new Set(active.flatMap((a) => blocksOf(a.address!, this.width(a), this.config.cache.blockSize)));
    const shared = myBlocks.find((b) => busyBlocks.has(b));
    if (shared !== undefined) {
      this.wait(inst, c, 'mem-wait', `cache block ${shared} is being accessed by #${active[0].id}; two accesses must use different blocks`, 'Waiting for memory port / block');
      return false;
    }
    const res = accessCache(this.cache, this.config.cache, inst.address!, width, c, busyBlocks);
    if (!res) {
      this.wait(inst, c, 'mem-wait', 'no cache line can be replaced while the other access uses it', 'Waiting for memory port / block');
      return false;
    }
    inst.memStart = c;
    inst.memEnd = res.endCycle;
    inst.execStart = c;
    inst.cacheHit = res.hit;
    inst.state = 'memory';
    inst.waitReason = null;
    if (inst.cls === 'load') inst.result = loadValue(this.memory, inst.address!, this.instrOf(inst).memKind!);
    const bs = this.config.cache.blockSize;
    for (const b of res.blocks) {
      const range = `${hex(b.block * bs)}-${hex(b.block * bs + bs - 1)}`;
      if (b.hit) this.log(c, 'cache-hit', `${this.label(inst)}: cache HIT, block ${b.block} [${range}] in line ${b.line}.`, inst.id);
      else {
        this.log(c, 'cache-miss', `${this.label(inst)}: cache MISS, block ${b.block} [${range}] loaded into line ${b.line}.`, inst.id);
        if (b.evictedBlock !== null) this.log(c, 'evict', `Line ${b.line} evicts block ${b.evictedBlock} (least recently used).`, inst.id);
      }
    }
    this.log(c, 'mem-start', `${this.label(inst)} accesses the cache at ${hex(inst.address)} (${res.hit ? 'hit' : 'miss'}): cycles ${c}-${res.endCycle} (${res.latency} cycle${res.latency > 1 ? 's' : ''}).`, inst.id);
    return true;
  }

  /** Returns true on a misprediction (younger instructions flushed). */
  private resolveBranch(inst: DynInst, e: StationEntry, c: number): boolean {
    const taken = branchTaken(inst.opcode, e.vj!, e.vk!);
    inst.actualTaken = taken;
    inst.mispredicted = taken !== inst.predictedTaken;
    const { from, to } = updatePredictor(this.predictor, taken, inst.mispredicted, c);
    inst.completedCycle = c;
    inst.finishedCycle = c;
    inst.state = 'finished';
    inst.result = taken ? 1 : 0;
    this.log(c, 'branch', `${this.label(inst)} resolved: ${taken ? 'TAKEN' : 'NOT TAKEN'} (predicted ${inst.predictedTaken ? 'taken' : 'not taken'}). Prediction bits ${bits(from)} → ${bits(to)}.`, inst.id);
    this.freeEntry(e, c);
    this.live = this.live.filter((i) => i !== inst);
    const cpIdx = this.checkpoints.findIndex((cp) => cp.branchId === inst.id);
    const checkpoint = this.checkpoints[cpIdx];
    this.checkpoints.splice(cpIdx, 1);
    if (!inst.mispredicted) return false;

    // Misprediction: flush every younger instruction. They never executed, so
    // registers, cache and memory were not changed by them.
    const victims = this.live.filter((i) => i.id > inst.id);
    for (const v of victims) {
      v.state = 'flushed';
      v.flushedCycle = c;
      v.flushedBy = inst.id;
      v.waitReason = null;
      setPhase(v, c, 'flushed', `flushed: wrong path of branch #${inst.id}`);
      this.freeEntry(this.entryOf(v), c);
      this.log(c, 'flush', `${this.label(v)} flushed (wrong path); ${v.tag} freed.`, v.id);
    }
    this.live = this.live.filter((i) => i.id < inst.id);
    // Restore the register status (Qi) saved when the branch issued. The
    // checkpoint received every CDB broadcast since then, so results of older
    // instructions are kept.
    this.regs = checkpoint.regs;
    this.checkpoints = this.checkpoints.filter((cp) => cp.branchId < inst.id);
    const queued = this.queue.length;
    this.queue = [];
    this.fetchPC = taken ? this.instrOf(inst).target! : inst.pc + 1;
    this.log(c, 'mispredict', `MISPREDICTION on ${this.label(inst)}: ${victims.length} issued and ${queued} queued instruction(s) flushed; fetch continues at ${this.fetchPC >= this.program.instructions.length ? 'the end of the program' : `instruction ${this.fetchPC + 1}`}.`, inst.id);
    return true;
  }

  // --------------------------------------------------------------- 3. issue

  private issue(c: number) {
    const head = this.queue[0];
    if (!head) return;
    const instr = this.instrOf(head);
    const group = GROUP_OF_CLASS[instr.cls];
    const stall = (reason: string, statKey: string) => {
      head.stalls.push({ cycle: c, reason });
      this.stallCount[statKey]++;
      this.log(c, 'stall', `${instr.text} cannot issue: ${reason}.`);
    };

    const entry = this.stations[group].find((e) => !e.busy && e.freedCycle < c);
    if (!entry) {
      const freedNow = this.stations[group].some((e) => !e.busy);
      stall(freedNow ? `the ${GROUP_LABEL[group]} station freed this cycle can be used next cycle` : `all ${GROUP_LABEL[group]} stations are busy (structural hazard)`, 'Issue: no free station');
      return;
    }

    // Loads/stores: compute the effective address in program order and check for clashes.
    let address: number | null = null;
    let baseValue: Val = 0n;
    if (instr.cls === 'load' || instr.cls === 'store') {
      const base = this.readOperand(instr.src1);
      if (base.q) {
        stall(`base register ${regName(instr.src1)} is not ready (waiting for ${base.q}), so the address cannot be computed`, 'Issue: base register not ready');
        return;
      }
      baseValue = base.v!;
      address = effectiveAddress(baseValue, instr.imm!);
      const width = MEM_WIDTH[instr.memKind!];
      // Older accesses still in a load/store buffer. Like a station, a buffer
      // freed in cycle c only counts as free from cycle c+1.
      const clash = this.insts.find(
        (o) =>
          o.state !== 'flushed' &&
          (o.cls === 'store' || (o.cls === 'load' && instr.cls === 'store')) &&
          (o.writeCycle === null || o.writeCycle === c) &&
          rangesOverlap(o.address!, this.width(o), address!, width),
      );
      if (clash) {
        const kind = instr.cls === 'load' ? 'RAW' : clash.cls === 'load' ? 'WAR' : 'WAW';
        stall(`address ${address} clashes with ${clash.tag} (#${clash.id}, A = ${clash.address}) - ${kind} through memory, waiting for it to finish`, 'Issue: address clash');
        return;
      }
    }

    this.queue.shift();
    const id = this.insts.length + 1;
    const inst = newDynInst(id, instr);
    inst.fetchCycle = head.fetchedCycle;
    inst.issueCycle = c;
    inst.tag = entry.tag;
    inst.stallCycles = head.stalls.length;
    inst.predictedTaken = head.predictedTaken;
    inst.address = address;
    for (const s of head.stalls) inst.phases.push({ cycle: s.cycle, kind: 'stall-issue', detail: s.reason });

    Object.assign(entry, { busy: true, instId: id, op: instr.opcode, text: instr.text, rj: c, rk: c });
    const take = (ref: RegRef | undefined, role: 'j' | 'k') => {
      const o = this.readOperand(ref);
      if (role === 'j') Object.assign(entry, { vj: o.v, qj: o.q });
      else Object.assign(entry, { vk: o.v, qk: o.q });
      if (ref) inst.sources.push({ reg: regName(ref), tag: o.q, producerId: o.q ? this.producerOfTag(o.q) : null, role });
    };
    // Operands are read BEFORE the destination is renamed, so "ADDI R1, R1, #8" reads the old R1.
    switch (instr.cls) {
      case 'fpAdd':
      case 'fpMul':
      case 'branch':
        take(instr.src1, 'j');
        take(instr.src2, 'k');
        if (instr.cls === 'branch') entry.a = instr.target!;
        break;
      case 'int':
        take(instr.src1, 'j');
        entry.vk = BigInt(instr.imm!);
        break;
      case 'load':
        entry.vj = baseValue;
        entry.a = address;
        break;
      case 'store':
        entry.vj = baseValue;
        entry.a = address;
        take(instr.src2, 'k');
        break;
    }

    let renamed = '';
    if (instr.dest) {
      inst.dest = regName(instr.dest);
      if (instr.dest.kind === 'R' && instr.dest.index === 0) renamed = ' Destination is R0: result discarded.';
      else {
        this.regs[instr.dest.kind][instr.dest.index].qi = entry.tag;
        renamed = ` ${inst.dest}.Qi = ${entry.tag}.`;
      }
    }
    if (instr.cls === 'branch') this.checkpoints.push({ branchId: id, regs: cloneRegs(this.regs) });

    setPhase(inst, c, 'issue', `issued to ${entry.tag}`);
    this.insts.push(inst);
    this.live.push(inst);
    const waits = inst.sources.filter((s) => s.tag).map((s) => `${s.reg}←${s.tag}`);
    this.log(c, 'issue', `Issued ${this.label(inst)} to ${entry.tag}.${address !== null ? ` Effective address = ${address} (${hex(address)}).` : ''}${waits.length ? ` Waiting on ${waits.join(', ')}.` : ''}${renamed}${instr.cls === 'branch' ? ` Predicted ${head.predictedTaken ? 'TAKEN' : 'NOT TAKEN'}.` : ''}`, id);
  }

  // --------------------------------------------------------------- 4. fetch

  private fetch(c: number) {
    const n = this.program.instructions.length;
    while (this.queue.length < this.config.queueSize && this.fetchPC < n) {
      const instr = this.program.instructions[this.fetchPC];
      const entry: QueueEntry = { fetchId: ++this.fetchSeq, pc: instr.pc, text: instr.text, fetchedCycle: c, predictedTaken: null, stalls: [] };
      if (instr.cls === 'branch') {
        entry.predictedTaken = predict(this.predictor);
        this.fetchPC = entry.predictedTaken ? instr.target! : instr.pc + 1;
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
          Object.assign(e, { status: 'free', note: null, remaining: null });
          continue;
        }
        this.busyAccum[g]++;
        const inst = this.insts[e.instId! - 1];
        e.note = inst.waitReason;
        e.remaining = null;
        if (inst.state === 'completed') {
          e.status = 'completed';
          e.note = inst.cls === 'store' ? 'writes memory next cycle' : 'result ready, waiting for the CDB';
        } else if (inst.state === 'memory') {
          e.status = 'memory';
          e.remaining = inst.memEnd! - c;
        } else if (inst.state === 'executing') {
          e.status = 'executing';
          e.remaining = inst.execEnd! - c;
        } else {
          e.status = e.qj || e.qk ? 'waiting' : 'ready';
        }
      }
    }

    if (this.queue.length === 0 && this.fetchPC >= this.program.instructions.length && this.live.length === 0) {
      this.done = true;
      this.haltReason = 'completed';
      this.log(c, 'done', `Program completed in ${c} cycles.`);
    } else if (c >= this.config.maxCycles) {
      this.done = true;
      this.haltReason = 'cycle-limit';
      this.error = `Stopped after the safety limit of ${this.config.maxCycles} cycles. The program may contain an infinite loop, or the limit is too low.`;
      this.log(c, 'error', this.error);
    }
  }

  // ------------------------------------------------------------- outputs

  snapshot(): TomasuloSnapshot {
    const bs = this.config.cache.blockSize;
    const memPorts: MemPort[] = this.activeAccesses(this.cycle).map((i) => ({
      instId: i.id, text: i.text, address: i.address!, blocks: blocksOf(i.address!, this.width(i), bs), start: i.memStart!, end: i.memEnd!, hit: !!i.cacheHit,
    }));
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
      memPorts,
    });
  }

  stats(): SimStats {
    const completed = this.insts.filter((i) => i.state === 'finished').length;
    const branches = this.insts.filter((i) => i.cls === 'branch' && i.actualTaken !== null);
    const mispredictions = branches.filter((b) => b.mispredicted).length;
    const cycles = this.cycle;
    const issueStalls = this.stallCount['Issue: no free station'] + this.stallCount['Issue: base register not ready'] + this.stallCount['Issue: address clash'];
    return {
      mode: 'tomasulo',
      cycles,
      completed,
      issued: this.insts.length,
      flushed: this.insts.filter((i) => i.state === 'flushed').length,
      cpi: completed ? cycles / completed : 0,
      ipc: cycles ? completed / cycles : 0,
      stallCycles: issueStalls,
      stallBreakdown: { ...this.stallCount },
      cacheAccesses: this.cache.accesses,
      cacheHits: this.cache.hits,
      cacheMisses: this.cache.misses,
      cacheHitRate: this.cache.accesses ? this.cache.hits / this.cache.accesses : 0,
      branches: branches.length,
      mispredictions,
      predictionAccuracy: branches.length ? (branches.length - mispredictions) / branches.length : 0,
      forwards: 0,
      cdbConflicts: this.stallCount['Waiting for CDB'],
      utilization: (Object.keys(this.stations) as StationGroup[]).map((g) => ({
        name: GROUP_LABEL[g],
        value: cycles && this.stations[g].length ? this.busyAccum[g] / (cycles * this.stations[g].length) : 0,
      })),
    };
  }
}
