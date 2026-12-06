import { describe, expect, it } from 'vitest';
import { accessCache, blockOf, blocksOf, createCache } from '../src/engine/cache/cache';
import { createMemory, rangesOverlap, readValue, writeValue } from '../src/engine/memory/memory';
import { bits, createPredictor, predict, updatePredictor } from '../src/engine/branchPredictor/predictor';

describe('byte-addressable memory', () => {
  it('stores values little-endian, one byte per address', () => {
    const m = createMemory(64);
    writeValue(m, 4, 'word', 0x01020304);
    expect([m[4], m[5], m[6], m[7]]).toEqual([4, 3, 2, 1]);
    expect(readValue(m, 4, 'word')).toBe(0x01020304);
  });

  it('round-trips every access kind', () => {
    const m = createMemory(64);
    writeValue(m, 0, 'double', 3.25);
    writeValue(m, 12, 'word', -7);
    writeValue(m, 16, 'dword', 123456789012);
    expect(readValue(m, 0, 'double')).toBe(3.25);
    expect(readValue(m, 12, 'word')).toBe(-7);
    expect(readValue(m, 16, 'dword')).toBe(123456789012);
  });

  it('rejects out-of-range accesses', () => {
    const m = createMemory(64);
    expect(() => readValue(m, 60, 'double')).toThrow(/out of range/);
    expect(() => writeValue(m, -1, 'word', 1)).toThrow(/out of range/);
  });

  it('detects overlapping byte ranges', () => {
    expect(rangesOverlap(96, 8, 100, 4)).toBe(true);
    expect(rangesOverlap(96, 4, 100, 4)).toBe(false);
    expect(rangesOverlap(98, 4, 96, 4)).toBe(true);
  });
});

describe('P: random initial memory', () => {
  it('fills memory with random doubles 1..10; same seed -> same memory', () => {
    const a = createMemory(256, [], 'double', 702);
    const b = createMemory(256, [], 'double', 702);
    const c = createMemory(256, [], 'double', 703);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(c));
    const values = new Set<number>();
    for (let addr = 0; addr < 256; addr += 8) {
      const v = readValue(a, addr, 'double');
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(10);
      values.add(v);
    }
    expect(values.size).toBeGreaterThan(3);
  });

  it('word mode fills 32-bit integers 1..10', () => {
    const m = createMemory(64, [], 'word', 5);
    for (let addr = 0; addr < 64; addr += 4) {
      const v = readValue(m, addr, 'word');
      expect(v >= 1 && v <= 10).toBe(true);
    }
  });

  it('explicit initial values override the random ones; zero mode is all zero', () => {
    const m = createMemory(64, [{ address: 8, kind: 'double', value: 42.5 }], 'double', 1);
    expect(readValue(m, 8, 'double')).toBe(42.5);
    expect(Array.from(createMemory(32)).every((x) => x === 0)).toBe(true);
  });
});

describe('fully associative data cache', () => {
  const cfg = { size: 32, blockSize: 16, hitLatency: 2, missPenalty: 7 };

  it('computes block numbers', () => {
    expect(blockOf(0, 16)).toBe(0);
    expect(blockOf(15, 16)).toBe(0);
    expect(blockOf(16, 16)).toBe(1);
    expect(blocksOf(12, 8, 16)).toEqual([0, 1]);
  });

  it('L: starts empty; miss = hit latency + penalty (9), hit = hit latency (2)', () => {
    const c = createCache(cfg);
    expect(c.numLines).toBe(2);
    expect(c.lines.every((l) => !l.valid)).toBe(true);
    const a = accessCache(c, cfg, 0, 8, 10)!;
    expect(a.hit).toBe(false);
    expect(a.latency).toBe(9);
    expect(a.endCycle).toBe(18);
    const b = accessCache(c, cfg, 8, 8, 20)!;
    expect(b.hit).toBe(true);
    expect(b.latency).toBe(2);
    expect(b.endCycle).toBe(21);
    expect(c.hits).toBe(1);
    expect(c.misses).toBe(1);
  });

  it('evicts the least recently used block', () => {
    const c = createCache(cfg);
    accessCache(c, cfg, 0, 8, 1); // block 0
    accessCache(c, cfg, 16, 8, 2); // block 1
    accessCache(c, cfg, 0, 8, 3); // block 0 hit -> block 1 is LRU
    const r = accessCache(c, cfg, 32, 8, 4)!; // block 2
    expect(r.blocks[0].evictedBlock).toBe(1);
    expect(c.evictions).toBe(1);
    expect(accessCache(c, cfg, 0, 8, 5)!.hit).toBe(true);
    expect(accessCache(c, cfg, 16, 8, 6)!.hit).toBe(false);
  });

  it('never replaces a block the other memory port is using', () => {
    const c = createCache(cfg);
    accessCache(c, cfg, 0, 8, 1); // block 0 (LRU)
    accessCache(c, cfg, 16, 8, 2); // block 1
    const r = accessCache(c, cfg, 32, 8, 3, new Set([0]))!; // block 0 is busy
    expect(r.blocks[0].evictedBlock).toBe(1);
  });

  it('returns null (and changes nothing) when no line may be replaced', () => {
    const small = { size: 16, blockSize: 16, hitLatency: 1, missPenalty: 5 };
    const c = createCache(small);
    accessCache(c, small, 0, 8, 1);
    expect(accessCache(c, small, 16, 8, 2, new Set([0]))).toBeNull();
    expect(c.lines[0].block).toBe(0);
    expect(c.accesses).toBe(1);
  });

  it('an unaligned access spanning two blocks pays two penalties', () => {
    const c = createCache(cfg);
    const r = accessCache(c, cfg, 12, 8, 1)!;
    expect(r.blocks.map((b) => b.block)).toEqual([0, 1]);
    expect(r.latency).toBe(2 + 2 * 7);
  });
});

describe('2-bit branch predictor (one counter)', () => {
  it('starts at 11 and predicts taken', () => {
    const p = createPredictor(3);
    expect(bits(p.counter)).toBe('11');
    expect(predict(p)).toBe(true);
  });

  it('follows every arrow of the lecture state diagram (Lectures 1-3, slide 78)', () => {
    const next = (from: number, taken: boolean) => {
      const p = createPredictor(from);
      return updatePredictor(p, taken, false, 1).to;
    };
    // [state, taken -> , not taken -> ]
    for (const [s, t, nt] of [[3, 3, 2], [2, 3, 0], [1, 3, 0], [0, 1, 0]]) {
      expect(next(s, true), `${bits(s)} taken`).toBe(t);
      expect(next(s, false), `${bits(s)} not taken`).toBe(nt);
    }
  });

  it('a prediction must miss twice before it changes', () => {
    const p = createPredictor(3);
    updatePredictor(p, false, true, 1); // 11 -> 10, still predicts taken
    expect(predict(p)).toBe(true);
    updatePredictor(p, false, true, 2); // 10 -> 00
    expect([p.counter, predict(p)]).toEqual([0, false]);
    updatePredictor(p, true, true, 3); // 00 -> 01, still predicts not taken
    expect(predict(p)).toBe(false);
    updatePredictor(p, true, true, 4); // 01 -> 11
    expect([p.counter, predict(p)]).toEqual([3, true]);
    expect(p.predictions).toBe(4);
    expect(p.mispredictions).toBe(4);
  });
});
