# Tomasulo Studio — CSEN 702 Tomasulo Algorithm Simulator

A cycle-accurate simulator for the Tomasulo algorithm, with an in-order "regular pipeline" mode (forwarding, pipelined FP units, Tutorial 2 style timing table) for comparison. It is built for CSEN 702 (Microprocessors, Winter 2026, GUC). The simulation engine is pure TypeScript with no dependency on React, so it is tested on its own. The graphical interface is built with React.

## Required software

| Software | Version |
|---|---|
| Node.js | 20 or newer (developed with Node 24.21) |
| npm | 10 or newer (developed with npm 11.19) |
| A modern browser | Chrome, Edge or Firefox |

No backend, database, API key or internet connection is needed at run time.

## Installation

```bash
cd CSEN702_Tomasulo_Simulator
npm ci            # or: npm install
```

## Run the application

```bash
npm run dev
```

Open the URL Vite prints (default `http://localhost:5173`).

To build and serve an optimised version:

```bash
npm run build
npm run preview
```

## Run the tests

```bash
npm test          # runs every Vitest suite once
npm run typecheck # TypeScript type checking only
```

The latest full test output is saved in `docs/test-results.txt`.

## Using the simulator

1. **Program editor:** type assembly, or click **Open .txt** to load a file. Ready-made files are in `examples/`. Errors are shown with line numbers.
2. **Configuration:** set the instruction latencies, the station/buffer sizes, the queue size, the cache (size, block size, hit latency, miss penalty), the predictor's start state (11 by default, as required), how memory is first filled (by default the course values from the updated clarifications: bytes 0–79 hold the 10 doubles 4, 2, 3, 6, 5, 10, 7, 8, 9, 9 (8 bytes each), the rest is 0; this needs a memory of at least 80 bytes, smaller sizes are rejected) and initial register and memory values. Settings are saved in the browser; saves from older versions are upgraded automatically (`src/store/migrate.ts`).
3. **Simulator workspace:** pick **Tomasulo** or **Regular pipeline** and press **Start**. Then use **Next cycle** (→), **Previous cycle** (←), **Run/Pause** (Space), **To end**, or the cycle slider to jump to any earlier cycle. The default view is a **timing table** like the Tutorial 2 solutions (IF / ID / EX / A1.. / M1.. / D1.. / MEM / WB, `s` = stall). Click an instruction to see its dependencies, station, timing and cycle-by-cycle history.
4. **Architecture state** and **Cache & memory:** full register files, every station and buffer, the queue, the CDB, the two memory ports, the predictor, the cache lines and a memory inspector.
5. **Performance:** runs both modes on the same program and configuration and compares them.
6. **Test programs:** 20 runnable scenarios (official example, Lecture 13 loop, RAW/WAR/WAW, CDB contention, cache, address clashes, memory ports, same block, pipelined FP, branches, loops, full stations, and others).

### Assembly syntax (course format)

```
ADDI R1, R0, #0          ; integer immediate (ADDI / SUBI), '#' optional
LOOP:                    ; label on its own line, or "LOOP: L.D F0, 0(R1)"
L.D  F0, 0(R1)           ; loads:  LW LD L.D       Rd, offset(Rbase)
MUL.D F2, F0, F4         ; FP: ADD.D SUB.D MUL.D DIV.D
S.D  F2, 0(R1)           ; stores: SW SD S.D       Rs, offset(Rbase)
BNE  R1, R2, LOOP        ; branches: BNE / BEQ     Rs, Rt, LABEL
BNEZ R1, LOOP            ;           BNEZ / BEQZ   Rs, LABEL
```

Comments start with `;` or `//` (`#` is reserved for immediates). `DADDUI`/`DADDI` are accepted as aliases of `ADDI`. R registers are integers, F registers are floating point, and R0 is always 0. `.S` instructions are not supported (the clarifications say they are not needed).

## Project structure

```
src/
  engine/                 simulation engine (no React)
    types.ts              shared types
    isa.ts                opcode table, ALU and branch semantics
    config.ts             default configuration and validation
    parser/parser.ts      assembly parser and validation
    memory/memory.ts      byte-addressable little-endian memory, course initial values
    cache/cache.ts        fully associative LRU data cache
    branchPredictor/      one 2-bit predictor, lecture state diagram (starts at 11)
    tomasulo/tomasulo.ts  Tomasulo engine (issue / execute / write result)
    pipeline/pipeline.ts  in-order IF-ID-EX-MEM-WB engine
    simulator.ts          factory and run helpers
  data/programs.ts        20 built-in test programs and their expected results
  store/simStore.ts       Zustand store: simulation, cycle snapshots, UI state
  store/migrate.ts        upgrades settings saved by older versions
  hooks/useSimView.ts     the state of the cycle being viewed
  components/             layout, editor, simulation panels, common UI
  pages/                  workspace, editor, config, architecture, memory, compare, programs, docs
  styles/global.css       design system (dark and light themes)
tests/                    Vitest suites: parser, memory/cache/predictor, compliance tests A-T,
                          clarifications, audit scenarios, setup bugs (memory size, migration),
                          reference.ts = sequential interpreter used for differential testing
examples/                 sample .txt programs
docs/REPORT.md            project report
docs/test-results.txt     latest verbose test output
GROUP_INFO.txt            team members template
```

## Key implementation decisions (summary)

* **Cycle order:** Write Result → Execute → Issue → Fetch. Issue in cycle *t* lets execution start at *t+1* at the earliest. Execution ending at *e* lets the result be written at *e+1* at the earliest. A value broadcast at *w* can be used from *w+1*. A station freed at *w* can be reused from *w+1*.
* **CDB:** one bus. The oldest finished instruction broadcasts first; the others wait and retry next cycle.
* **Loads and stores (Lecture 13):** the effective address is computed at issue, in program order (the base register must be ready). A load is not issued while it overlaps an older store still in a buffer (RAW); a store is not issued while it overlaps an older load (WAR) or store (WAW) still in a buffer. No store-to-load forwarding.
* **Memory ports:** at most two loads/stores use the cache at the same time, always on different cache blocks.
* **Integers:** R registers are exact 64-bit integers (BigInt), as in MIPS64. Values typed by the user must be within ±(2⁵³ − 1); larger ones are rejected, never rounded.
* **Branch predictor:** the 2-bit state diagram from the lecture (11 → 10 → 00 on two misses, 00 → 01 → 11 on two hits).
* **Cache:** fully associative, LRU, write-through with write-allocate (no dirty lines, so the cache never disagrees with memory), starts empty. Hit = hit latency; miss = hit latency + miss penalty. Memory starts with the course values (bytes 0–79 hold the 10 doubles 4, 2, 3, 6, 5, 10, 7, 8, 9, 9 (8 bytes each), the rest is 0); the Cache & memory page shows each byte in hex or binary.
* **Branches:** one 2-bit counter starting at 11, updated once per resolved branch. Instructions after an unresolved branch are issued but may not execute. On a misprediction they are flushed and the register status is restored from a checkpoint, so the wrong path never changes registers, memory or the cache.
* **Regular pipeline:** IF-ID-EX-MEM-WB, in order, forwarding always on, pipelined INT / FP-ADD / FP-MUL / FP-DIV units (DIV.D included), one memory access at a time, one register write-back per cycle, branches resolved at the end of EX with an IF/ID flush.

The full explanation is in `docs/REPORT.md`.

## Java version

The `java/` folder holds the same simulator in plain Java with a Swing window
(no libraries, Java 17+). It gives exactly the same results: 1579 of 1579
recorded scenarios match the TypeScript version cycle by cycle. On Windows:
`javaun.bat` opens the window and `java	est.bat` runs the Java tests.
See `java/README.md`.
