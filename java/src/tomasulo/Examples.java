package tomasulo;

import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;

/** The built-in test programs, with their expected final values. */
public final class Examples {
    private Examples() {}

    public static class Example {
        public final String id, title, category, description, focus, code;
        /** Changes to the default configuration (registers, memory, cache, ...). */
        public final SimConfig config = new SimConfig();
        public final TreeMap<Integer, Long> expectR = new TreeMap<>();
        public final TreeMap<Integer, Double> expectF = new TreeMap<>();
        public final List<SimConfig.MemInit> expectMemory = new ArrayList<>();

        Example(String id, String title, String category, String description, String focus, String code) {
            this.id = id;
            this.title = title;
            this.category = category;
            this.description = description;
            this.focus = focus;
            this.code = code;
        }

        /** The full configuration for this example on top of a base configuration. */
        public SimConfig configOn(SimConfig base) {
            SimConfig c = base.copy();
            c.initialR.clear();
            c.initialR.putAll(config.initialR);
            c.initialF.clear();
            c.initialF.putAll(config.initialF);
            c.initialMemory.clear();
            c.initialMemory.addAll(config.initialMemory);
            SimConfig d = new SimConfig();
            for (String k : Isa.LATENCY_KEYS) if (!config.latencies.get(k).equals(d.latencies.get(k))) c.latencies.put(k, config.latencies.get(k));
            for (String g : Isa.GROUPS) if (!config.stations.get(g).equals(d.stations.get(g))) c.stations.put(g, config.stations.get(g));
            if (config.cacheSize != d.cacheSize) c.cacheSize = config.cacheSize;
            if (config.blockSize != d.blockSize) c.blockSize = config.blockSize;
            if (config.hitLatency != d.hitLatency) c.hitLatency = config.hitLatency;
            if (config.missPenalty != d.missPenalty) c.missPenalty = config.missPenalty;
            if (config.predictorInitial != d.predictorInitial) c.predictorInitial = config.predictorInitial;
            if (config.queueSize != d.queueSize) c.queueSize = config.queueSize;
            return c;
        }

        /** The configuration for this example on top of the defaults. */
        public SimConfig config() {
            return configOn(new SimConfig());
        }
    }

    public static final List<Example> ALL = new ArrayList<>();

    private static Example add(String id, String title, String category, String description, String focus, String code) {
        Example e = new Example(id, title, category, description, focus, code);
        ALL.add(e);
        return e;
    }

    public static Example byId(String id) {
        for (Example e : ALL) if (e.id.equals(id)) return e;
        return null;
    }

    static {
        Example e;
        e = add("official", "Official project example", "Loops",
                "The loop from the project PDF: Y[i] = X[i] * F4 + F6 for 4 doubles at addresses 0, 8, 16, 24.",
                "Loop, RAW chains, loads/stores, branch prediction and flush on loop exit.",
                """
ADDI R1, R0, #0
ADDI R2, R0, #32
LOOP:
L.D F0, 0(R1)
MUL.D F2, F0, F4
ADD.D F2, F2, F6
S.D F2, 0(R1)
ADDI R1, R1, #8
BNE R1, R2, LOOP
""");
        e.config.initialF.put(4, 2.0);
        e.config.initialF.put(6, 1.0);
        e.expectR.put(1, 32L);
        e.expectR.put(2, 32L);
        e.expectF.put(0, 6.0);
        e.expectF.put(2, 13.0);
        e.expectF.put(4, 2.0);
        e.expectF.put(6, 1.0);
        e.expectMemory.add(new SimConfig.MemInit(0, "double", 9.0));
        e.expectMemory.add(new SimConfig.MemInit(8, "double", 5.0));
        e.expectMemory.add(new SimConfig.MemInit(16, "double", 7.0));
        e.expectMemory.add(new SimConfig.MemInit(24, "double", 13.0));

        e = add("basic", "Basic arithmetic", "Basics",
                "Independent integer and floating-point operations of every ALU type.",
                "All functional units working in parallel with different latencies.",
                """
; Independent operations: no hazards
ADDI R1, R0, #10
SUBI R2, R1, #3
ADD.D F2, F4, F6
SUB.D F8, F4, F6
MUL.D F10, F4, F6
DIV.D F12, F4, F6
""");
        e.config.initialF.put(4, 6.0);
        e.config.initialF.put(6, 2.0);
        e.expectR.put(1, 10L);
        e.expectR.put(2, 7L);
        e.expectF.put(2, 8.0);
        e.expectF.put(8, 4.0);
        e.expectF.put(10, 12.0);
        e.expectF.put(12, 3.0);

        e = add("raw", "RAW dependency chain", "Hazards",
                "Each instruction consumes the result of the previous one (read after write).",
                "Qj/Qk tags, waiting stations, values arriving over the CDB.",
                """
L.D F0, 0(R1)
MUL.D F2, F0, F4
ADD.D F6, F2, F8
S.D F6, 8(R1)
""");
        e.config.initialR.put(1, 16.0);
        e.config.initialF.put(4, 2.0);
        e.config.initialF.put(8, 1.0);
        e.config.initialMemory.add(new SimConfig.MemInit(16, "double", 3.0));
        e.expectF.put(0, 3.0);
        e.expectF.put(2, 6.0);
        e.expectF.put(6, 7.0);
        e.expectMemory.add(new SimConfig.MemInit(24, "double", 7.0));

        e = add("war", "WAR dependency", "Hazards",
                "SUB.D writes F8 while the older ADD.D still has to read F8.",
                "Operands are copied into the station at issue, so the younger write cannot corrupt the older read.",
                """
DIV.D F2, F0, F4    ; slow producer of F2
ADD.D F6, F2, F8    ; reads F8 (old value 1)
SUB.D F8, F10, F12  ; writes F8 early -> WAR
MUL.D F14, F8, F4   ; reads the new F8
""");
        e.config.initialF.put(0, 20.0);
        e.config.initialF.put(4, 4.0);
        e.config.initialF.put(8, 1.0);
        e.config.initialF.put(10, 9.0);
        e.config.initialF.put(12, 2.0);
        e.expectF.put(2, 5.0);
        e.expectF.put(6, 6.0);
        e.expectF.put(8, 7.0);
        e.expectF.put(14, 28.0);

        e = add("waw", "WAW dependency", "Hazards",
                "A slow DIV.D and a fast ADD.D both write F2; the ADD.D finishes first.",
                "Register renaming: only the latest writer (Qi) updates F2.",
                """
DIV.D F2, F0, F4    ; slow write to F2
ADD.D F2, F6, F8    ; fast write to F2 (final value)
ADD.D F10, F2, F6   ; must read the ADD.D result
""");
        e.config.initialF.put(0, 40.0);
        e.config.initialF.put(4, 4.0);
        e.config.initialF.put(6, 3.0);
        e.config.initialF.put(8, 4.0);
        e.expectF.put(2, 7.0);
        e.expectF.put(10, 10.0);

        e = add("cdb", "CDB contention", "CDB",
                "Instructions with different latencies finish in the same cycle and compete for the single CDB.",
                "Arbitration: the oldest instruction publishes first, the others retry next cycle.",
                """
ADDI R1, R0, #1
ADD.D F2, F0, F4
ADDI R2, R0, #2     ; finishes with ADD.D -> conflict
SUB.D F6, F0, F4
ADDI R3, R0, #3     ; finishes with SUB.D -> conflict
ADD.D F8, F2, F6    ; consumer of both
""");
        e.config.initialF.put(0, 5.0);
        e.config.initialF.put(4, 3.0);
        e.expectR.put(1, 1L);
        e.expectR.put(2, 2L);
        e.expectR.put(3, 3L);
        e.expectF.put(2, 8.0);
        e.expectF.put(6, 2.0);
        e.expectF.put(8, 10.0);

        e = add("cache", "Cache hits, misses & eviction", "Memory",
                "2-line cache with 16-byte blocks. Loads touch blocks 0, 0, 1, 2 and 0 again.",
                "Compulsory misses, a hit after the block is loaded, LRU eviction and a later re-miss.",
                """
L.D F0, 0(R0)     ; block 0: miss
L.D F2, 8(R0)     ; block 0: hit
L.D F4, 16(R0)    ; block 1: miss
L.D F6, 32(R0)    ; block 2: miss, evicts LRU block 0
L.D F8, 0(R0)     ; block 0 again: miss
""");
        e.config.initialMemory.add(new SimConfig.MemInit(0, "double", 1.0));
        e.config.initialMemory.add(new SimConfig.MemInit(8, "double", 2.0));
        e.config.initialMemory.add(new SimConfig.MemInit(16, "double", 3.0));
        e.config.initialMemory.add(new SimConfig.MemInit(32, "double", 4.0));
        e.config.cacheSize = 32;
        e.config.blockSize = 16;
        e.config.hitLatency = 1;
        e.config.missPenalty = 6;
        e.expectF.put(0, 1.0);
        e.expectF.put(2, 2.0);
        e.expectF.put(4, 3.0);
        e.expectF.put(6, 4.0);
        e.expectF.put(8, 1.0);

        e = add("clash", "Load/store address clash", "Memory",
                "Loads follow stores to the same address while the store data is still being computed.",
                "Lecture 13: a load whose address matches a store in the store buffer is not issued until that store finishes, so it reads 5, not the stale 99.",
                """
ADDI R1, R0, #64
DIV.D F2, F0, F4     ; slow producer of store data
S.D F2, 0(R1)        ; store to 64
L.D F6, 0(R1)        ; same address: must see 5, not 99
ADD.D F8, F6, F4
S.D F8, 8(R1)        ; store to 72
L.D F10, 8(R1)       ; same address again
""");
        e.config.initialF.put(0, 10.0);
        e.config.initialF.put(4, 2.0);
        e.config.initialMemory.add(new SimConfig.MemInit(64, "double", 99.0));
        e.config.initialMemory.add(new SimConfig.MemInit(72, "double", 99.0));
        e.expectF.put(2, 5.0);
        e.expectF.put(6, 5.0);
        e.expectF.put(8, 7.0);
        e.expectF.put(10, 7.0);
        e.expectMemory.add(new SimConfig.MemInit(64, "double", 5.0));
        e.expectMemory.add(new SimConfig.MemInit(72, "double", 7.0));

        e = add("overlap", "Overlapping byte ranges", "Memory",
                "Stores and loads of different widths overlap without starting at the same address.",
                "Clashes are detected on overlapping bytes, not only equal addresses: each access waits until the overlapping older one is done.",
                """
ADDI R1, R0, #96
ADDI R2, R0, #1000
ADDI R3, R0, #7
SD R2, 0(R1)      ; bytes 96..103
LW R4, 0(R1)      ; bytes 96..99: overlaps the SD -> waits (RAW)
SW R3, 4(R1)      ; bytes 100..103: overlaps the SD -> waits (WAW)
LD R5, 0(R1)      ; bytes 96..103: overlaps the SW -> waits
LW R6, 4(R1)      ; bytes 100..103 = 7
""");
        e.expectR.put(4, 1000L);
        e.expectR.put(5, 30064772072L);
        e.expectR.put(6, 7L);
        e.expectMemory.add(new SimConfig.MemInit(96, "dword", 30064772072.0));

        e = add("taken", "Branch taken (predicted taken)", "Branches",
                "BNE is taken. The prediction bits start at 11 (Strongly Taken), so the prediction is correct.",
                "Correct prediction: the predicted path is kept and nothing is flushed. Bits 11 stay 11.",
                """
ADDI R1, R0, #1
ADDI R2, R0, #2
BNE R1, R2, SKIP    ; taken
ADDI R3, R0, #99    ; skipped
SKIP:
ADDI R4, R0, #4
""");
        e.expectR.put(1, 1L);
        e.expectR.put(2, 2L);
        e.expectR.put(3, 0L);
        e.expectR.put(4, 4L);

        e = add("not-taken", "Branch not taken (mispredicted)", "Branches",
                "BNE compares equal registers and falls through, but the bits start at 11 so it is predicted taken.",
                "Misprediction: the instruction fetched at the target is flushed, the correct path is fetched. Bits 11 -> 10.",
                """
ADDI R1, R0, #5
ADDI R2, R0, #5
BNE R1, R2, SKIP    ; not taken
ADDI R3, R0, #3
SKIP:
ADDI R4, R0, #4
""");
        e.expectR.put(3, 3L);
        e.expectR.put(4, 4L);

        e = add("mispredict", "Loop exit misprediction & flush", "Branches",
                "A 2-iteration loop with a store. At the exit the branch is predicted taken, so a wrong 3rd iteration (including a store to address 16) is issued.",
                "Wrong-path instructions are issued but never execute, then flushed: memory[16] keeps 100 and the register status is restored.",
                """
ADDI R1, R0, #0
ADDI R2, R0, #16
LOOP:
L.D F0, 0(R1)
ADD.D F0, F0, F2
S.D F0, 0(R1)
ADDI R1, R1, #8
BNE R1, R2, LOOP    ; exit predicted taken -> wrong path
SUBI R3, R0, #1
""");
        e.config.initialF.put(2, 10.0);
        e.config.initialMemory.add(new SimConfig.MemInit(0, "double", 1.0));
        e.config.initialMemory.add(new SimConfig.MemInit(8, "double", 2.0));
        e.config.initialMemory.add(new SimConfig.MemInit(16, "double", 100.0));
        e.expectR.put(1, 16L);
        e.expectR.put(3, -1L);
        e.expectF.put(0, 12.0);
        e.expectMemory.add(new SimConfig.MemInit(0, "double", 11.0));
        e.expectMemory.add(new SimConfig.MemInit(8, "double", 12.0));
        e.expectMemory.add(new SimConfig.MemInit(16, "double", 100.0));

        e = add("loop", "Array sum loop", "Loops",
                "Sums five doubles with a loop and stores the total at address 64.",
                "Repeated dynamic instances of the same static instructions; predictor learning.",
                """
ADDI R1, R0, #0      ; byte index
ADDI R2, R0, #40     ; end (5 doubles)
LOOP:
L.D F2, 0(R1)
ADD.D F0, F0, F2
ADDI R1, R1, #8
BNE R1, R2, LOOP
S.D F0, 64(R0)
""");
        e.config.initialMemory.add(new SimConfig.MemInit(0, "double", 1.0));
        e.config.initialMemory.add(new SimConfig.MemInit(8, "double", 2.0));
        e.config.initialMemory.add(new SimConfig.MemInit(16, "double", 3.0));
        e.config.initialMemory.add(new SimConfig.MemInit(24, "double", 4.0));
        e.config.initialMemory.add(new SimConfig.MemInit(32, "double", 5.0));
        e.expectR.put(1, 40L);
        e.expectF.put(0, 15.0);
        e.expectMemory.add(new SimConfig.MemInit(64, "double", 15.0));

        e = add("countdown", "Countdown loop (SUBI + BNEZ)", "Loops",
                "A counter decremented with SUBI controls the loop.",
                "SUBI + BNEZ; loop-carried dependency on F2.",
                """
ADDI R1, R0, #4
LOOP: ADD.D F2, F2, F4
SUBI R1, R1, #1
BNEZ R1, LOOP
""");
        e.config.initialF.put(4, 2.5);
        e.expectR.put(1, 0L);
        e.expectF.put(2, 10.0);

        e = add("rs-full", "Reservation stations full", "Resources",
                "Three multiplies with only two FP Mul/Div stations: the third must stall at issue.",
                "Structural hazard: in-order issue blocks everything behind the stalled instruction.",
                """
MUL.D F2, F0, F4
MUL.D F6, F0, F4
MUL.D F8, F0, F4    ; no free Mul station -> stalls
ADD.D F10, F0, F4   ; stuck behind it (in-order issue)
""");
        e.config.initialF.put(0, 3.0);
        e.config.initialF.put(4, 4.0);
        e.config.stations.put("fpMul", 2);
        e.expectF.put(2, 12.0);
        e.expectF.put(6, 12.0);
        e.expectF.put(8, 12.0);
        e.expectF.put(10, 7.0);

        e = add("mixed", "Mixed integer & floating point", "Basics",
                "Double-precision FP, 32/64-bit integer loads/stores and integer arithmetic together.",
                "Separate R and F register files and every load/store width.",
                """
ADDI R1, R0, #0
L.D F1, 0(R1)
L.D F2, 8(R1)
MUL.D F3, F1, F2
ADD.D F4, F3, F1
S.D F4, 16(R1)
LW R3, 24(R1)
ADDI R4, R3, #100
SW R4, 28(R1)
LD R5, 32(R1)
SUBI R6, R5, #1
SD R6, 40(R1)
""");
        e.config.initialMemory.add(new SimConfig.MemInit(0, "double", 1.5));
        e.config.initialMemory.add(new SimConfig.MemInit(8, "double", 4.0));
        e.config.initialMemory.add(new SimConfig.MemInit(24, "word", -20.0));
        e.config.initialMemory.add(new SimConfig.MemInit(32, "dword", 123456789012.0));
        e.expectR.put(3, -20L);
        e.expectR.put(4, 80L);
        e.expectR.put(5, 123456789012L);
        e.expectR.put(6, 123456789011L);
        e.expectF.put(1, 1.5);
        e.expectF.put(2, 4.0);
        e.expectF.put(3, 6.0);
        e.expectF.put(4, 7.5);
        e.expectMemory.add(new SimConfig.MemInit(16, "double", 7.5));
        e.expectMemory.add(new SimConfig.MemInit(28, "word", 80.0));
        e.expectMemory.add(new SimConfig.MemInit(40, "dword", 123456789011.0));

        e = add("fp-pipelined", "Independent FP divides (pipelined)", "Resources",
                "Two independent DIV.D (40 cycles each). In the regular pipeline the divider is pipelined, so the second enters one cycle after the first.",
                "Pipelined FP units: both divisions are in flight at the same time (D1..D40 overlap).",
                """
DIV.D F0, F2, F4
DIV.D F6, F2, F4
ADD.D F8, F2, F4
ADD.D F10, F2, F4
""");
        e.config.initialF.put(2, 20.0);
        e.config.initialF.put(4, 2.0);
        e.expectF.put(0, 10.0);
        e.expectF.put(6, 10.0);
        e.expectF.put(8, 22.0);
        e.expectF.put(10, 22.0);

        e = add("mem-ports", "Two memory ports", "Memory",
                "Three loads to three different cache blocks (16-byte blocks). Only two memory operations can run at the same time.",
                "The third load waits for a free memory port, then all three complete.",
                """
L.D F0, 0(R0)    ; block 0
L.D F2, 16(R0)   ; block 1
L.D F4, 32(R0)   ; block 2 -> waits for a port
""");
        e.config.initialMemory.add(new SimConfig.MemInit(0, "double", 1.0));
        e.config.initialMemory.add(new SimConfig.MemInit(16, "double", 2.0));
        e.config.initialMemory.add(new SimConfig.MemInit(32, "double", 3.0));
        e.expectF.put(0, 1.0);
        e.expectF.put(2, 2.0);
        e.expectF.put(4, 3.0);

        e = add("same-block", "Same cache block", "Memory",
                "Two loads in the same 16-byte block (addresses 0 and 8). Two simultaneous accesses must use different blocks.",
                "The second load waits until the first finishes, then hits on the block the first one brought in.",
                """
L.D F0, 0(R0)    ; block 0: miss
L.D F2, 8(R0)    ; block 0 too: waits, then hit
""");
        e.config.initialMemory.add(new SimConfig.MemInit(0, "double", 1.25));
        e.config.initialMemory.add(new SimConfig.MemInit(8, "double", 2.5));
        e.expectF.put(0, 1.25);
        e.expectF.put(2, 2.5);

        e = add("lecture13", "Lecture 13 loop (SUBI / BNEZ)", "Loops",
                "The loop from Lecture 13: multiply 10 doubles (addresses 80 down to 8) by F2 = 1.33.",
                "BNEZ loop control with SUBI, memory ordering of the load and store of each iteration.",
                """
LOOP:
L.D F0, 0(R1)
MUL.D F4, F0, F2
S.D F4, 0(R1)
SUBI R1, R1, #8
BNEZ R1, LOOP
""");
        e.config.initialR.put(1, 80.0);
        e.config.initialF.put(2, 1.33);
        e.expectR.put(1, 0L);

    }
}
