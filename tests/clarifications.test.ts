/**
 * Checks for the UPDATED project clarifications (December 2026).
 * Every section of the clarifications document has at least one test here or
 * in compliance.test.ts (noted in the comments).
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/engine/config';
import { fmtNum } from '../src/engine/common';
import { COURSE_MEMORY, createMemory } from '../src/engine/memory/memory';
import { parseProgram } from '../src/engine/parser/parser';
import { createSimulator } from '../src/engine/simulator';
import type { SimMode } from '../src/engine/types';
import { cfg, F, mem, R, run } from './helpers';

const MODES: SimMode[] = ['tomasulo', 'pipeline'];
/** The 8 bytes of an IEEE-754 double, little-endian (lowest address first). */
const bytesOf = (v: number) => Array.from(new Uint8Array(new Float64Array([v]).buffer));

describe('4.1 memory initialization: first 80 bytes = 4, 2, 3, 6, 5, 10, 7, 8, 9, 9', () => {
  it('is the default', () => {
    expect(DEFAULT_CONFIG.randomMemory).toBe('course');
    expect(COURSE_MEMORY).toEqual([4, 2, 3, 6, 5, 10, 7, 8, 9, 9]);
  });

  it('each value occupies 8 consecutive bytes with its exact binary representation', () => {
    const m = createMemory(1024, [], 'course');
    COURSE_MEMORY.forEach((v, i) => {
      expect(Array.from(m.slice(i * 8, i * 8 + 8)), `bytes ${i * 8}-${i * 8 + 7}`).toEqual(bytesOf(v));
    });
    // e.g. 4.00 = 0x4010000000000000 -> bytes 00 00 00 00 00 00 10 40
    expect(Array.from(m.slice(0, 8))).toEqual([0, 0, 0, 0, 0, 0, 0x10, 0x40]);
    expect(Array.from(m.slice(80)).every((b) => b === 0)).toBe(true);
  });

  for (const mode of MODES) {
    it(`both architectures start with exactly this memory (${mode})`, () => {
      const p = parseProgram('ADDI R1, R0, #0').program!;
      const sim = createSimulator(mode, p, cfg());
      expect(Array.from(sim.snapshot().memory)).toEqual(Array.from(createMemory(1024, [], 'course')));
    });
  }
});

describe('4. memory changes keep the binary representation', () => {
  for (const mode of MODES) {
    it(`a store changing 16-23 from 3.00 to 6.00 writes the bytes of 6.00 (${mode})`, () => {
      const sim = run('L.D F1, 16(R0)\nADD.D F1, F1, F1\nS.D F1, 16(R0)', cfg(), mode);
      const m = sim.snapshot().memory;
      expect(Array.from(m.slice(16, 24))).toEqual(bytesOf(6));
      expect(Array.from(m.slice(16, 24))).toEqual([0, 0, 0, 0, 0, 0, 0x18, 0x40]);
      expect(Array.from(m.slice(8, 16))).toEqual(bytesOf(2)); // neighbours untouched
      expect(Array.from(m.slice(24, 32))).toEqual(bytesOf(6));
    });
  }
});

describe('4. FP register file shows decimal values', () => {
  for (const mode of MODES) {
    it(`loading the first memory value into F1 shows 4.00 (${mode})`, () => {
      const sim = run('L.D F1, 0(R0)', cfg(), mode);
      expect(F(sim, 1)).toBe(4);
      expect(fmtNum(sim.snapshot().regs.F[1].value)).toBe('4.00');
    });
  }
  it('format: decimals for FP, plain integers for R', () => {
    expect([fmtNum(4), fmtNum(10), fmtNum(0.5), fmtNum(1.33), fmtNum(-2.5), fmtNum(1 / 3)]).toEqual(['4.00', '10.00', '0.50', '1.33', '-2.50', '0.333333']);
    expect(fmtNum(32n)).toBe('32');
  });
});

describe('3.7 the user can preload integer and FP registers', () => {
  for (const mode of MODES) {
    it(mode, () => {
      const c = cfg((x) => (x.initialRegisters = { R: { 1: 40, 7: -3 }, F: { 2: 1.5, 30: 2.25 } }));
      const sim = run('ADDI R2, R1, #2\nADD.D F4, F2, F30\nADDI R3, R7, #0', c, mode);
      expect([R(sim, 1), R(sim, 2), R(sim, 3)]).toEqual([40, 42, -3]);
      expect([F(sim, 2), F(sim, 30), F(sim, 4)]).toEqual([1.5, 2.25, 3.75]);
    });
  }
});

describe('3.3 one branch, preceded by the integer instruction that updates the loop index', () => {
  // The evaluation code: an integer instruction keeps the loop index, then one branch.
  const src = 'ADDI R1, R0, #0\nADDI R2, R0, #80\nLOOP: L.D F0, 0(R1)\nADD.D F4, F4, F0\nADDI R1, R1, #8\nBNE R1, R2, LOOP';
  for (const mode of MODES) {
    it(`sums the 10 course values; predictor 11, one misprediction, ends at 10 (${mode})`, () => {
      const sim = run(src, cfg(), mode);
      expect(sim.error).toBeNull();
      expect(F(sim, 4)).toBe(4 + 2 + 3 + 6 + 5 + 10 + 7 + 8 + 9 + 9);
      const st = sim.stats();
      expect([st.branches, st.mispredictions]).toEqual([10, 1]);
      expect(sim.snapshot().predictor.counter).toBe(2);
      expect(mem(sim, 72, 'double')).toBe(9); // memory unchanged by loads
    });
  }
});

describe('3.1 the cache is empty at the start', () => {
  for (const mode of MODES) {
    it(mode, () => {
      const sim = createSimulator(mode, parseProgram('L.D F0, 0(R0)').program!, cfg());
      expect(sim.snapshot().cache.lines.every((l) => !l.valid)).toBe(true);
    });
  }
});
