package tomasulo;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** What both engines (Tomasulo and the regular pipeline) have in common. */
public abstract class Simulator {
    /** One line of the event log. instId may be null. */
    public record Event(int cycle, String type, String message, Integer instId) {}

    /** Results shown on the performance page. */
    public static class Stats {
        public String mode;
        public int cycles, completed, issued, flushed;
        public double cpi, ipc;
        public int stallCycles;
        public Map<String, Integer> stallBreakdown = new LinkedHashMap<>();
        public int cacheAccesses, cacheHits, cacheMisses;
        public double cacheHitRate;
        public int branches, mispredictions;
        public double predictionAccuracy;
        public int forwards, cdbConflicts;
        /** name -> busy fraction (0..1) */
        public Map<String, Double> utilization = new LinkedHashMap<>();
    }

    public final Program program;
    public final SimConfig config;
    public final List<DynInst> insts = new ArrayList<>();
    public final List<Event> events = new ArrayList<>();
    public int cycle = 0;
    public boolean done = false;
    public String error;
    /** completed, error or cycle-limit */
    public String haltReason;

    public RegisterFile regs;
    public final byte[] memory;
    public final Cache cache;
    public final Predictor predictor;
    public int fetchPC = 0;

    protected Simulator(Program program, SimConfig config) {
        this.program = program;
        this.config = config;
        this.regs = new RegisterFile(config);
        this.memory = Memory.create(config.memorySize, config.initialMemory, config.randomMemory, config.memorySeed);
        this.cache = new Cache(config);
        this.predictor = new Predictor(config.predictorInitial);
    }

    public abstract String mode();

    /** Simulates one clock cycle. */
    public abstract void step();

    public abstract Stats stats();

    protected void log(int cycle, String type, String message, Integer instId) {
        events.add(new Event(cycle, type, message, instId));
    }

    /** Runs until the program finishes (or hits the cycle limit / an error). */
    public Simulator runToEnd() {
        while (!done) step();
        return this;
    }

    /** Creates the engine for a mode: "tomasulo" or "pipeline". */
    public static Simulator create(String mode, Program program, SimConfig config) {
        return mode.equals("tomasulo") ? new TomasuloEngine(program, config) : new PipelineEngine(program, config);
    }

    /** Parse + validate + run. Throws IllegalArgumentException on invalid input. */
    public static Simulator simulateSource(String mode, String source, SimConfig config) {
        Parser.Result parsed = Parser.parse(source);
        if (!parsed.ok()) throw new IllegalArgumentException(parsed.errorText());
        List<SimConfig.Issue> issues = config.validate();
        if (!issues.isEmpty()) {
            StringBuilder sb = new StringBuilder();
            for (SimConfig.Issue i : issues) sb.append(sb.length() > 0 ? "\n" : "").append(i.message());
            throw new IllegalArgumentException(sb.toString());
        }
        return create(mode, parsed.program(), config).runToEnd();
    }

    /** Cycle-limit message shared by both engines. */
    protected void checkCycleLimit(int c) {
        if (c >= config.maxCycles) {
            done = true;
            haltReason = "cycle-limit";
            error = "Stopped after the safety limit of " + config.maxCycles + " cycles. The program may contain an infinite loop, or the limit is too low.";
            log(c, "error", error, null);
        }
    }

    /** Stops the run after a runtime error (e.g. memory access out of range). */
    protected void fail(int c, SimulationError e) {
        error = e.getMessage();
        haltReason = "error";
        done = true;
        log(c, "error", "Runtime error: " + e.getMessage(), null);
    }

    protected Stats baseStats(String mode) {
        Stats s = new Stats();
        s.mode = mode;
        s.cycles = cycle;
        int branches = 0, mispred = 0;
        for (DynInst i : insts) {
            if (i.state.equals("finished")) s.completed++;
            if (i.state.equals("flushed")) s.flushed++;
            if (i.cls.equals("branch") && i.actualTaken != null) {
                branches++;
                if (Boolean.TRUE.equals(i.mispredicted)) mispred++;
            }
        }
        s.issued = insts.size();
        s.cpi = s.completed > 0 ? (double) cycle / s.completed : 0;
        s.ipc = cycle > 0 ? (double) s.completed / cycle : 0;
        s.cacheAccesses = cache.accesses;
        s.cacheHits = cache.hits;
        s.cacheMisses = cache.misses;
        s.cacheHitRate = cache.accesses > 0 ? (double) cache.hits / cache.accesses : 0;
        s.branches = branches;
        s.mispredictions = mispred;
        s.predictionAccuracy = branches > 0 ? (double) (branches - mispred) / branches : 0;
        return s;
    }
}
