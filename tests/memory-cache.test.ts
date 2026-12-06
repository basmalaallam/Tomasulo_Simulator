import { describe, expect, it } from 'vitest';
import { accessCache, blockOf, createCache } from '../src/engine/cache/cache';
import {
  createMemory,
  forwardValue,
  rangeContains,
  rangesOverlap,
  readValue,
  writeValue,
} from '../src/engine/memory/memory';
import { createPredictor, predict, updatePredictor } from '../src/engine/branchPredictor/predictor';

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
    writeValue(m, 8, 'single', 1.5);
    writeValue(m, 12, 'word', -7);
    writeValue(m, 16, 'dword', 123456789012);
    expect(readValue(m, 0, 'double')).toBe(3.25);
    expect(readValue(m, 8, 'single')).toBe(1.5);
    expect(readValue(m, 12, 'word')).toBe(-7);
    expect(readValue(m, 16, 'dword')).toBe(123456789012);
  });

  it('rejects out-of-range accesses', () => {
    const m = createMemory(64);
    expect(() => readValue(m, 60, 'double')).toThrow(/out of range/);
    expect(() => writeValue(m, -1, 'word', 1)).toThrow(/out of range/);
  });

  it('detects overlapping and containing byte ranges', () => {
    expect(rangesOverlap(96, 8, 100, 4)).toBe(true);
    expect(rangesOverlap(96, 4, 100, 4)).toBe(false);
    expect(rangesOverlap(98, 4, 96, 4)).toBe(true);
    expect(rangeContains(96, 8, 100, 4)).toBe(true);
    expect(rangeContains(100, 4, 96, 8)).toBe(false);
  });

  it('forwards the right bytes between different widths', () => {
    expect(forwardValue('dword', 96, 1000 + 7 * 2 ** 32, 'word', 100)).toBe(7);
    expect(forwardValue('dword', 96, 1000 + 7 * 2 ** 32, 'word', 96)).toBe(1000);
    expect(forwardValue('double', 0, 2.5, 'double', 0)).toBe(2.5);
  });
});

describe('fully associative data cache', () => {
  const cfg = { size: 32, blockSize: 16, hitLatency: 1, missPenalty: 6 };

  it('computes block numbers', () => {
    expect(blockOf(0, 16)).toBe(0);
    expect(blockOf(15, 16)).toBe(0);
    expect(blockOf(16, 16)).toBe(1);
    expect(blockOf(100, 8)).toBe(12);
  });

  it('starts empty, misses then hits within the same block', () => {
    const c = createCache(cfg);
    expect(c.numLines).toBe(2);
    expect(c.lines.every((l) => !l.valid)).toBe(true);
    const a = accessCache(c, cfg, 0, 8, 10);
    expect(a.hit).toBe(false);
    expect(a.latency).toBe(7);
    expect(a.endCycle).toBe(16);
    const b = accessCache(c, cfg, 8, 8, 20);
    expect(b.hit).toBe(true);
    expect(b.endCycle).toBe(20);
    expect(c.hits).toBe(1);
    expect(c.misses).toBe(1);
  });

  it('a hit on a block still being filled waits for the fill', () => {
    const c = createCache(cfg);
    accessCache(c, cfg, 0, 8, 10); // fill completes in cycle 16
    const b = accessCache(c, cfg, 8, 8, 11);
    expect(b.hit).toBe(true);
    expect(b.endCycle).toBe(16);
  });

  it('evicts the least recently used block', () => {
    const c = createCache(cfg);
    accessCache(c, cfg, 0, 8, 1); // block 0
    accessCache(c, cfg, 16, 8, 2); // block 1
    accessCache(c, cfg, 0, 8, 3); // block 0 hit -> block 1 is LRU
    const r = accessCache(c, cfg, 32, 8, 4); // block 2
    expect(r.blocks[0].evictedBlock).toBe(1);
    expect(c.evictions).toBe(1);
    expect(accessCache(c, cfg, 0, 8, 5).hit).toBe(true);
    expect(accessCache(c, cfg, 16, 8, 6).hit).toBe(false);
  });

  it('an unaligned access spanning two blocks checks both', () => {
    const c = createCache(cfg);
    const r = accessCache(c, cfg, 12, 8, 1); // bytes 12..19 -> blocks 0 and 1
    expect(r.blocks.map((b) => b.block)).toEqual([0, 1]);
    expect(r.latency).toBe(1 + 2 * 6);
  });
});

describe('2-bit branch predictor', () => {
  it('saturates and needs two mispredictions to flip from a strong state', () => {
    const p = createPredictor(1); // weakly not taken
    expect(predict(p, 5)).toBe(false);
    expect(updatePredictor(p, 5, true, true, 1)).toEqual({ from: 1, to: 2 });
    expect(predict(p, 5)).toBe(true);
    updatePredictor(p, 5, true, false, 2);
    updatePredictor(p, 5, true, false, 3);
    expect(p.entries[5].counter).toBe(3);
    updatePredictor(p, 5, false, true, 4);
    expect(predict(p, 5)).toBe(true); // ST -> WT still predicts taken
    updatePredictor(p, 5, false, true, 5);
    expect(predict(p, 5)).toBe(false);
    updatePredictor(p, 5, false, false, 6);
    updatePredictor(p, 5, false, false, 7);
    expect(p.entries[5].counter).toBe(0);
    expect(p.entries[5].mispredictions).toBe(3);
  });

  it('keeps an independent counter per static branch', () => {
    const p = createPredictor(1);
    updatePredictor(p, 1, true, true, 1);
    expect(predict(p, 1)).toBe(true);
    expect(predict(p, 2)).toBe(false);
  });
});
