import type { LatencyKey, SimConfig, StationGroup } from './types';
import { COURSE_MEMORY_BYTES } from './memory/memory';

export const DEFAULT_CONFIG: SimConfig = {
  latencies: {
    fpAdd: 2,
    fpSub: 2,
    fpMul: 10,
    fpDiv: 40,
    intAlu: 1,
    branch: 1,
  },
  stations: { fpAdd: 3, fpMul: 2, int: 3, load: 3, store: 3 },
  queueSize: 8,
  cache: { size: 64, blockSize: 16, hitLatency: 1, missPenalty: 10 },
  memorySize: 1024,
  randomMemory: 'course',
  memorySeed: 702,
  predictorInitial: 3,
  maxCycles: 5000,
  initialRegisters: { R: {}, F: {} },
  initialMemory: [],
};

export function cloneConfig(c: SimConfig): SimConfig {
  return JSON.parse(JSON.stringify(c)) as SimConfig;
}

export interface ConfigIssue {
  field: string;
  message: string;
}

const isPow2 = (n: number) => n > 0 && (n & (n - 1)) === 0;
const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

export const LIMITS = {
  latency: { min: 1, max: 1000 },
  stations: { min: 1, max: 16 },
  queue: { min: 1, max: 64 },
  cacheSize: { min: 1, max: 65536 },
  blockSize: { min: 1, max: 4096 },
  hitLatency: { min: 1, max: 100 },
  missPenalty: { min: 0, max: 1000 },
  memorySize: { min: 64, max: 1 << 20 },
  maxCycles: { min: 10, max: 100000 },
  seed: { min: 0, max: 2147483647 },
};

export function validateConfig(c: SimConfig): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const range = (field: string, v: unknown, lim: { min: number; max: number }, label: string) => {
    if (!isInt(v)) issues.push({ field, message: `${label} must be a whole number` });
    else if (v < lim.min || v > lim.max) issues.push({ field, message: `${label} must be between ${lim.min} and ${lim.max}` });
  };
  (Object.keys(c.latencies) as LatencyKey[]).forEach((k) => range(`latencies.${k}`, c.latencies[k], LIMITS.latency, `Latency "${k}"`));
  (Object.keys(c.stations) as StationGroup[]).forEach((k) => range(`stations.${k}`, c.stations[k], LIMITS.stations, `Station count "${k}"`));
  range('queueSize', c.queueSize, LIMITS.queue, 'Instruction queue size');
  range('cache.size', c.cache.size, LIMITS.cacheSize, 'Cache size');
  range('cache.blockSize', c.cache.blockSize, LIMITS.blockSize, 'Block size');
  range('cache.hitLatency', c.cache.hitLatency, LIMITS.hitLatency, 'Hit latency');
  range('cache.missPenalty', c.cache.missPenalty, LIMITS.missPenalty, 'Miss penalty');
  range('memorySize', c.memorySize, LIMITS.memorySize, 'Memory size');
  range('maxCycles', c.maxCycles, LIMITS.maxCycles, 'Cycle limit');
  range('memorySeed', c.memorySeed, LIMITS.seed, 'Random seed');
  if (!['course', 'double', 'word', 'zero'].includes(c.randomMemory)) issues.push({ field: 'randomMemory', message: 'Unknown memory fill mode' });
  // The course values fill bytes 0..79, so course mode needs at least 80 bytes of memory.
  if (c.randomMemory === 'course' && isInt(c.memorySize) && c.memorySize < COURSE_MEMORY_BYTES) {
    issues.push({ field: 'memorySize', message: `Course memory needs at least ${COURSE_MEMORY_BYTES} bytes (10 doubles); choose a larger memory size or another fill mode` });
  }
  if (isInt(c.cache.blockSize) && !isPow2(c.cache.blockSize)) {
    issues.push({ field: 'cache.blockSize', message: 'Block size must be a power of two (1, 2, 4, 8, 16, ...)' });
  }
  if (isInt(c.cache.size) && isInt(c.cache.blockSize)) {
    if (c.cache.size < c.cache.blockSize) issues.push({ field: 'cache.size', message: 'Cache size must be at least one block' });
    else if (c.cache.size % c.cache.blockSize !== 0) issues.push({ field: 'cache.size', message: 'Cache size must be a multiple of the block size' });
  }
  if (!isInt(c.predictorInitial) || c.predictorInitial < 0 || c.predictorInitial > 3) {
    issues.push({ field: 'predictorInitial', message: 'Predictor initial state must be 0-3' });
  }
  for (const kind of ['R', 'F'] as const) {
    for (const [k, v] of Object.entries(c.initialRegisters[kind])) {
      const idx = Number(k);
      if (!isInt(idx) || idx < 0 || idx > 31) issues.push({ field: `initialRegisters.${kind}`, message: `${kind}${k} is not a valid register` });
      if (typeof v !== 'number' || !Number.isFinite(v)) issues.push({ field: `initialRegisters.${kind}.${k}`, message: `${kind}${k} must be a finite number` });
      if (kind === 'R' && !Number.isInteger(v)) issues.push({ field: `initialRegisters.R.${k}`, message: `R${k} must be an integer` });
      else if (kind === 'R' && !Number.isSafeInteger(v)) issues.push({ field: `initialRegisters.R.${k}`, message: `R${k} must be between -${Number.MAX_SAFE_INTEGER} and ${Number.MAX_SAFE_INTEGER} (2^53 - 1)` });
      if (kind === 'R' && idx === 0 && v !== 0) issues.push({ field: 'initialRegisters.R.0', message: 'R0 is hard-wired to 0' });
    }
  }
  const widths = { byte: 1, word: 4, dword: 8, double: 8 } as const;
  c.initialMemory.forEach((m, i) => {
    const w = widths[m.kind];
    if (!w) issues.push({ field: `initialMemory.${i}`, message: `Memory init #${i + 1}: unknown type "${m.kind}"` });
    else if (!isInt(m.address) || m.address < 0 || m.address + w > c.memorySize) {
      issues.push({ field: `initialMemory.${i}`, message: `Memory init #${i + 1}: address ${m.address} is outside memory (0..${c.memorySize - 1})` });
    }
    if (typeof m.value !== 'number' || !Number.isFinite(m.value)) {
      issues.push({ field: `initialMemory.${i}`, message: `Memory init #${i + 1}: value must be a finite number` });
    } else if (m.kind === 'dword' && !Number.isSafeInteger(m.value)) {
      issues.push({ field: `initialMemory.${i}`, message: `Memory init #${i + 1}: a 64-bit integer must be a whole number between -${Number.MAX_SAFE_INTEGER} and ${Number.MAX_SAFE_INTEGER} (2^53 - 1)` });
    } else if (m.kind === 'word' && (!Number.isInteger(m.value) || m.value < -2147483648 || m.value > 2147483647)) {
      issues.push({ field: `initialMemory.${i}`, message: `Memory init #${i + 1}: a 32-bit word must be a whole number between -2147483648 and 2147483647` });
    }
  });
  return issues;
}
