package tomasulo;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import tomasulo.Program.Instruction;
import tomasulo.Program.Reg;

/**
 * Tomasulo simulator.
 *
 * Every clock cycle c runs these four steps, in this order:
 *
 *  1. WRITE RESULT
 *     a. A store whose cache access ended in an earlier cycle writes memory
 *        and frees its store buffer (stores do not use the CDB).
 *     b. ONE result is put on the single CDB: the oldest instruction (program
 *        order) among those that finished executing in an earlier cycle. All
 *        stations waiting for that tag take the value, the register file is
 *        updated only if its Qi still equals the tag, and the station is
 *        freed. The others keep their result and try again next cycle.
 *
 *  2. EXECUTE (oldest instruction first)
 *     - An instruction starts when its operands arrived in an EARLIER cycle
 *       (a value broadcast in cycle w can be used from cycle w+1) and no older
 *       branch is still unresolved (no speculation).
 *     - ALU / branch instructions run for their configured latency.
 *     - Loads/stores run for the cache time (hit latency, + miss penalty on a
 *       miss). At most TWO memory accesses run at the same time, and they
 *       must use DIFFERENT cache blocks.
 *     - A branch resolves in its last execute cycle. On a misprediction all
 *       younger instructions are flushed and fetch is redirected.
 *
 *  3. ISSUE (in order, at most one per cycle, from the head of the queue)
 *     - Needs a free station of the right type (a station freed in cycle c
 *       can be reused from cycle c+1).
 *     - Loads/stores (Lecture 13): the effective address is computed now, in
 *       program order, so the base register must be ready. Then the address
 *       is compared with the A field of the active buffers:
 *         load  vs older stores           -> RAW through memory
 *         store vs older loads and stores -> WAR / WAW through memory
 *       On a clash the instruction is NOT issued and waits (and because issue
 *       is in order, everything behind it waits too).
 *
 *  4. FETCH: the instruction queue is filled following the branch predictor.
 */
public class TomasuloEngine extends Simulator {

    /** A reservation station or load/store buffer. */
    public static class Station {
        public final String tag;
        public final String group;
        public boolean busy;
        public Integer instId;
        public String op;
        public String text;
        public Value vj, vk;
        public String qj, qk;
        /** Effective address (loads/stores) or branch target. */
        public Long a;
        /** Cycle in which Vj / Vk became available. */
        public int rj, rk;
        public int freedCycle = -1;
        /** free, waiting, ready, executing, memory, completed */
        public String status = "free";
        public String note;
        public Integer remaining;

        Station(String tag, String group) {
            this.tag = tag;
            this.group = group;
        }

        /** Empties the station; it can be used again from the next cycle. */
        void free(int cycle) {
            busy = false;
            instId = null;
            op = null;
            text = null;
            vj = vk = null;
            qj = qk = null;
            a = null;
            rj = rk = 0;
            status = "free";
            note = null;
            remaining = null;
            freedCycle = cycle;
        }
    }

    /** An instruction waiting in the instruction queue. */
    public static class QueueEntry {
        public final int fetchId;
        public final int pc;
        public final String text;
        public final int fetchedCycle;
        public Boolean predictedTaken;
        /** One entry per cycle the instruction could not issue, with the reason. */
        public final List<String[]> stalls = new ArrayList<>(); // {cycle, reason}

        QueueEntry(int fetchId, int pc, String text, int fetchedCycle) {
            this.fetchId = fetchId;
            this.pc = pc;
            this.text = text;
            this.fetchedCycle = fetchedCycle;
        }
    }

    /** What happened on the CDB in a cycle. */
    public record CdbRecord(int cycle, String tag, int instId, Value value, String text, List<DynInst> waiting) {}

    private record Checkpoint(int branchId, RegisterFile regs) {}

    public final Map<String, List<Station>> stations = new LinkedHashMap<>();
    public List<QueueEntry> queue = new ArrayList<>();
    private int fetchSeq = 0;
    /** Issued instructions that have not finished yet, in program order. */
    private List<DynInst> live = new ArrayList<>();
    /** Register status saved when each unresolved branch issued. */
    private List<Checkpoint> checkpoints = new ArrayList<>();
    public CdbRecord cdb;

    // statistics
    private final Map<String, Integer> stallCount = new LinkedHashMap<>();
    private final Map<String, Integer> busyAccum = new LinkedHashMap<>();

    public TomasuloEngine(Program program, SimConfig config) {
        super(program, config);
        for (String k : new String[] {"Issue: no free station", "Issue: base register not ready", "Issue: address clash",
                "Waiting for operands (RAW)", "Waiting for branch", "Waiting for memory port / block", "Waiting for CDB"}) {
            stallCount.put(k, 0);
        }
        for (String g : Isa.GROUPS) {
            List<Station> list = new ArrayList<>();
            for (int i = 0; i < config.stations.get(g); i++) list.add(new Station(Isa.tagPrefix(g) + (i + 1), g));
            stations.put(g, list);
            busyAccum.put(g, 0);
        }
        fetch(0);
        log(0, "info", "Simulation initialised: " + program.size() + " instructions, empty cache with " + cache.numLines + " lines of "
                + config.blockSize + " bytes, predictor = " + Format.bits(config.predictorInitial) + ".", null);
    }

    @Override
    public String mode() {
        return "tomasulo";
    }

    // ------------------------------------------------------------------ helpers

    private Instruction instrOf(DynInst inst) {
        return program.get(inst.pc);
    }

    private Station entryOf(DynInst inst) {
        for (List<Station> g : stations.values()) for (Station e : g) if (e.busy && e.instId == inst.id) return e;
        throw new IllegalStateException("No station for instruction #" + inst.id);
    }

    private int width(DynInst inst) {
        return Isa.width(instrOf(inst).memKind);
    }

    /** A register read at issue: its value, or the tag (Qi) of the station that will produce it. */
    private record Operand(Value v, String q) {}

    private Operand readOperand(Reg ref) {
        if (ref == null) return new Operand(null, null);
        if (ref.isR0()) return new Operand(Value.ofInt(0), null);
        RegisterFile.Entry r = regs.get(ref);
        return r.qi != null ? new Operand(null, r.qi) : new Operand(r.value, null);
    }

    private Integer producerOfTag(String tag) {
        for (List<Station> g : stations.values()) for (Station e : g) if (e.busy && e.tag.equals(tag)) return e.instId;
        return null;
    }

    /** An operand is usable in cycle c when it has no tag and arrived before c. */
    private static boolean ready(String q, int arrived, int c) {
        return q == null && arrived < c;
    }

    private void waitFor(DynInst inst, int c, String kind, String reason, String statKey) {
        inst.setPhase(c, kind, reason);
        stallCount.merge(statKey, 1, Integer::sum);
        if (!reason.equals(inst.waitReason)) {
            inst.waitReason = reason;
            log(c, kind.equals("mem-wait") ? "mem-stall" : "stall", inst.label() + " waits: " + reason + ".", inst.id);
        }
    }

    /** Memory accesses that occupy a port in cycle c. */
    public List<DynInst> activeAccesses(int c) {
        List<DynInst> out = new ArrayList<>();
        for (DynInst i : live) if (i.memStart != DynInst.NONE && i.memStart <= c && i.memEnd >= c) out.add(i);
        return out;
    }

    private List<Long> blocksOf(DynInst i) {
        return Cache.blocksOf(i.address, width(i), config.blockSize);
    }

    // ------------------------------------------------------------------- cycle

    @Override
    public void step() {
        if (done) return;
        int c = ++cycle;
        cdb = null;
        try {
            writeResult(c);
            boolean mispredicted = execute(c);
            if (mispredicted) log(c, "info", "No issue this cycle: fetch is being redirected after the misprediction.", null);
            else issue(c);
            fetch(c);
            finishCycle(c);
        } catch (SimulationError e) {
            fail(c, e);
        }
    }

    // ------------------------------------------------------- 1. write result

    private void writeResult(int c) {
        // a. Stores write memory one cycle after their cache access ends.
        for (DynInst inst : new ArrayList<>(live)) {
            if (!inst.cls.equals("store") || !inst.state.equals("completed") || inst.memEnd >= c) continue;
            Station e = entryOf(inst);
            Memory.write(memory, inst.address, instrOf(inst).memKind, e.vk);
            inst.writeCycle = c;
            inst.finishedCycle = c;
            inst.state = "finished";
            inst.waitReason = null;
            inst.setPhase(c, "commit", "wrote " + Format.num(e.vk) + " to " + Format.hex(inst.address));
            log(c, "commit", inst.label() + " writes " + Format.num(e.vk) + " to memory at " + Format.hex(inst.address) + " and frees " + e.tag + ".", inst.id);
            e.free(c);
            live.remove(inst);
        }

        // b. One CDB: the oldest finished instruction publishes, the rest wait.
        List<DynInst> readyList = new ArrayList<>();
        for (DynInst i : live) {
            if (!i.cls.equals("store") && !i.cls.equals("branch") && i.state.equals("completed") && i.completedCycle < c) readyList.add(i);
        }
        if (readyList.isEmpty()) return;
        DynInst winner = readyList.get(0); // `live` is in program order, so the first is the oldest
        List<DynInst> losers = readyList.subList(1, readyList.size());
        cdb = new CdbRecord(c, winner.tag, winner.id, winner.result, winner.text, new ArrayList<>(losers));
        broadcast(winner, c);
        for (DynInst l : losers) {
            String reason = "CDB is used by #" + winner.id + " (" + winner.tag + "), the oldest ready instruction";
            l.setPhase(c, "wait-cdb", reason);
            stallCount.merge("Waiting for CDB", 1, Integer::sum);
            log(c, "cdb-conflict", l.label() + " has its result but loses the CDB to older #" + winner.id + "; it tries again next cycle.", l.id);
        }
    }

    private void broadcast(DynInst inst, int c) {
        String tag = inst.tag;
        Value value = inst.result;
        List<String> receivers = new ArrayList<>();
        for (List<Station> g : stations.values()) {
            for (Station e : g) {
                if (!e.busy) continue;
                if (tag.equals(e.qj)) {
                    e.vj = value;
                    e.qj = null;
                    e.rj = c;
                    receivers.add(e.tag + ".Vj");
                }
                if (tag.equals(e.qk)) {
                    e.vk = value;
                    e.qk = null;
                    e.rk = c;
                    receivers.add(e.tag + ".Vk");
                }
            }
        }
        // Register file (and saved branch checkpoints): update only if Qi still points to this tag.
        updateRegs(regs, tag, value, receivers);
        for (Checkpoint cp : checkpoints) updateRegs(cp.regs(), tag, value, null);

        entryOf(inst).free(c);
        inst.writeCycle = c;
        inst.finishedCycle = c;
        inst.state = "finished";
        inst.waitReason = null;
        inst.setPhase(c, "write", "CDB: " + tag + " = " + Format.num(value));
        live.remove(inst);
        log(c, "cdb", inst.label() + " puts " + tag + " = " + Format.num(value) + " on the CDB"
                + (receivers.isEmpty() ? "" : " → " + String.join(", ", receivers)) + ".", inst.id);
    }

    private static void updateRegs(RegisterFile rf, String tag, Value value, List<String> receivers) {
        for (char kind : new char[] {'R', 'F'}) {
            RegisterFile.Entry[] file = rf.file(kind);
            for (int idx = 0; idx < 32; idx++) {
                if (!tag.equals(file[idx].qi)) continue;
                file[idx].value = value;
                file[idx].qi = null;
                if (receivers != null) receivers.add("" + kind + idx);
            }
        }
    }

    // ------------------------------------------------------------- 2. execute

    /** Returns true if a branch was mispredicted in this cycle. */
    private boolean execute(int c) {
        DynInst firstBranch = null;
        for (DynInst i : live) if (i.cls.equals("branch") && i.actualTaken == null) { firstBranch = i; break; }

        for (DynInst inst : new ArrayList<>(live)) {
            if (inst.state.equals("completed")) continue; // waiting for the CDB or to commit
            Station e = entryOf(inst);

            if (inst.execStart == DynInst.NONE && inst.memStart == DynInst.NONE) {
                // Not started yet: check whether it may start in this cycle.
                if (firstBranch != null && inst.id > firstBranch.id) {
                    waitFor(inst, c, "wait-branch", "older branch #" + firstBranch.id + " is not resolved yet (no speculation)", "Waiting for branch");
                    continue;
                }
                if (inst.isMemory()) {
                    if (!startMemory(inst, e, c)) continue;
                } else {
                    if (!ready(e.qj, e.rj, c) || !ready(e.qk, e.rk, c)) {
                        List<String> tags = new ArrayList<>();
                        if (e.qj != null) tags.add(e.qj);
                        if (e.qk != null) tags.add(e.qk);
                        waitFor(inst, c, "wait-operands", tags.isEmpty() ? "operand arrived on the CDB this cycle, starts next cycle"
                                : "waiting for " + String.join(" and ", tags), "Waiting for operands (RAW)");
                        continue;
                    }
                    int lat = config.latencies.get(instrOf(inst).latencyKey);
                    inst.execStart = c;
                    inst.execEnd = c + lat - 1;
                    inst.state = "executing";
                    inst.waitReason = null;
                    log(c, "exec-start", inst.label() + " starts executing in " + e.tag + " (" + Format.plural(lat, "cycle") + ").", inst.id);
                }
            }

            if (inst.isMemory()) {
                inst.setPhase(c, "mem", Boolean.TRUE.equals(inst.cacheHit) ? "cache hit" : "cache miss");
                if (c == inst.memEnd) {
                    inst.execEnd = c;
                    inst.completedCycle = c;
                    inst.state = "completed";
                    log(c, "exec-end", inst.cls.equals("load")
                            ? inst.label() + " read " + Format.num(inst.result) + " and waits for the CDB."
                            : inst.label() + " finished its cache access; it writes memory next cycle.", inst.id);
                }
                continue;
            }

            inst.setPhase(c, "exec", (inst.execEnd - c) + " cycle(s) left");
            if (c == inst.execEnd) {
                if (inst.cls.equals("branch")) {
                    if (resolveBranch(inst, e, c)) return true;
                } else {
                    inst.result = Isa.computeAlu(inst.opcode, e.vj, e.vk);
                    inst.completedCycle = c;
                    inst.state = "completed";
                    log(c, "exec-end", inst.label() + " finished: result " + Format.num(inst.result) + ", waiting for the CDB.", inst.id);
                }
            }
        }
        return false;
    }

    /**
     * Starts the cache access of a load/store if allowed. Its address was
     * computed at issue and the clash checks were done then.
     * Conditions: (store) data ready, a free memory port (max 2), and no other
     * active access on the same cache block.
     */
    private boolean startMemory(DynInst inst, Station e, int c) {
        if (inst.cls.equals("store") && !ready(e.qk, e.rk, c)) {
            waitFor(inst, c, "wait-operands", e.qk != null ? "waiting for store data from " + e.qk : "store data arrived on the CDB this cycle",
                    "Waiting for operands (RAW)");
            return false;
        }
        List<DynInst> active = activeAccesses(c);
        if (active.size() >= 2) {
            waitFor(inst, c, "mem-wait", "both memory ports are busy (#" + active.get(0).id + ", #" + active.get(1).id + ")", "Waiting for memory port / block");
            return false;
        }
        int width = width(inst);
        Memory.checkRange(memory, inst.address, width);
        List<Long> myBlocks = Cache.blocksOf(inst.address, width, config.blockSize);
        Set<Long> busyBlocks = new HashSet<>();
        for (DynInst a : active) busyBlocks.addAll(blocksOf(a));
        Long shared = null;
        for (Long b : myBlocks) if (busyBlocks.contains(b)) { shared = b; break; }
        if (shared != null) {
            waitFor(inst, c, "mem-wait", "cache block " + shared + " is being accessed by #" + active.get(0).id + "; two accesses must use different blocks",
                    "Waiting for memory port / block");
            return false;
        }
        Cache.AccessResult res = cache.access(inst.address, width, c, busyBlocks);
        if (res == null) {
            waitFor(inst, c, "mem-wait", "no cache line can be replaced while the other access uses it", "Waiting for memory port / block");
            return false;
        }
        inst.memStart = c;
        inst.memEnd = res.endCycle();
        inst.execStart = c;
        inst.cacheHit = res.hit();
        inst.state = "memory";
        inst.waitReason = null;
        if (inst.cls.equals("load")) inst.result = Memory.load(memory, inst.address, instrOf(inst).memKind);
        int bs = config.blockSize;
        for (Cache.BlockAccess b : res.blocks()) {
            String range = Format.hex(b.block() * bs) + "-" + Format.hex(b.block() * bs + bs - 1);
            if (b.hit()) {
                log(c, "cache-hit", inst.label() + ": cache HIT, block " + b.block() + " [" + range + "] in line " + b.line() + ".", inst.id);
            } else {
                log(c, "cache-miss", inst.label() + ": cache MISS, block " + b.block() + " [" + range + "] loaded into line " + b.line() + ".", inst.id);
                if (b.evictedBlock() != null) log(c, "evict", "Line " + b.line() + " evicts block " + b.evictedBlock() + " (least recently used).", inst.id);
            }
        }
        log(c, "mem-start", inst.label() + " accesses the cache at " + Format.hex(inst.address) + " (" + (res.hit() ? "hit" : "miss") + "): cycles "
                + c + "-" + res.endCycle() + " (" + Format.plural(res.latency(), "cycle") + ").", inst.id);
        return true;
    }

    /** Returns true on a misprediction (younger instructions flushed). */
    private boolean resolveBranch(DynInst inst, Station e, int c) {
        boolean taken = Isa.branchTaken(inst.opcode, e.vj, e.vk);
        inst.actualTaken = taken;
        inst.mispredicted = taken != inst.predictedTaken;
        int[] t = predictor.update(taken, inst.mispredicted, c);
        inst.completedCycle = c;
        inst.finishedCycle = c;
        inst.state = "finished";
        inst.result = Value.ofFp(taken ? 1 : 0);
        log(c, "branch", inst.label() + " resolved: " + (taken ? "TAKEN" : "NOT TAKEN") + " (predicted " + (inst.predictedTaken ? "taken" : "not taken")
                + "). Prediction bits " + Format.bits(t[0]) + " → " + Format.bits(t[1]) + ".", inst.id);
        e.free(c);
        live.remove(inst);
        Checkpoint checkpoint = null;
        for (Checkpoint cp : checkpoints) if (cp.branchId() == inst.id) { checkpoint = cp; break; }
        checkpoints.remove(checkpoint);
        if (!inst.mispredicted) return false;

        // Misprediction: flush every younger instruction. They never executed, so
        // registers, cache and memory were not changed by them.
        List<DynInst> victims = new ArrayList<>();
        for (DynInst i : live) if (i.id > inst.id) victims.add(i);
        for (DynInst v : victims) {
            v.state = "flushed";
            v.flushedCycle = c;
            v.flushedBy = inst.id;
            v.waitReason = null;
            v.setPhase(c, "flushed", "flushed: wrong path of branch #" + inst.id);
            entryOf(v).free(c);
            log(c, "flush", v.label() + " flushed (wrong path); " + v.tag + " freed.", v.id);
        }
        live.removeAll(victims);
        // Restore the register status (Qi) saved when the branch issued. The
        // checkpoint received every CDB broadcast since then, so results of older
        // instructions are kept.
        regs = checkpoint.regs();
        checkpoints.removeIf(cp -> cp.branchId() >= inst.id);
        int queued = queue.size();
        queue = new ArrayList<>();
        fetchPC = taken ? instrOf(inst).target : inst.pc + 1;
        log(c, "mispredict", "MISPREDICTION on " + inst.label() + ": " + victims.size() + " issued and " + queued
                + " queued instruction(s) flushed; fetch continues at " + (fetchPC >= program.size() ? "the end of the program" : "instruction " + (fetchPC + 1)) + ".", inst.id);
        return true;
    }

    // --------------------------------------------------------------- 3. issue

    private void issue(int c) {
        if (queue.isEmpty()) return;
        QueueEntry head = queue.get(0);
        Instruction instr = program.get(head.pc);
        String group = Isa.groupOf(instr.cls);

        Station entry = null;
        for (Station e : stations.get(group)) if (!e.busy && e.freedCycle < c) { entry = e; break; }
        if (entry == null) {
            boolean freedNow = stations.get(group).stream().anyMatch(e -> !e.busy);
            stall(head, c, instr, freedNow ? "the " + Isa.groupLabel(group) + " station freed this cycle can be used next cycle"
                    : "all " + Isa.groupLabel(group) + " stations are busy (structural hazard)", "Issue: no free station");
            return;
        }

        // Loads/stores: compute the effective address in program order and check for clashes.
        boolean isMem = instr.cls.equals("load") || instr.cls.equals("store");
        long address = 0;
        Value baseValue = Value.ofInt(0);
        if (isMem) {
            Operand base = readOperand(instr.src1);
            if (base.q() != null) {
                stall(head, c, instr, "base register " + instr.src1 + " is not ready (waiting for " + base.q() + "), so the address cannot be computed",
                        "Issue: base register not ready");
                return;
            }
            baseValue = base.v();
            address = Isa.effectiveAddress(baseValue, instr.imm);
            int width = Isa.width(instr.memKind);
            // Older accesses still in a load/store buffer. Like a station, a buffer
            // freed in cycle c only counts as free from cycle c+1.
            DynInst clash = null;
            for (DynInst o : insts) {
                if (!o.state.equals("flushed")
                        && (o.cls.equals("store") || (o.cls.equals("load") && instr.cls.equals("store")))
                        && (o.writeCycle == DynInst.NONE || o.writeCycle == c)
                        && Memory.rangesOverlap(o.address, width(o), address, width)) {
                    clash = o;
                    break;
                }
            }
            if (clash != null) {
                String kind = instr.cls.equals("load") ? "RAW" : clash.cls.equals("load") ? "WAR" : "WAW";
                stall(head, c, instr, "address " + Format.number(address) + " clashes with " + clash.tag + " (#" + clash.id + ", A = "
                        + Format.number(clash.address) + ") - " + kind + " through memory, waiting for it to finish", "Issue: address clash");
                return;
            }
        }

        queue.remove(0);
        int id = insts.size() + 1;
        DynInst inst = new DynInst(id, instr);
        inst.fetchCycle = head.fetchedCycle;
        inst.issueCycle = c;
        inst.tag = entry.tag;
        inst.stallCycles = head.stalls.size();
        inst.predictedTaken = head.predictedTaken;
        if (isMem) {
            inst.address = address;
            inst.hasAddress = true;
        }
        for (String[] s : head.stalls) inst.phases.add(new DynInst.Phase(Integer.parseInt(s[0]), "stall-issue", s[1]));

        entry.busy = true;
        entry.instId = id;
        entry.op = instr.opcode;
        entry.text = instr.text;
        entry.rj = c;
        entry.rk = c;
        // Operands are read BEFORE the destination is renamed, so "ADDI R1, R1, #8" reads the old R1.
        switch (instr.cls) {
            case "fpAdd", "fpMul", "branch" -> {
                take(entry, inst, instr.src1, "j");
                take(entry, inst, instr.src2, "k");
                if (instr.cls.equals("branch")) entry.a = (long) instr.target;
            }
            case "int" -> {
                take(entry, inst, instr.src1, "j");
                entry.vk = Value.ofInt(instr.imm);
            }
            case "load" -> {
                entry.vj = baseValue;
                entry.a = address;
            }
            default -> { // store
                entry.vj = baseValue;
                entry.a = address;
                take(entry, inst, instr.src2, "k");
            }
        }

        String renamed = "";
        if (instr.dest != null) {
            inst.dest = instr.dest.toString();
            if (instr.dest.isR0()) renamed = " Destination is R0: result discarded.";
            else {
                regs.get(instr.dest).qi = entry.tag;
                renamed = " " + inst.dest + ".Qi = " + entry.tag + ".";
            }
        }
        if (instr.cls.equals("branch")) checkpoints.add(new Checkpoint(id, regs.copy()));

        inst.setPhase(c, "issue", "issued to " + entry.tag);
        insts.add(inst);
        live.add(inst);
        List<String> waits = new ArrayList<>();
        for (DynInst.Source s : inst.sources) if (s.tag() != null) waits.add(s.reg() + "←" + s.tag());
        log(c, "issue", "Issued " + inst.label() + " to " + entry.tag + "."
                + (isMem ? " Effective address = " + Format.number(address) + " (" + Format.hex(address) + ")." : "")
                + (waits.isEmpty() ? "" : " Waiting on " + String.join(", ", waits) + ".")
                + renamed
                + (instr.cls.equals("branch") ? " Predicted " + (head.predictedTaken ? "TAKEN" : "NOT TAKEN") + "." : ""), id);
    }

    private void stall(QueueEntry head, int c, Instruction instr, String reason, String statKey) {
        head.stalls.add(new String[] {Integer.toString(c), reason});
        stallCount.merge(statKey, 1, Integer::sum);
        log(c, "stall", instr.text + " cannot issue: " + reason + ".", null);
    }

    /** Reads an operand into Vj/Vk (value) or Qj/Qk (tag of the producer). */
    private void take(Station entry, DynInst inst, Reg ref, String role) {
        Operand o = readOperand(ref);
        if (role.equals("j")) {
            entry.vj = o.v();
            entry.qj = o.q();
        } else {
            entry.vk = o.v();
            entry.qk = o.q();
        }
        if (ref != null) inst.sources.add(new DynInst.Source(ref.toString(), o.q(), o.q() != null ? producerOfTag(o.q()) : null, role));
    }

    // --------------------------------------------------------------- 4. fetch

    private void fetch(int c) {
        int n = program.size();
        while (queue.size() < config.queueSize && fetchPC < n) {
            Instruction instr = program.get(fetchPC);
            QueueEntry entry = new QueueEntry(++fetchSeq, instr.pc, instr.text, c);
            if (instr.cls.equals("branch")) {
                entry.predictedTaken = predictor.predict();
                fetchPC = entry.predictedTaken ? instr.target : instr.pc + 1;
            } else {
                fetchPC++;
            }
            queue.add(entry);
        }
    }

    // ----------------------------------------------------------- end of cycle

    private void finishCycle(int c) {
        for (String g : stations.keySet()) {
            for (Station e : stations.get(g)) {
                if (!e.busy) {
                    e.status = "free";
                    e.note = null;
                    e.remaining = null;
                    continue;
                }
                busyAccum.merge(g, 1, Integer::sum);
                DynInst inst = insts.get(e.instId - 1);
                e.note = inst.waitReason;
                e.remaining = null;
                switch (inst.state) {
                    case "completed" -> {
                        e.status = "completed";
                        e.note = inst.cls.equals("store") ? "writes memory next cycle" : "result ready, waiting for the CDB";
                    }
                    case "memory" -> {
                        e.status = "memory";
                        e.remaining = inst.memEnd - c;
                    }
                    case "executing" -> {
                        e.status = "executing";
                        e.remaining = inst.execEnd - c;
                    }
                    default -> e.status = (e.qj != null || e.qk != null) ? "waiting" : "ready";
                }
            }
        }

        if (queue.isEmpty() && fetchPC >= program.size() && live.isEmpty()) {
            done = true;
            haltReason = "completed";
            log(c, "done", "Program completed in " + c + " cycles.", null);
        } else {
            checkCycleLimit(c);
        }
    }

    // ------------------------------------------------------------- outputs

    @Override
    public Stats stats() {
        Stats s = baseStats("tomasulo");
        s.stallCycles = stallCount.get("Issue: no free station") + stallCount.get("Issue: base register not ready") + stallCount.get("Issue: address clash");
        s.stallBreakdown.putAll(stallCount);
        s.forwards = 0;
        s.cdbConflicts = stallCount.get("Waiting for CDB");
        for (String g : stations.keySet()) {
            int n = stations.get(g).size();
            s.utilization.put(Isa.groupLabel(g), cycle > 0 && n > 0 ? (double) busyAccum.get(g) / ((double) cycle * n) : 0);
        }
        return s;
    }
}
