package tomasulo;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Writes everything a simulation does as plain text, in exactly the same
 * format as tools/java-check/trace.ts writes it for the TypeScript version:
 * the state after every cycle and the final results. Equal text = equal behaviour.
 */
public final class Trace {
    private Trace() {}

    /** Exact bits of a double ("nan" for any NaN). */
    static String bits(double x) {
        if (Double.isNaN(x)) return "nan";
        return Long.toHexString(Double.doubleToRawLongBits(x));
    }

    /** A value with its type: i:<integer> or f:<bits of the double>. */
    static String vf(Value v) {
        if (v == null) return "-";
        return v.fp ? "f:" + bits(v.d) : "i:" + v.i;
    }

    private static String n(int x) {
        return x == DynInst.NONE ? "-" : Integer.toString(x);
    }

    private static String n(Integer x) {
        return x == null ? "-" : Integer.toString(x);
    }

    private static String b(Boolean x) {
        return x == null ? "-" : x ? "1" : "0";
    }

    private static String s(String x) {
        return x == null ? "-" : x;
    }

    private static boolean isZero(Value v) {
        return v.fp ? bits(v.d).equals("0") : v.i == 0;
    }

    private static void cycleLines(Simulator sim, List<String> out) {
        out.add("C " + sim.cycle + "|pc=" + sim.fetchPC + "|done=" + b(sim.done) + "|err=" + s(sim.error));
        Predictor p = sim.predictor;
        out.add("PRED " + p.counter + "|" + p.predictions + "|" + p.mispredictions + "|" + b(p.lastOutcome));
        List<String> regs = new ArrayList<>();
        for (char kind : new char[] {'R', 'F'}) {
            RegisterFile.Entry[] f = sim.regs.file(kind);
            for (int i = 0; i < 32; i++) {
                if (!isZero(f[i].value) || f[i].qi != null) regs.add("" + kind + i + "=" + vf(f[i].value) + "/" + (f[i].qi == null ? "" : f[i].qi));
            }
        }
        out.add("REG " + String.join(" ", regs));
        Cache c = sim.cache;
        List<String> lines = new ArrayList<>();
        for (Cache.Line l : c.lines) {
            lines.add((l.valid ? Long.toString(l.block) : "-") + "," + l.lastUsed + "," + l.loadedCycle + "," + l.readyCycle + "," + l.hits + "," + s(l.lastAccess) + "," + l.lastAccessCycle);
        }
        out.add("CACHE " + c.accesses + "|" + c.hits + "|" + c.misses + "|" + c.evictions + "|" + String.join(" ", lines));
        if (sim instanceof TomasuloEngine t) {
            for (List<TomasuloEngine.Station> g : t.stations.values()) {
                for (TomasuloEngine.Station e : g) {
                    out.add("S " + e.tag + "|" + b(e.busy) + "|" + n(e.instId) + "|" + s(e.op) + "|" + vf(e.vj) + "|" + vf(e.vk) + "|" + s(e.qj) + "|" + s(e.qk) + "|"
                            + (e.a == null ? "-" : Format.number(e.a)) + "|" + e.rj + "|" + e.rk + "|" + e.freedCycle + "|" + e.status + "|" + n(e.remaining) + "|" + s(e.note));
                }
            }
            for (TomasuloEngine.QueueEntry q : t.queue) {
                List<String> st = new ArrayList<>();
                for (String[] x : q.stalls) st.add(x[0] + ":" + x[1]);
                out.add("Q " + q.fetchId + "|" + q.pc + "|" + q.fetchedCycle + "|" + b(q.predictedTaken) + "|" + String.join("~", st));
            }
            if (t.cdb != null) {
                List<String> w = new ArrayList<>();
                for (DynInst d : t.cdb.waiting()) w.add(Integer.toString(d.id));
                out.add("CDB " + t.cdb.tag() + "|" + t.cdb.instId() + "|" + vf(t.cdb.value()) + "|" + String.join(",", w));
            }
            for (DynInst i : t.activeAccesses(sim.cycle)) {
                List<String> bl = new ArrayList<>();
                for (long x : Cache.blocksOf(i.address, Isa.width(sim.program.get(i.pc).memKind), sim.config.blockSize)) bl.add(Long.toString(x));
                out.add("PORT " + i.id + "|" + Format.number(i.address) + "|" + String.join(",", bl) + "|" + i.memStart + "|" + i.memEnd + "|" + b(Boolean.TRUE.equals(i.cacheHit)));
            }
        } else {
            PipelineEngine pe = (PipelineEngine) sim;
            for (String st : new String[] {"IF", "ID", "EX", "MEM", "WB"}) {
                for (PipelineEngine.Slot x : pe.flight) {
                    if (!x.stage.equals(st)) continue;
                    out.add("ST " + st + "|" + x.inst.id + "|" + (st.equals("EX") ? x.unit : "-") + "|" + (x.left - 1) + "|" + b(x.stalled) + "|" + s(x.note));
                }
            }
        }
    }

    /** Runs the simulator to the end and returns the full trace. */
    public static String run(Simulator sim) {
        List<String> out = new ArrayList<>();
        cycleLines(sim, out);
        while (!sim.done) {
            sim.step();
            cycleLines(sim, out);
        }
        out.add("HALT " + s(sim.haltReason) + "|" + s(sim.error));
        for (DynInst i : sim.insts) {
            out.add("I " + i.id + "|" + i.pc + "|" + i.text + "|" + i.opcode + "|" + i.cls + "|" + s(i.tag) + "|" + n(i.fetchCycle) + "|" + n(i.issueCycle) + "|"
                    + n(i.execStart) + "|" + n(i.execEnd) + "|" + n(i.memStart) + "|" + n(i.memEnd) + "|" + n(i.completedCycle) + "|" + n(i.writeCycle) + "|"
                    + n(i.finishedCycle) + "|" + n(i.flushedCycle) + "|" + n(i.flushedBy) + "|" + i.state + "|" + vf(i.result) + "|"
                    + (i.hasAddress ? Format.number(i.address) : "-") + "|" + b(i.cacheHit) + "|" + b(i.predictedTaken) + "|" + b(i.actualTaken) + "|"
                    + b(i.mispredicted) + "|" + s(i.dest) + "|" + i.stallCycles + "|" + s(i.waitReason));
            List<String> ph = new ArrayList<>();
            for (DynInst.Phase p : i.phases) ph.add(p.cycle + ":" + p.kind + ":" + (p.detail == null ? "" : p.detail));
            out.add("PH " + String.join(";", ph));
            List<String> src = new ArrayList<>();
            for (DynInst.Source x : i.sources) src.add(x.reg() + "," + s(x.tag()) + "," + n(x.producerId()) + "," + x.role());
            out.add("SRC " + String.join(";", src));
        }
        for (Simulator.Event e : sim.events) out.add("E " + e.cycle() + "|" + e.type() + "|" + n(e.instId()) + "|" + e.message());
        List<String> bytes = new ArrayList<>();
        for (int a = 0; a < sim.memory.length; a++) {
            int v = sim.memory[a] & 0xff;
            if (v != 0) bytes.add(a + ":" + String.format("%02x", v));
        }
        for (int k = 0; k < bytes.size(); k += 32) out.add("MEM " + String.join(" ", bytes.subList(k, Math.min(k + 32, bytes.size()))));
        Simulator.Stats st = sim.stats();
        List<String> br = new ArrayList<>();
        for (Map.Entry<String, Integer> e : st.stallBreakdown.entrySet()) br.add(e.getKey() + "=" + e.getValue());
        List<String> ut = new ArrayList<>();
        for (Map.Entry<String, Double> e : st.utilization.entrySet()) ut.add(e.getKey() + "=" + bits(e.getValue()));
        out.add("STATS " + st.mode + "|" + st.cycles + "|" + st.completed + "|" + st.issued + "|" + st.flushed + "|" + bits(st.cpi) + "|" + bits(st.ipc) + "|"
                + st.stallCycles + "|" + String.join(",", br) + "|" + st.cacheAccesses + "|" + st.cacheHits + "|" + st.cacheMisses + "|" + bits(st.cacheHitRate) + "|"
                + st.branches + "|" + st.mispredictions + "|" + bits(st.predictionAccuracy) + "|" + st.forwards + "|" + st.cdbConflicts + "|" + String.join(",", ut));
        return String.join("\n", out) + "\n";
    }
}
