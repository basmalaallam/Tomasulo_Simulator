package tomasulo;

import java.util.List;

/**
 * Readable checks of the main rules, written directly in Java.
 * (The full comparison with the TypeScript version is in ScenarioTest.)
 */
public final class EngineTests {
    private EngineTests() {}

    private static int passed, failed;

    private static void check(String name, boolean ok) {
        if (ok) passed++;
        else {
            failed++;
            System.out.println("  FAILED: " + name);
        }
    }

    private static Simulator run(String mode, String source, SimConfig c) {
        return Simulator.simulateSource(mode, source, c);
    }

    /** Runs all checks; returns the number of failures. */
    public static int runAll() {
        passed = failed = 0;

        // Every built-in example gives its expected registers and memory, in both modes.
        for (Examples.Example ex : Examples.ALL) {
            for (String mode : new String[] {"tomasulo", "pipeline"}) {
                Simulator sim = run(mode, ex.code, ex.config());
                String n = "example " + ex.id + " (" + mode + ")";
                check(n + " completes", "completed".equals(sim.haltReason));
                ex.expectR.forEach((r, v) -> check(n + " R" + r + " = " + v, sim.regs.R[r].value.asLong() == v));
                ex.expectF.forEach((r, v) -> check(n + " F" + r + " = " + v, sim.regs.F[r].value.asDouble() == v));
                for (SimConfig.MemInit m : ex.expectMemory) {
                    check(n + " memory[" + m.address() + "] = " + m.value(), Memory.read(sim.memory, m.address(), m.kind()) == m.value());
                }
            }
        }

        // Official example on the course memory: 63 cycles in Tomasulo (as shown in the GUI and the report).
        Simulator off = run("tomasulo", Examples.byId("official").code, Examples.byId("official").config());
        check("official example takes 63 cycles", off.cycle == 63);
        check("official example: 1 misprediction, predictor ends at 10", off.stats().mispredictions == 1 && off.predictor.counter == 2);

        // Memory starts with the course values 4, 2, 3, 6, 5, 10, 7, 8, 9, 9 (8-byte doubles).
        byte[] mem = Memory.create(1024, List.of(), "course", 1);
        for (int i = 0; i < 10; i++) check("course value " + i, Memory.read(mem, i * 8L, "double") == Memory.COURSE_MEMORY[i]);
        check("4.00 is stored as bytes 00 00 00 00 00 00 10 40", mem[6] == 0x10 && mem[7] == 0x40);

        // Course memory needs at least 80 bytes; other fill modes accept 64.
        for (int size : new int[] {64, 79}) {
            SimConfig c = new SimConfig();
            c.memorySize = size;
            check("course memory with " + size + " bytes is rejected", c.validate().stream().anyMatch(i -> i.message().contains("at least 80 bytes")));
        }
        SimConfig ok80 = new SimConfig();
        ok80.memorySize = 80;
        check("course memory with 80 bytes is valid", ok80.validate().isEmpty());
        SimConfig zero64 = new SimConfig();
        zero64.memorySize = 64;
        zero64.randomMemory = "zero";
        check("64 bytes is valid in zero mode", zero64.validate().isEmpty());
        boolean threw = false;
        try {
            Memory.create(64, List.of(), "course", 1);
        } catch (SimulationError e) {
            threw = true;
        }
        check("a partial course memory is never built", threw);

        // The 2-bit predictor follows the lecture diagram exactly.
        int[][] next = {{0, 1}, {0, 3}, {0, 3}, {2, 3}};
        for (int s = 0; s < 4; s++) {
            for (int t = 0; t < 2; t++) {
                Predictor p = new Predictor(s);
                p.update(t == 1, false, 1);
                check("predictor " + Format.bits(s) + (t == 1 ? " + taken" : " + not taken") + " -> " + Format.bits(next[s][t]), p.counter == next[s][t]);
            }
        }
        check("predictor starts at 11", new SimConfig().predictorInitial == 3);

        // Display: FP values with at least 2 decimals, integers exactly.
        check("4 shows as 4.00", Format.num(Value.ofFp(4)).equals("4.00"));
        check("1.33 shows as 1.33", Format.num(Value.ofFp(1.33)).equals("1.33"));
        check("integer shows exactly", Format.num(Value.ofInt(9007199254740993L)).equals("9007199254740993"));

        // Exact 64-bit integers: LD/SD copy all 64 bits; ADDI wraps around.
        SimConfig big = new SimConfig();
        big.initialMemory.add(new SimConfig.MemInit(96, "word", -1));
        big.initialMemory.add(new SimConfig.MemInit(100, "word", 2147483647));
        for (String mode : new String[] {"tomasulo", "pipeline"}) {
            Simulator sim = run(mode, "LD R1, 96(R0)\nSD R1, 104(R0)\nLD R2, 104(R0)\nADDI R3, R2, #1", big);
            check(mode + ": LD reads 2^63 - 1 exactly", sim.regs.R[1].value.asLong() == Long.MAX_VALUE);
            check(mode + ": SD/LD copy all 64 bits", sim.regs.R[2].value.asLong() == Long.MAX_VALUE);
            check(mode + ": ADDI wraps around at 64 bits", sim.regs.R[3].value.asLong() == Long.MIN_VALUE);
        }

        // Parser errors are reported with the line number.
        Parser.Result bad = Parser.parse("ADDI R1, R0, #1\nFOO R1, R2\nBNE R1, R2, NOWHERE");
        check("parser reports unknown instruction on line 2", bad.diagnostics().stream().anyMatch(d -> d.line() == 2 && d.message().startsWith("Unknown")));
        check("parser reports undefined label on line 3", bad.diagnostics().stream().anyMatch(d -> d.line() == 3 && d.message().contains("Undefined label")));
        check("parser rejects numbers beyond 2^53 - 1", !Parser.parse("ADDI R1, R0, #9007199254740992").ok());

        System.out.println("  " + passed + " of " + (passed + failed) + " engine checks passed");
        return failed;
    }
}
