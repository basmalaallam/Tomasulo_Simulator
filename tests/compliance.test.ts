/**
 * Compliance tests A..T from the correction prompt, plus invariants that must
 * hold in every cycle of every run. Values are checked against the engine's
 * own rules and against the sequential reference interpreter (tests/reference.ts),
 * never against hard-coded engine output.
 */
import { describe, expect, it } from 'vitest';
import { configForExample, EXAMPLES } from '../src/data/programs';
import { readValue } from '../src/engine/memory/memory';
import { parseProgram } from '../src/engine/parser/parser';
import { createSimulator } from '../src/engine/simulator';
import type { SimConfig, SimMode, Simulator } from '../src/engine/types';
import { byText, cfg, F, mem, R, run } from './helpers';
import { referenceRun } from './reference';

const MODES: SimMode[] = ['tomasulo', 'pipeline'];
const ex = (id: string) => EXAMPLES.find((e) => e.id === id)!;
const runEx = (id: string, mode: SimMode, base?: SimConfig) => run(ex(id).code, configForExample(ex(id), base), mode);
/** Number of cycles [a1..a2] and [b1..b2] share. */
const overlaps = (a1: number, a2: number, b1: number, b2: number) => a1 <= b2 && b1 <= a2;

/* ------------------------------------------------------------------ */
/* Invariant checker: steps a simulator cycle by cycle                 */
/* ------------------------------------------------------------------ */
function runChecked(mode: SimMode, source: string, config: SimConfig): Simulator {
  const sim = createSimulator(mode, parseProgram(source).program!, config);
  expect(sim.snapshot().predictor.counter, 'predictor starts at the configured value').toBe(config.predictorInitial);
  while (!sim.done) {
    sim.step();
    const s = sim.snapshot();
    expect(s.regs.R[0].value, 'R0 is always 0').toBe(0n);
    if (s.mode === 'tomasulo') {
      expect(s.memPorts.length, `cycle ${s.cycle}: at most 2 memory operations`).toBeLessThanOrEqual(2);
      const blocks = s.memPorts.flatMap((p) => p.blocks);
      expect(new Set(blocks).size, `cycle ${s.cycle}: memory operations use different blocks`).toBe(blocks.length);
      expect(s.cdb?.published.length ?? 0, `cycle ${s.cycle}: one CDB`).toBeLessThanOrEqual(1);
    }
  }
  expect(sim.error, sim.error ?? '').toBeNull();
  const end = sim.snapshot();
  expect([...end.regs.R, ...end.regs.F].every((r) => r.qi === null), 'no pending tags at the end').toBe(true);
  for (const f of sim.insts.filter((i) => i.state === 'flushed')) {
    expect(f.execStart, `flushed #${f.id} never executes`).toBeNull();
    expect(f.memStart, `flushed #${f.id} never accesses memory`).toBeNull();
    expect(f.writeCycle, `flushed #${f.id} never writes`).toBeNull();
  }
  const done = sim.insts.filter((i) => i.state !== 'flushed');
  if (mode === 'tomasulo') {
    // one CDB broadcast per cycle (stores do not use the CDB)
    const writes = done.filter((i) => i.cls !== 'store' && i.writeCycle !== null).map((i) => i.writeCycle);
    expect(new Set(writes).size).toBe(writes.length);
    // issue is in program order
    for (let k = 1; k < done.length; k++) expect(done[k].issueCycle!).toBeGreaterThan(done[k - 1].issueCycle!);
    // at most 2 accesses at a time over the whole run
    const mems = done.filter((i) => i.memStart !== null);
    for (let c = 1; c <= sim.cycle; c++) {
      expect(mems.filter((i) => i.memStart! <= c && c <= i.memEnd!).length).toBeLessThanOrEqual(2);
    }
  } else {
    // in-order: each instruction leaves ID after the previous one
    for (let k = 1; k < done.length; k++) expect(done[k].execStart!).toBeGreaterThan(done[k - 1].execStart!);
    // memory accesses in program order, single port
    const mems = done.filter((i) => i.memStart !== null && (i.cls === 'load' || i.cls === 'store'));
    for (let k = 1; k < mems.length; k++) expect(mems[k].memStart!).toBeGreaterThan(mems[k - 1].memEnd!);
    // one register write-back per cycle
    const wb = done.filter((i) => i.dest && i.writeCycle !== null).map((i) => i.writeCycle);
    expect(new Set(wb).size).toBe(wb.length);
  }
  return sim;
}

/** Final registers and memory must equal the sequential reference. */
function expectSameAsReference(sim: Simulator, source: string, config: SimConfig) {
  const ref = referenceRun(parseProgram(source).program!, config);
  const s = sim.snapshot();
  for (const k of ['R', 'F'] as const) {
    for (let r = 0; r < 32; r++) expect(Object.is(s.regs[k][r].value, ref.regs[k][r].value), `${k}${r}: ${s.regs[k][r].value} vs ${ref.regs[k][r].value}`).toBe(true);
  }
  let diff = 0;
  for (let a = 0; a < s.memory.length; a++) if (s.memory[a] !== ref.memory[a]) diff++;
  expect(diff, 'memory bytes different from the reference').toBe(0);
  expect(sim.stats().completed).toBe(ref.executed);
  return ref;
}

/* ------------------------------------------------------------------ */
describe('A: pipelined FP units (independent DIV.D overlap)', () => {
  for (const mode of MODES) {
    it(mode, () => {
      const sim = runEx('fp-pipelined', mode);
      const d1 = byText(sim, 'DIV.D F0, F2, F4');
      const d2 = byText(sim, 'DIV.D F6, F2, F4');
      expect(d1.execEnd! - d1.execStart! + 1).toBe(40);
      expect(d2.execEnd! - d2.execStart! + 1).toBe(40);
      expect(overlaps(d1.execStart!, d1.execEnd!, d2.execStart!, d2.execEnd!)).toBe(true);
      expect(F(sim, 0)).toBe(10);
      expect(F(sim, 6)).toBe(10);
    });
  }
  it('pipeline: the second DIV.D enters the divider one cycle after the first (D1..D40)', () => {
    const sim = runEx('fp-pipelined', 'pipeline');
    const d1 = byText(sim, 'DIV.D F0, F2, F4');
    const d2 = byText(sim, 'DIV.D F6, F2, F4');
    expect(d2.execStart).toBe(d1.execStart! + 1);
    expect(d1.phases.filter((p) => p.kind === 'EX').map((p) => p.detail)).toContain('D40');
  });
});

describe('B: pipeline forwarding', () => {
  it('ALU -> ALU result is forwarded: no stall, back-to-back EX', () => {
    const sim = run('ADDI R1, R0, #5\nADDI R2, R1, #1', cfg(), 'pipeline');
    const a = byText(sim, 'ADDI R1, R0, #5');
    const b = byText(sim, 'ADDI R2, R1, #1');
    expect(b.execStart).toBe(a.execEnd! + 1);
    expect(b.stallCycles).toBe(0);
    expect(R(sim, 2)).toBe(6);
    expect(sim.stats().forwards).toBeGreaterThan(0);
  });
  it('load-use: the consumer waits for MEM, then gets the value forwarded', () => {
    const c = cfg((x) => (x.initialMemory = [{ address: 0, kind: 'word', value: 4 }]));
    const sim = run('LW R1, 0(R0)\nADDI R2, R1, #1', c, 'pipeline');
    const lw = byText(sim, 'LW R1, 0(R0)');
    const add = byText(sim, 'ADDI R2, R1, #1');
    expect(lw.memEnd! - lw.memStart! + 1).toBe(c.cache.hitLatency + c.cache.missPenalty);
    expect(add.execStart).toBe(lw.memEnd! + 1);
    expect(R(sim, 2)).toBe(5);
  });
  it('FP result forwarded to a dependent FP op', () => {
    const sim = run('ADD.D F2, F0, F0\nMUL.D F4, F2, F2', cfg((x) => (x.initialRegisters.F = { 0: 1.5 })), 'pipeline');
    expect(byText(sim, 'MUL.D F4, F2, F2').execStart).toBe(byText(sim, 'ADD.D F2, F0, F0').execEnd! + 1);
    expect(F(sim, 4)).toBe(9);
  });
});

describe('C: WAW on a register', () => {
  for (const mode of MODES) {
    it(mode, () => {
      const sim = runEx('waw', mode);
      expect(F(sim, 2)).toBe(7);
      expect(F(sim, 10)).toBe(10);
    });
  }
  it('pipeline: the younger writer never writes back before the older one', () => {
    const sim = runEx('waw', 'pipeline');
    expect(byText(sim, 'ADD.D F2, F6, F8').writeCycle!).toBeGreaterThan(byText(sim, 'DIV.D F2, F0, F4').writeCycle!);
  });
});

describe('D/F: two memory ports, overlap on different blocks', () => {
  it('three loads to three blocks: two overlap, the third waits for a port', () => {
    const sim = runChecked('tomasulo', ex('mem-ports').code, configForExample(ex('mem-ports')));
    const [a, b, c] = ['L.D F0, 0(R0)', 'L.D F2, 16(R0)', 'L.D F4, 32(R0)'].map((t) => byText(sim, t));
    expect(overlaps(a.memStart!, a.memEnd!, b.memStart!, b.memEnd!)).toBe(true);
    expect(c.memStart!).toBeGreaterThan(Math.min(a.memEnd!, b.memEnd!));
    expect(c.phases.some((p) => p.kind === 'mem-wait')).toBe(true);
    expect([F(sim, 0), F(sim, 2), F(sim, 4)]).toEqual([1, 2, 3]);
  });
});

describe('E: two accesses to the same block are serialized', () => {
  it('the second load waits, then hits on the filled block', () => {
    const sim = runChecked('tomasulo', ex('same-block').code, configForExample(ex('same-block')));
    const a = byText(sim, 'L.D F0, 0(R0)');
    const b = byText(sim, 'L.D F2, 8(R0)');
    expect(a.cacheHit).toBe(false);
    expect(b.memStart!).toBeGreaterThan(a.memEnd!);
    expect(b.cacheHit).toBe(true);
    expect(F(sim, 2)).toBe(2.5);
  });
});

describe('G/H/I: memory RAW / WAR / WAW (Lecture 13: issue waits on an address clash)', () => {
  it('G: RAW - a load to a pending store address is not issued until the store is done', () => {
    const sim = runChecked('tomasulo', ex('clash').code, configForExample(ex('clash')));
    const sd = byText(sim, 'S.D F2, 0(R1)');
    const ld = byText(sim, 'L.D F6, 0(R1)');
    expect(ld.issueCycle!).toBeGreaterThan(sd.writeCycle!);
    expect(F(sim, 6)).toBe(5);
    expect(F(sim, 10)).toBe(7);
  });
  it('H: WAR - a store to a pending load address waits; the load reads the old value', () => {
    const c = cfg((x) => {
      x.initialMemory = [{ address: 0, kind: 'double', value: 11 }];
      x.initialRegisters.F = { 2: 22 };
    });
    const sim = runChecked('tomasulo', 'L.D F0, 0(R0)\nS.D F2, 0(R0)', c);
    expect(byText(sim, 'S.D F2, 0(R0)').issueCycle!).toBeGreaterThan(byText(sim, 'L.D F0, 0(R0)').writeCycle!);
    expect(F(sim, 0)).toBe(11);
    expect(mem(sim, 0, 'double')).toBe(22);
  });
  it('I: WAW - a store to a pending store address waits; memory ends with the younger value', () => {
    const c = cfg((x) => (x.initialRegisters.F = { 2: 1, 4: 2 }));
    const sim = runChecked('tomasulo', 'S.D F2, 0(R0)\nS.D F4, 0(R0)', c);
    expect(byText(sim, 'S.D F4, 0(R0)').issueCycle!).toBeGreaterThan(byText(sim, 'S.D F2, 0(R0)').writeCycle!);
    expect(mem(sim, 0, 'double')).toBe(2);
  });
  it('a clash stall is recorded with its reason', () => {
    const sim = runEx('clash', 'tomasulo');
    expect(sim.stats().stallBreakdown['Issue: address clash']).toBeGreaterThan(0);
  });
});

describe('J: clashes are detected on overlapping bytes, not only equal addresses', () => {
  for (const mode of MODES) {
    it(mode, () => {
      const sim = runChecked(mode, ex('overlap').code, configForExample(ex('overlap')));
      expect(R(sim, 4)).toBe(1000);
      expect(R(sim, 5)).toBe(1000 + 7 * 4294967296);
      expect(R(sim, 6)).toBe(7);
    });
  }
  it('tomasulo: LW at 96 waits for SD at 96..103; LD waits for SW at 100..103', () => {
    const sim = runEx('overlap', 'tomasulo');
    expect(byText(sim, 'LW R4, 0(R1)').issueCycle!).toBeGreaterThan(byText(sim, 'SD R2, 0(R1)').writeCycle!);
    expect(byText(sim, 'LD R5, 0(R1)').issueCycle!).toBeGreaterThan(byText(sim, 'SW R3, 4(R1)').writeCycle!);
  });
});

describe('K: effective addresses are computed in program order', () => {
  it('a load whose base register is not ready blocks issue of younger instructions', () => {
    const c = cfg((x) => (x.initialMemory = [{ address: 0, kind: 'word', value: 64 }, { address: 64, kind: 'double', value: 3 }, { address: 128, kind: 'double', value: 4 }]));
    const sim = runChecked('tomasulo', 'LW R1, 0(R0)\nL.D F0, 0(R1)\nL.D F2, 128(R0)', c);
    const lw = byText(sim, 'LW R1, 0(R0)');
    const ld1 = byText(sim, 'L.D F0, 0(R1)');
    const ld2 = byText(sim, 'L.D F2, 128(R0)');
    expect(ld1.issueCycle!).toBeGreaterThanOrEqual(lw.writeCycle!);
    expect(ld2.issueCycle!).toBeGreaterThan(ld1.issueCycle!);
    expect(ld1.address).toBe(64);
    expect(sim.stats().stallBreakdown['Issue: base register not ready']).toBeGreaterThan(0);
    expect([F(sim, 0), F(sim, 2)]).toEqual([3, 4]);
  });
});

describe('L: cache timing (hit 2, miss 2 + 7 = 9)', () => {
  for (const mode of MODES) {
    it(mode, () => {
      const c = cfg((x) => {
        x.cache.hitLatency = 2;
        x.cache.missPenalty = 7;
      });
      const sim = runChecked(mode, 'L.D F0, 0(R0)\nADD.D F4, F0, F0\nL.D F2, 8(R0)', c);
      const miss = byText(sim, 'L.D F0, 0(R0)');
      const hit = byText(sim, 'L.D F2, 8(R0)');
      expect(miss.cacheHit).toBe(false);
      expect(miss.memEnd! - miss.memStart! + 1).toBe(9);
      expect(hit.cacheHit).toBe(true);
      expect(hit.memEnd! - hit.memStart! + 1).toBe(2);
      const st = sim.stats();
      expect([st.cacheHits, st.cacheMisses]).toEqual([1, 1]);
    });
  }
});

describe('M: a 1-line cache cannot serve two blocks at once', () => {
  it('the second access waits instead of evicting the busy block', () => {
    const c = configForExample(ex('mem-ports'), cfg((x) => (x.cache.size = 16)));
    const sim = runChecked('tomasulo', ex('mem-ports').code, c);
    const loads = sim.insts.filter((i) => i.cls === 'load');
    for (let k = 1; k < loads.length; k++) expect(loads[k].memStart!).toBeGreaterThan(loads[k - 1].memEnd!);
    expect([F(sim, 0), F(sim, 2), F(sim, 4)]).toEqual([1, 2, 3]);
  });
});

describe('N: predictor starts at 11 (default, after reset, in both architectures)', () => {
  it('default configuration', () => expect(cfg().predictorInitial).toBe(3));
  for (const mode of MODES) {
    it(mode, () => {
      const p = parseProgram(ex('official').code).program!;
      const c = configForExample(ex('official'));
      const a = createSimulator(mode, p, c);
      expect(a.snapshot().predictor.counter).toBe(3);
      while (!a.done) a.step();
      expect(a.snapshot().predictor.counter).toBe(2);
      // reset = a fresh simulator: counter back to 11
      expect(createSimulator(mode, p, c).snapshot().predictor.counter).toBe(3);
      // switching architecture also starts from 11
      expect(createSimulator(mode === 'tomasulo' ? 'pipeline' : 'tomasulo', p, c).snapshot().predictor.counter).toBe(3);
    });
  }
});

describe('O: loop, last branch mispredicted, wrong-path store discarded', () => {
  const src = 'ADDI R1, R0, #0\nADDI R2, R0, #4\nLOOP: ADDI R1, R1, #1\nSW R1, 100(R0)\nBNE R1, R2, LOOP\nADDI R3, R0, #9';
  for (const mode of MODES) {
    it(mode, () => {
      const c = cfg();
      const sim = runChecked(mode, src, c);
      expectSameAsReference(sim, src, c);
      expect(R(sim, 1)).toBe(4);
      expect(R(sim, 3)).toBe(9);
      expect(mem(sim, 100, 'word')).toBe(4); // the wrong-path SW would have written 5
      const st = sim.stats();
      expect(st.branches).toBe(4);
      expect(st.mispredictions).toBe(1);
      expect(sim.snapshot().predictor.counter).toBe(2); // 11 -> 11 -> 11 -> 11 -> 10
      expect(sim.events.some((e) => e.type === 'mispredict')).toBe(true); // wrong path flushed
    });
  }
});

describe('Q: official project example (course memory values)', () => {
  const stats: Record<string, number> = {};
  for (const mode of MODES) {
    it(mode, () => {
      const e = ex('official');
      const c = configForExample(e);
      const sim = runChecked(mode, e.code, c);
      expectSameAsReference(sim, e.code, c);
      expect([R(sim, 1), R(sim, 2)]).toEqual([32, 32]);
      // memory starts with the course values 4, 2, 3, 6 (updated clarifications); Y = X * 2 + 1
      expect([F(sim, 0), F(sim, 2)]).toEqual([6, 13]);
      expect([0, 8, 16, 24].map((a) => mem(sim, a, 'double'))).toEqual([9, 5, 7, 13]);
      const st = sim.stats();
      expect(st.completed).toBe(26);
      expect(st.branches).toBe(4);
      expect(st.mispredictions).toBe(1);
      expect(sim.snapshot().predictor.counter).toBe(2);
      stats[mode] = st.cycles;
    });
  }
  it('Tomasulo needs fewer cycles than the in-order pipeline', () => {
    expect(stats.tomasulo).toBeLessThan(stats.pipeline);
  });
});

describe('R: Lecture 13 loop (SUBI / BNEZ, R1 = 80, F2 = 1.33)', () => {
  for (const mode of MODES) {
    it(mode, () => {
      const e = ex('lecture13');
      const c = configForExample(e);
      const sim = runChecked(mode, e.code, c);
      const ref = expectSameAsReference(sim, e.code, c);
      expect(R(sim, 1)).toBe(0);
      expect(F(sim, 2)).toBe(1.33);
      const st = sim.stats();
      expect(st.branches).toBe(10);
      expect(st.mispredictions).toBe(1);
      expect(ref.branchOutcomes.filter((t) => t)).toHaveLength(9);
      // every element was multiplied by 1.33 (memory starts random 1..10)
      const before = referenceRun(parseProgram('ADDI R0, R0, #0').program!, c).memory;
      for (let a = 8; a <= 80; a += 8) expect(mem(sim, a, 'double')).toBeCloseTo(readValue(before, a, 'double') * 1.33, 10);
    });
  }
});

describe('S: renaming and CDB regression (Tomasulo)', () => {
  it('a waiting operand records the producing station tag', () => {
    const sim = runEx('raw', 'tomasulo');
    const mul = byText(sim, 'MUL.D F2, F0, F4');
    expect(mul.sources.find((s) => s.reg === 'F0')!.tag).toBe('Load1');
    expect(mul.sources.find((s) => s.reg === 'F4')!.tag).toBeNull();
  });
  it('the CDB carries one result per cycle; losers wait and are counted', () => {
    const sim = runChecked('tomasulo', ex('cdb').code, configForExample(ex('cdb')));
    expect(sim.stats().cdbConflicts).toBeGreaterThan(0);
    expect(sim.insts.some((i) => i.phases.some((p) => p.kind === 'wait-cdb'))).toBe(true);
    expect(F(sim, 8)).toBe(10);
  });
  it('WAR through registers: the older reader keeps its copied value', () => {
    const sim = runEx('war', 'tomasulo');
    expect(F(sim, 6)).toBe(6);
    expect(F(sim, 8)).toBe(7);
  });
  it('a full reservation-station group stalls issue (structural hazard)', () => {
    const sim = runEx('rs-full', 'tomasulo');
    expect(sim.stats().stallBreakdown['Issue: no free station']).toBeGreaterThan(0);
  });
  it('latencies come from the configuration', () => {
    const a = run('MUL.D F2, F0, F4', cfg());
    const b = run('MUL.D F2, F0, F4', cfg((c) => (c.latencies.fpMul = 4)));
    expect(a.cycle - b.cycle).toBe(6);
  });
  it('mispredicted branch: wrong-path instructions are flushed without effect', () => {
    const sim = runChecked('tomasulo', ex('mispredict').code, configForExample(ex('mispredict')));
    expect(sim.stats().mispredictions).toBe(1);
    expect(mem(sim, 16, 'double')).toBe(100);
  });
  it('out-of-range accesses and infinite loops stop with a clear error', () => {
    expect(run('L.D F0, 2000(R0)').error).toMatch(/out of range/);
    const sim = run('ADDI R1, R0, #1\nLOOP: ADDI R2, R2, #1\nBNE R1, R0, LOOP', cfg((c) => (c.maxCycles = 200)));
    expect(sim.haltReason).toBe('cycle-limit');
  });
});

/* ------------------------------------------------------------------ */
describe('T: differential testing against the sequential reference', () => {
  describe('every built-in example, both architectures', () => {
    for (const e of EXAMPLES) {
      for (const mode of MODES) {
        it(`${e.id} (${mode})`, () => {
          const c = configForExample(e);
          const sim = runChecked(mode, e.code, c);
          expect(sim.haltReason).toBe('completed');
          expectSameAsReference(sim, e.code, c);
          const snap = sim.snapshot();
          for (const [i, v] of Object.entries(e.expect.R ?? {})) expect(snap.regs.R[Number(i)].value, `R${i}`).toBe(BigInt(v));
          for (const [i, v] of Object.entries(e.expect.F ?? {})) expect(snap.regs.F[Number(i)].value, `F${i}`).toBeCloseTo(v, 6);
          for (const m of e.expect.memory ?? []) expect(readValue(snap.memory, m.address, m.kind), `mem[${m.address}]`).toBeCloseTo(m.value, 6);
        });
      }
    }
  });

  /** Random program: a straight-line block inside a small countdown loop. */
  function randomProgram(seed: number): string {
    let s = seed;
    const rnd = (n: number) => {
      s = (s * 1103515245 + 12345) % 2147483648;
      return s % n;
    };
    const f = () => `F${rnd(8) * 2}`;
    const ri = () => `R${1 + rnd(5)}`;
    const base = () => `R${10 + rnd(3)}`; // R10..R12 are never written
    const off = () => rnd(6) * 8;
    const lines: string[] = [`ADDI R9, R0, #${1 + rnd(3)}`, 'LOOP:'];
    const n = 6 + rnd(10);
    for (let k = 0; k < n; k++) {
      const pick = [
        () => `ADD.D ${f()}, ${f()}, ${f()}`,
        () => `SUB.D ${f()}, ${f()}, ${f()}`,
        () => `MUL.D ${f()}, ${f()}, ${f()}`,
        () => `DIV.D ${f()}, ${f()}, ${f()}`,
        () => `ADDI ${ri()}, ${ri()}, #${rnd(20) - 5}`,
        () => `SUBI ${ri()}, ${ri()}, #${rnd(9)}`,
        () => `L.D ${f()}, ${off()}(${base()})`,
        () => `S.D ${f()}, ${off()}(${base()})`,
        () => `LW ${ri()}, ${off() + 4 * rnd(2)}(${base()})`,
        () => `SW ${ri()}, ${off() + 4 * rnd(2)}(${base()})`,
        () => `LD ${ri()}, ${off()}(${base()})`,
        () => `SD ${ri()}, ${off()}(${base()})`,
      ][rnd(12)];
      lines.push(pick());
    }
    lines.push('SUBI R9, R9, #1', 'BNEZ R9, LOOP', `ADD.D F14, ${f()}, ${f()}`);
    return lines.join('\n');
  }

  for (let seed = 1; seed <= 40; seed++) {
    it(`random program #${seed}`, () => {
      const src = randomProgram(seed * 7919);
      const c = cfg((x) => {
        x.initialRegisters = { R: { 10: 0, 11: 16, 12: 40 }, F: { 0: 1.5, 2: 2, 4: 3, 6: -1, 8: 0.5, 10: 4, 12: 7, 14: 9 } };
        x.cache.size = 32; // small cache: evictions and port conflicts
        x.memorySeed = seed;
        x.latencies.fpDiv = 1 + (seed % 7);
      });
      for (const mode of MODES) {
        const sim = runChecked(mode, src, c);
        expect(sim.haltReason, src).toBe('completed');
        expectSameAsReference(sim, src, c);
      }
    });
  }
});
