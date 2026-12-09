/**
 * Writes java/test/scenarios.txt: many inputs (programs + configurations) and,
 * for each, the SHA-256 of what the TypeScript version produces (the full
 * trace of tools/java-check/trace.ts, an error message, parser messages or
 * configuration problems). The Java test runner computes the same text with
 * the Java version and checks that the hashes are equal.
 *
 * Inputs:
 *   - every simulation / parse / configuration check run by the normal test
 *     suites (recorded by record-setup.ts into recorded-inputs.jsonl)
 *   - all built-in examples, in both modes, with many configuration variants
 *   - random programs
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { configForExample, EXAMPLES } from '../../src/data/programs';
import { cloneConfig, DEFAULT_CONFIG, validateConfig } from '../../src/engine/config';
import { parseProgram } from '../../src/engine/parser/parser';
import { createSimulator } from '../../src/engine/simulator';
import type { Program, SimConfig, SimMode } from '../../src/engine/types';
import { traceRun } from './trace';

type Kind = 'run' | 'simulate' | 'parse' | 'config';
interface Input {
  kind: Kind;
  mode?: SimMode;
  source?: string;
  config?: SimConfig;
}

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const OUT = here('../../java/test/scenarios.txt');
const RECORDED = here('./recorded-inputs.jsonl');
const DEBUG_DIR = process.env.JAVA_TRACE_DIR; // optional: also write every expected text here

const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
const sha = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');

/** Program object -> equivalent source text (labels + instruction text). */
function sourceOf(p: Program): string {
  const lines: string[] = [];
  for (const ins of p.instructions) {
    for (const l of ins.labels) lines.push(`${l}:`);
    lines.push(ins.text);
  }
  for (const [l, t] of Object.entries(p.labels)) if (t === p.instructions.length) lines.push(`${l}:`);
  return lines.join('\n');
}

const isInt32 = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= -2147483648 && v <= 2147483647;
const LAT = ['fpAdd', 'fpSub', 'fpMul', 'fpDiv', 'intAlu', 'branch'];
const ST = ['fpAdd', 'fpMul', 'int', 'load', 'store'];

/** Config as text lines, or a reason why the Java version cannot represent it (it uses int fields). */
function configLines(c: SimConfig): string[] | string {
  const keysOk = (o: object, keys: string[]) => JSON.stringify(Object.keys(o)) === JSON.stringify(keys);
  if (!c || !keysOk(c.latencies, LAT) || !keysOk(c.stations, ST)) return 'unusual latency/station keys';
  const ints = [...LAT.map((k) => c.latencies[k as keyof SimConfig['latencies']]), ...ST.map((k) => c.stations[k as keyof SimConfig['stations']]),
    c.queueSize, c.cache.size, c.cache.blockSize, c.cache.hitLatency, c.cache.missPenalty, c.memorySize, c.memorySeed, c.predictorInitial, c.maxCycles];
  if (!ints.every(isInt32)) return 'a non-integer number field (Java uses int fields; the GUI rejects such input)';
  if (typeof c.randomMemory !== 'string') return 'fill mode not a string';
  const lines = [
    `LAT ${LAT.map((k) => c.latencies[k as keyof SimConfig['latencies']]).join(' ')}`,
    `ST ${ST.map((k) => c.stations[k as keyof SimConfig['stations']]).join(' ')}`,
    `QUEUE ${c.queueSize}`,
    `CACHE ${c.cache.size} ${c.cache.blockSize} ${c.cache.hitLatency} ${c.cache.missPenalty}`,
    `MEMORY ${c.memorySize} ${c.randomMemory} ${c.memorySeed}`,
    `PRED ${c.predictorInitial}`,
    `MAX ${c.maxCycles}`,
  ];
  for (const kind of ['R', 'F'] as const) {
    const keys = Object.keys(c.initialRegisters[kind]);
    for (const k of keys) {
      const v = c.initialRegisters[kind][Number(k)];
      if (!/^\d+$/.test(k) || typeof v !== 'number') return 'unusual register entry';
      lines.push(`${kind} ${k} ${String(v)}`);
    }
  }
  for (const m of c.initialMemory) {
    if (typeof m.value !== 'number' || !Number.isSafeInteger(m.address) || typeof m.kind !== 'string' || /\s/.test(m.kind) || m.kind === '') return 'unusual memory entry';
    lines.push(`M ${m.address} ${m.kind} ${String(m.value)}`);
  }
  return lines;
}

function parseText(source: string): string {
  const r = parseProgram(source);
  const out = [`OK ${r.ok ? 1 : 0}`];
  for (const d of r.diagnostics) out.push(`D ${d.line}|${d.severity}|${d.message}`);
  if (r.program) {
    for (const i of r.program.instructions) {
      const reg = (x?: { kind: string; index: number }) => (x ? `${x.kind}${x.index}` : '-');
      out.push(`P ${i.pc}|${i.line}|${i.text}|${i.opcode}|${i.cls}|${i.latencyKey ?? '-'}|${reg(i.dest)}|${reg(i.src1)}|${reg(i.src2)}|${i.imm ?? '-'}|${i.target ?? '-'}|${i.targetLabel ?? '-'}|${i.labels.join(',')}|${i.memKind ?? '-'}`);
    }
    out.push(`LABELS ${Object.entries(r.program.labels).map(([k, v]) => `${k}=${v}`).join(',')}`);
  }
  return out.join('\n') + '\n';
}

/** What the TypeScript version produces for an input (null = cannot be compared). */
function expected(inp: Input): string | null {
  try {
    switch (inp.kind) {
      case 'parse':
        return parseText(inp.source!);
      case 'config':
        return validateConfig(inp.config!).map((i) => `V ${i.field}|${i.message}\n`).join('');
      case 'simulate': {
        const parsed = parseProgram(inp.source!);
        if (!parsed.ok) return `ERROR ${parsed.diagnostics.filter((d) => d.severity === 'error').map((d) => `line ${d.line}: ${d.message}`).join('\n')}\n`;
        const issues = validateConfig(inp.config!);
        if (issues.length) return `ERROR ${issues.map((i) => i.message).join('\n')}\n`;
        return runText(inp.mode!, parsed.program!, inp.config!);
      }
      case 'run': {
        const parsed = parseProgram(inp.source!);
        if (!parsed.ok) return null;
        return runText(inp.mode!, parsed.program!, inp.config!);
      }
    }
  } catch {
    return null; // a JavaScript crash (not a simulator error): not comparable
  }
}

function runText(mode: SimMode, program: Program, config: SimConfig): string {
  let sim;
  try {
    sim = createSimulator(mode, program, cloneConfig(config));
  } catch (e) {
    return `THROW ${(e as Error).message}\n`;
  }
  return traceRun(sim);
}

/** Random program: a straight-line block inside a small countdown loop (same generator as the compliance tests). */
function randomProgram(seed: number): string {
  let s = seed;
  const rnd = (n: number) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s % n;
  };
  const f = () => `F${rnd(8) * 2}`;
  const ri = () => `R${1 + rnd(5)}`;
  const base = () => `R${10 + rnd(3)}`;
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

/** Configuration variants used on every example. */
const VARIANTS: [string, (c: SimConfig) => void][] = [
  ['default', () => {}],
  ['one-line-cache', (c) => { c.cache.size = 8; c.cache.blockSize = 8; }],
  ['small-blocks', (c) => { c.cache.size = 32; c.cache.blockSize = 4; }],
  ['no-miss-penalty', (c) => { c.cache.missPenalty = 0; }],
  ['slow-hit', (c) => { c.cache.hitLatency = 3; c.cache.missPenalty = 2; }],
  ['one-station-each', (c) => { for (const k of ST) c.stations[k as keyof SimConfig['stations']] = 1; }],
  ['queue-1', (c) => { c.queueSize = 1; }],
  ['pred-00', (c) => { c.predictorInitial = 0; }],
  ['pred-01', (c) => { c.predictorInitial = 1; }],
  ['pred-10', (c) => { c.predictorInitial = 2; }],
  ['all-latency-1', (c) => { for (const k of LAT) c.latencies[k as keyof SimConfig['latencies']] = 1; }],
  ['long-latencies', (c) => { c.latencies.fpAdd = 4; c.latencies.fpSub = 5; c.latencies.fpMul = 7; c.latencies.fpDiv = 13; c.latencies.intAlu = 2; c.latencies.branch = 3; }],
  ['fill-double', (c) => { c.randomMemory = 'double'; c.memorySeed = 7; }],
  ['fill-word', (c) => { c.randomMemory = 'word'; c.memorySeed = 9; }],
  ['fill-zero', (c) => { c.randomMemory = 'zero'; }],
  ['cycle-limit', (c) => { c.maxCycles = 12; }],
];

it('exports the scenarios for the Java version', () => {
  const inputs: { name: string; inp: Input }[] = [];
  const modes: SimMode[] = ['tomasulo', 'pipeline'];

  for (const ex of EXAMPLES) {
    for (const [vname, mut] of VARIANTS) {
      const c = configForExample(ex);
      mut(c);
      for (const mode of modes) inputs.push({ name: `example ${ex.id} ${vname} ${mode}`, inp: { kind: 'simulate', mode, source: ex.code, config: c } });
    }
  }
  for (let seed = 1; seed <= 150; seed++) {
    const src = randomProgram(seed * 7919);
    const c = cloneConfig(DEFAULT_CONFIG);
    c.initialRegisters = { R: { 10: 0, 11: 16, 12: 40 }, F: { 0: 1.5, 2: 2, 4: 3, 6: -1, 8: 0.5, 10: 4, 12: 7, 14: 9 } };
    c.cache.size = 32;
    c.memorySeed = seed;
    c.randomMemory = seed % 2 ? 'double' : 'word';
    c.latencies.fpDiv = 1 + (seed % 7);
    const c2 = cloneConfig(c);
    c2.cache.size = 16;
    c2.cache.blockSize = 8;
    c2.stations.load = 1 + (seed % 3);
    c2.stations.store = 1 + (seed % 2);
    c2.predictorInitial = seed % 4;
    for (const mode of modes) {
      inputs.push({ name: `random ${seed} ${mode}`, inp: { kind: 'simulate', mode, source: src, config: c } });
      inputs.push({ name: `random ${seed} small ${mode}`, inp: { kind: 'simulate', mode, source: src, config: c2 } });
    }
  }
  // Runtime error and parser cases.
  for (const mode of modes) {
    inputs.push({ name: `out of range ${mode}`, inp: { kind: 'simulate', mode, source: 'ADDI R1, R0, #2000\nL.D F0, 0(R1)', config: cloneConfig(DEFAULT_CONFIG) } });
  }

  // Inputs recorded from the normal test suites.
  let recordedCount = 0;
  if (existsSync(RECORDED)) {
    const seen = new Set<string>();
    const revive = (_k: string, v: unknown) => (v && typeof v === 'object' && '$num' in v ? Number((v as { $num: string }).$num) : v);
    for (const line of readFileSync(RECORDED, 'utf8').split('\n')) {
      if (!line.trim() || seen.has(line)) continue;
      seen.add(line);
      const r = JSON.parse(line, revive) as Input & { program?: Program };
      if (r.kind === 'run') {
        r.source = sourceOf(r.program!);
        delete r.program;
      }
      inputs.push({ name: `recorded ${r.kind} #${++recordedCount}`, inp: r });
    }
  }

  const out: string[] = [];
  const skipped: Record<string, number> = {};
  const counts: Record<string, number> = {};
  if (DEBUG_DIR) mkdirSync(DEBUG_DIR, { recursive: true });
  let index = 0;
  for (const { name, inp } of inputs) {
    const lines = [`SCENARIO ${name}`, `KIND ${inp.kind}`];
    if (inp.mode) lines.push(`MODE ${inp.mode}`);
    if (inp.source !== undefined) {
      if (typeof inp.source !== 'string') { skipped['source not a string'] = (skipped['source not a string'] ?? 0) + 1; continue; }
      lines.push(`SRC ${esc(inp.source)}`);
    }
    if (inp.config) {
      const cl = configLines(inp.config);
      if (typeof cl === 'string') { skipped[cl] = (skipped[cl] ?? 0) + 1; continue; }
      lines.push(...cl);
    }
    const text = expected(inp);
    if (text === null) { skipped['JavaScript crash or unparsable recorded program'] = (skipped['JavaScript crash or unparsable recorded program'] ?? 0) + 1; continue; }
    index++;
    if (DEBUG_DIR) writeFileSync(`${DEBUG_DIR}/${index}.txt`, text);
    // Short results (errors, parser and config output) are stored in full so a mismatch is easy to read.
    lines.push(`EXPECT ${sha(text)} ${text.length <= 600 ? esc(text) : '-'}`, 'END');
    out.push(lines.join('\n'));
    counts[inp.kind] = (counts[inp.kind] ?? 0) + 1;
  }
  writeFileSync(OUT, `# Generated by "npm run java:scenarios". Do not edit.\n# ${index} scenarios: ${JSON.stringify(counts)}; recorded inputs: ${recordedCount}; not comparable (skipped): ${JSON.stringify(skipped)}\n` + out.join('\n') + '\n');
  console.log(`[java-check] wrote ${index} scenarios ${JSON.stringify(counts)} (recorded inputs: ${recordedCount}); skipped: ${JSON.stringify(skipped)}`);
});
