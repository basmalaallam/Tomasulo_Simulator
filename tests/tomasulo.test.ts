import { describe, expect, it } from 'vitest';
import { configForExample, EXAMPLES } from '../src/data/programs';
import { createSimulator } from '../src/engine/simulator';
import { parseProgram } from '../src/engine/parser/parser';
import { byText, cfg, F, mem, R, run } from './helpers';

const ex = (id: string) => EXAMPLES.find((e) => e.id === id)!;

describe('Tomasulo timing (documented cycle rules)', () => {
  it('RAW chain: issue / execute / write cycles are exact', () => {
    const sim = run(ex('raw').code, configForExample(ex('raw')));
    const ld = byText(sim, 'L.D F0, 0(R1)');
    expect([ld.issueCycle, ld.addrStart, ld.memStart, ld.memEnd, ld.writeCycle]).toEqual([1, 2, 3, 13, 14]);
    expect(ld.cacheHit).toBe(false);
    const mul = byText(sim, 'MUL.D F2, F0, F4');
    expect([mul.issueCycle, mul.execStart, mul.execEnd, mul.writeCycle]).toEqual([2, 15, 24, 25]);
    const add = byText(sim, 'ADD.D F6, F2, F8');
    expect([add.issueCycle, add.execStart, add.execEnd, add.writeCycle]).toEqual([3, 26, 27, 28]);
    const sd = byText(sim, 'S.D F6, 8(R1)');
    expect(sd.addrEnd).toBe(5);
    expect(sd.memStart).toBe(29); // waits for F6 (CDB in 28)
    expect(sd.cacheHit).toBe(true); // address 24 is in block 1 (16..31), loaded by the L.D
    expect(sd.writeCycle).toBe(30);
    expect(sim.cycle).toBe(30);
    expect(sim.haltReason).toBe('completed');
  });

  it('records the producing tag of a waiting operand (renaming)', () => {
    const sim = run(ex('raw').code, configForExample(ex('raw')));
    const mul = byText(sim, 'MUL.D F2, F0, F4');
    expect(mul.sources.find((s) => s.reg === 'F0')!.tag).toBe('Load1');
    expect(mul.sources.find((s) => s.reg === 'F0')!.producerId).toBe(1);
    expect(mul.sources.find((s) => s.reg === 'F4')!.tag).toBeNull();
  });

  it('functional unit latencies come from the configuration', () => {
    const a = run('MUL.D F2, F0, F4', cfg());
    const b = run('MUL.D F2, F0, F4', cfg((c) => (c.latencies.fpMul = 4)));
    expect(byText(a, 'MUL.D F2, F0, F4').execEnd).toBe(11);
    expect(byText(b, 'MUL.D F2, F0, F4').execEnd).toBe(5);
    expect(a.cycle - b.cycle).toBe(6);
  });

  it('CDB arbitration: oldest first, losers retry next cycle', () => {
    const sim = run(ex('cdb').code, configForExample(ex('cdb')));
    expect(byText(sim, 'ADD.D F2, F0, F4').writeCycle).toBe(5);
    expect(byText(sim, 'ADDI R2, R0, #2').completedCycle).toBe(4);
    expect(byText(sim, 'ADDI R2, R0, #2').writeCycle).toBe(6);
    expect(byText(sim, 'SUB.D F6, F0, F4').writeCycle).toBe(7);
    expect(byText(sim, 'ADDI R3, R0, #3').writeCycle).toBe(8);
    expect(sim.stats().cdbConflicts).toBe(2);
    // at most one broadcast per cycle
    const writes = sim.insts.filter((i) => i.writeCycle !== null && i.cls !== 'store').map((i) => i.writeCycle);
    expect(new Set(writes).size).toBe(writes.length);
  });

  it('CDB with two buses publishes both results in the same cycle', () => {
    const sim = run(ex('cdb').code, configForExample(ex('cdb'), cfg((c) => (c.cdbCount = 2))));
    expect(byText(sim, 'ADDI R2, R0, #2').writeCycle).toBe(5);
    expect(sim.stats().cdbConflicts).toBe(0);
  });

  it('"first-completed" CDB policy is selectable', () => {
    // MUL.D (#1) completes in 5; ADD.D (#2) and ADDI (#3) both complete in 4.
    // Cycle 5: #2 wins (tie -> older), #3 waits. Cycle 6: #1 (done 5) vs #3 (done 4).
    const src = 'MUL.D F2, F0, F4\nADD.D F6, F0, F4\nADDI R1, R0, #1';
    const mk = (policy: 'oldest' | 'first-completed') =>
      cfg((x) => {
        x.latencies.fpMul = 4;
        x.latencies.fpAdd = 2;
        x.cdbPolicy = policy;
      });
    const oldest = run(src, mk('oldest'));
    expect(byText(oldest, 'MUL.D F2, F0, F4').writeCycle).toBe(6);
    expect(byText(oldest, 'ADDI R1, R0, #1').writeCycle).toBe(7);
    const first = run(src, mk('first-completed'));
    expect(byText(first, 'ADDI R1, R0, #1').writeCycle).toBe(6);
    expect(byText(first, 'MUL.D F2, F0, F4').writeCycle).toBe(7);
  });

  it('structural hazard: issue stalls while all stations are busy', () => {
    const sim = run(ex('rs-full').code, configForExample(ex('rs-full')));
    const third = sim.insts[2];
    expect(third.text).toBe('MUL.D F8, F0, F4');
    expect(third.issueCycle).toBe(13); // Mul1 freed in 12, reusable from 13
    expect(third.stallCycles).toBe(10);
    expect(sim.insts[3].issueCycle).toBe(14); // in-order issue
    expect(sim.stats().stallCycles).toBe(10);
  });

  it('a station freed by write-result becomes available in the next cycle', () => {
    const sim = run('ADDI R1, R0, #1\nADDI R2, R0, #2', cfg((c) => (c.stations.int = 1)));
    expect(byText(sim, 'ADDI R1, R0, #1').writeCycle).toBe(3);
    expect(byText(sim, 'ADDI R2, R0, #2').issueCycle).toBe(4);
  });

  it('WAW: the younger writer owns the register, the older result is not written', () => {
    const sim = run(ex('waw').code, configForExample(ex('waw')));
    expect(F(sim, 2)).toBe(7);
    expect(F(sim, 10)).toBe(10);
    const div = byText(sim, 'DIV.D F2, F0, F4');
    const add = byText(sim, 'ADD.D F2, F6, F8');
    expect(add.writeCycle!).toBeLessThan(div.writeCycle!);
  });

  it('WAR: the older reader keeps its copied operand', () => {
    const sim = run(ex('war').code, configForExample(ex('war')));
    expect(F(sim, 6)).toBe(6);
    expect(F(sim, 8)).toBe(7);
    const sub = byText(sim, 'SUB.D F8, F10, F12');
    const add = byText(sim, 'ADD.D F6, F2, F8');
    expect(sub.writeCycle!).toBeLessThan(add.execStart!); // SUB wrote F8 long before ADD executed
  });

  it('R0 stays zero', () => {
    const sim = run('ADDI R0, R0, #5\nADDI R1, R0, #1');
    expect(R(sim, 0)).toBe(0);
    expect(R(sim, 1)).toBe(1);
  });

  it('register file initial values are used', () => {
    const sim = run('ADD.D F2, F4, F6\nADDI R3, R7, #1', cfg((c) => (c.initialRegisters = { R: { 7: 41 }, F: { 4: 1.25, 6: 2 } })));
    expect(F(sim, 2)).toBe(3.25);
    expect(R(sim, 3)).toBe(42);
  });
});

describe('Tomasulo memory ordering and address clashes', () => {
  it('store-to-load forwarding to the same address', () => {
    const sim = run(ex('clash').code, configForExample(ex('clash')));
    const ld = byText(sim, 'L.D F6, 0(R1)');
    expect(ld.forwardedFrom).toBe(byText(sim, 'S.D F2, 0(R1)').id);
    expect(F(sim, 6)).toBe(5);
    expect(F(sim, 10)).toBe(7);
    expect(mem(sim, 64, 'double')).toBe(5);
    // the load could not access memory before the store's data existed
    expect(ld.memStart!).toBeGreaterThan(byText(sim, 'DIV.D F2, F0, F4').writeCycle! - 1);
  });

  it('partial overlap waits for the store to commit instead of forwarding', () => {
    const sim = run(ex('overlap').code, configForExample(ex('overlap')));
    const ld = byText(sim, 'LD R5, 0(R1)');
    const sw = byText(sim, 'SW R3, 4(R1)');
    expect(ld.forwardedFrom).toBeNull();
    expect(ld.memStart!).toBeGreaterThanOrEqual(sw.writeCycle!);
    expect(R(sim, 5)).toBe(1000 + 7 * 4294967296);
    expect(byText(sim, 'LW R4, 0(R1)').forwardedFrom).toBe(byText(sim, 'SD R2, 0(R1)').id);
    expect(byText(sim, 'LW R6, 4(R1)').forwardedFrom).toBe(sw.id);
    // WAW through memory: SW commits after SD
    expect(sw.writeCycle!).toBeGreaterThan(byText(sim, 'SD R2, 0(R1)').writeCycle!);
  });

  it('a younger store does not overwrite memory before an older load reads it (WAR)', () => {
    const sim = run('L.D F0, 0(R0)\nS.D F2, 0(R0)', cfg((c) => {
      c.initialMemory = [{ address: 0, kind: 'double', value: 11 }];
      c.initialRegisters.F = { 2: 22 };
    }));
    expect(F(sim, 0)).toBe(11);
    expect(mem(sim, 0, 'double')).toBe(22);
    const ld = byText(sim, 'L.D F0, 0(R0)');
    const sd = byText(sim, 'S.D F2, 0(R0)');
    expect(sd.memStart!).toBeGreaterThan(ld.memStart!);
  });

  it('a load waits while an older store address is unknown', () => {
    const src = 'LW R1, 0(R0)\nS.D F2, 0(R1)\nL.D F4, 64(R0)';
    const sim = run(src, cfg((c) => {
      c.initialMemory = [{ address: 0, kind: 'word', value: 64 }, { address: 64, kind: 'double', value: -1 }];
      c.initialRegisters.F = { 2: 9 };
    }));
    expect(F(sim, 4)).toBe(9);
    const sd = byText(sim, 'S.D F2, 0(R1)');
    const ld = byText(sim, 'L.D F4, 64(R0)');
    expect(ld.memStart!).toBeGreaterThan(sd.addrEnd!);
  });

  it('memory accesses out of range halt with a clear error', () => {
    const sim = run('L.D F0, 2000(R0)');
    expect(sim.haltReason).toBe('error');
    expect(sim.error).toMatch(/out of range/);
  });
});

describe('Tomasulo branches', () => {
  it('misprediction flushes wrong-path instructions without side effects', () => {
    const e = ex('mispredict');
    const sim = run(e.code, configForExample(e));
    const st = sim.stats();
    expect(st.mispredictions).toBe(1);
    const flushed = sim.insts.filter((i) => i.state === 'flushed');
    expect(flushed.length).toBeGreaterThanOrEqual(2);
    for (const f of flushed) {
      expect(f.execStart).toBeNull(); // never executed
      expect(f.writeCycle).toBeNull();
    }
    expect(R(sim, 5)).toBe(0);
    expect(R(sim, 7)).toBe(0);
    expect(R(sim, 6)).toBe(66);
    const regs = sim.snapshot().regs;
    expect([...regs.R, ...regs.F].every((r) => r.qi === null)).toBe(true);
    // the flush happens in the cycle in which the branch resolves
    const bne = byText(sim, 'BNE R1, R2, TARGET');
    expect(flushed.every((f) => f.flushedCycle === bne.execEnd)).toBe(true);
    // the correct-path instruction issues in the next cycle
    expect(byText(sim, 'ADDI R6, R0, #66').issueCycle).toBe(bne.execEnd! + 1);
  });

  it('younger instructions wait for an unresolved branch before executing', () => {
    const e = ex('mispredict');
    const sim = run(e.code, configForExample(e, cfg((c) => (c.predictorInitial = 3))));
    expect(sim.stats().mispredictions).toBe(0);
    const bne = byText(sim, 'BNE R1, R2, TARGET');
    const target = byText(sim, 'ADDI R6, R0, #66');
    expect(target.issueCycle!).toBeLessThan(bne.execEnd!);
    expect(target.execStart!).toBeGreaterThan(bne.execEnd!);
    expect(target.phases.some((p) => p.kind === 'wait-branch')).toBe(true);
  });

  it('official loop: 4 iterations, 2 mispredictions with a WNT predictor', () => {
    const e = ex('official');
    const sim = run(e.code, configForExample(e));
    const st = sim.stats();
    expect(st.branches).toBe(4);
    expect(st.mispredictions).toBe(2);
    expect(sim.insts.filter((i) => i.state === 'finished' && i.opcode === 'L.D')).toHaveLength(4);
    expect(sim.snapshot().predictor.entries[7].counter).toBe(2);
  });

  it('infinite loops stop at the safety limit', () => {
    const sim = run('ADDI R1, R0, #1\nLOOP: ADDI R2, R2, #1\nBNE R1, R0, LOOP', cfg((c) => (c.maxCycles = 200)));
    expect(sim.haltReason).toBe('cycle-limit');
    expect(sim.cycle).toBe(200);
    expect(sim.error).toMatch(/safety limit/);
  });
});

describe('snapshots', () => {
  it('snapshots are independent copies of the state', () => {
    const e = ex('raw');
    const p = parseProgram(e.code).program!;
    const sim = createSimulator('tomasulo', p, configForExample(e));
    sim.step();
    const s1 = sim.snapshot();
    sim.step();
    const s2 = sim.snapshot();
    expect(s1.cycle).toBe(1);
    expect(s2.cycle).toBe(2);
    if (s1.mode === 'tomasulo' && s2.mode === 'tomasulo') {
      expect(s1.stations.load[0].busy).toBe(true);
      expect(s1.stations.fpMul[0].busy).toBe(false);
      expect(s2.stations.fpMul[0].busy).toBe(true);
      expect(s1.regs.F[2].qi).toBeNull();
      expect(s2.regs.F[2].qi).toBe('Mul1');
    }
  });
});
