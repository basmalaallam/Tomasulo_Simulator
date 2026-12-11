# Java-only branch verification

Date: 2026-12-11 (Africa/Cairo).
Tested code commit: 83031ac.
Baseline: origin/java c9f3589ad1e8b70d985abcfea29131243cd81b1d.
Other previous branch: origin/coftex ed4012b107783c2a28595ed0a781e7f6bb48fd28.

## Results

| Check | Result |
|---|---|
| Fresh build, OpenJDK 24 with --release 17 | Pass |
| Built-in Java engine checks | 257/257 pass |
| Stored TypeScript full-trace comparisons | 1579/1579 match |
| Java source and test file parity | All 29 files byte-identical to previous Java checkout |
| Previous Java checkout vs origin/java source/tests | No differences |
| origin/coftex vs origin/java TypeScript engine | No differences |
| Existing TypeScript test suite in original checkout | 327/327 pass, 10 test files |
| Existing independent Java audit against new JAR | 256 pass, 1 known failure |
| Prior diagnostic startup checks | Both direct Java startup and Windows launcher created a Tomasulo Studio window |

The independent failure is `zero cache block is rejected without an unchecked exception`: SimConfig.validate throws ArithmeticException when blockSize is zero. This is inherited unchanged from the previous Java version. This branch preserves simulation logic; it does not correct that input-validation bug.

The independent suite uses the existing audit harness retained in the original checkout at java/audit/tomasulo/IndependentAudit.java. It checks official examples, lecture timing, memory conflicts, predictor transitions, 64-bit values, CDB arbitration, wrong-path effects, and 100 generated programs in both modes against a sequential oracle. See independent-audit-results.txt for actual output.

The 1579 trace comparisons use the unchanged stored reference file; those references were not regenerated during this verification. Passing these cases and preserving source establish parity for tested scenarios, not correctness for every possible program. Java 17 bytecode was built and run with JDK 24; execution on an actual Java 17 runtime was not tested here.

The first rebuild encountered a JAR file lock from the diagnostic windows opened earlier. Closing only those windows allowed the rebuild to pass. Close the application before rebuilding on Windows.

## Run

Double-click run.bat from this checkout. A suitable JDK is already installed on this machine. Other machines need JDK 17+. Generated Tomasulo.jar and runtime folders are ignored by Git.

Only this Java-only branch is intended for push. No simulator source changes were made, and the original checkout remains on java.
