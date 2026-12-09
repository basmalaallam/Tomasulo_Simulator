package tomasulo;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import tomasulo.Program.Instruction;
import tomasulo.Program.Reg;

/**
 * Regular (in-order) pipeline: IF -> ID -> EX -> MEM -> WB, like the MIPS FP
 * pipeline of Lectures 1-3 and Tutorial 2.
 *
 * Execution units (all FULLY PIPELINED: a new instruction can enter every cycle)
 *   INT     ADDI/SUBI, branches, load/store address      label EX
 *   FP-ADD  ADD.D / SUB.D                                labels A1..An
 *   FP-MUL  MUL.D                                        labels M1..Mn
 *   FP-DIV  DIV.D                                        labels D1..Dn
 *
 * Rules
 *  - One instruction per cycle in IF and in ID. Instructions leave ID in
 *    program order (an instruction stalled in ID blocks everything behind it).
 *  - Forwarding is always on. A value can be used in EX in the cycle after it
 *    is produced: ALU/FP results after the last EX cycle, load data after the
 *    last MEM cycle. A store needs its data only when it enters MEM; the
 *    producer of that data is fixed in ID, so a younger instruction that
 *    writes the same register later cannot change what the store writes.
 *  - RAW: an instruction waits in ID until every source register is ready.
 *  - WAW: an instruction also waits in ID until any older instruction writing
 *    the same register has produced its result.
 *  - WAR cannot happen: operands are read when the instruction enters EX.
 *  - Structural hazards: one load/store in MEM at a time (one data-cache port,
 *    used in program order) and one register write per cycle in WB. The
 *    younger instruction waits, the older one goes first.
 *  - Loads/stores use the cache in MEM: hit latency, + miss penalty on a miss.
 *  - Branches are predicted in IF (2-bit counter), resolved at the end of EX.
 *    Instructions behind an unresolved branch wait in ID; on a misprediction
 *    IF and ID are flushed and the correct instruction is fetched next cycle.
 */
public class PipelineEngine extends Simulator {

    /** An instruction in the pipeline. */
    public static class Slot {
        public final DynInst inst;
        public final Instruction instr;
        /** IF, ID, EX, MEM or WB */
        public String stage = "IF";
        /** Cycles left in the current stage, counting the current one. */
        public int left = 1;
        public String unit = "";
        /** Number of EX cycles done so far (for the labels M1, M2, ...). */
        int exCount = 0;
        public boolean stalled;
        public String note;
        /**
         * Stores only: where the data comes from, fixed in ID (program order).
         * storeFrom = the older instruction that produces the data (null = it was
         * already in the register file, and storeData holds that value).
         */
        DynInst storeFrom;
        Value storeData = Value.ofFp(0);

        Slot(DynInst inst, Instruction instr) {
            this.inst = inst;
            this.instr = instr;
        }

        boolean isMemory() {
            return instr.cls.equals("load") || instr.cls.equals("store");
        }
    }

    private record Unit(String unit, String prefix) {}

    private static final Unit FP_ADD = new Unit("FP-ADD", "A");
    private static final Unit FP_MUL = new Unit("FP-MUL", "M");
    private static final Unit FP_DIV = new Unit("FP-DIV", "D");
    private static final Unit INT = new Unit("INT", "EX");

    /** Instructions in the pipeline, oldest first. */
    public List<Slot> flight = new ArrayList<>();
    private int forwards = 0;
    private final Map<String, Integer> stallCount = new LinkedHashMap<>();
    private final Map<String, Integer> unitBusy = new LinkedHashMap<>();

    public PipelineEngine(Program program, SimConfig config) {
        super(program, config);
        for (String k : new String[] {"RAW stalls (ID)", "WAW stalls (ID)", "Waiting for branch (ID)", "Store data not ready (EX)",
                "Memory port busy (EX)", "WB busy (MEM)", "ID busy (IF)"}) {
            stallCount.put(k, 0);
        }
        for (String u : new String[] {"INT", "FP-ADD", "FP-MUL", "FP-DIV"}) unitBusy.put(u, 0);
        log(0, "info", "Regular pipeline initialised: " + program.size() + " instructions, forwarding on, all FP units pipelined, predictor = "
                + Format.bits(config.predictorInitial) + ".", null);
    }

    @Override
    public String mode() {
        return "pipeline";
    }

    private void stall(Slot s, int c, String reason, String statKey) {
        s.stalled = true;
        s.note = reason;
        s.inst.stallCycles++;
        stallCount.merge(statKey, 1, Integer::sum);
        s.inst.setPhase(c, "stall", s.stage + ": " + reason);
        if (!reason.equals(s.inst.waitReason)) {
            s.inst.waitReason = reason;
            log(c, "stall", s.inst.label() + " stalls in " + s.stage + ": " + reason + ".", s.inst.id);
        }
    }

    private static Unit unitOf(Instruction instr) {
        if (instr.cls.equals("fpAdd")) return FP_ADD;
        if (instr.cls.equals("fpMul")) return instr.opcode.equals("MUL.D") ? FP_MUL : FP_DIV;
        return INT;
    }

    /** EX latency: the configured latency for ALU/FP/branch, 1 cycle for the load/store address. */
    private int exLatency(Instruction instr) {
        return instr.latencyKey != null ? config.latencies.get(instr.latencyKey) : 1;
    }

    /** Has this older instruction produced its result before cycle c? (forwarding) */
    private static boolean resultReady(DynInst w, int c) {
        int end = w.cls.equals("load") ? w.memEnd : w.execEnd;
        return end != DynInst.NONE && end < c;
    }

    /** Older instructions still in the pipeline that write register `ref`, oldest first. */
    private List<Slot> writersOf(Reg ref, Slot s) {
        List<Slot> out = new ArrayList<>();
        if (ref.isR0()) return out;
        for (Slot o : flight) if (o.inst.id < s.inst.id && ref.equals(o.instr.dest)) out.add(o);
        return out;
    }

    /** Value of a register for slot s: forwarded from the youngest older writer, or from the register file. */
    private Value valueOf(Reg ref, Slot s) {
        if (ref.isR0()) return Value.ofInt(0);
        List<Slot> writers = writersOf(ref, s);
        if (!writers.isEmpty()) {
            Slot w = writers.get(writers.size() - 1);
            forwards++;
            log(cycle, "forward", ref + " = " + Format.num(w.inst.result) + " forwarded from #" + w.inst.id + " to #" + s.inst.id + ".", s.inst.id);
            return w.inst.result;
        }
        return regs.get(ref).value;
    }

    // ------------------------------------------------------------------- cycle

    @Override
    public void step() {
        if (done) return;
        int c = ++cycle;
        try {
            // Instructions that were in WB last cycle have left the pipeline.
            flight.removeIf(s -> s.stage.equals("WB"));
            for (Slot s : flight) {
                s.stalled = false;
                s.note = null;
            }
            // Later stages first, so the space they free can be used in the same cycle.
            doMEM(c);
            boolean redirected = doEX(c);
            if (!redirected) redirected = doID(c);
            if (!redirected) {
                doIF(c);
                fetch(c);
            }
            for (Slot s : flight) if (s.stage.equals("EX")) unitBusy.merge(s.unit, 1, Integer::sum);
            finishCycle(c);
        } catch (SimulationError e) {
            fail(c, e);
        }
    }

    private List<Slot> inStage(String stage) {
        List<Slot> out = new ArrayList<>();
        for (Slot s : flight) if (s.stage.equals(stage)) out.add(s);
        return out;
    }

    /** MEM -> WB. Only one instruction may be in WB per cycle (oldest first). */
    private void doMEM(int c) {
        boolean wbFree = true;
        for (Slot s : inStage("MEM")) {
            if (s.left > 1) {
                s.left--;
                s.inst.setPhase(c, "MEM", Boolean.FALSE.equals(s.inst.cacheHit) ? "cache miss" : null);
                continue;
            }
            // Only instructions that write a register need the register-file write port.
            Reg d = s.instr.dest;
            if (d != null) {
                if (!wbFree) {
                    stall(s, c, "the register write port (WB) is used by an older instruction this cycle (structural hazard)", "WB busy (MEM)");
                    continue;
                }
                wbFree = false;
            }
            s.stage = "WB";
            s.left = 1;
            if (d != null && !d.isR0()) {
                regs.get(d).value = s.inst.result;
                log(c, "writeback", s.inst.label() + " writes " + d + " = " + Format.num(s.inst.result) + ".", s.inst.id);
            }
            s.inst.writeCycle = c;
            s.inst.finishedCycle = c;
            s.inst.state = "finished";
            s.inst.waitReason = null;
            s.inst.setPhase(c, "WB", null);
        }
    }

    /** Continues EX, or moves a finished EX instruction to MEM. Returns true on a misprediction. */
    private boolean doEX(int c) {
        for (Slot s : inStage("EX")) {
            if (s.left > 1) {
                s.left--;
                s.exCount++;
                if (recordEX(s, c)) return true;
                continue;
            }
            // EX is finished: try to enter MEM.
            boolean isMem = s.isMemory();
            if (isMem) {
                // Loads/stores use MEM in program order, so a younger load can never read before an older store writes.
                Slot olderMem = null;
                for (Slot o : flight) if (o.inst.id < s.inst.id && o.stage.equals("EX") && o.isMemory()) { olderMem = o; break; }
                if (olderMem != null) {
                    stall(s, c, "older memory instruction #" + olderMem.inst.id + " must use MEM first (memory accesses stay in order)", "Memory port busy (EX)");
                    continue;
                }
                Slot portUser = null;
                for (Slot o : flight) if (o != s && o.stage.equals("MEM") && o.isMemory()) { portUser = o; break; }
                if (portUser != null) {
                    stall(s, c, "the data cache port is used by #" + portUser.inst.id + " (structural hazard)", "Memory port busy (EX)");
                    continue;
                }
                DynInst w = s.storeFrom;
                if (s.instr.cls.equals("store") && w != null && !resultReady(w, c)) {
                    stall(s, c, "store data " + s.instr.src2 + " is not ready yet (#" + w.id + ")", "Store data not ready (EX)");
                    continue;
                }
            }
            enterMEM(s, c, isMem);
        }
        return false;
    }

    private void enterMEM(Slot s, int c, boolean isMem) {
        s.stage = "MEM";
        s.inst.memStart = c;
        s.inst.waitReason = null;
        if (!isMem) {
            s.left = 1;
            s.inst.memEnd = c;
            s.inst.setPhase(c, "MEM", null);
            return;
        }
        int width = Isa.width(s.instr.memKind);
        long addr = s.inst.address;
        Memory.checkRange(memory, addr, width);
        Cache.AccessResult res = cache.access(addr, width, c, Set.of()); // one port, so a line is always free
        s.left = res.latency();
        s.inst.memEnd = res.endCycle();
        s.inst.cacheHit = res.hit();
        s.inst.state = "memory";
        if (s.instr.cls.equals("load")) {
            s.inst.result = Memory.load(memory, addr, s.instr.memKind);
        } else {
            DynInst w = s.storeFrom;
            Value data = s.storeData;
            if (w != null) {
                data = w.result;
                forwards++;
                log(c, "forward", s.instr.src2 + " = " + Format.num(data) + " forwarded from #" + w.id + " to store #" + s.inst.id + ".", s.inst.id);
            }
            Memory.write(memory, addr, s.instr.memKind, data);
            s.inst.result = data;
        }
        log(c, res.hit() ? "cache-hit" : "cache-miss", s.inst.label() + " " + (s.instr.cls.equals("load") ? "reads" : "writes") + " " + Format.hex(addr)
                + ": cache " + (res.hit() ? "HIT" : "MISS") + ", MEM takes " + Format.plural(res.latency(), "cycle") + " (" + c + "-" + res.endCycle() + ").", s.inst.id);
        s.inst.setPhase(c, "MEM", res.hit() ? "cache hit" : "cache miss");
    }

    /** Records one EX cycle; on the last EX cycle a branch is resolved. Returns true on a misprediction. */
    private boolean recordEX(Slot s, int c) {
        Unit u = unitOf(s.instr);
        int lat = exLatency(s.instr);
        s.inst.setPhase(c, "EX", u.prefix().equals("EX") && lat == 1 ? "EX" : u.prefix() + s.exCount);
        if (s.instr.cls.equals("branch") && s.exCount == lat) return resolveBranch(s, c);
        return false;
    }

    /** ID -> EX (in order, one per cycle) after the hazard checks. Returns true on a misprediction. */
    private boolean doID(int c) {
        Slot s = null;
        for (Slot x : flight) if (x.stage.equals("ID")) { s = x; break; }
        if (s == null) return false;
        String[] block = hazard(s, c);
        if (block != null) {
            stall(s, c, block[0], block[1]);
            return false;
        }
        Instruction instr = s.instr;
        Unit u = unitOf(instr);
        int lat = exLatency(instr);
        // Record where each source comes from.
        for (Reg r : new Reg[] {instr.src1, instr.cls.equals("store") ? null : instr.src2}) {
            if (r == null) continue;
            List<Slot> w = writersOf(r, s);
            s.inst.sources.add(new DynInst.Source(r.toString(), null, w.isEmpty() ? null : w.get(w.size() - 1).inst.id, r == instr.src1 ? "j" : "k"));
        }
        // Read the operands now (from the register file or a forwarding path).
        switch (instr.cls) {
            case "fpAdd", "fpMul" -> s.inst.result = Isa.computeAlu(instr.opcode, valueOf(instr.src1, s), valueOf(instr.src2, s));
            case "int" -> s.inst.result = Isa.computeAlu(instr.opcode, valueOf(instr.src1, s), Value.ofFp(instr.imm));
            case "load" -> {
                s.inst.address = Isa.effectiveAddress(valueOf(instr.src1, s), instr.imm);
                s.inst.hasAddress = true;
            }
            case "store" -> {
                s.inst.address = Isa.effectiveAddress(valueOf(instr.src1, s), instr.imm);
                s.inst.hasAddress = true;
                // Fix the data source now, in program order (see Slot.storeFrom).
                Reg r = instr.src2;
                List<Slot> writers = writersOf(r, s);
                s.storeFrom = writers.isEmpty() ? null : writers.get(writers.size() - 1).inst;
                s.storeData = s.storeFrom != null || r.isR0() ? Value.ofInt(0) : regs.get(r).value;
                s.inst.sources.add(new DynInst.Source(r.toString(), null, s.storeFrom != null ? s.storeFrom.id : null, "k"));
            }
            default -> { // branch
                s.inst.actualTaken = null;
                s.inst.result = Value.ofFp(Isa.branchTaken(instr.opcode, valueOf(instr.src1, s), valueOf(instr.src2, s)) ? 1 : 0);
            }
        }
        if (instr.dest != null) s.inst.dest = instr.dest.toString();
        s.stage = "EX";
        s.unit = u.unit();
        s.left = lat;
        s.exCount = 1;
        s.inst.issueCycle = c;
        s.inst.execStart = c;
        s.inst.execEnd = c + lat - 1;
        s.inst.state = "executing";
        s.inst.waitReason = null;
        log(c, "exec-start", s.inst.label() + " enters " + u.unit() + " (" + Format.plural(lat, "cycle") + ", ends cycle " + (c + lat - 1) + ").", s.inst.id);
        return recordEX(s, c);
    }

    /** Why the instruction in ID cannot enter EX in cycle c: {reason, statistic}, or null if it can. */
    private String[] hazard(Slot s, int c) {
        for (Slot o : flight) {
            if (o.inst.id < s.inst.id && o.instr.cls.equals("branch") && (o.inst.actualTaken == null || o.inst.completedCycle >= c)) {
                return new String[] {"waiting for branch #" + o.inst.id + " to resolve", "Waiting for branch (ID)"};
            }
        }
        Instruction instr = s.instr;
        for (Reg r : new Reg[] {instr.src1, instr.cls.equals("store") ? null : instr.src2}) {
            if (r == null) continue;
            for (Slot w : writersOf(r, s)) {
                if (!resultReady(w.inst, c)) {
                    return new String[] {"RAW: " + r + " is produced by #" + w.inst.id + " " + w.inst.text + ", not ready yet", "RAW stalls (ID)"};
                }
            }
        }
        if (instr.dest != null) {
            for (Slot w : writersOf(instr.dest, s)) {
                if (!resultReady(w.inst, c)) {
                    return new String[] {"WAW: older #" + w.inst.id + " " + w.inst.text + " also writes " + instr.dest + " and has not finished", "WAW stalls (ID)"};
                }
            }
        }
        return null;
    }

    /** Branch resolved at the end of its EX. On a misprediction IF and ID are flushed. */
    private boolean resolveBranch(Slot s, int c) {
        DynInst inst = s.inst;
        boolean taken = inst.result.asDouble() == 1;
        inst.actualTaken = taken;
        inst.completedCycle = c;
        inst.mispredicted = taken != inst.predictedTaken;
        int[] t = predictor.update(taken, inst.mispredicted, c);
        log(c, "branch", inst.label() + " resolved at the end of EX: " + (taken ? "TAKEN" : "NOT TAKEN") + " (predicted " + (inst.predictedTaken ? "taken" : "not taken")
                + "). Prediction bits " + Format.bits(t[0]) + " → " + Format.bits(t[1]) + ".", inst.id);
        if (!inst.mispredicted) return false;
        List<Slot> victims = new ArrayList<>();
        for (Slot o : flight) if (o.inst.id > inst.id) victims.add(o);
        for (Slot v : victims) {
            v.inst.state = "flushed";
            v.inst.flushedCycle = c;
            v.inst.flushedBy = inst.id;
            v.inst.setPhase(c, "flushed", "flushed: wrong path of #" + inst.id);
            log(c, "flush", v.inst.label() + " flushed from " + v.stage + " (wrong path).", v.inst.id);
        }
        flight.removeAll(victims);
        fetchPC = taken ? s.instr.target : s.instr.pc + 1;
        log(c, "mispredict", "MISPREDICTION on " + inst.label() + ": IF/ID flushed (" + victims.size() + " instruction" + (victims.size() == 1 ? "" : "s")
                + "); the correct instruction is fetched next cycle.", inst.id);
        return true;
    }

    /** IF -> ID when ID is free. */
    private void doIF(int c) {
        Slot s = null;
        for (Slot x : flight) if (x.stage.equals("IF")) { s = x; break; }
        if (s == null) return;
        boolean idBusy = flight.stream().anyMatch(x -> x.stage.equals("ID"));
        if (idBusy) {
            stall(s, c, "ID is occupied by a stalled instruction", "ID busy (IF)");
            return;
        }
        s.stage = "ID";
        s.inst.waitReason = null;
        s.inst.setPhase(c, "ID", null);
    }

    /** Fetches one instruction into IF, following the branch predictor. */
    private void fetch(int c) {
        if (fetchPC >= program.size() || flight.stream().anyMatch(x -> x.stage.equals("IF"))) return;
        Instruction instr = program.get(fetchPC);
        DynInst inst = new DynInst(insts.size() + 1, instr);
        inst.fetchCycle = c;
        if (instr.cls.equals("branch")) {
            inst.predictedTaken = predictor.predict();
            fetchPC = inst.predictedTaken ? instr.target : instr.pc + 1;
        } else {
            fetchPC++;
        }
        inst.setPhase(c, "IF", instr.cls.equals("branch") ? "predicted " + (inst.predictedTaken ? "taken" : "not taken") : null);
        insts.add(inst);
        flight.add(new Slot(inst, instr));
    }

    private void finishCycle(int c) {
        if (fetchPC >= program.size() && flight.stream().allMatch(s -> s.stage.equals("WB"))) {
            done = true;
            haltReason = "completed";
            log(c, "done", "Program completed in " + c + " cycles.", null);
        } else {
            checkCycleLimit(c);
        }
    }

    @Override
    public Stats stats() {
        Stats s = baseStats("pipeline");
        int total = 0;
        for (int v : stallCount.values()) total += v;
        s.stallCycles = total;
        s.stallBreakdown.putAll(stallCount);
        s.forwards = forwards;
        s.cdbConflicts = 0;
        for (var e : unitBusy.entrySet()) s.utilization.put(e.getKey() + " unit", cycle > 0 ? Math.min(1, (double) e.getValue() / cycle) : 0);
        return s;
    }
}
