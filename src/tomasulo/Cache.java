package tomasulo;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Fully associative data cache with LRU replacement. It starts empty.
 *
 *  - Block number (= tag) = floor(address / blockSize)
 *  - Number of lines      = cacheSize / blockSize; any block can go in any line
 *  - Write policy         = write-through + write-allocate. A store writes the
 *                           memory directly and also brings the block into the
 *                           cache, so the cache never holds data that memory
 *                           does not have (no dirty lines, no write-backs).
 *  - Access time          = hit:  hitLatency
 *                           miss: hitLatency + missPenalty (per missing block)
 *  - Replacement          = an empty line first, otherwise the least recently
 *                           used line. Never chosen: lines whose block the
 *                           other memory port is using, and lines holding a
 *                           block the same (misaligned) access needs.
 *
 * The cache keeps tags only; the bytes of a line are read from memory
 * (identical, because of write-through).
 */
public class Cache {
    public static class Line {
        public final int index;
        public boolean valid;
        public long block = -1;
        public int lastUsed = -1;
        public int loadedCycle = -1;
        /** Cycle in which the block fill completes (the line is "filling" until then). */
        public int readyCycle = -1;
        public int hits;
        public String lastAccess;   // "hit", "miss" or null
        public int lastAccessCycle = -1;

        Line(int index) {
            this.index = index;
        }
    }

    /** What happened to one block of an access. */
    public record BlockAccess(long block, boolean hit, int line, Long evictedBlock) {}

    /** Result of an access: hit if every block hit; the access lasts cycles start..endCycle. */
    public record AccessResult(boolean hit, List<BlockAccess> blocks, int latency, int endCycle) {}

    public final int numLines;
    public final int blockSize;
    public final List<Line> lines = new ArrayList<>();
    public int accesses, hits, misses, evictions;
    private final int hitLatency, missPenalty;

    public Cache(SimConfig cfg) {
        numLines = Math.max(1, cfg.cacheSize / cfg.blockSize);
        blockSize = cfg.blockSize;
        hitLatency = cfg.hitLatency;
        missPenalty = cfg.missPenalty;
        for (int i = 0; i < numLines; i++) lines.add(new Line(i));
    }

    public static long blockOf(long address, int blockSize) {
        return Math.floorDiv(address, blockSize);
    }

    /** All block numbers touched by an access of `width` bytes at `address`. */
    public static List<Long> blocksOf(long address, int width, int blockSize) {
        List<Long> out = new ArrayList<>();
        for (long b = blockOf(address, blockSize); b <= blockOf(address + width - 1, blockSize); b++) out.add(b);
        return out;
    }

    private Line find(long block) {
        for (Line l : lines) if (l.valid && l.block == block) return l;
        return null;
    }

    /** Lines that may be used for a new block: empty, or holding a block not in `keep`. */
    private List<Line> usable(Set<Long> keep) {
        List<Line> out = new ArrayList<>();
        for (Line l : lines) if (!l.valid || !keep.contains(l.block)) out.add(l);
        return out;
    }

    /**
     * Performs an access that starts in `cycle`. `busyBlocks` are the blocks the
     * other memory port is using: their lines may not be replaced. Returns null
     * (and changes nothing) when a missing block has no line it may use; the
     * instruction then waits for the other access to finish.
     */
    public AccessResult access(long address, int width, int cycle, Set<Long> busyBlocks) {
        List<Long> wanted = blocksOf(address, width, blockSize);
        int missing = 0;
        for (long b : wanted) if (find(b) == null) missing++;
        // Lines that may NOT be replaced: blocks used by the other memory port, and
        // blocks this same access needs (loading one must not throw out the other).
        Set<Long> keep = new HashSet<>(busyBlocks);
        keep.addAll(wanted);
        if (usable(keep).size() < missing) {
            // Not enough free lines because the other port holds them: wait for it.
            if (numLines >= wanted.size()) return null;
            // The cache has fewer lines than this access has blocks (e.g. 1 line and
            // a misaligned access): its own blocks have to replace each other.
            keep = new HashSet<>(busyBlocks);
            if (usable(keep).isEmpty()) return null;
        }

        List<BlockAccess> blocks = new ArrayList<>();
        for (long b : wanted) {
            Line line = find(b);
            if (line != null) {
                line.lastUsed = cycle;
                line.hits++;
                line.lastAccess = "hit";
                line.lastAccessCycle = cycle;
                blocks.add(new BlockAccess(b, true, line.index, null));
                continue;
            }
            // Miss: use an empty line, otherwise the least recently used allowed line.
            List<Line> candidates = usable(keep); // never empty: checked above
            Line victim = null;
            for (Line l : candidates) if (!l.valid) { victim = l; break; }
            if (victim == null) {
                victim = candidates.get(0);
                for (Line l : candidates) if (l.lastUsed < victim.lastUsed) victim = l;
            }
            Long evicted = victim.valid ? victim.block : null;
            if (evicted != null) evictions++;
            victim.valid = true;
            victim.block = b;
            victim.lastUsed = cycle;
            victim.loadedCycle = cycle;
            victim.hits = 0;
            victim.lastAccess = "miss";
            victim.lastAccessCycle = cycle;
            blocks.add(new BlockAccess(b, false, victim.index, evicted));
        }

        int missCount = 0;
        for (BlockAccess x : blocks) if (!x.hit()) missCount++;
        int latency = hitLatency + missCount * missPenalty;
        int endCycle = cycle + latency - 1;
        // A missing block is "filling" until the access ends.
        for (BlockAccess x : blocks) if (!x.hit()) lines.get(x.line()).readyCycle = endCycle;
        accesses++;
        if (missCount == 0) hits++;
        else misses++;
        return new AccessResult(missCount == 0, blocks, latency, endCycle);
    }
}
