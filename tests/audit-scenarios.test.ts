/**
 * Audit scenarios: delayed stores (WAR on the store's data register),
 * misaligned accesses that span two cache blocks, and integer precision.
 * Every engine result is also compared with the sequential reference.
 */
import { describe, expect, it } from 'vitest';
import { accessCache, createCache } from '../src/engine/cache/cache';
import { validateConfig } from '../src/engine/config';
import { parseProgram } from '../src/engine/parser/parser';
import type { SimConfig, SimMode, Simulator } from '../src/engine/types';
import { byText, cfg, mem, R, Rbig, run } from './helpers';
import { referenceRun } from './reference';

const MODES: SimMode[] = ['tomasulo', 'pipeline'];

function sameAsReference(sim: Simulator, src: string, c: SimConfig) {
  expect(sim.error, sim.error ?? '').toBeNull();
  const ref = referenceRun(parseProgram(src).program!, c);
  const s = sim.snapshot();
  for (const k of ['R', 'F'] as const) for (let r = 0; r < 32; r++) expect(s.regs[k][r].value, `${k}${r}`).toBe(ref.regs[k][r].value);
  expect(Array.from(s.memory)).toEqual(Array.from(ref.memory));
}

// ---------------------------------------------------------------- 1, 2
describe('delayed store keeps the value of its source at its place in program order', () => {
  // The L.D misses (11 cycles of MEM), so the store waits in EX for the single
  // memory port. Meanwhile the younger instruction overwrites the store's
  // source register. The store must still write the OLD value (7).
  const fp = 'L.D F4, 0(R0)\nS.D F2, 8(R0)\nADD.D F2, F6, F8';
  const int = 'L.D F4, 0(R0)\nSW R2, 8(R0)\nADDI R2, R0, #30';
  const c = cfg((x) => {
    x.randomMemory = 'zero';
    x.initialRegisters = { R: { 2: 7 }, F: { 2: 7, 6: 10, 8: 20 } };
  });
  for (const mode of MODES) {
    it(`1. FP store (${mode})`, () => {
      const sim = run(fp, c, mode);
      if (mode === 'pipeline') expect(byText(sim, 'ADD.D F2, F6, F8').writeCycle!).toBeLessThan(byText(sim, 'S.D F2, 8(R0)').memStart!); // the hazard really happens
      expect(mem(sim, 8, 'double')).toBe(7);
      sameAsReference(sim, fp, c);
    });
    it(`2. integer store (${mode})`, () => {
      const sim = run(int, c, mode);
      if (mode === 'pipeline') expect(byText(sim, 'ADDI R2, R0, #30').writeCycle!).toBeLessThan(byText(sim, 'SW R2, 8(R0)').memStart!);
      expect(mem(sim, 8, 'word')).toBe(7);
      expect(R(sim, 2)).toBe(30);
      sameAsReference(sim, int, c);
    });
  }

  // Related: the store's data comes from a slow OLDER producer, and a younger
  // instruction writes the same register afterwards.
  const cases: [string, string, number][] = [
    ['delayed FP producer', 'DIV.D F2, F6, F8\nS.D F2, 8(R0)\nADD.D F2, F6, F6', 0.5],
    ['delayed load producer', 'L.D F4, 64(R0)\nLD R2, 0(R0)\nSD R2, 8(R0)\nADDI R2, R0, #30', 7],
    ['younger overwrite of a forwarded integer', 'ADDI R2, R0, #5\nL.D F4, 64(R0)\nSW R2, 8(R0)\nADDI R2, R0, #30\nADDI R2, R2, #1', 5],
  ];
  for (const [name, src, want] of cases) {
    for (const mode of MODES) {
      it(`${name} (${mode})`, () => {
        const c2 = cfg((x) => {
          x.randomMemory = 'zero';
          x.initialRegisters = { R: {}, F: { 6: 10, 8: 20 } };
          x.initialMemory = [{ address: 0, kind: 'dword', value: 7 }];
        });
        const sim = run(src, c2, mode);
        const kind = src.includes('S.D') ? 'double' : src.includes('SD ') ? 'dword' : 'word';
        expect(mem(sim, 8, kind)).toBe(want);
        sameAsReference(sim, src, c2);
      });
    }
  }
});

// ---------------------------------------------------------------- 3, 4, 5
describe('an access spanning two blocks does not evict a block it needs', () => {
  const cache = { size: 32, blockSize: 16, hitLatency: 2, missPenalty: 7 };

  it('3. cache: resident LRU block is kept, only the missing block is loaded', () => {
    const c = createCache(cache);
    accessCache(c, cache, 16, 8, 1); // block 1 (becomes LRU)
    accessCache(c, cache, 32, 8, 2); // block 2
    const r = accessCache(c, cache, 12, 8, 3)!; // bytes 12..19 = blocks 0 and 1
    expect(r.blocks.map((b) => [b.block, b.hit])).toEqual([[0, false], [1, true]]);
    expect(r.blocks[0].evictedBlock).toBe(2);
    expect(r.latency).toBe(9);
  });

  const src = 'L.D F0, 16(R0)\nL.D F2, 32(R0)\nLD R1, 12(R0)';
  const c = cfg((x) => {
    x.cache = { ...cache };
    x.randomMemory = 'zero';
  });
  for (const [n, mode] of [[4, 'tomasulo'], [5, 'pipeline']] as const) {
    it(`${n}. ${mode}: the cross-block load takes hit + one penalty = 9 cycles`, () => {
      const sim = run(src, c, mode);
      const ld = byText(sim, 'LD R1, 12(R0)');
      expect(ld.memEnd! - ld.memStart! + 1).toBe(9);
      sameAsReference(sim, src, c);
    });
  }

  it('cross-block access while the other port holds a block: waits, no overlap, correct', () => {
    // 2 lines. Port 1 loads block 2; the LD needs blocks 0 and 1 (both
    // missing) but only one line is free, so it must wait for port 1.
    const s2 = 'L.D F0, 32(R0)\nLD R1, 12(R0)';
    const sim = run(s2, c, 'tomasulo');
    const a = byText(sim, 'L.D F0, 32(R0)');
    const b = byText(sim, 'LD R1, 12(R0)');
    expect(b.memStart!).toBeGreaterThan(a.memEnd!);
    expect(b.memEnd! - b.memStart! + 1).toBe(2 + 2 * 7);
    sameAsReference(sim, s2, c);
  });

  for (const mode of MODES) {
    it(`1-line cache: a two-block access still completes (${mode})`, () => {
      const c1 = cfg((x) => {
        x.cache = { size: 16, blockSize: 16, hitLatency: 1, missPenalty: 5 };
        x.randomMemory = 'zero';
        x.initialMemory = [{ address: 12, kind: 'dword', value: 99 }];
      });
      const s1 = 'L.D F0, 16(R0)\nLD R1, 12(R0)\nLD R2, 12(R0)';
      const sim = run(s1, c1, mode);
      expect([R(sim, 1), R(sim, 2)]).toEqual([99, 99]);
      sameAsReference(sim, s1, c1);
    });
  }
});

// ---------------------------------------------------------------- 6, 7, 8
describe('integer registers are exact 64-bit (MIPS64, Lectures 1-3 slide 25)', () => {
  const words = (v: bigint, at: number) => [
    { address: at, kind: 'word' as const, value: Number(BigInt.asIntN(32, v)) },
    { address: at + 4, kind: 'word' as const, value: Number(BigInt.asIntN(32, v >> 32n)) },
  ];
  const ldsd = `LD R1, 0(R0)
SD R1, 8(R0)`;
  const memOf = (sim: Simulator) => sim.snapshot().memory;

  for (const [n, mode] of [[6, 'tomasulo'], [7, 'pipeline']] as const) {
    it(`${n}. ${mode}: LD then SD copies 64-bit values exactly (2^53 + 1, extremes)`, () => {
      for (const v of [2n ** 53n + 1n, 2n ** 63n - 1n, -(2n ** 63n), -9007199254740993n, 0x0123456789abcdefn]) {
        const c = cfg((x) => {
          x.randomMemory = 'zero';
          x.initialMemory = words(v, 0);
        });
        const sim = run(ldsd, c, mode);
        expect(sim.error).toBeNull();
        expect(Rbig(sim, 1)).toBe(v);
        expect(Array.from(memOf(sim).slice(8, 16))).toEqual(Array.from(memOf(sim).slice(0, 8)));
        sameAsReference(sim, ldsd, c);
      }
    });

    it(`${mode}: ADDI/SUBI are exact beyond 2^53 and wrap at 64 bits`, () => {
      const src = `LD R1, 0(R0)
ADDI R2, R1, #2
SUBI R3, R1, #1
LD R4, 8(R0)
ADDI R5, R4, #1
BNE R2, R3, END
ADDI R6, R0, #1
END:`;
      const c = cfg((x) => {
        x.randomMemory = 'zero';
        x.initialMemory = [...words(2n ** 53n + 1n, 0), ...words(2n ** 63n - 1n, 8)];
      });
      const sim = run(src, c, mode);
      expect(Rbig(sim, 2)).toBe(2n ** 53n + 3n);
      expect(Rbig(sim, 3)).toBe(2n ** 53n);
      expect(Rbig(sim, 5)).toBe(-(2n ** 63n)); // 64-bit wrap-around
      expect(Rbig(sim, 6)).toBe(0n); // BNE compared the exact values (not equal), so it was taken
      sameAsReference(sim, src, c);
    });

    it(`${mode}: LW sign-extends and SW keeps the low 32 bits`, () => {
      const src = `LW R1, 0(R0)
LD R2, 8(R0)
SW R2, 16(R0)
LW R3, 16(R0)`;
      const c = cfg((x) => {
        x.randomMemory = 'zero';
        x.initialMemory = [{ address: 0, kind: 'word', value: -5 }, ...words(0x7fffffff_80000001n, 8)];
      });
      const sim = run(src, c, mode);
      expect(Rbig(sim, 1)).toBe(-5n);
      expect(Rbig(sim, 3)).toBe(-2147483647n); // low word 0x80000001, sign-extended
      sameAsReference(sim, src, c);
    });
  }

  it('8. parser: immediate 2^53 + 1 is rejected, not rounded', () => {
    const r = parseProgram('ADDI R1, R0, #9007199254740993');
    expect(r.ok).toBe(false);
    expect(r.diagnostics[0].message).toMatch(/too large/);
    expect(parseProgram('ADDI R1, R0, #0x20000000000001').ok).toBe(false);
    expect(parseProgram('LD R1, 9007199254740993(R0)').ok).toBe(false);
    expect(parseProgram('ADDI R1, R0, #-9007199254740993').ok).toBe(false);
    const ok = parseProgram('ADDI R1, R0, #9007199254740991\nSUBI R2, R0, #-9007199254740991');
    expect(ok.ok).toBe(true);
    expect(ok.program!.instructions[0].imm).toBe(9007199254740991);
    expect(ok.program!.instructions[1].imm).toBe(-9007199254740991);
  });

  it('configuration: out-of-range initial integers are rejected', () => {
    const msgs = (mut: (c: SimConfig) => void) => validateConfig(cfg(mut)).map((i) => i.message).join(' | ');
    expect(msgs((c) => (c.initialRegisters.R = { 1: 2 ** 53 }))).toMatch(/R1 must be between/);
    expect(msgs((c) => (c.initialMemory = [{ address: 0, kind: 'dword', value: 2 ** 53 }]))).toMatch(/64-bit integer/);
    expect(msgs((c) => (c.initialMemory = [{ address: 0, kind: 'word', value: 2 ** 31 }]))).toMatch(/32-bit word/);
    expect(validateConfig(cfg((c) => (c.initialRegisters.R = { 1: Number.MAX_SAFE_INTEGER })))).toEqual([]);
  });
});
