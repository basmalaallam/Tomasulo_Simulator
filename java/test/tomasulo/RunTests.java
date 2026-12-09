package tomasulo;

import java.nio.file.Path;

/** Runs all Java tests: java -cp out tomasulo.RunTests   (exit code 0 = everything passed) */
public final class RunTests {
    public static void main(String[] args) throws Exception {
        System.out.println("Engine checks:");
        int failed = EngineTests.runAll();
        System.out.println("Comparison with the TypeScript version (test/scenarios.txt):");
        failed += ScenarioTest.runAll(Path.of(args.length > 0 ? args[0] : "test/scenarios.txt"));
        System.out.println(failed == 0 ? "ALL TESTS PASSED" : failed + " FAILURE(S)");
        System.exit(failed == 0 ? 0 : 1);
    }
}
