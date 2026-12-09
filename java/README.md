# Tomasulo Simulator — Java version

The same simulator as the web version (`../src`), written in plain Java with a
Swing window. It gives **exactly the same results**: the same cycle for every
issue, execute, memory access and write-back, the same registers, memory,
cache, statistics and the same event-log messages (checked automatically, see
"How we know the results are the same").

No libraries are needed: only Java 17 or newer (`java -version`).

## Run it

Windows:

```
cd java
run.bat          (builds Tomasulo.jar the first time, then opens the window)
test.bat         (runs all Java tests)
```

Other systems: `sh build.sh`, then `java -jar Tomasulo.jar`; tests: `sh test.sh`.

Or by hand:

```
javac -encoding UTF-8 -d out src/tomasulo/*.java src/tomasulo/gui/*.java
java -cp out tomasulo.gui.Main
```

## The window

It looks like the web version: the same dark theme, a top bar (program, mode,
status), a menu on the left and one page at a time.

| Page | What it shows |
|---|---|
| Simulator workspace | Mode switch (Tomasulo / regular pipeline), Start/Reset, previous/next cycle, run/pause with speed, run to end, cycle slider. KPI tiles (cycle, completed, CPI, stalled, cache, branches). Timing table (one column per cycle, Tutorial 2 style) and the Issue / Execute / Write table. Reservation stations and load/store buffers (or the pipeline stages), instruction queue, CDB, memory ports, branch predictor, FP/integer registers with Qi, event log. |
| Program editor | Assembly editor with line numbers, open/save a file, load an example, parser messages. |
| Configuration | Latencies, station counts, queue size, cache, memory size and fill (course values by default), seed, predictor start state (11 by default), cycle limit, initial registers and memory values. Press **Apply**. |
| Cache & memory | Cache lines (block, address range, LRU info, hits) and main memory as hex bytes, binary bits, or double / dword / word values. |
| Performance | Statistics of the current run, and Tomasulo vs. the regular pipeline on the same program. |
| Test programs | The 20 test programs (double-click to load one with its registers, memory and settings). |

Keyboard: Space = run/pause, → = next cycle, ← = previous cycle.

Going back one cycle runs the program again from cycle 0 up to the previous
cycle. The simulation is deterministic, so this gives exactly the same state.

## Code structure (`src/tomasulo`)

| File | Contents |
|---|---|
| `Parser.java` | Course assembly syntax → `Program` (labels, `#imm`, `offset(Rbase)`, comments), errors with line numbers |
| `Isa.java` | The 16 instructions, their classes and latencies, ALU and branch operations |
| `Value.java`, `Format.java` | Register values (exact 64-bit `long` for R, `double` for F) and how they are shown (4 → `4.00`) |
| `SimConfig.java` | All settings, the defaults, and `validate()` |
| `Memory.java` | Byte-addressable little-endian memory, course initial values (needs ≥ 80 bytes), seeded random fill |
| `Cache.java` | Fully associative LRU cache, write-through + write-allocate, misaligned accesses |
| `Predictor.java` | The single 2-bit counter of the lecture diagram (starts at 11) |
| `Simulator.java` | What both engines share (registers, memory, cache, predictor, event log, statistics) |
| `TomasuloEngine.java` | Tomasulo: write result → execute → issue → fetch each cycle; one CDB, two memory ports, Lecture 13 address clashes, no speculation |
| `PipelineEngine.java` | Regular IF/ID/EX/MEM/WB pipeline with forwarding and pipelined FP units |
| `Examples.java` | The 20 built-in test programs and their expected results |
| `gui/*.java` | The Swing window: `Ui.java` (colours and reusable pieces: cards, buttons, tables), `Main.java` (top bar, menu), one class per page |

The Java files follow the TypeScript files one to one (`TomasuloEngine.java` ↔
`src/engine/tomasulo/tomasulo.ts`, and so on), with the same method names and comments.

## How we know the results are the same

`test/scenarios.txt` is written from the TypeScript version by
`npm run java:scenarios` (in the main folder). It contains 1579 inputs:

* every simulation, parse and configuration check that the 210 TypeScript tests run (recorded while they run),
* all 20 examples in both modes, each with 16 configurations (cache sizes, latencies, station counts, queue size 1, every predictor start state, every memory fill mode, a cycle limit),
* 150 random programs in both modes with two configurations each,
* parser errors, configuration errors and a runtime error.

For each input it stores the SHA-256 of the TypeScript result. For a
simulation the result is the complete trace (`tools/java-check/trace.ts`): the
state after **every cycle** (stations with Vj/Vk/Qj/Qk/A, queue, CDB, memory
ports or pipeline stages, register values and Qi, cache lines, predictor),
then every instruction's cycles and phases, every event-log message, every
non-zero memory byte and all statistics (doubles compared bit for bit).

`test/tomasulo/Trace.java` writes the same text for the Java version and
`ScenarioTest.java` compares the hashes. Result: **1579 of 1579 identical**.
`EngineTests.java` adds 257 readable checks (every example's expected values,
the 63-cycle official run, course memory, the 80-byte rule, every predictor
arrow, 64-bit integers, number display, parser errors).

To check that the comparison really catches differences, we changed one arrow
of the predictor diagram (10 + not taken → 10 instead of 00): 26 scenarios
failed. Changing the LRU tie-break in the cache: 8 failed.

If the TypeScript engine changes, run `npm run java:scenarios` again and then `test.bat`.

## Differences from the web version

* The window uses the same design but is built from Swing tables, so it is a little simpler (for example no Gantt-bar timeline; the timing table shows the same cycles).
* Settings are not saved between runs (the web version keeps them in the browser), so the old saved-settings migration does not exist here.
* Configuration fields are whole numbers (`int`); a value like `2.5` is rejected when you press Apply ("must be a whole number"), as in the web version.
