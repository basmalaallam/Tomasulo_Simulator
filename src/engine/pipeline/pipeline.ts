import { accessCache, createCache } from '../cache/cache';
import { createPredictor, predict, updatePredictor, PREDICTOR_STATE_SHORT } from '../branchPredictor/predictor';
import { createRegisterFile, fmtNum, hex, newDynInst, setPhase } from '../common';
import { MEM_WIDTH, branchTaken, computeAlu, regName } from '../isa';
import { checkRange, createMemory, readValue, writeValue } from '../memory/memory';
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
} from '../types';

/**
 * Regular in-order pipeline (no out-of-order execution): IF → ID → EX → MEM → WB.
 *
 *  - One instruction per stage. EX is a single, non-pipelined unit: an
 *    instruction occupies it for its configured latency (FP add/mul/div,
 *    integer, branch, or the load/store address latency), so a long divide
 *    blocks everything behind it (structural hazard).
 *  - MEM: loads/stores access the same data cache (hitLatency, +missPenalty per
 *    missing block); other instructions spend 1 cycle in MEM.
 *  - WB writes the register file in the first half of the cycle.
 *  - Data hazards are detected in ID. With forwarding (default) an operand is
 *    usable in EX in the cycle after the producer finishes EX (ALU) or MEM
 *    (load). Without forwarding the consumer waits until the cycle after the
 *    producer's WB. All operands (including store data) are needed at EX entry.
 *  - Branches use the same 2-bit predictor at IF. A branch resolves in its last
 *    EX cycle; on a misprediction the instructions in IF and ID are flushed and
 *    the correct path is fetched in the next cycle. Since EX is in order, no
 *    wrong-path instruction ever reaches EX, MEM or WB.
 *
 * Movement each cycle is computed from WB back to IF using the occupancy of the
 * previous cycle, so a stage is free when its occupant moves forward.
 */

interface Slot {
  inst: DynInst;
  entered: number;
  done: number;
  stalled: boolean;
  note: string | null;
}

const STAGES: PipeStage[] = ['IF', 'ID', 'EX', 'MEM', 'WB'];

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
  private stages: Record<PipeStage, Slot | null> = { IF: null, ID: null, EX: null, MEM: null, WB: null };
  private fetchPC = 0;
  /** In-flight instructions with a destination register (program order). */
  private pendingWriters: DynInst[] = [];

  private dataStalls = 0;
  private structStalls = 0;
  private controlFlushes = 0;
  private stageBusy: Record<PipeStage, number> = { IF: 0, ID: 0, EX: 0, MEM: 0, WB: 0 };

  constructor(
    readonly program: Program,
    readonly config: SimConfig,
  ) {
    this.regs = createRegisterFile(config);
    this.memory = createMemory(config.memorySize, config.initialMemory);
    this.cache = createCache(config.cache);
    this.predictor = createPredictor(config.predictorInitial);
    this.log(0, 'info', `Regular pipeline initialised (forwarding ${config.pipelineForwarding ? 'ON' : 'OFF'}).`);
  }

  private log(cycle: number, type: EventType, message: string, instId?: number) {
    this.events.push({ cycle, type, message, instId });
  }

  private instr(inst: DynInst): Instruction {
    return this.program.instructions[inst.pc];
  }

  private label(i: DynInst) {
    return `#${i.id} ${i.text}`;
  }

  private sourcesOf(instr: Instruction): RegRef[] {
    return [instr.src1, instr.src2].filter((r): r is RegRef => !!r && !(r.kind === 'R' && r.index === 0));
  }

  private producerOf(ref: RegRef, inst: DynInst): DynInst | null {
    const name = regName(ref);
    for (let k = this.pendingWriters.length - 1; k >= 0; k--) {
      const p = this.pendingWriters[k];
      if (p.id < inst.id && p.dest === name) return p;
    }
    return null;
  }

  /** Returns a reason string when the instruction in ID cannot enter EX in cycle c. */
  private hazard(inst: DynInst, c: number): string | null {
    for (const ref of this.sourcesOf(this.instr(inst))) {
      const p = this.producerOf(ref, inst);
      if (!p) continue;
      if (this.config.pipelineForwarding) {
        const ready = p.cls === 'load' ? p.memEnd : p.execEnd;
        if (ready === null || ready > c - 1) {
          return `RAW on ${regName(ref)}: waiting for #${p.id} ${p.text} (${p.cls === 'load' ? 'load data after MEM' : 'result after EX'})`;
        }
      } else if (p.writeCycle === null || p.writeCycle > c - 1) {
        return `RAW on ${regName(ref)}: waiting for #${p.id} ${p.text} to write back (no forwarding)`;
      }
    }
    return null;
  }

  private valueOf(ref: RegRef | undefined, inst: DynInst): number {
    if (!ref) return 0;
    if (ref.kind === 'R' && ref.index === 0) return 0;
    const p = this.producerOf(ref, inst);
    if (p) {
      if (p.result === null) throw new Error(`Internal: operand ${regName(ref)} of #${inst.id} not available`);
      return p.result;
    }
    return this.regs[ref.kind][ref.index].value;
  }

  step(): void {
    if (this.done) return;
    const c = ++this.cycle;
    try {
      this.advance(c);
    } catch (e) {
      if (e instanceof SimulationError) {
        this.error = e.message;
        this.haltReason = 'error';
        this.done = true;
        this.log(c, 'error', `Runtime error: ${e.message}`);
      } else throw e;
    }
  }

  private advance(c: number) {
    const old = this.stages;
    const next: Record<PipeStage, Slot | null> = { IF: null, ID: null, EX: null, MEM: null, WB: null };
    const entering: Partial<Record<PipeStage, Slot>> = {};
    const enter = (stage: PipeStage, inst: DynInst) => {
      const s: Slot = { inst, entered: c, done: c, stalled: false, note: null };
      next[stage] = s;
      entering[stage] = s;
    };
    const stay = (stage: PipeStage, slot: Slot, stalled: boolean, note: string | null) => {
      next[stage] = { ...slot, stalled, note };
    };

    // WB occupant of the previous cycle has retired.
    if (old.MEM) {
      if (old.MEM.done <= c - 1) enter('WB', old.MEM.inst);
      else stay('MEM', old.MEM, false, 'memory access in progress');
    }
    if (old.EX) {
      if (old.EX.done <= c - 1 && !next.MEM) enter('MEM', old.EX.inst);
      else if (old.EX.done <= c - 1) stay('EX', old.EX, true, 'MEM stage busy');
      else stay('EX', old.EX, false, null);
    }
    if (old.ID) {
      const inst = old.ID.inst;
      if (next.EX) {
        this.structStalls++;
        stay('ID', old.ID, true, `structural hazard: EX busy with #${next.EX.inst.id}`);
      } else {
        const h = this.hazard(inst, c);
        if (h) {
          this.dataStalls++;
          stay('ID', old.ID, true, h);
        } else enter('EX', inst);
      }
      const s = next.ID;
      if (s && s.note && s.note !== inst.waitReason) {
        inst.waitReason = s.note;
        this.log(c, 'stall', `${this.label(inst)} stalls in ID: ${s.note}.`, inst.id);
      }
    }
    if (old.IF) {
      if (!next.ID) enter('ID', old.IF.inst);
      else stay('IF', old.IF, true, 'ID stage occupied');
    }
    if (!next.IF && this.fetchPC < this.program.instructions.length) {
      const instr = this.program.instructions[this.fetchPC];
      const inst = newDynInst(this.insts.length + 1, instr);
      this.insts.push(inst);
      enter('IF', inst);
      inst.fetchCycle = c;
      if (instr.cls === 'branch') {
        inst.predictedTaken = predict(this.predictor, instr.pc);
        this.fetchPC = inst.predictedTaken ? instr.target! : instr.pc + 1;
      } else this.fetchPC++;
    }
    this.stages = next;

    // ---- stage actions (WB first so that registers are written before EX reads them)
    if (entering.WB) this.doWB(entering.WB, c);
    if (entering.MEM) this.doMEM(entering.MEM, c);
    if (entering.EX) this.doEX(entering.EX, c);
    if (entering.ID) {
      const inst = entering.ID.inst;
      inst.issueCycle = c;
      inst.waitReason = null;
      const instr = this.instr(inst);
      for (const ref of [instr.src1, instr.src2]) {
        if (!ref) continue;
        const p = ref.kind === 'R' && ref.index === 0 ? null : this.producerOf(ref, inst);
        inst.sources.push({ reg: regName(ref), tag: null, producerId: p ? p.id : null, role: ref === instr.src1 ? 'j' : 'k' });
      }
      if (instr.dest) {
        inst.dest = regName(instr.dest);
        if (!(instr.dest.kind === 'R' && instr.dest.index === 0)) this.pendingWriters.push(inst);
      }
    }

    // ---- branch resolution at the end of EX
    const ex = this.stages.EX;
    if (ex && ex.inst.cls === 'branch' && ex.done === c && ex.inst.actualTaken === null) this.resolveBranch(ex.inst, c);

    // ---- phases & utilisation
    for (const st of STAGES) {
      const s = this.stages[st];
      if (!s) continue;
      this.stageBusy[st]++;
      if (s.stalled) {
        s.inst.stallCycles++;
        setPhase(s.inst, c, 'stall', s.note ?? undefined);
      } else setPhase(s.inst, c, st, s.note ?? undefined);
    }

    // Done when nothing is left before WB (the WB occupant retires in this cycle).
    if ((['IF', 'ID', 'EX', 'MEM'] as PipeStage[]).every((st) => !this.stages[st]) && this.fetchPC >= this.program.instructions.length) {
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

  private doEX(slot: Slot, c: number) {
    const inst = slot.inst;
    const instr = this.instr(inst);
    const lat = this.config.latencies[instr.latencyKey];
    slot.done = c + lat - 1;
    inst.execStart = c;
    inst.execEnd = slot.done;
    inst.state = 'executing';
    const a = this.valueOf(instr.src1, inst);
    switch (instr.cls) {
      case 'fpAdd':
      case 'fpMul':
        inst.result = computeAlu(inst.opcode, a, this.valueOf(instr.src2, inst));
        break;
      case 'int':
        inst.result = computeAlu(inst.opcode, a, instr.imm!);
        break;
      case 'load':
      case 'store': {
        const addr = a + instr.imm!;
        checkRange(this.memory, addr, MEM_WIDTH[instr.memKind!]);
        inst.address = addr;
        inst.addrStart = c;
        inst.addrEnd = slot.done;
        if (instr.cls === 'store') inst.result = this.valueOf(instr.src2, inst);
        break;
      }
      case 'branch':
        inst.actualTaken = null;
        inst.result = branchTaken(inst.opcode, a, this.valueOf(instr.src2, inst)) ? 1 : 0;
        break;
    }
    this.log(c, 'exec-start', `${this.label(inst)} enters EX (${lat} cycle${lat > 1 ? 's' : ''}).`, inst.id);
  }

  private doMEM(slot: Slot, c: number) {
    const inst = slot.inst;
    const instr = this.instr(inst);
    inst.memStart = c;
    if (instr.cls === 'load' || instr.cls === 'store') {
      const res = accessCache(this.cache, this.config.cache, inst.address!, MEM_WIDTH[instr.memKind!], c);
      slot.done = res.endCycle;
      inst.cacheHit = res.hit;
      if (instr.cls === 'load') {
        inst.result = readValue(this.memory, inst.address!, instr.memKind!);
      } else {
        writeValue(this.memory, inst.address!, instr.memKind!, inst.result!);
      }
      for (const b of res.blocks) {
        this.log(c, b.hit ? 'cache-hit' : 'cache-miss', `${this.label(inst)}: cache ${b.hit ? 'HIT' : 'MISS'} on block ${b.block} (line ${b.line})${b.evictedBlock !== null ? `, evicted block ${b.evictedBlock}` : ''}.`, inst.id);
      }
      this.log(
        c,
        'mem-start',
        `${this.label(inst)} ${instr.cls === 'load' ? 'reads' : 'writes'} ${hex(inst.address)} (${instr.cls === 'store' ? fmtNum(inst.result) : 'value ' + fmtNum(inst.result)}), done in cycle ${res.endCycle}.`,
        inst.id,
      );
    } else {
      slot.done = c;
    }
    inst.memEnd = slot.done;
    inst.state = 'memory';
  }

  private doWB(slot: Slot, c: number) {
    const inst = slot.inst;
    const instr = this.instr(inst);
    inst.writeCycle = c;
    inst.finishedCycle = c;
    inst.completedCycle = inst.memEnd;
    inst.state = 'finished';
    if (instr.dest && !(instr.dest.kind === 'R' && instr.dest.index === 0) && instr.cls !== 'store') {
      this.regs[instr.dest.kind][instr.dest.index].value = inst.result!;
      this.log(c, 'writeback', `${this.label(inst)} writes ${regName(instr.dest)} = ${fmtNum(inst.result)}.`, inst.id);
    }
    this.pendingWriters = this.pendingWriters.filter((p) => p !== inst);
  }

  private resolveBranch(inst: DynInst, c: number) {
    const instr = this.instr(inst);
    const taken = inst.result === 1;
    inst.actualTaken = taken;
    inst.mispredicted = taken !== inst.predictedTaken;
    const { from, to } = updatePredictor(this.predictor, inst.pc, taken, inst.mispredicted, c);
    this.log(
      c,
      'branch',
      `${this.label(inst)} resolved ${taken ? 'TAKEN' : 'NOT TAKEN'} (predicted ${inst.predictedTaken ? 'taken' : 'not taken'}). Predictor ${PREDICTOR_STATE_SHORT[from]} → ${PREDICTOR_STATE_SHORT[to]}.`,
      inst.id,
    );
    if (!inst.mispredicted) return;
    const flushed: DynInst[] = [];
    for (const st of ['IF', 'ID'] as const) {
      const s = this.stages[st];
      if (!s) continue;
      const v = s.inst;
      v.state = 'flushed';
      v.flushedCycle = c;
      v.flushedBy = inst.id;
      setPhase(v, c, 'flushed', `flushed by misprediction of #${inst.id}`);
      this.pendingWriters = this.pendingWriters.filter((p) => p !== v);
      this.stages[st] = null;
      flushed.push(v);
      this.controlFlushes++;
    }
    this.fetchPC = taken ? instr.target! : inst.pc + 1;
    this.log(
      c,
      'mispredict',
      `MISPREDICTION on ${this.label(inst)}: flushed ${flushed.length ? flushed.map((f) => '#' + f.id).join(', ') : 'nothing'} from IF/ID; fetch redirected to ${this.fetchPC >= this.program.instructions.length ? 'program end' : `instruction ${this.fetchPC}`}.`,
      inst.id,
    );
  }

  snapshot(): PipelineSnapshot {
    const stages = {} as Record<PipeStage, StageSlot | null>;
    for (const st of STAGES) {
      const s = this.stages[st];
      stages[st] = s ? { instId: s.inst.id, text: s.inst.text, enteredCycle: s.entered, doneCycle: s.done, stalled: s.stalled, note: s.note } : null;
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
    const flushed = this.insts.filter((i) => i.state === 'flushed').length;
    const branches = this.insts.filter((i) => i.cls === 'branch' && i.actualTaken !== null);
    const mispredictions = branches.filter((b) => b.mispredicted).length;
    const cycles = this.cycle;
    return {
      mode: 'pipeline',
      cycles,
      completed,
      issued: this.insts.length,
      flushed,
      cpi: completed ? cycles / completed : 0,
      ipc: cycles ? completed / cycles : 0,
      stallCycles: this.dataStalls + this.structStalls,
      stallBreakdown: {
        'Data hazard stalls (RAW)': this.dataStalls,
        'Structural stalls (EX busy)': this.structStalls,
        'Flushed slots (control)': this.controlFlushes,
      },
      cacheAccesses: this.cache.accesses,
      cacheHits: this.cache.hits,
      cacheMisses: this.cache.misses,
      cacheHitRate: this.cache.accesses ? this.cache.hits / this.cache.accesses : 0,
      branches: branches.length,
      mispredictions,
      predictionAccuracy: branches.length ? (branches.length - mispredictions) / branches.length : 0,
      forwards: 0,
      cdbConflicts: 0,
      utilization: (['EX', 'MEM'] as PipeStage[]).map((st) => ({ name: `${st} stage`, value: cycles ? this.stageBusy[st] / cycles : 0 })),
    };
  }
}
