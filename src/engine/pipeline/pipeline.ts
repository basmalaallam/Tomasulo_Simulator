import { accessCache, createCache } from '../cache/cache';
import { bits, createPredictor, predict, updatePredictor } from '../branchPredictor/predictor';
import { createRegisterFile, fmtNum, hex, newDynInst, setPhase } from '../common';
import { MEM_WIDTH, branchTaken, computeAlu, effectiveAddress, regName } from '../isa';
import { checkRange, createMemory, loadValue, writeValue } from '../memory/memory';
import {
  SimulationError,
  type CacheState,
  type DynInst,
  type EventType,
  type Instruction,
  type PipeStage,
  type PipelineSnapshot,
  type PredictorState,
  type Program,
  type RegRef,
  type RegisterFile,
  type SimConfig,
  type SimEvent,
  type SimStats,
  type Simulator,
  type StageSlot,
  type Val,
} from '../types';

/**
 * Regular (in-order) pipeline: IF -> ID -> EX -> MEM -> WB, like the MIPS FP
 * pipeline of Lectures 1-3 and Tutorial 2.
 *
 * Execution units (all FULLY PIPELINED: a new instruction can enter every cycle)
 *   INT     ADDI/SUBI, branches, load/store address      label EX
 *   FP-ADD  ADD.D / SUB.D                                labels A1..An
 *   FP-MUL  MUL.D                                        labels M1..Mn
 *   FP-DIV  DIV.D                                        labels D1..Dn
 * So two independent DIV.D can be in the divider at the same time, one cycle
 * apart.
 *
 * Rules
 *  - One instruction per cycle in IF and in ID. Instructions leave ID in
 *    program order (an instruction stalled in ID blocks everything behind it).
 *  - Forwarding is always on. A value can be used in EX in the cycle after it
 *    is produced: ALU/FP results after the last EX cycle, load data after the
 *    last MEM cycle. A store needs its data only when it enters MEM; the
 *    producer of that data is fixed in ID, so a younger instruction that
 *    writes the same register later cannot change what the store writes.
 *  - RAW: an instruction waits in ID until every source register is ready.
 *  - WAW: an instruction also waits in ID until any older instruction writing
 *    the same register has produced its result, so the older one always
 *    writes back first (results are written in order per register).
 *  - WAR cannot happen: operands are read when the instruction enters EX,
 *    before any younger instruction can write.
 *  - Structural hazards (detected by hardware): one load/store in MEM at a
 *    time (one data-cache port, used in program order) and one register
 *    write per cycle in WB. The younger instruction waits ("s"), the older
 *    one goes first.
 *  - Loads/stores use the cache in MEM: hit latency, + miss penalty on a miss.
 *  - Branches are predicted in IF (2-bit counter), resolved at the end of EX.
 *    Instructions behind an unresolved branch wait in ID, so a wrong-path
 *    instruction never reaches EX; on a misprediction IF and ID are flushed
 *    and the correct instruction is fetched in the next cycle.
 */

interface Slot {
  inst: DynInst;
  instr: Instruction;
  stage: PipeStage;
  /** Cycles left in the current stage, counting the current one. */
  left: number;
  unit: string;
  /** Number of EX cycles done so far (for the labels M1, M2, ...). */
  exCount: number;
  stalled: boolean;
  note: string | null;
  /**
   * Stores only: where the data comes from, fixed in ID (program order).
   * storeFrom = the older instruction that produces the data (null = it was
   * already in the register file, and storeData holds that value). The data
   * is not re-read from the register file later, because a younger
   * instruction may have overwritten the register by then (WAR).
   */
  storeFrom: DynInst | null;
  storeData: Val;
}

const UNIT_OF: Record<string, { unit: string; prefix: string }> = {
  fpAdd: { unit: 'FP-ADD', prefix: 'A' },
  'MUL.D': { unit: 'FP-MUL', prefix: 'M' },
  'DIV.D': { unit: 'FP-DIV', prefix: 'D' },
  int: { unit: 'INT', prefix: 'EX' },
};

export class PipelineEngine implements Simulator {
  readonly mode = 'pipeline' as const;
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
  /** Instructions in the pipeline, oldest first. */
  private flight: Slot[] = [];
  private fetchPC = 0;
  private forwards = 0;
  private stallCount: Record<string, number> = {
    'RAW stalls (ID)': 0,
    'WAW stalls (ID)': 0,
    'Waiting for branch (ID)': 0,
    'Store data not ready (EX)': 0,
    'Memory port busy (EX)': 0,
    'WB busy (MEM)': 0,
    'ID busy (IF)': 0,
  };
  private unitBusy: Record<string, number> = { INT: 0, 'FP-ADD': 0, 'FP-MUL': 0, 'FP-DIV': 0 };

  constructor(
    readonly program: Program,
    readonly config: SimConfig,
  ) {
    this.regs = createRegisterFile(config);
    this.memory = createMemory(config.memorySize, config.initialMemory, config.randomMemory, config.memorySeed);
    this.cache = createCache(config.cache);
    this.predictor = createPredictor(config.predictorInitial);
    this.log(0, 'info', `Regular pipeline initialised: ${program.instructions.length} instructions, forwarding on, all FP units pipelined, predictor = ${bits(config.predictorInitial)}.`);
  }

  private log(cycle: number, type: EventType, message: string, instId?: number) {
    this.events.push({ cycle, type, message, instId });
  }

  private label(i: DynInst) {
    return `#${i.id} ${i.text}`;
  }

  private stall(s: Slot, c: number, reason: string, statKey: string) {
    s.stalled = true;
    s.note = reason;
    s.inst.stallCycles++;
    this.stallCount[statKey]++;
    setPhase(s.inst, c, 'stall', `${s.stage}: ${reason}`);
    if (s.inst.waitReason !== reason) {
      s.inst.waitReason = reason;
      this.log(c, 'stall', `${this.label(s.inst)} stalls in ${s.stage}: ${reason}.`, s.inst.id);
    }
  }

  private unitOf(instr: Instruction) {
    if (instr.cls === 'fpAdd') return UNIT_OF.fpAdd;
    if (instr.cls === 'fpMul') return UNIT_OF[instr.opcode];
    return UNIT_OF.int;
  }

  /** EX latency: the configured latency for ALU/FP/branch, 1 cycle for the load/store address. */
  private exLatency(instr: Instruction) {
    return instr.latencyKey ? this.config.latencies[instr.latencyKey] : 1;
  }

  /** Has this older instruction produced its result before cycle c? (forwarding) */
  private static resultReady(w: DynInst, c: number) {
    const end = w.cls === 'load' ? w.memEnd : w.execEnd;
    return end !== null && end < c;
  }

  /** Older instructions still in the pipeline that write register `ref`, oldest first. */
  private writersOf(ref: RegRef, s: Slot): Slot[] {
    if (ref.kind === 'R' && ref.index === 0) return [];
    return this.flight.filter((o) => o.inst.id < s.inst.id && o.instr.dest && o.instr.dest.kind === ref.kind && o.instr.dest.index === ref.index);
  }

  /** Value of a register for slot s: forwarded from the youngest older writer, or from the register file. */
  private valueOf(ref: RegRef, s: Slot): Val {
    if (ref.kind === 'R' && ref.index === 0) return 0n;
    const writers = this.writersOf(ref, s);
    const w = writers[writers.length - 1];
    if (w) {
      this.forwards++;
      this.log(this.cycle, 'forward', `${regName(ref)} = ${fmtNum(w.inst.result)} forwarded from #${w.inst.id} to #${s.inst.id}.`, s.inst.id);
      return w.inst.result!;
    }
    return this.regs[ref.kind][ref.index].value;
  }

  // ------------------------------------------------------------------- cycle

  step(): void {
    if (this.done) return;
    const c = ++this.cycle;
    try {
      // Instructions that were in WB last cycle have left the pipeline.
      this.flight = this.flight.filter((s) => s.stage !== 'WB');
      for (const s of this.flight) {
        s.stalled = false;
        s.note = null;
      }
      // Later stages first, so the space they free can be used in the same cycle.
      this.doMEM(c);
      let redirected = this.doEX(c);
      if (!redirected) redirected = this.doID(c);
      if (!redirected) {
        this.doIF(c);
        this.fetch(c);
      }
      for (const s of this.flight) if (s.stage === 'EX') this.unitBusy[s.unit]++;
      this.finishCycle(c);
    } catch (e) {
      if (!(e instanceof SimulationError)) throw e;
      this.error = e.message;
      this.haltReason = 'error';
      this.done = true;
      this.log(c, 'error', `Runtime error: ${e.message}`);
    }
  }

  /** MEM -> WB. Only one instruction may be in WB per cycle (oldest first). */
  private doMEM(c: number) {
    let wbFree = true;
    for (const s of this.flight.filter((x) => x.stage === 'MEM')) {
      if (s.left > 1) {
        s.left--;
        setPhase(s.inst, c, 'MEM', s.inst.cacheHit === false ? 'cache miss' : undefined);
        continue;
      }
      // Only instructions that write a register need the register-file write port.
      const d = s.instr.dest;
      if (d) {
        if (!wbFree) {
          this.stall(s, c, 'the register write port (WB) is used by an older instruction this cycle (structural hazard)', 'WB busy (MEM)');
          continue;
        }
        wbFree = false;
      }
      s.stage = 'WB';
      s.left = 1;
      if (d && !(d.kind === 'R' && d.index === 0)) {
        this.regs[d.kind][d.index].value = s.inst.result!;
        this.log(c, 'writeback', `${this.label(s.inst)} writes ${regName(d)} = ${fmtNum(s.inst.result)}.`, s.inst.id);
      }
      s.inst.writeCycle = c;
      s.inst.finishedCycle = c;
      s.inst.state = 'finished';
      s.inst.waitReason = null;
      setPhase(s.inst, c, 'WB');
    }
  }

  /** Continues EX, or moves a finished EX instruction to MEM. Returns true on a misprediction. */
  private doEX(c: number): boolean {
    for (const s of this.flight.filter((x) => x.stage === 'EX')) {
      if (s.left > 1) {
        s.left--;
        s.exCount++;
        if (this.recordEX(s, c)) return true;
        continue;
      }
      // EX is finished: try to enter MEM.
      const isMem = s.instr.cls === 'load' || s.instr.cls === 'store';
      if (isMem) {
        // Loads/stores use MEM in program order, so a younger load can never read before an older store writes.
        const olderMem = this.flight.find((o) => o.inst.id < s.inst.id && o.stage === 'EX' && (o.instr.cls === 'load' || o.instr.cls === 'store'));
        if (olderMem) {
          this.stall(s, c, `older memory instruction #${olderMem.inst.id} must use MEM first (memory accesses stay in order)`, 'Memory port busy (EX)');
          continue;
        }
        const portUser = this.flight.find((o) => o !== s && o.stage === 'MEM' && (o.instr.cls === 'load' || o.instr.cls === 'store'));
        if (portUser) {
          this.stall(s, c, `the data cache port is used by #${portUser.inst.id} (structural hazard)`, 'Memory port busy (EX)');
          continue;
        }
        const w = s.storeFrom;
        if (s.instr.cls === 'store' && w && !PipelineEngine.resultReady(w, c)) {
          this.stall(s, c, `store data ${regName(s.instr.src2)} is not ready yet (#${w.id})`, 'Store data not ready (EX)');
          continue;
        }
      }
      this.enterMEM(s, c, isMem);
    }
    return false;
  }

  private enterMEM(s: Slot, c: number, isMem: boolean) {
    s.stage = 'MEM';
    s.inst.memStart = c;
    s.inst.waitReason = null;
    if (!isMem) {
      s.left = 1;
      s.inst.memEnd = c;
      setPhase(s.inst, c, 'MEM');
      return;
    }
    const width = MEM_WIDTH[s.instr.memKind!];
    const addr = s.inst.address!;
    checkRange(this.memory, addr, width);
    const res = accessCache(this.cache, this.config.cache, addr, width, c)!; // one port, so a line is always free
    s.left = res.latency;
    s.inst.memEnd = res.endCycle;
    s.inst.cacheHit = res.hit;
    s.inst.state = 'memory';
    if (s.instr.cls === 'load') {
      s.inst.result = loadValue(this.memory, addr, s.instr.memKind!);
    } else {
      const w = s.storeFrom;
      let data = s.storeData;
      if (w) {
        data = w.result!;
        this.forwards++;
        this.log(c, 'forward', `${regName(s.instr.src2)} = ${fmtNum(data)} forwarded from #${w.id} to store #${s.inst.id}.`, s.inst.id);
      }
      writeValue(this.memory, addr, s.instr.memKind!, data);
      s.inst.result = data;
    }
    this.log(c, res.hit ? 'cache-hit' : 'cache-miss', `${this.label(s.inst)} ${s.instr.cls === 'load' ? 'reads' : 'writes'} ${hex(addr)}: cache ${res.hit ? 'HIT' : 'MISS'}, MEM takes ${res.latency} cycle${res.latency > 1 ? 's' : ''} (${c}-${res.endCycle}).`, s.inst.id);
    setPhase(s.inst, c, 'MEM', res.hit ? 'cache hit' : 'cache miss');
  }

  /** Records one EX cycle; on the last EX cycle a branch is resolved. Returns true on a misprediction. */
  private recordEX(s: Slot, c: number): boolean {
    const u = this.unitOf(s.instr);
    const lat = this.exLatency(s.instr);
    setPhase(s.inst, c, 'EX', u.prefix === 'EX' && lat === 1 ? 'EX' : `${u.prefix}${s.exCount}`);
    if (s.instr.cls === 'branch' && s.exCount === lat) return this.resolveBranch(s, c);
    return false;
  }

  /** ID -> EX (in order, one per cycle) after the hazard checks. Returns true on a misprediction. */
  private doID(c: number): boolean {
    const s = this.flight.find((x) => x.stage === 'ID');
    if (!s) return false;
    const blockReason = this.hazard(s, c);
    if (blockReason) {
      this.stall(s, c, blockReason.reason, blockReason.stat);
      return false;
    }
    const instr = s.instr;
    const u = this.unitOf(instr);
    const lat = this.exLatency(instr);
    // Read the operands now (from the register file or a forwarding path).
    const src = (r: RegRef | undefined): Val => (r ? this.valueOf(r, s) : 0);
    for (const r of [instr.src1, instr.cls === 'store' ? undefined : instr.src2]) {
      if (!r) continue;
      const w = this.writersOf(r, s);
      s.inst.sources.push({ reg: regName(r), tag: null, producerId: w.length ? w[w.length - 1].inst.id : null, role: r === instr.src1 ? 'j' : 'k' });
    }
    switch (instr.cls) {
      case 'fpAdd':
      case 'fpMul':
        s.inst.result = computeAlu(instr.opcode, src(instr.src1), src(instr.src2));
        break;
      case 'int':
        s.inst.result = computeAlu(instr.opcode, src(instr.src1), instr.imm!);
        break;
      case 'load':
        s.inst.address = effectiveAddress(src(instr.src1), instr.imm!);
        break;
      case 'store': {
        s.inst.address = effectiveAddress(src(instr.src1), instr.imm!);
        // Fix the data source now, in program order (see Slot.storeFrom).
        const r = instr.src2!;
        const writers = this.writersOf(r, s);
        s.storeFrom = writers.length ? writers[writers.length - 1].inst : null;
        s.storeData = s.storeFrom || (r.kind === 'R' && r.index === 0) ? 0n : this.regs[r.kind][r.index].value;
        s.inst.sources.push({ reg: regName(r), tag: null, producerId: s.storeFrom?.id ?? null, role: 'k' });
        break;
      }
      case 'branch':
        s.inst.actualTaken = null;
        s.inst.result = branchTaken(instr.opcode, src(instr.src1), src(instr.src2)) ? 1 : 0;
        break;
    }
    if (instr.dest) s.inst.dest = regName(instr.dest);
    s.stage = 'EX';
    s.unit = u.unit;
    s.left = lat;
    s.exCount = 1;
    s.inst.issueCycle = c;
    s.inst.execStart = c;
    s.inst.execEnd = c + lat - 1;
    s.inst.state = 'executing';
    s.inst.waitReason = null;
    this.log(c, 'exec-start', `${this.label(s.inst)} enters ${u.unit} (${lat} cycle${lat > 1 ? 's' : ''}, ends cycle ${c + lat - 1}).`, s.inst.id);
    return this.recordEX(s, c);
  }

  /** Why the instruction in ID cannot enter EX in cycle c (null = it can). */
  private hazard(s: Slot, c: number): { reason: string; stat: string } | null {
    const branch = this.flight.find((o) => o.inst.id < s.inst.id && o.instr.cls === 'branch' && (o.inst.actualTaken === null || o.inst.completedCycle! >= c));
    if (branch) return { reason: `waiting for branch #${branch.inst.id} to resolve`, stat: 'Waiting for branch (ID)' };
    const instr = s.instr;
    const sources = [instr.src1, instr.cls === 'store' ? undefined : instr.src2];
    for (const r of sources) {
      if (!r) continue;
      const w = this.writersOf(r, s).find((o) => !PipelineEngine.resultReady(o.inst, c));
      if (w) return { reason: `RAW: ${regName(r)} is produced by #${w.inst.id} ${w.inst.text}, not ready yet`, stat: 'RAW stalls (ID)' };
    }
    if (instr.dest) {
      const w = this.writersOf(instr.dest, s).find((o) => !PipelineEngine.resultReady(o.inst, c));
      if (w) return { reason: `WAW: older #${w.inst.id} ${w.inst.text} also writes ${regName(instr.dest)} and has not finished`, stat: 'WAW stalls (ID)' };
    }
    return null;
  }

  /** Branch resolved at the end of its EX. On a misprediction IF and ID are flushed. */
  private resolveBranch(s: Slot, c: number): boolean {
    const inst = s.inst;
    const taken = inst.result === 1;
    inst.actualTaken = taken;
    inst.completedCycle = c;
    inst.mispredicted = taken !== inst.predictedTaken;
    const { from, to } = updatePredictor(this.predictor, taken, inst.mispredicted, c);
    this.log(c, 'branch', `${this.label(inst)} resolved at the end of EX: ${taken ? 'TAKEN' : 'NOT TAKEN'} (predicted ${inst.predictedTaken ? 'taken' : 'not taken'}). Prediction bits ${bits(from)} → ${bits(to)}.`, inst.id);
    if (!inst.mispredicted) return false;
    const victims = this.flight.filter((o) => o.inst.id > inst.id);
    for (const v of victims) {
      v.inst.state = 'flushed';
      v.inst.flushedCycle = c;
      v.inst.flushedBy = inst.id;
      setPhase(v.inst, c, 'flushed', `flushed: wrong path of #${inst.id}`);
      this.log(c, 'flush', `${this.label(v.inst)} flushed from ${v.stage} (wrong path).`, v.inst.id);
    }
    this.flight = this.flight.filter((o) => o.inst.id <= inst.id);
    this.fetchPC = taken ? s.instr.target! : s.instr.pc + 1;
    this.log(c, 'mispredict', `MISPREDICTION on ${this.label(inst)}: IF/ID flushed (${victims.length} instruction${victims.length === 1 ? '' : 's'}); the correct instruction is fetched next cycle.`, inst.id);
    return true;
  }

  /** IF -> ID when ID is free. */
  private doIF(c: number) {
    const s = this.flight.find((x) => x.stage === 'IF');
    if (!s) return;
    const idBusy = this.flight.some((x) => x.stage === 'ID');
    if (idBusy) {
      this.stall(s, c, 'ID is occupied by a stalled instruction', 'ID busy (IF)');
      return;
    }
    s.stage = 'ID';
    s.inst.waitReason = null;
    setPhase(s.inst, c, 'ID');
  }

  /** Fetches one instruction into IF, following the branch predictor. */
  private fetch(c: number) {
    if (this.fetchPC >= this.program.instructions.length || this.flight.some((x) => x.stage === 'IF')) return;
    const instr = this.program.instructions[this.fetchPC];
    const inst = newDynInst(this.insts.length + 1, instr);
    inst.fetchCycle = c;
    if (instr.cls === 'branch') {
      inst.predictedTaken = predict(this.predictor);
      this.fetchPC = inst.predictedTaken ? instr.target! : instr.pc + 1;
    } else {
      this.fetchPC++;
    }
    setPhase(inst, c, 'IF', instr.cls === 'branch' ? `predicted ${inst.predictedTaken ? 'taken' : 'not taken'}` : undefined);
    this.insts.push(inst);
    this.flight.push({ inst, instr, stage: 'IF', left: 1, unit: '', exCount: 0, stalled: false, note: null, storeFrom: null, storeData: 0 });
  }

  private finishCycle(c: number) {
    if (this.fetchPC >= this.program.instructions.length && this.flight.every((s) => s.stage === 'WB')) {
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

  snapshot(): PipelineSnapshot {
    const stages: Record<PipeStage, StageSlot[]> = { IF: [], ID: [], EX: [], MEM: [], WB: [] };
    for (const s of this.flight) {
      stages[s.stage].push({ instId: s.inst.id, text: s.inst.text, unit: s.stage === 'EX' ? s.unit : null, remaining: s.left - 1, stalled: s.stalled, note: s.note });
    }
    return structuredClone({
      mode: 'pipeline' as const,
      cycle: this.cycle,
      regs: this.regs,
      memory: this.memory,
      cache: this.cache,
      predictor: this.predictor,
      fetchPC: this.fetchPC,
      done: this.done,
      error: this.error,
      stages,
    });
  }

  stats(): SimStats {
    const completed = this.insts.filter((i) => i.state === 'finished').length;
    const branches = this.insts.filter((i) => i.cls === 'branch' && i.actualTaken !== null);
    const mispredictions = branches.filter((b) => b.mispredicted).length;
    const cycles = this.cycle;
    const stallCycles = Object.values(this.stallCount).reduce((a, b) => a + b, 0);
    return {
      mode: 'pipeline',
      cycles,
      completed,
      issued: this.insts.length,
      flushed: this.insts.filter((i) => i.state === 'flushed').length,
      cpi: completed ? cycles / completed : 0,
      ipc: cycles ? completed / cycles : 0,
      stallCycles,
      stallBreakdown: { ...this.stallCount },
      cacheAccesses: this.cache.accesses,
      cacheHits: this.cache.hits,
      cacheMisses: this.cache.misses,
      cacheHitRate: this.cache.accesses ? this.cache.hits / this.cache.accesses : 0,
      branches: branches.length,
      mispredictions,
      predictionAccuracy: branches.length ? (branches.length - mispredictions) / branches.length : 0,
      forwards: this.forwards,
      cdbConflicts: 0,
      utilization: Object.entries(this.unitBusy).map(([name, busy]) => ({ name: `${name} unit`, value: cycles ? Math.min(1, busy / cycles) : 0 })),
    };
  }
}
