package tomasulo;

import java.math.BigInteger;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import tomasulo.Program.Diagnostic;
import tomasulo.Program.Instruction;
import tomasulo.Program.Reg;

/**
 * Assembly parser for the course MIPS syntax (Lectures 1-3 / project PDF):
 *
 *   LOOP:                      label on its own line
 *   LOOP: L.D F0, 0(R1)        label + instruction on one line
 *   ADDI R1, R0, #0            immediate with '#' (the '#' is optional)
 *   S.D F2, -8(R1)             memory operand offset(base)
 *   BNE R1, R2, LOOP           branch to label
 *   BNEZ R1, LOOP              branch if R1 != 0 (stored as BNE R1, R0, LOOP)
 *   ; comment   // comment     comments ('#' is reserved for immediates)
 *
 * Mnemonics, registers and labels are case-insensitive (labels are stored
 * upper-case). Operands are separated by commas.
 */
public final class Parser {
    private Parser() {}

    /** Result of parsing: the program (null if there are errors) and all messages. */
    public record Result(boolean ok, Program program, List<Diagnostic> diagnostics) {
        /** All error messages as "line N: message", one per line. */
        public String errorText() {
            StringBuilder sb = new StringBuilder();
            for (Diagnostic d : diagnostics) {
                if (!d.severity().equals("error")) continue;
                if (sb.length() > 0) sb.append('\n');
                sb.append("line ").append(d.line()).append(": ").append(d.message());
            }
            return sb.toString();
        }
    }

    private static final Pattern LABEL_RE = Pattern.compile("^([A-Za-z_][A-Za-z0-9_.]*)\\s*:");
    private static final Pattern REG_RE = Pattern.compile("^([RrFf])(\\d{1,2})$");
    private static final Pattern IMM_RE = Pattern.compile("^#?\\s*([+-]?(?:0[xX][0-9a-fA-F]+|\\d+))$");
    private static final Pattern MEM_RE = Pattern.compile("^([+-]?(?:0[xX][0-9a-fA-F]+|\\d+))?\\s*\\(\\s*([A-Za-z]\\d{1,2})\\s*\\)$");
    private static final Pattern LABEL_NAME_RE = Pattern.compile("^[A-Za-z_][A-Za-z0-9_.]*$");
    private static final long MAX_SAFE = 9007199254740991L; // 2^53 - 1

    /** An error on one line; the line is skipped and the message reported. */
    private static class LineError extends Exception {
        LineError(String message) {
            super(message);
        }
    }

    private static String stripComment(String line) {
        int cut = line.length();
        int semi = line.indexOf(';');
        if (semi >= 0) cut = Math.min(cut, semi);
        int slash = line.indexOf("//");
        if (slash >= 0) cut = Math.min(cut, slash);
        return line.substring(0, cut);
    }

    /** Reads a decimal or hex integer exactly; values beyond +-(2^53 - 1) are rejected, never rounded. */
    private static long parseNumber(String text) throws LineError {
        boolean neg = text.startsWith("-");
        String body = text.replaceFirst("^[+-]", "");
        BigInteger exact = body.toLowerCase().startsWith("0x") ? new BigInteger(body.substring(2), 16) : new BigInteger(body);
        if (neg) exact = exact.negate();
        if (exact.compareTo(BigInteger.valueOf(MAX_SAFE)) > 0 || exact.compareTo(BigInteger.valueOf(-MAX_SAFE)) < 0) {
            throw new LineError("The number " + text + " is too large: integers must be between -" + MAX_SAFE + " and " + MAX_SAFE + " (2^53 - 1)");
        }
        return exact.longValue();
    }

    private static Reg parseReg(String text, char expected, String what) throws LineError {
        Matcher m = REG_RE.matcher(text.trim());
        if (!m.find()) {
            throw new LineError(what + ": expected " + (expected == 'R' ? "an integer register (R0-R31)" : "a floating-point register (F0-F31)") + ", found \"" + text.trim() + "\"");
        }
        char kind = Character.toUpperCase(m.group(1).charAt(0));
        int index = Integer.parseInt(m.group(2));
        if (index > 31) throw new LineError(what + ": register " + kind + index + " does not exist (valid range " + kind + "0-" + kind + "31)");
        if (kind != expected) {
            throw new LineError(what + ": " + kind + index + " is " + (kind == 'R' ? "an integer" : "a floating-point")
                    + " register, but this operand requires " + (expected == 'R' ? "an integer (R)" : "a floating-point (F)") + " register");
        }
        return new Reg(kind, index);
    }

    private static long parseImm(String text, String what) throws LineError {
        Matcher m = IMM_RE.matcher(text.trim());
        if (!m.find()) throw new LineError(what + ": expected an immediate such as #8 or #-8, found \"" + text.trim() + "\"");
        return parseNumber(m.group(1));
    }

    private static void expectOperands(List<String> ops, int n, String opcode, String form) throws LineError {
        if (ops.size() != n) throw new LineError(opcode + " expects " + n + " operands (" + form + "), found " + ops.size());
    }

    private record Pending(Instruction instr, String label, int line) {}

    public static Result parse(String source) {
        List<Diagnostic> diagnostics = new ArrayList<>();
        Program program = new Program();
        List<Instruction> instructions = program.instructions;
        Map<String, Integer> labels = program.labels;
        Map<String, Integer> labelLines = new HashMap<>();
        List<String> pendingLabels = new ArrayList<>();
        List<Pending> branches = new ArrayList<>();

        String[] lines = source.replace("\r\n", "\n").replace('\r', '\n').split("\n", -1);
        for (int i = 0; i < lines.length; i++) {
            int lineNo = i + 1;
            String text = stripComment(lines[i]).trim();
            // Labels (possibly several) at the start of the line.
            Matcher lm;
            while ((lm = LABEL_RE.matcher(text)).find()) {
                String name = lm.group(1).toUpperCase();
                if (Isa.OPCODES.containsKey(name) || Isa.ALIASES.containsKey(name)) {
                    diagnostics.add(new Diagnostic(lineNo, "\"" + lm.group(1) + "\" is an instruction mnemonic and cannot be used as a label", "error"));
                } else if (labels.containsKey(name) || pendingLabels.contains(name)) {
                    diagnostics.add(new Diagnostic(lineNo, "Duplicate label \"" + lm.group(1) + "\" (first defined on line " + labelLines.get(name) + ")", "error"));
                } else {
                    labelLines.put(name, lineNo);
                    pendingLabels.add(name);
                }
                text = text.substring(lm.end()).trim();
            }
            if (text.isEmpty()) continue;

            int sp = indexOfSpace(text);
            String mnemonicRaw = sp < 0 ? text : text.substring(0, sp);
            String rest = sp < 0 ? "" : text.substring(sp + 1).trim();
            String upper = mnemonicRaw.toUpperCase();
            String opcode = Isa.OPCODES.containsKey(upper) ? upper : Isa.ALIASES.get(upper);
            if (opcode == null) {
                diagnostics.add(new Diagnostic(lineNo, "Unknown or unsupported instruction \"" + mnemonicRaw + "\". Supported: "
                        + String.join(", ", Isa.OPCODES.keySet()), "error"));
                continue;
            }
            if (Isa.ALIASES.containsKey(upper)) {
                diagnostics.add(new Diagnostic(lineNo, upper + " is treated as ADDI (alias)", "warning"));
            }
            Isa.OpInfo info = Isa.OPCODES.get(opcode);
            List<String> ops = new ArrayList<>();
            if (!rest.isEmpty()) for (String s : rest.split(",", -1)) ops.add(s.trim());
            if (ops.stream().anyMatch(String::isEmpty)) {
                diagnostics.add(new Diagnostic(lineNo, "Empty operand: check for a missing operand or an extra comma", "error"));
                continue;
            }

            Instruction instr = new Instruction();
            instr.pc = instructions.size();
            instr.line = lineNo;
            instr.opcode = opcode;
            instr.cls = info.cls();
            instr.latencyKey = info.latencyKey();
            instr.memKind = info.memKind();

            try {
                switch (info.format()) {
                    case "fp3" -> {
                        expectOperands(ops, 3, opcode, opcode + " Fd, Fs, Ft");
                        instr.dest = parseReg(ops.get(0), 'F', "Destination");
                        instr.src1 = parseReg(ops.get(1), 'F', "Source 1");
                        instr.src2 = parseReg(ops.get(2), 'F', "Source 2");
                        instr.text = opcode + " " + instr.dest + ", " + instr.src1 + ", " + instr.src2;
                    }
                    case "intImm" -> {
                        expectOperands(ops, 3, opcode, opcode + " Rd, Rs, #imm");
                        instr.dest = parseReg(ops.get(0), 'R', "Destination");
                        instr.src1 = parseReg(ops.get(1), 'R', "Source");
                        instr.imm = parseImm(ops.get(2), "Immediate");
                        instr.text = opcode + " " + instr.dest + ", " + instr.src1 + ", #" + instr.imm;
                    }
                    case "load" -> {
                        expectOperands(ops, 2, opcode, opcode + " " + info.dataReg() + "d, offset(Rbase)");
                        instr.dest = parseReg(ops.get(0), info.dataReg(), "Destination");
                        parseMem(ops.get(1), instr);
                        instr.text = opcode + " " + instr.dest + ", " + instr.imm + "(" + instr.src1 + ")";
                    }
                    case "store" -> {
                        expectOperands(ops, 2, opcode, opcode + " " + info.dataReg() + "s, offset(Rbase)");
                        instr.src2 = parseReg(ops.get(0), info.dataReg(), "Source");
                        parseMem(ops.get(1), instr);
                        instr.text = opcode + " " + instr.src2 + ", " + instr.imm + "(" + instr.src1 + ")";
                    }
                    case "branch" -> {
                        expectOperands(ops, 3, opcode, opcode + " Rs, Rt, LABEL");
                        instr.src1 = parseReg(ops.get(0), 'R', "Operand 1");
                        instr.src2 = parseReg(ops.get(1), 'R', "Operand 2");
                        if (!LABEL_NAME_RE.matcher(ops.get(2)).find()) throw new LineError("Branch target must be a label name, found \"" + ops.get(2) + "\"");
                        instr.targetLabel = ops.get(2).toUpperCase();
                        instr.text = opcode + " " + instr.src1 + ", " + instr.src2 + ", " + instr.targetLabel;
                        branches.add(new Pending(instr, instr.targetLabel, lineNo));
                    }
                    default -> { // branchZ: BNEZ Rs, LABEL is stored as BNE Rs, R0, LABEL
                        expectOperands(ops, 2, opcode, opcode + " Rs, LABEL");
                        instr.src1 = parseReg(ops.get(0), 'R', "Operand");
                        instr.src2 = new Reg('R', 0);
                        if (!LABEL_NAME_RE.matcher(ops.get(1)).find()) throw new LineError("Branch target must be a label name, found \"" + ops.get(1) + "\"");
                        instr.targetLabel = ops.get(1).toUpperCase();
                        instr.text = opcode + " " + instr.src1 + ", " + instr.targetLabel;
                        branches.add(new Pending(instr, instr.targetLabel, lineNo));
                    }
                }
            } catch (LineError e) {
                diagnostics.add(new Diagnostic(lineNo, e.getMessage(), "error"));
                continue;
            }

            if (instr.dest != null && instr.dest.isR0()) {
                diagnostics.add(new Diagnostic(lineNo, "Writes to R0 are discarded (R0 is hard-wired to zero)", "warning"));
            }
            for (String l : pendingLabels) labels.put(l, instr.pc);
            instr.labels = pendingLabels;
            pendingLabels = new ArrayList<>();
            instructions.add(instr);
        }

        // Labels at the very end point one past the last instruction (= program exit).
        for (String l : pendingLabels) labels.put(l, instructions.size());

        for (Pending b : branches) {
            Integer t = labels.get(b.label());
            if (t == null) diagnostics.add(new Diagnostic(b.line(), "Undefined label \"" + b.label() + "\"", "error"));
            else b.instr().target = t;
        }

        boolean hasError = diagnostics.stream().anyMatch(d -> d.severity().equals("error"));
        if (instructions.isEmpty() && !hasError) {
            diagnostics.add(new Diagnostic(1, "The program contains no instructions", "error"));
        }
        diagnostics.sort(Comparator.comparingInt(Diagnostic::line)); // stable sort
        boolean ok = diagnostics.stream().noneMatch(d -> d.severity().equals("error"));
        return new Result(ok, ok ? program : null, diagnostics);
    }

    private static void parseMem(String text, Instruction instr) throws LineError {
        Matcher m = MEM_RE.matcher(text.trim());
        if (!m.find()) throw new LineError("Memory operand: expected offset(base) such as 0(R1) or -8(R2), found \"" + text.trim() + "\"");
        long offset = m.group(1) != null ? parseNumber(m.group(1)) : 0;
        instr.src1 = parseReg(m.group(2), 'R', "Base register");
        instr.imm = offset;
    }

    private static int indexOfSpace(String s) {
        for (int i = 0; i < s.length(); i++) if (Character.isWhitespace(s.charAt(i))) return i;
        return -1;
    }
}
