/**
 * Used only by `npm run java:scenarios` (not by `npm test`): while the normal
 * test suites run, every simulation, parse and configuration check they do is
 * written to a file, so the Java version can be checked on the same inputs.
 */
import { appendFileSync } from 'node:fs';
import { vi } from 'vitest';

const OUT = process.env.JAVA_RECORD_FILE as string;
const toJson = (x: unknown) =>
  JSON.stringify(x, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? { $num: String(v) } : typeof v === 'bigint' ? { $big: String(v) } : v));
const rec = (x: unknown) => appendFileSync(OUT, toJson(x) + '\n');

vi.mock('../../src/engine/simulator', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/engine/simulator')>();
  return {
    ...mod,
    createSimulator: (...a: Parameters<typeof mod.createSimulator>) => {
      rec({ kind: 'run', mode: a[0], program: a[1], config: a[2] });
      return mod.createSimulator(...a);
    },
    simulateSource: (...a: Parameters<typeof mod.simulateSource>) => {
      rec({ kind: 'simulate', mode: a[0], source: a[1], config: a[2] });
      return mod.simulateSource(...a);
    },
  };
});

vi.mock('../../src/engine/parser/parser', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/engine/parser/parser')>();
  return {
    ...mod,
    parseProgram: (source: string) => {
      rec({ kind: 'parse', source });
      return mod.parseProgram(source);
    },
  };
});

vi.mock('../../src/engine/config', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/engine/config')>();
  return {
    ...mod,
    validateConfig: (c: Parameters<typeof mod.validateConfig>[0]) => {
      rec({ kind: 'config', config: c });
      return mod.validateConfig(c);
    },
  };
});
