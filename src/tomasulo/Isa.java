package tomasulo;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The instruction set: the 16 supported instructions and their classes.
 *
 * Instruction classes (decide the reservation-station group):
 *   fpAdd  ADD.D SUB.D        fpMul  MUL.D DIV.D       int  ADDI SUBI
 *   load   LW LD L.D          store  SW SD S.D         branch  BNE BEQ BNEZ BEQZ
 */
public final class Isa {
    private Isa() {}

    /** Information about one opcode. */
    public record OpInfo(String opcode, String cls, String latencyKey, String format, char dataReg, String memKind, String description) {}

    /** All supported opcodes, in this order (used in error messages). */
    public static final Map<String, OpInfo> OPCODES = new LinkedHashMap<>();
    static {
        add("ADD.D", "fpAdd", "fpAdd", "fp3", ' ', null, "FP add: Fd = Fs + Ft");
        add("SUB.D", "fpAdd", "fpSub", "fp3", ' ', null, "FP subtract: Fd = Fs - Ft");
        add("MUL.D", "fpMul", "fpMul", "fp3", ' ', null, "FP multiply: Fd = Fs * Ft");
        add("DIV.D", "fpMul", "fpDiv", "fp3", ' ', null, "FP divide: Fd = Fs / Ft");
        add("ADDI", "int", "intAlu", "intImm", ' ', null, "Integer add immediate: Rd = Rs + imm");
        add("SUBI", "int", "intAlu", "intImm", ' ', null, "Integer subtract immediate: Rd = Rs - imm");
        add("LW", "load", null, "load", 'R', "word", "Load 32-bit word into an integer register");
        add("LD", "load", null, "load", 'R', "dword", "Load 64-bit doubleword into an integer register");
        add("L.D", "load", null, "load", 'F', "double", "Load a double (8 bytes) into an FP register");
        add("SW", "store", null, "store", 'R', "word", "Store the low 32 bits of an integer register");
        add("SD", "store", null, "store", 'R', "dword", "Store a 64-bit integer register");
        add("S.D", "store", null, "store", 'F', "double", "Store an FP register as a double (8 bytes)");
        add("BNE", "branch", "branch", "branch", ' ', null, "Branch to label if Rs != Rt");
        add("BEQ", "branch", "branch", "branch", ' ', null, "Branch to label if Rs == Rt");
        add("BNEZ", "branch", "branch", "branchZ", ' ', null, "Branch to label if Rs != 0 (same as BNE Rs, R0)");
        add("BEQZ", "branch", "branch", "branchZ", ' ', null, "Branch to label if Rs == 0 (same as BEQ Rs, R0)");
    }

    private static void add(String op, String cls, String lat, String format, char dataReg, String memKind, String desc) {
        OPCODES.put(op, new OpInfo(op, cls, lat, format, dataReg, memKind, desc));
    }

    /** MIPS64 spellings from the lectures, accepted as ADDI (e.g. DADDUI R1, R1, #-8). */
    public static final Map<String, String> ALIASES = Map.of("DADDI", "ADDI", "DADDUI", "ADDI");

    /** Width in bytes of each memory type. */
    public static int width(String kind) {
        return switch (kind) {
            case "byte" -> 1;
            case "word" -> 4;
            default -> 8; // dword, double
        };
    }

    /** Reservation-station group of an instruction class (branches use the integer stations). */
    public static String groupOf(String cls) {
        return cls.equals("branch") ? "int" : cls;
    }

    public static final String[] GROUPS = {"fpAdd", "fpMul", "int", "load", "store"};
    public static final String[] LATENCY_KEYS = {"fpAdd", "fpSub", "fpMul", "fpDiv", "intAlu", "branch"};

    public static String groupLabel(String group) {
        return switch (group) {
            case "fpAdd" -> "FP Add/Sub";
            case "fpMul" -> "FP Mul/Div";
            case "int" -> "Integer / Branch";
            case "load" -> "Load Buffer";
            default -> "Store Buffer";
        };
    }

    /** Tag prefix of the stations: Add1, Mul1, Int1, Load1, Store1. */
    public static String tagPrefix(String group) {
        return switch (group) {
            case "fpAdd" -> "Add";
            case "fpMul" -> "Mul";
            case "int" -> "Int";
            case "load" -> "Load";
            default -> "Store";
        };
    }

    public static String latencyLabel(String key) {
        return switch (key) {
            case "fpAdd" -> "FP add (ADD.D)";
            case "fpSub" -> "FP subtract (SUB.D)";
            case "fpMul" -> "FP multiply (MUL.D)";
            case "fpDiv" -> "FP divide (DIV.D)";
            case "intAlu" -> "Integer ALU (ADDI / SUBI)";
            default -> "Branch (BNE / BEQ / BNEZ / BEQZ)";
        };
    }

    /** Effective address = base register + offset. */
    public static long effectiveAddress(Value base, long offset) {
        return base.asLong() + offset;
    }

    /** Executes an ALU instruction. Integer results wrap around at 64 bits, like the hardware. */
    public static Value computeAlu(String opcode, Value a, Value b) {
        return switch (opcode) {
            case "ADD.D" -> Value.ofFp(a.asDouble() + b.asDouble());
            case "SUB.D" -> Value.ofFp(a.asDouble() - b.asDouble());
            case "MUL.D" -> Value.ofFp(a.asDouble() * b.asDouble());
            case "DIV.D" -> Value.ofFp(a.asDouble() / b.asDouble());
            case "ADDI" -> Value.ofInt(a.asLong() + b.asLong());
            case "SUBI" -> Value.ofInt(a.asLong() - b.asLong());
            default -> throw new IllegalArgumentException("computeAlu: " + opcode + " is not an ALU operation");
        };
    }

    /** BNEZ/BEQZ are parsed with R0 as the second operand, so they compare with 0. */
    public static boolean branchTaken(String opcode, Value a, Value b) {
        boolean equal = a.asLong() == b.asLong();
        return switch (opcode) {
            case "BNE", "BNEZ" -> !equal;
            case "BEQ", "BEQZ" -> equal;
            default -> throw new IllegalArgumentException("branchTaken: " + opcode + " is not a branch");
        };
    }
}
