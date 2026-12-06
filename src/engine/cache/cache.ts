import type { CacheConfig, CacheLine, CacheState } from '../types';

/**
 * Fully associative data cache with LRU replacement. It starts empty.
 *
 *  - Block number (= tag) = floor(address / blockSize)
 *  - Block byte range     = [block * blockSize, block * blockSize + blockSize - 1]
 *  - Number of lines      = cacheSize / blockSize; any block can go in any line
 *  - Write policy         = write-through + write-allocate. A store writes the
 *                           memory directly and also brings the block into the
 *                           cache, so the cache never holds data that memory
 *                           does not have (no dirty lines, no write-backs).
 *  - Access time          = hit:  hitLatency
 *                           miss: hitLatency + missPenalty (per missing block;
 *                           an aligned access touches exactly one block)
 *  - Replacement          = an empty line first, otherwise the least recently
 *                           used line. Never chosen: lines whose block the
 *                           other memory port is using, and lines holding a
 *                           block the same (misaligned) access needs.
 *
 * The cache keeps tags only; the bytes shown for a line are read from memory
 * (identical, because of write-through).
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

/** All block numbers touched by an access of `width` bytes at `address`. */
export function blocksOf(address: number, width: number, blockSize: number): number[] {
  const out: number[] = [];
  for (let b = blockOf(address, blockSize); b <= blockOf(address + width - 1, blockSize); b++) out.push(b);
  return out;
}

/**
 * Performs an access that starts in `cycle`. `busyBlocks` are the blocks the
 * other memory port is using: their lines may not be replaced. Returns null
 * (and changes nothing) when a missing block has no line it may use; the
 * instruction then waits for the other access to finish.
 */
export function accessCache(
  cache: CacheState,
  cfg: CacheConfig,
  address: number,
  width: number,
  cycle: number,
  busyBlocks: Set<number> = new Set(),
): CacheAccessResult | null {
  const wanted = blocksOf(address, width, cache.blockSize);
  const missing = wanted.filter((b) => !cache.lines.some((l) => l.valid && l.block === b));
  // Lines that may NOT be replaced: blocks used by the other memory port, and
  // blocks this same access needs (a misaligned access can touch two blocks;
  // loading one must not throw out the other).
  let keep = new Set([...busyBlocks, ...wanted]);
  const usable = (k: Set<number>) => cache.lines.filter((l) => !l.valid || !k.has(l.block));
  if (usable(keep).length < missing.length) {
    // Not enough free lines because the other port holds them: wait for it.
    if (cache.numLines >= wanted.length) return null;
    // The cache has fewer lines than this access has blocks (e.g. 1 line and
    // a misaligned access): its own blocks have to replace each other.
    keep = new Set(busyBlocks);
    if (usable(keep).length === 0) return null;
  }

  const blocks: BlockAccess[] = [];
  for (const b of wanted) {
    const line = cache.lines.find((l) => l.valid && l.block === b);
    if (line) {
      line.lastUsed = cycle;
      line.hits++;
      line.lastAccess = 'hit';
      line.lastAccessCycle = cycle;
      blocks.push({ block: b, hit: true, line: line.index, evictedBlock: null });
      continue;
    }
    // Miss: use an empty line, otherwise the least recently used allowed line.
    const candidates = usable(keep); // never empty: checked above
    const victim = candidates.find((l) => !l.valid) ?? candidates.reduce((a, c) => (c.lastUsed < a.lastUsed ? c : a));
    const evictedBlock = victim.valid ? victim.block : null;
    if (evictedBlock !== null) cache.evictions++;
    Object.assign(victim, { valid: true, block: b, lastUsed: cycle, loadedCycle: cycle, hits: 0, lastAccess: 'miss', lastAccessCycle: cycle });
    blocks.push({ block: b, hit: false, line: victim.index, evictedBlock });
  }

  const misses = blocks.filter((x) => !x.hit).length;
  const latency = cfg.hitLatency + misses * cfg.missPenalty;
  const endCycle = cycle + latency - 1;
  // A missing block is "filling" until the access ends.
  for (const x of blocks) if (!x.hit) cache.lines[x.line].readyCycle = endCycle;
  cache.accesses++;
  if (misses === 0) cache.hits++;
  else cache.misses++;
  return { hit: misses === 0, blocks, latency, endCycle };
}
