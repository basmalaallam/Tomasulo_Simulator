package tomasulo;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;

import tomasulo.Program.Diagnostic;
import tomasulo.Program.Instruction;

/**
 * Checks that the Java version gives exactly the same results as the
 * original TypeScript version.
 *
 * test/scenarios.txt (written by "npm run java:scenarios" from the TypeScript
 * code) holds 1500+ inputs: every simulation the TypeScript test suites run,
 * all examples with many configurations, random programs, parser and
 * configuration checks. For each one it stores the SHA-256 of the TypeScript
 * result: the full cycle-by-cycle trace (see Trace.java), an error message,
 * the parser messages or the configuration problems.
 * This class computes the same text with the Java code and compares the hashes.
 */
public final class ScenarioTest {
    private ScenarioTest() {}

    record Scenario(String name, String kind, String mode, String source, SimConfig config, String hash, String text) {}

    /** Runs every scenario; returns the number of failures. Prints the first few differences. */
    public static int runAll(Path file) throws IOException {
        List<Scenario> list = read(file);
        int failed = 0;
        for (Scenario sc : list) {
            String actual = actual(sc);
            if (!sha(actual).equals(sc.hash())) {
                failed++;
                if (failed <= 5) {
                    System.out.println("  DIFFERENT: " + sc.name());
                    if (sc.text() != null) System.out.println("    expected: " + sc.text().replace("\n", "\n              "));
                    System.out.println("    actual:   " + (actual.length() > 1500 ? actual.substring(0, 1500) + "..." : actual).replace("\n", "\n              "));
                    if (System.getenv("JAVA_TRACE_DIR") != null) {
                        Path out = Path.of(System.getenv("JAVA_TRACE_DIR"), "java-" + sc.name().replaceAll("[^A-Za-z0-9#-]", "_") + ".txt");
                        Files.writeString(out, actual);
                    }
                }
            }
        }
        System.out.println("  " + (list.size() - failed) + " of " + list.size() + " scenarios give exactly the same result as the TypeScript version");
        return failed;
    }

    /** What the Java version produces for a scenario (same format as tools/java-check/export.test.ts). */
    static String actual(Scenario sc) {
        switch (sc.kind()) {
            case "parse":
                return parseText(sc.source());
            case "config": {
                StringBuilder sb = new StringBuilder();
                for (SimConfig.Issue i : sc.config().validate()) sb.append("V ").append(i.field()).append('|').append(i.message()).append('\n');
                return sb.toString();
            }
            case "simulate": {
                Parser.Result parsed = Parser.parse(sc.source());
                if (!parsed.ok()) return "ERROR " + parsed.errorText() + "\n";
                List<SimConfig.Issue> issues = sc.config().validate();
                if (!issues.isEmpty()) {
                    List<String> m = new ArrayList<>();
                    for (SimConfig.Issue i : issues) m.add(i.message());
                    return "ERROR " + String.join("\n", m) + "\n";
                }
                return runText(sc.mode(), parsed.program(), sc.config());
            }
            default: // run
                return runText(sc.mode(), Parser.parse(sc.source()).program(), sc.config());
        }
    }

    private static String runText(String mode, Program program, SimConfig config) {
        Simulator sim;
        try {
            sim = Simulator.create(mode, program, config.copy());
        } catch (SimulationError e) {
            return "THROW " + e.getMessage() + "\n";
        }
        return Trace.run(sim);
    }

    static String parseText(String source) {
        Parser.Result r = Parser.parse(source);
        StringBuilder sb = new StringBuilder("OK " + (r.ok() ? 1 : 0) + "\n");
        for (Diagnostic d : r.diagnostics()) sb.append("D ").append(d.line()).append('|').append(d.severity()).append('|').append(d.message()).append('\n');
        if (r.program() != null) {
            for (Instruction i : r.program().instructions) {
                boolean hasImm = i.cls.equals("int") || i.cls.equals("load") || i.cls.equals("store");
                sb.append("P ").append(i.pc).append('|').append(i.line).append('|').append(i.text).append('|').append(i.opcode).append('|').append(i.cls).append('|')
                        .append(i.latencyKey == null ? "-" : i.latencyKey).append('|').append(reg(i.dest)).append('|').append(reg(i.src1)).append('|').append(reg(i.src2)).append('|')
                        .append(hasImm ? Long.toString(i.imm) : "-").append('|').append(i.target < 0 ? "-" : Integer.toString(i.target)).append('|')
                        .append(i.targetLabel == null ? "-" : i.targetLabel).append('|').append(String.join(",", i.labels)).append('|')
                        .append(i.memKind == null ? "-" : i.memKind).append('\n');
            }
            List<String> labels = new ArrayList<>();
            r.program().labels.forEach((k, v) -> labels.add(k + "=" + v));
            sb.append("LABELS ").append(String.join(",", labels)).append('\n');
        }
        return sb.toString();
    }

    private static String reg(Program.Reg r) {
        return r == null ? "-" : r.toString();
    }

    static String sha(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static String unescape(String s) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if (ch != '\\' || i + 1 >= s.length()) {
                sb.append(ch);
                continue;
            }
            char nx = s.charAt(++i);
            sb.append(switch (nx) {
                case 'n' -> '\n';
                case 'r' -> '\r';
                case 't' -> '\t';
                default -> nx;
            });
        }
        return sb.toString();
    }

    /** Reads test/scenarios.txt. */
    static List<Scenario> read(Path file) throws IOException {
        List<Scenario> list = new ArrayList<>();
        String name = null, kind = null, mode = null, source = null, hash = null, text = null;
        SimConfig config = null;
        for (String line : Files.readAllLines(file, StandardCharsets.UTF_8)) {
            if (line.startsWith("#") || line.isEmpty()) continue;
            int sp = line.indexOf(' ');
            String key = sp < 0 ? line : line.substring(0, sp);
            String rest = sp < 0 ? "" : line.substring(sp + 1);
            String[] f = rest.split(" ");
            switch (key) {
                case "SCENARIO" -> {
                    name = rest;
                    kind = mode = source = hash = text = null;
                    config = null;
                }
                case "KIND" -> kind = rest;
                case "MODE" -> mode = rest;
                case "SRC" -> source = unescape(rest);
                case "LAT" -> {
                    config = new SimConfig();
                    for (int i = 0; i < 6; i++) config.latencies.put(Isa.LATENCY_KEYS[i], Integer.parseInt(f[i]));
                }
                case "ST" -> {
                    for (int i = 0; i < 5; i++) config.stations.put(Isa.GROUPS[i], Integer.parseInt(f[i]));
                }
                case "QUEUE" -> config.queueSize = Integer.parseInt(f[0]);
                case "CACHE" -> {
                    config.cacheSize = Integer.parseInt(f[0]);
                    config.blockSize = Integer.parseInt(f[1]);
                    config.hitLatency = Integer.parseInt(f[2]);
                    config.missPenalty = Integer.parseInt(f[3]);
                }
                case "MEMORY" -> {
                    config.memorySize = Integer.parseInt(f[0]);
                    config.randomMemory = f[1];
                    config.memorySeed = Integer.parseInt(f[2]);
                }
                case "PRED" -> config.predictorInitial = Integer.parseInt(f[0]);
                case "MAX" -> config.maxCycles = Integer.parseInt(f[0]);
                case "R" -> config.initialR.put(Integer.parseInt(f[0]), Double.parseDouble(f[1]));
                case "F" -> config.initialF.put(Integer.parseInt(f[0]), Double.parseDouble(f[1]));
                case "M" -> config.initialMemory.add(new SimConfig.MemInit(Long.parseLong(f[0]), f[1], Double.parseDouble(f[2])));
                case "EXPECT" -> {
                    hash = f[0];
                    String t = rest.substring(f[0].length() + 1);
                    text = t.equals("-") ? null : unescape(t);
                }
                case "END" -> list.add(new Scenario(name, kind, mode, source, config, hash, text));
                default -> throw new IllegalStateException("Unknown line in scenarios file: " + line);
            }
        }
        return list;
    }
}
