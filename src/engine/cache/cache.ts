import type { CacheConfig, CacheLine, CacheState } from '../types';

/**
 * Fully associative data cache with LRU replacement.
 *
 *  - Block number      = floor(address / blockSize)
 *  - Block byte range  = [block * blockSize, (block + 1) * blockSize - 1]
 *  - Lines             = cacheSize / blockSize (any line can hold any block)
 *  - Write policy      = write-through + write-allocate (memory is always up to
 *                        date, so the cache never holds dirty data)
 *  - Timing            = hitLatency + missPenalty × (number of missing blocks)
 *                        An access touching two blocks (unaligned) checks both.
 *  - A block whose fill is still in progress counts as a hit, but the access
 *    cannot finish before the fill completes (readyCycle).
 *
 * The cache only tracks tags and metadata; the data shown for a line is read
 * from main memory, which is equivalent because of write-through.
 */

export function createCache(cfg: CacheConfig): CacheState {
  const numLines = Math.max(1, Math.floor(cfg.size / cfg.blockSize));
  const lines: CacheLine[] = Array.from({ length: numLines }, (_, index) => ({
    index,
    valid: false,
    block: -1,
    lastUsed: -1,
    loadedCycle: -1,
    readyCycle: -1,
    hits: 0,
    lastAccess: null,
    lastAccessCycle: -1,
  }));
  return { numLines, blockSize: cfg.blockSize, lines, accesses: 0, hits: 0, misses: 0, evictions: 0 };
}

export interface BlockAccess {
  block: number;
  hit: boolean;
  line: number;
  evictedBlock: number | null;
}

export interface CacheAccessResult {
  hit: boolean;
  blocks: BlockAccess[];
  latency: number;
  endCycle: number;
}

export function blockOf(address: number, blockSize: number): number {
  return Math.floor(address / blockSize);
}

function chooseVictim(cache: CacheState, protect: Set<number>): CacheLine {
  const empty = cache.lines.find((l) => !l.valid);
  if (empty) return empty;
  let victim: CacheLine | null = null;
  for (const l of cache.lines) {
    if (protect.has(l.index)) continue;
    if (!victim || l.lastUsed < victim.lastUsed) victim = l;
  }
  // If every line is protected (tiny cache + multi-block access) fall back to plain LRU.
  if (!victim) victim = cache.lines.reduce((a, b) => (b.lastUsed < a.lastUsed ? b : a));
  return victim;
}

/** Performs an access starting in `cycle`. Mutates the cache state. */
export function accessCache(
  cache: CacheState,
  cfg: CacheConfig,
  address: number,
  width: number,
  cycle: number,
): CacheAccessResult {
  const first = blockOf(address, cache.blockSize);
  const last = blockOf(address + width - 1, cache.blockSize);
  const blocks: BlockAccess[] = [];
  const touched = new Set<number>();
  let misses = 0;
  let pendingFill = -1;

  for (let b = first; b <= last; b++) {
    const line = cache.lines.find((l) => l.valid && l.block === b);
    if (line) {
      line.lastUsed = cycle;
      line.hits++;
      line.lastAccess = 'hit';
      line.lastAccessCycle = cycle;
      pendingFill = Math.max(pendingFill, line.readyCycle);
      touched.add(line.index);
      blocks.push({ block: b, hit: true, line: line.index, evictedBlock: null });
    } else {
      misses++;
      const victim = chooseVictim(cache, touched);
      const evictedBlock = victim.valid ? victim.block : null;
      if (evictedBlock !== null) cache.evictions++;
      victim.valid = true;
      victim.block = b;
      victim.lastUsed = cycle;
      victim.loadedCycle = cycle;
      victim.hits = 0;
      victim.lastAccess = 'miss';
      victim.lastAccessCycle = cycle;
      touched.add(victim.index);
      blocks.push({ block: b, hit: false, line: victim.index, evictedBlock });
    }
  }

  const latency = cfg.hitLatency + misses * cfg.missPenalty;
  const endCycle = Math.max(cycle + latency - 1, pendingFill);
  for (const ba of blocks) {
    if (!ba.hit) cache.lines[ba.line].readyCycle = endCycle;
  }
  const hit = misses === 0;
  cache.accesses++;
  if (hit) cache.hits++;
  else cache.misses++;
  return { hit, blocks, latency: endCycle - cycle + 1, endCycle };
}
