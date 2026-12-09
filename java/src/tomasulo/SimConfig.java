package tomasulo;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** Everything the user can configure before a run. */
public class SimConfig {
    /** One explicit memory value (it overrides the fill mode). kind: byte, word, dword or double. */
    public record MemInit(long address, String kind, double value) {}

    /** A problem found by validate(). */
    public record Issue(String field, String message) {}

    /** Latency of each instruction type in cycles (loads/stores use the cache time instead). */
    public final Map<String, Integer> latencies = new LinkedHashMap<>();
    /** Number of reservation stations / buffers per group. */
    public final Map<String, Integer> stations = new LinkedHashMap<>();
    public int queueSize = 8;
    public int cacheSize = 64;
    public int blockSize = 16;
    public int hitLatency = 1;
    public int missPenalty = 10;
    public int memorySize = 1024;
    /** course (the 10 course doubles), double / word (seeded random 1..10) or zero. */
    public String randomMemory = "course";
    public int memorySeed = 702;
    /** Start state of the 2-bit predictor: 0=00 ... 3=11 (required: 11). */
    public int predictorInitial = 3;
    public int maxCycles = 5000;
    public final TreeMap<Integer, Double> initialR = new TreeMap<>();
    public final TreeMap<Integer, Double> initialF = new TreeMap<>();
    public final List<MemInit> initialMemory = new ArrayList<>();

    /** The default configuration. */
    public SimConfig() {
        latencies.put("fpAdd", 2);
        latencies.put("fpSub", 2);
        latencies.put("fpMul", 10);
        latencies.put("fpDiv", 40);
        latencies.put("intAlu", 1);
        latencies.put("branch", 1);
        stations.put("fpAdd", 3);
        stations.put("fpMul", 2);
        stations.put("int", 3);
        stations.put("load", 3);
        stations.put("store", 3);
    }

    public SimConfig copy() {
        SimConfig c = new SimConfig();
        c.latencies.putAll(latencies);
        c.stations.putAll(stations);
        c.queueSize = queueSize;
        c.cacheSize = cacheSize;
        c.blockSize = blockSize;
        c.hitLatency = hitLatency;
        c.missPenalty = missPenalty;
        c.memorySize = memorySize;
        c.randomMemory = randomMemory;
        c.memorySeed = memorySeed;
        c.predictorInitial = predictorInitial;
        c.maxCycles = maxCycles;
        c.initialR.putAll(initialR);
        c.initialF.putAll(initialF);
        c.initialMemory.addAll(initialMemory);
        return c;
    }

    private static final long MAX_SAFE = 9007199254740991L; // 2^53 - 1

    /** Like JavaScript Number.isInteger: finite and without a fraction. */
    private static boolean isInteger(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v) && v == Math.rint(v);
    }

    private static void range(List<Issue> issues, String field, long v, long min, long max, String label) {
        if (v < min || v > max) issues.add(new Issue(field, label + " must be between " + min + " and " + max));
    }

    /** Checks the configuration; an empty list means it is valid. */
    public List<Issue> validate() {
        List<Issue> issues = new ArrayList<>();
        for (var e : latencies.entrySet()) range(issues, "latencies." + e.getKey(), e.getValue(), 1, 1000, "Latency \"" + e.getKey() + "\"");
        for (var e : stations.entrySet()) range(issues, "stations." + e.getKey(), e.getValue(), 1, 16, "Station count \"" + e.getKey() + "\"");
        range(issues, "queueSize", queueSize, 1, 64, "Instruction queue size");
        range(issues, "cache.size", cacheSize, 1, 65536, "Cache size");
        range(issues, "cache.blockSize", blockSize, 1, 4096, "Block size");
        range(issues, "cache.hitLatency", hitLatency, 1, 100, "Hit latency");
        range(issues, "cache.missPenalty", missPenalty, 0, 1000, "Miss penalty");
        range(issues, "memorySize", memorySize, 64, 1 << 20, "Memory size");
        range(issues, "maxCycles", maxCycles, 10, 100000, "Cycle limit");
        range(issues, "memorySeed", memorySeed, 0, 2147483647L, "Random seed");
        if (!List.of("course", "double", "word", "zero").contains(randomMemory)) issues.add(new Issue("randomMemory", "Unknown memory fill mode"));
        // The course values fill bytes 0..79, so course mode needs at least 80 bytes of memory.
        if (randomMemory.equals("course") && memorySize < Memory.COURSE_MEMORY_BYTES) {
            issues.add(new Issue("memorySize", "Course memory needs at least " + Memory.COURSE_MEMORY_BYTES
                    + " bytes (10 doubles); choose a larger memory size or another fill mode"));
        }
        if (blockSize <= 0 || (blockSize & (blockSize - 1)) != 0) {
            issues.add(new Issue("cache.blockSize", "Block size must be a power of two (1, 2, 4, 8, 16, ...)"));
        }
        if (cacheSize < blockSize) issues.add(new Issue("cache.size", "Cache size must be at least one block"));
        else if (cacheSize % blockSize != 0) issues.add(new Issue("cache.size", "Cache size must be a multiple of the block size"));
        if (predictorInitial < 0 || predictorInitial > 3) issues.add(new Issue("predictorInitial", "Predictor initial state must be 0-3"));

        for (char kind : new char[] {'R', 'F'}) {
            for (var e : (kind == 'R' ? initialR : initialF).entrySet()) {
                int idx = e.getKey();
                double v = e.getValue();
                String k = Integer.toString(idx);
                if (idx < 0 || idx > 31) issues.add(new Issue("initialRegisters." + kind, kind + k + " is not a valid register"));
                if (Double.isNaN(v) || Double.isInfinite(v)) issues.add(new Issue("initialRegisters." + kind + "." + k, kind + k + " must be a finite number"));
                if (kind == 'R' && !isInteger(v)) issues.add(new Issue("initialRegisters.R." + k, "R" + k + " must be an integer"));
                else if (kind == 'R' && Math.abs(v) > MAX_SAFE) {
                    issues.add(new Issue("initialRegisters.R." + k, "R" + k + " must be between -" + MAX_SAFE + " and " + MAX_SAFE + " (2^53 - 1)"));
                }
                if (kind == 'R' && idx == 0 && v != 0) issues.add(new Issue("initialRegisters.R.0", "R0 is hard-wired to 0"));
            }
        }
        for (int i = 0; i < initialMemory.size(); i++) {
            MemInit m = initialMemory.get(i);
            String f = "initialMemory." + i;
            String n = "Memory init #" + (i + 1) + ": ";
            if (!List.of("byte", "word", "dword", "double").contains(m.kind())) {
                issues.add(new Issue(f, n + "unknown type \"" + m.kind() + "\""));
            } else if (m.address() < 0 || m.address() + Isa.width(m.kind()) > memorySize) {
                issues.add(new Issue(f, n + "address " + m.address() + " is outside memory (0.." + (memorySize - 1) + ")"));
            }
            double v = m.value();
            boolean whole = isInteger(v);
            if (Double.isNaN(v) || Double.isInfinite(v)) {
                issues.add(new Issue(f, n + "value must be a finite number"));
            } else if (m.kind().equals("dword") && (!whole || Math.abs(v) > MAX_SAFE)) {
                issues.add(new Issue(f, n + "a 64-bit integer must be a whole number between -" + MAX_SAFE + " and " + MAX_SAFE + " (2^53 - 1)"));
            } else if (m.kind().equals("word") && (!whole || v < -2147483648.0 || v > 2147483647.0)) {
                issues.add(new Issue(f, n + "a 32-bit word must be a whole number between -2147483648 and 2147483647"));
            }
        }
        return issues;
    }
}
