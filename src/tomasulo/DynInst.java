package tomasulo;

import java.util.ArrayList;
import java.util.List;

/**
 * One dynamic instance of an instruction (the same static instruction runs
 * many times in a loop). Cycle fields are -1 until the event happens.
 */
public class DynInst {
    public static final int NONE = -1;

    /** What the instruction did in one cycle (e.g. "issue", "exec", "write", "IF", "EX"). */
    public static class Phase {
        public final int cycle;
        public String kind;
        public String detail; // may be null

        Phase(int cycle, String kind, String detail) {
            this.cycle = cycle;
            this.kind = kind;
            this.detail = detail;
        }
    }

    /** A source operand: register, producer tag at issue (null = value was ready), producing instruction. */
    public record Source(String reg, String tag, Integer producerId, String role) {}

    public final int id;
    public final int pc;
    public final String text;
    public final String opcode;
    public final String cls;
    public String tag;
    public int fetchCycle = NONE;
    public int issueCycle = NONE;
    public int execStart = NONE;
    public int execEnd = NONE;
    public int memStart = NONE;
    public int memEnd = NONE;
    /** Cycle in which the result became ready (end of execution). */
    public int completedCycle = NONE;
    /** CDB broadcast (Tomasulo), store commit, or WB (pipeline). */
    public int writeCycle = NONE;
    public int finishedCycle = NONE;
    public int flushedCycle = NONE;
    public int flushedBy = NONE;
    /** waiting, executing, memory, completed, finished, flushed */
    public String state = "waiting";
    public Value result;
    /** Effective address of a load/store (valid when hasAddress). */
    public long address;
    public boolean hasAddress;
    public Boolean cacheHit;
    public Boolean predictedTaken;
    public Boolean actualTaken;
    public Boolean mispredicted;
    public final List<Source> sources = new ArrayList<>();
    public String dest;
    public final List<Phase> phases = new ArrayList<>();
    public int stallCycles;
    public String waitReason;

    public DynInst(int id, Program.Instruction instr) {
        this.id = id;
        this.pc = instr.pc;
        this.text = instr.text;
        this.opcode = instr.opcode;
        this.cls = instr.cls;
    }

    public boolean isMemory() {
        return cls.equals("load") || cls.equals("store");
    }

    /** Records what the instruction did in a cycle (one entry per cycle; a later call overwrites). */
    public void setPhase(int cycle, String kind, String detail) {
        Phase last = phases.isEmpty() ? null : phases.get(phases.size() - 1);
        if (last != null && last.cycle == cycle) {
            last.kind = kind;
            last.detail = detail;
        } else {
            phases.add(new Phase(cycle, kind, detail));
        }
    }

    /** "#3 L.D F0, 0(R1)" */
    public String label() {
        return "#" + id + " " + text;
    }
}
