package tomasulo;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** A parsed program: its instructions and its labels. */
public class Program {
    /** A register: kind 'R' or 'F' and its number 0..31. */
    public record Reg(char kind, int index) {
        @Override
        public String toString() {
            return "" + kind + index;
        }

        public boolean isR0() {
            return kind == 'R' && index == 0;
        }
    }

    /** One static instruction. */
    public static class Instruction {
        public int pc;              // index in the program
        public int line;            // 1-based source line
        public String text = "";    // e.g. "L.D F0, 0(R1)"
        public String opcode;
        public String cls;          // fpAdd, fpMul, int, load, store, branch
        public String latencyKey;   // null for loads/stores (they use the cache time)
        public Reg dest;            // destination (ALU ops and loads)
        public Reg src1;            // ALU source 1 / memory base / branch operand 1
        public Reg src2;            // FP source 2 / store data / branch operand 2
        public long imm;            // immediate or memory offset
        public int target = -1;     // branch target (instruction index)
        public String targetLabel;
        public List<String> labels = new ArrayList<>();
        public String memKind;      // word, dword, double (loads/stores)
    }

    /** A parser message for one line. */
    public record Diagnostic(int line, String message, String severity) {}

    public final List<Instruction> instructions = new ArrayList<>();
    public final Map<String, Integer> labels = new LinkedHashMap<>();

    public int size() {
        return instructions.size();
    }

    public Instruction get(int pc) {
        return instructions.get(pc);
    }
}
