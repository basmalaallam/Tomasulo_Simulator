import { describe, expect, it } from 'vitest';
import { configForExample, EXAMPLES } from '../src/data/programs';
import { readValue } from '../src/engine/memory/memory';
import { byText, cfg, R, run } from './helpers';

describe('regular in-order pipeline', () => {
  it('forwards ALU results to the next instruction', () => {
    const sim = run('ADDI R1, R0, #5\nADDI R2, R1, #1', cfg(), 'pipeline');
    const b = byText(sim, 'ADDI R2, R1, #1');
    expect([b.fetchCycle, b.issueCycle, b.execStart, b.memStart, b.writeCycle]).toEqual([2, 3, 4, 5, 6]);
    expect(R(sim, 2)).toBe(6);
    expect(sim.cycle).toBe(6);
  });

  it('without forwarding the consumer waits until after WB', () => {
    const sim = run('ADDI R1, R0, #5\nADDI R2, R1, #1', cfg((c) => (c.pipelineForwarding = false)), 'pipeline');
    const b = byText(sim, 'ADDI R2, R1, #1');
    expect(b.execStart).toBe(6);
    expect(b.stallCycles).toBe(2);
    expect(sim.cycle).toBe(8);
  });

  it('load-use hazard waits for the cache miss', () => {
    const sim = run('LW R1, 0(R0)\nADDI R2, R1, #1', cfg((c) => (c.initialMemory = [{ address: 0, kind: 'word', value: 4 }])), 'pipeline');
    const lw = byText(sim, 'LW R1, 0(R0)');
    expect([lw.memStart, lw.memEnd, lw.writeCycle]).toEqual([4, 14, 15]);
    expect(byText(sim, 'ADDI R2, R1, #1').execStart).toBe(15);
    expect(R(sim, 2)).toBe(5);
  });

  it('a long FP operation blocks the single EX unit (structural hazard)', () => {
    const sim = run('DIV.D F2, F0, F4\nADD.D F6, F8, F10', cfg(), 'pipeline');
    const add = byText(sim, 'ADD.D F6, F8, F10');
    expect(add.execStart).toBe(byText(sim, 'DIV.D F2, F0, F4').execEnd! + 1);
    expect(sim.stats().stallBreakdown['Structural stalls (EX busy)']).toBeGreaterThan(0);
  });

  it('mispredicted branches flush IF/ID only', () => {
    const e = EXAMPLES.find((x) => x.id === 'mispredict')!;
    const sim = run(e.code, configForExample(e), 'pipeline');
    expect(sim.stats().mispredictions).toBe(1);
    for (const f of sim.insts.filter((i) => i.state === 'flushed')) {
      expect(f.execStart).toBeNull();
    }
    expect(R(sim, 5)).toBe(0);
    expect(R(sim, 6)).toBe(66);
  });

  it('Tomasulo is faster than the in-order pipeline on independent long operations', () => {
    const src = 'DIV.D F2, F0, F4\nMUL.D F6, F8, F10\nADD.D F12, F14, F16\nADDI R1, R0, #1';
    expect(run(src).cycle).toBeLessThan(run(src, cfg(), 'pipeline').cycle);
  });
});

describe('built-in example programs produce the expected architectural state', () => {
  for (const ex of EXAMPLES) {
    for (const mode of ['tomasulo', 'pipeline'] as const) {
      it(`${ex.id} (${mode})`, () => {
        const sim = run(ex.code, configForExample(ex), mode);
        expect(sim.error, sim.error ?? '').toBeNull();
        expect(sim.haltReason).toBe('completed');
        const snap = sim.snapshot();
        for (const [i, v] of Object.entries(ex.expect.R ?? {})) expect(snap.regs.R[Number(i)].value, `R${i}`).toBe(v);
        for (const [i, v] of Object.entries(ex.expect.F ?? {})) expect(snap.regs.F[Number(i)].value, `F${i}`).toBeCloseTo(v, 6);
        for (const m of ex.expect.memory ?? []) expect(readValue(snap.memory, m.address, m.kind), `mem[${m.address}]`).toBeCloseTo(m.value, 6);
        expect([...snap.regs.R, ...snap.regs.F].every((r) => r.qi === null)).toBe(true);
      });
    }
  }
});
