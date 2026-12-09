import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG, validateConfig } from '../src/engine/config';
import { COURSE_MEMORY, COURSE_MEMORY_BYTES, createMemory, readValue } from '../src/engine/memory/memory';
import { parseProgram } from '../src/engine/parser/parser';
import { createSimulator, runToEnd } from '../src/engine/simulator';
import { configForExample, EXAMPLES } from '../src/data/programs';
import { isObsoleteOfficialMemory, migratePersisted, OBSOLETE_OFFICIAL_MEMORY, PERSIST_VERSION } from '../src/store/migrate';
import type { SimConfig } from '../src/engine/types';
import { cfg, mem, run } from './helpers';

const sizeIssue = (c: SimConfig) => validateConfig(c).filter((i) => i.field === 'memorySize');

describe('Bug 1: course memory needs at least 80 bytes', () => {
  it('needs exactly 10 doubles = 80 bytes', () => {
    expect(COURSE_MEMORY_BYTES).toBe(80);
  });

  it.each([64, 79])('course mode with %i bytes is rejected with a clear message', (size) => {
    const issues = sizeIssue(cfg((c) => { c.randomMemory = 'course'; c.memorySize = size; }));
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/at least 80 bytes/);
  });

  it.each([80, DEFAULT_CONFIG.memorySize])('course mode with %i bytes is valid', (size) => {
    expect(validateConfig(cfg((c) => { c.randomMemory = 'course'; c.memorySize = size; }))).toEqual([]);
  });

  it.each(['zero', 'double', 'word'] as const)('64 bytes stays valid in %s mode', (mode) => {
    expect(validateConfig(cfg((c) => { c.randomMemory = mode; c.memorySize = 64; }))).toEqual([]);
  });

  it('createMemory refuses to build a partial course image', () => {
    expect(() => createMemory(64, [], 'course')).toThrow(/at least 80 bytes/);
    expect(() => createMemory(79, [], 'course')).toThrow(/at least 80 bytes/);
    expect(() => createMemory(64, [], 'zero')).not.toThrow();
  });

  it('80 bytes holds every course value, the default size too', () => {
    for (const size of [80, DEFAULT_CONFIG.memorySize]) {
      const m = createMemory(size, [], 'course');
      COURSE_MEMORY.forEach((v, i) => expect(readValue(m, i * 8, 'double')).toBe(v));
    }
  });

  it('every entry path rejects it: simulateSource, and both engines created directly', () => {
    const small = cfg((c) => { c.memorySize = 64; });
    expect(() => run('L.D F0, 72(R0)', small)).toThrow(/at least 80 bytes/);
    const program = parseProgram('L.D F0, 72(R0)').program!;
    expect(() => createSimulator('tomasulo', program, small)).toThrow(/at least 80 bytes/);
    expect(() => createSimulator('pipeline', program, small)).toThrow(/at least 80 bytes/);
    // 80 bytes works and the last course double (9 at address 72) is really there
    const ok = runToEnd(createSimulator('tomasulo', program, cfg((c) => { c.memorySize = 80; })));
    expect(Number(ok.snapshot().regs.F[0].value)).toBe(9);
  });
});

describe('Bug 2: saved settings with the obsolete official preset', () => {
  const official = EXAMPLES.find((e) => e.id === 'official')!;
  /** What an older version of the app saved for the official example. */
  const oldOfficialState = () => ({
    theme: 'dark',
    source: official.code,
    activeExampleId: 'official',
    mode: 'tomasulo',
    config: {
      ...configForExample(official),
      randomMemory: 'double' as const,
      initialMemory: OBSOLETE_OFFICIAL_MEMORY.map((m) => ({ ...m })),
    },
  });

  it('the current version is 4', () => {
    expect(PERSIST_VERSION).toBe(4);
  });

  it('fresh defaults: the official example has no memory override and uses course memory', () => {
    const c = configForExample(official);
    expect(c.initialMemory).toEqual([]);
    expect(c.randomMemory).toBe('course');
    const fresh = { activeExampleId: 'official', config: c };
    expect(migratePersisted(fresh, PERSIST_VERSION)).toEqual(fresh);
  });

  it.each([2, 3])('a version %i state with the obsolete preset is migrated to the course memory', (version) => {
    const out = migratePersisted(oldOfficialState(), version);
    expect(out.config!.initialMemory).toEqual([]);
    expect(out.config!.randomMemory).toBe('course');
    // every other setting is kept
    expect(out.config!.initialRegisters).toEqual(configForExample(official).initialRegisters);
    expect(out.config!.latencies).toEqual(DEFAULT_CONFIG.latencies);
    expect(out.theme).toBe('dark');
    expect(out.activeExampleId).toBe('official');
    // and running it gives the documented official results
    const sim = run(out.source as string, out.config!);
    expect([0, 8, 16, 24].map((a) => mem(sim, a, 'double'))).toEqual([9, 5, 7, 13]);
  });

  it('the migration is idempotent', () => {
    for (const version of [1, 2, 3]) {
      const once = migratePersisted(oldOfficialState(), version);
      expect(migratePersisted(once, version)).toEqual(once);
      expect(migratePersisted(once, PERSIST_VERSION)).toEqual(once);
    }
  });

  it('custom memory values and settings are kept', () => {
    const custom = cfg((c) => {
      c.randomMemory = 'word';
      c.memorySeed = 99;
      c.latencies.fpMul = 4;
      c.initialMemory = [
        { address: 0, kind: 'double', value: 1.5 },
        { address: 8, kind: 'double', value: 2.5 },
        { address: 16, kind: 'double', value: 3.5 },
        { address: 24, kind: 'double', value: 7 }, // differs from the preset
      ];
    });
    const state = { activeExampleId: 'official', config: cloneConfig(custom) };
    const out = migratePersisted(state, 3);
    expect(out.config).toEqual(custom);
    // a v2 state keeps its custom memory too (only the fill mode becomes 'course', as in v3)
    const out2 = migratePersisted({ activeExampleId: null, config: cloneConfig(custom) }, 2);
    expect(out2.config!.initialMemory).toEqual(custom.initialMemory);
    expect(out2.config!.memorySeed).toBe(99);
    expect(out2.config!.latencies.fpMul).toBe(4);
  });

  it('a custom program that uses the same four values keeps them (version 3)', () => {
    const state = { ...oldOfficialState(), activeExampleId: null, source: 'L.D F0, 0(R0)\nL.D F2, 24(R0)\n' };
    const before = JSON.parse(JSON.stringify(state));
    const out = migratePersisted(state, 3);
    expect(out.config!.initialMemory).toEqual(OBSOLETE_OFFICIAL_MEMORY);
    expect(out.config!.randomMemory).toBe('double');
    expect(out).toEqual(before);
    expect(migratePersisted(out, 3)).toEqual(out); // idempotent
  });

  it('a custom program from version 2 keeps the values (only the v3 course-mode rule applies)', () => {
    const state = { ...oldOfficialState(), activeExampleId: null, source: 'L.D F0, 8(R0)\n' };
    const out = migratePersisted(state, 2);
    expect(out.config!.initialMemory).toEqual(OBSOLETE_OFFICIAL_MEMORY);
    expect(out.config!.randomMemory).toBe('course');
  });

  it('the official example edited by the user is not treated as the preset', () => {
    // even if activeExampleId were still 'official', a different program text keeps the values
    const state = { ...oldOfficialState(), source: official.code.replace('#32', '#24') };
    expect(migratePersisted(state, 3).config!.initialMemory).toEqual(OBSOLETE_OFFICIAL_MEMORY);
    // and the official text loaded from a file (activeExampleId cleared) keeps them too
    const fromFile = { ...oldOfficialState(), activeExampleId: null };
    expect(migratePersisted(fromFile, 3).config!.initialMemory).toEqual(OBSOLETE_OFFICIAL_MEMORY);
  });

  it('the official example saved with Windows line endings is still recognised', () => {
    const state = { ...oldOfficialState(), source: official.code.replace(/\n/g, '\r\n') };
    expect(migratePersisted(state, 3).config!.initialMemory).toEqual([]);
  });

  it('only the exact preset is recognised', () => {
    expect(isObsoleteOfficialMemory(OBSOLETE_OFFICIAL_MEMORY)).toBe(true);
    expect(isObsoleteOfficialMemory([])).toBe(false);
    expect(isObsoleteOfficialMemory(OBSOLETE_OFFICIAL_MEMORY.slice(0, 3))).toBe(false);
    expect(isObsoleteOfficialMemory([...OBSOLETE_OFFICIAL_MEMORY, { address: 32, kind: 'double', value: 1 }])).toBe(false);
    expect(isObsoleteOfficialMemory(OBSOLETE_OFFICIAL_MEMORY.map((m) => ({ ...m, kind: 'dword' as const })))).toBe(false);
  });

  it('the input object is not modified', () => {
    const state = oldOfficialState();
    const before = JSON.stringify(state);
    migratePersisted(state, 2);
    expect(JSON.stringify(state)).toBe(before);
  });
});
