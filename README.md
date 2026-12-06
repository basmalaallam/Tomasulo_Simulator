# Tomasulo Studio — CSEN 702 Tomasulo Algorithm Simulator

A cycle-accurate simulator for the Tomasulo algorithm, with an in-order "regular pipeline" mode for comparison. It is built for CSEN 702 (Microprocessors, Winter 2026, GUC). The simulation engine is pure TypeScript with no dependency on React, so it is tested on its own. The graphical interface is built with React.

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
npm install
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
2. **Configuration:** set the instruction latencies, the station/buffer sizes, the queue size, the cache (size, block size, hit latency, miss penalty), the CDB count and policy, the predictor's initial state, the initial register values and the initial memory contents.
3. **Simulator workspace:** pick **Tomasulo** or **Regular pipeline** and press **Start**. Then use **Next cycle** (→), **Previous cycle** (←), **Run/Pause** (Space), **To end**, or the cycle slider to jump to any earlier cycle. Click an instruction to see its dependencies, station, timing and cycle-by-cycle history.
4. **Architecture state** and **Cache & memory:** full register files, every station and buffer, the queue, the CDB, the predictor, the cache lines and a memory inspector.
5. **Performance:** runs both modes on the same program and configuration and compares them.
6. **Test programs:** 16 runnable scenarios (RAW/WAR/WAW, CDB contention, cache, address clashes, branches, loops, full stations, and others).

### Assembly syntax (course format)

```
ADDI R1, R0, #0          ; integer immediate (ADDI / SUBI), '#' optional
LOOP:                    ; label on its own line, or "LOOP: L.D F0, 0(R1)"
L.D  F0, 0(R1)           ; loads:  LW LD L.S L.D   Rd, offset(Rbase)
MUL.D F2, F0, F4         ; FP: ADD/SUB/MUL/DIV with .D or .S
S.D  F2, 0(R1)           ; stores: SW SD S.S S.D   Rs, offset(Rbase)
BNE  R1, R2, LOOP        ; branches: BNE / BEQ     Rs, Rt, LABEL
```

Comments start with `;` or `//` (`#` is reserved for immediates). `DADDUI`/`DADDI` are accepted as aliases of `ADDI`. R registers are integers, F registers are floating point, and R0 is always 0.

## Project structure

```
src/
  engine/                 simulation engine (no React)
    types.ts              shared types
    isa.ts                opcode table, ALU and branch semantics
    config.ts             default configuration and validation
    parser/parser.ts      assembly parser and validation
    memory/memory.ts      byte-addressable little-endian memory
    cache/cache.ts        fully associative LRU data cache
    branchPredictor/      2-bit saturating counter predictor
    tomasulo/tomasulo.ts  Tomasulo engine (issue / execute / write result)
    pipeline/pipeline.ts  in-order IF-ID-EX-MEM-WB engine
    simulator.ts          factory and run helpers
  data/programs.ts        built-in test programs and their expected results
  store/simStore.ts       Zustand store: simulation, cycle snapshots, UI state
  hooks/useSimView.ts     the state of the cycle being viewed
  components/             layout, editor, simulation panels, common UI
  pages/                  workspace, editor, config, architecture, memory, compare, programs, docs
  styles/global.css       design system (dark and light themes)
tests/                    Vitest suites (parser, memory/cache/predictor, Tomasulo, pipeline + examples)
examples/                 sample .txt programs
docs/REPORT.md            project report (19 sections)
docs/test-results.txt     latest verbose test output
GROUP_INFO.txt            team members template
```

## Key implementation decisions (summary)

* **Cycle order:** Write Result → Execute → Issue → Fetch. Issue in cycle *t* lets execution start at *t+1* at the earliest. Execution ending at *e* lets the result be written at *e+1* at the earliest. A value broadcast at *w* can be used from *w+1*. A station freed at *w* can be reused from *w+1*.
* **CDB:** one bus by default. The oldest instruction wins and the others retry in the next cycle. This is configurable (number of buses; "first completed" policy).
* **Loads and stores:** an address stage (load/store latency), then a memory stage (cache hit latency, plus the miss penalty for each missing block). A load waits while any older store's address is unknown. A load receives forwarded data from the youngest overlapping older store if that store covers all the load's bytes and its data is ready; otherwise it waits for the store to commit. A store writes only after every older overlapping load has read (WAR) and every older overlapping store has committed (WAW).
* **Cache:** fully associative, LRU replacement, write-through with write-allocate, and it starts empty. Only data accesses use it.
* **Branches:** fetch follows a 2-bit predictor. Instructions after an unresolved branch are issued but may not execute. On a misprediction they are flushed and the register status is restored from a checkpoint taken when the branch issued (CDB broadcasts keep the checkpoint up to date). Wrong-path instructions therefore never change registers, memory or the cache.
* **Regular pipeline:** 5 stages, a single non-pipelined EX unit, forwarding on or off, and branches resolved at the end of EX with an IF/ID flush.

The full explanation is in `docs/REPORT.md`.
