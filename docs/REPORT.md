# Tomasulo Algorithm Simulator — Project Report

**Course:** CSEN 702 Microprocessors, Winter 2026, German University in Cairo
**Team:** TeamXX (members listed in `GROUP_INFO.txt`)
**Deliverable:** a GUI simulator for the Tomasulo algorithm with a regular in-order pipeline mode

---

## 1. Introduction

The Tomasulo algorithm schedules instructions dynamically. It issues them in order but lets them execute out of order: reservation stations rename registers to remove WAR and WAW hazards, and a Common Data Bus (CDB) broadcasts results to every waiting instruction at the same time. This project implements a cycle-accurate model of the algorithm and a graphical application that shows, cycle by cycle, exactly what happens inside the processor: the instruction queue, every reservation station and buffer, both register files, the CDB, the data cache, main memory and the branch predictor.

The application is called **Tomasulo Studio**. It runs locally in a browser and needs no backend.

## 2. Project objectives

These are the requirements from the project description, and where each one is satisfied:

| Requirement | Where it is satisfied |
|---|---|
| Load MIPS assembly from a text file (course format) and show execution cycle by cycle | Program editor (*Open .txt*), parser (§5), cycle controls and snapshots (§14) |
| Show the reservation stations/buffers, register file, cache and queue | Workspace, Architecture state, Cache & memory pages |
| Handle code with and without loops, with RAW/WAR/WAW hazards | Tomasulo engine (§6, §8); tests *raw/war/waw/loop/official* |
| FP add/sub/mul/div, ADDI/SUBI, loads/stores (LW, LD, L.S, L.D, SW, SD, S.S, S.D), branches | ISA table (§5) |
| User-entered cache hit latency and miss penalty, block size and cache size; data misses only | Cache model (§10) and Configuration page |
| Address clashes handled in Tomasulo | §11 |
| User-entered latency for every instruction type; all instructions (including integer) enter the architecture; integer stations allowed | §7 (integer/branch stations) and the Configuration page |
| 2-bit branch predictor, integer branches only, no speculation, flush wrongly issued instructions, own approach explained | §12 |
| User-selected size for every station and buffer | Configuration page |
| Register file pre-loaded or user-loaded | Configuration → Initial register values (and per-example presets) |
| Two instructions publishing in the same cycle: handle and explain | §9 |
| Simulate the same code without out-of-order execution (regular pipeline) | §13 |

## 3. Architecture overview

```
           ┌──────────────┐   predicted path    ┌────────────────────┐
 program → │ Fetch + 2-bit│ ──────────────────► │ Instruction queue  │
           │  predictor   │                     └─────────┬──────────┘
           └──────────────┘                     in-order issue
                    ┌──────────────┬──────────────┬───────┴──────┬──────────────┐
                    ▼              ▼              ▼              ▼              ▼
              FP Add/Sub     FP Mul/Div    Integer/Branch   Load buffers   Store buffers
              (Add1..n)      (Mul1..n)     (Int1..n)        (Load1..n)     (Store1..n)
                    │              │              │              │  address +    │
                    │   operands ready (Vj/Vk)    │              │  clash checks │
                    ▼              ▼              ▼              ▼              ▼
                 FP adder      FP mul/div     integer ALU /   data cache ◄──► main memory
                                              branch compare  (fully assoc.,   (byte array)
                    │              │              │            LRU)            ▲
                    └──────────────┴──── CDB (oldest first) ──┴──────────────┘ │ store commit
                                     │                                          │
                         reservation stations · register files (Qi) · branch checkpoints
```

Two separate register files (32 integer R registers and 32 floating-point F registers) each hold a value and a *Qi* tag naming the station that will produce the register.

## 4. Software architecture and code structure

The project uses **TypeScript, React 19, Vite and Zustand**, with **Vitest** for tests. The engine sits in `src/engine` and does not import React, so the same code runs in the browser and in the unit tests.

| Module | Responsibility |
|---|---|
| `engine/types.ts` | Shared types: instructions, dynamic instructions, stations, snapshots, statistics |
| `engine/isa.ts` | Opcode table (class, latency key, operand format, memory width), ALU and branch semantics |
| `engine/parser/parser.ts` | Assembly parser with labels, validation and line-numbered diagnostics |
| `engine/memory/memory.ts` | Byte-addressable little-endian memory, typed encode/decode, range overlap, forwarding |
| `engine/cache/cache.ts` | Fully associative data cache: block mapping, hit/miss, LRU, fill timing |
| `engine/branchPredictor/predictor.ts` | 2-bit saturating counters per static branch |
| `engine/tomasulo/tomasulo.ts` | The Tomasulo engine |
| `engine/pipeline/pipeline.ts` | The regular in-order pipeline engine |
| `engine/simulator.ts` | Factory (`createSimulator(mode, program, config)`) and run helpers |
| `data/programs.ts` | 16 built-in test programs with initial state and expected results |
| `store/simStore.ts` | Application state: the running simulator, the snapshot of every cycle, playback, comparison |
| `components/*`, `pages/*` | The GUI |

Both engines implement the same `Simulator` interface: `step()`, `snapshot()`, `stats()`, plus the list of dynamic instructions and the event log. After every `step()` the GUI stores a deep copy (`structuredClone`) of the architectural state: stations, registers, queue, memory, cache, predictor and CDB. This is what lets the user go back to any earlier cycle. Dynamic instructions and events are append-only logs stamped with cycle numbers. To show an earlier cycle, the GUI hides every field stamped with a later cycle. All values on screen come from the engine; none are computed by the GUI.

## 5. Instruction set and parsing

| Class | Instructions | Operands | Unit / station group |
|---|---|---|---|
| FP add/sub | `ADD.D SUB.D ADD.S SUB.S` | `Fd, Fs, Ft` | FP Add/Sub |
| FP mul/div | `MUL.D DIV.D MUL.S DIV.S` | `Fd, Fs, Ft` | FP Mul/Div |
| Integer | `ADDI SUBI` (aliases `DADDI`, `DADDUI`) | `Rd, Rs, #imm` | Integer |
| Loads | `LW` (4 B int), `LD` (8 B int), `L.S` (4 B float), `L.D` (8 B double) | `Rd/Fd, off(Rb)` | Load buffer |
| Stores | `SW SD S.S S.D` | `Rs/Fs, off(Rb)` | Store buffer |
| Branches | `BNE BEQ` | `Rs, Rt, LABEL` | Integer |

The parser follows the format of the project example and the lectures:

* A label is either on its own line (`LOOP:`) or before an instruction (`LOOP: L.D F0, 0(R1)`). A label at the very end of the program points to the program exit.
* The `#` before an immediate is optional. Offsets may be negative, hexadecimal or absent (`(R2)` means `0(R2)`).
* Comments start with `;` or `//`. `#` is not a comment character because it marks immediates.
* Mnemonics, registers and labels are case-insensitive.
* Operand types are checked: an FP operation rejects R registers, `L.D` requires an F destination, `LW` requires an R destination, and the base register must be an R register. Register numbers are limited to 0–31.
* The parser reports with line numbers: unknown mnemonics, wrong operand count, empty operands, malformed memory operands, undefined or duplicate labels, and labels that clash with a mnemonic. It warns about writes to R0 (they are discarded) and about aliases. The parser never rewrites an instruction silently.

*Assumption:* the lecture slides for Lectures 1–3 were not available while this was built, so the syntax follows the project PDF's example and standard H&P/MIPS64 notation. `DADDUI` is accepted because the textbook loop uses it; it is documented as an alias of `ADDI`.

## 6. Tomasulo implementation

### 6.1 Stages

* **Issue (in order).** The head of the instruction queue issues if a station of its group is free. Each source operand is copied as a value (`Vj/Vk`) or recorded as a producer tag (`Qj/Qk`). The destination register's `Qi` becomes the station's tag. If no station is free, issue stalls (structural hazard), and every later instruction waits with it.
* **Execute.** An instruction starts only when all its operands are available. Each station has its own execution slot (equivalent to a pipelined or replicated functional unit), and an instruction stays in execution for its configured latency.
* **Write result.** A finished result is broadcast on the CDB. Every station waiting on that tag captures the value. A register is updated only if its `Qi` still equals the tag. The station is then freed.

### 6.2 Deterministic order within a cycle

Every cycle *c* is processed in this exact order. This order removes any ambiguity about off-by-one timing:

1. **Write result:** (a) stores whose cache access finished in a cycle ≤ *c−1* commit to memory and free their buffer; (b) results that finished executing in a cycle ≤ *c−1* compete for the CDB (§9).
2. **Execute:** live instructions are visited from oldest to youngest. An instruction may *start* in cycle *c* only if its operands were available before *c* (that is, read at issue in an earlier cycle, or received from the CDB in a cycle < *c*) and no older branch is unresolved (§12).
3. **Issue:** at most one instruction. A station freed in cycle *c* can only be reused from cycle *c+1*. Issue is skipped in a cycle in which a misprediction is detected.
4. **Fetch:** the queue is refilled along the predicted path.

These are the timing rules that follow from that order, each checked by tests:

| Event | Earliest next event |
|---|---|
| Issued in *t* | starts execution in *t+1* |
| Execution ends in *e* | writes result in *e+1* |
| Value broadcast in *w* | a waiting instruction starts in *w+1*; an instruction *issuing* in *w* reads the new value directly |
| Station freed in *w* | reusable by issue in *w+1* |
| Branch resolves in *e* (mispredicted) | correct-path instruction issues in *e+1* |

### 6.3 Worked example: the official program (default configuration)

This uses the default configuration (FP add 2, FP mul 10, integer 1, load/store address 1, branch 1; 3/2/3/3/3 stations; 64 B cache with 16 B blocks, hit 1, miss penalty 10; predictor starting at Weakly Not Taken) with F4 = 2, F6 = 1 and X = {1.5, 2.5, 3.5, 4.5}. The table below is the simulator's own output:

| # | Instruction | Station | Issue | Execute | Memory | Write | Notes |
|---|---|---|---|---|---|---|---|
| 1 | ADDI R1, R0, #0 | Int1 | 1 | 2 | | 3 | |
| 2 | ADDI R2, R0, #32 | Int2 | 2 | 3 | | 4 | |
| 3 | L.D F0, 0(R1) | Load1 | 3 | addr 4 | 5–15 | 16 | miss (block 0) |
| 4 | MUL.D F2, F0, F4 | Mul1 | 4 | 17–26 | | 27 | waits for F0 |
| 5 | ADD.D F2, F2, F6 | Add1 | 5 | 28–29 | | 30 | WAW on F2 removed by renaming |
| 6 | S.D F2, 0(R1) | Store1 | 6 | addr 7 | 31 | 32 (commit) | waits for data |
| 7 | ADDI R1, R1, #8 | Int1 | 7 | 8 | | 9 | |
| 8 | BNE R1, R2, LOOP | Int2 | 8 | 10 | | — | predicted NT, **mispredicted** |
| 9 | L.D F0, 0(R1) | Load2 | 11 | addr 12 | 13–15 | 17 | hit on a block still filling; loses the CDB to #3 in cycle 16 |
| 13 | ADDI R1, R1, #8 | Int1 | 15 | 16 | | 18 | loses the CDB to #9 in cycle 17 |
| 15 | L.D F0, 0(R1) | Load1 | 17 | addr 20 | 21–31 | 32 | waited for branch #14; miss (block 1) |
| 16 | MUL.D F2, F0, F4 | Mul1 | 28 | 33–42 | | 43 | issue stalled 11 cycles (Mul stations full) |
| 26 | BNE R1, R2, LOOP | Int2 | 38 | 40 | | — | predicted T, actually NT: **mispredicted**, #27 flushed |

The program finishes in **53 cycles**: 26 instructions completed, 1 flushed, CPI 2.04. Final memory holds 4, 6, 8, 10 at addresses 0, 8, 16, 24, which is correct.

## 7. Reservation stations and buffers

| Group | Tag prefix | Holds | Fields shown |
|---|---|---|---|
| FP Add/Sub | `Add` | ADD/SUB .D/.S | Busy, Op, Vj, Vk, Qj, Qk |
| FP Mul/Div | `Mul` | MUL/DIV .D/.S | Busy, Op, Vj, Vk, Qj, Qk |
| Integer / Branch | `Int` | ADDI, SUBI, BNE, BEQ | Busy, Op, Vj, Vk (immediate or second register), Qj, Qk, A (branch target) |
| Load buffer | `Load` | LW, LD, L.S, L.D | Busy, Vj (base), Qj, A (offset, then effective address) |
| Store buffer | `Store` | SW, SD, S.S, S.D | Busy, Vj (base), Vk (data), Qj, Qk, A |

The project description lets integer instructions have their own stations, and in this simulator **every** instruction enters the architecture (unlike the lecture, where integer instructions bypass it). The size of every group and of the instruction queue is configurable (1–16 stations, 1–64 queue entries). For every station the GUI shows a status (free, waiting, ready, executing, memory, completed), the remaining cycles, and a plain-language reason for any wait (for example, "waiting for operand from Mul1", "older branch #8 is unresolved", "address clash with older store #6 at 0x0040").

## 8. Register renaming and hazard handling

* **RAW:** a missing operand is replaced by the producer's tag. The consumer cannot start until the tag is broadcast, and starts in the following cycle.
* **WAR:** operands are copied into the station at issue, so a younger writer cannot change a value an older reader already holds. The *WAR* example proves it: `SUB.D F8` writes F8 long before `ADD.D F6, F2, F8` executes, yet `ADD.D` still uses the old F8 (F6 = 6, not 12).
* **WAW:** the destination's `Qi` always names the latest writer. A broadcast updates the register only if `Qi` still matches, so an older, slower writer cannot overwrite a newer value. In the *WAW* example the fast `ADD.D F2` finishes before the slow `DIV.D F2`; the final F2 is the `ADD.D` result (7).
* **R0** is never renamed and always reads 0.
* **Memory hazards** (RAW, WAR and WAW through memory) are covered in §11.

## 9. CDB arbitration

The default model has a **single CDB**: at most one result is broadcast per cycle.

**Policy (default: oldest first).** In the write-result phase of cycle *c*, the candidates are all non-store, non-branch instructions whose execution ended in a cycle ≤ *c−1*. The candidate with the smallest dynamic id (that is, the earliest in program order) gets the bus. Every other candidate stays in its station, shown as *Waiting for CDB*. Because the station is not freed, the structural pressure is visible too. The losers compete again in the next cycle. Oldest-first never starves an instruction, and it releases the oldest dependency chains first.

The policy is configurable:

* the number of buses (1–4), which lets several results broadcast in the same cycle;
* the policy *first completed first* (ties broken by age).

Stores (which write memory directly) and branches (which have no result) never use the CDB.

The GUI's CDB panel shows, for every cycle, the published tag, its value and the producing instruction, which instructions lost arbitration, and the recent broadcast history. Each loss is also logged, for example: *"#13 ADDI R1, R1, #8 is ready but loses CDB arbitration: CDB granted to #9 (Load2) (oldest first). Retries next cycle."*

## 10. Cache and memory model

**Main memory** is a `Uint8Array` with one byte per address (default 1024 bytes, configurable). Multi-byte values are little-endian. The access widths are LW/SW 4 bytes (signed integer), LD/SD 8 bytes (64-bit integer), L.S/S.S 4 bytes (IEEE single) and L.D/S.D 8 bytes (IEEE double). Effective address = base register + offset. An access outside memory stops the simulation with a clear error. Initial memory values can be set by type on the Configuration page.

**Data cache:**

* Fully associative, with *lines = cache size / block size* (the block size must be a power of two). The cache starts empty. Instruction fetches never use it.
* Block number = ⌊address / block size⌋. The block covers bytes [block × size, (block + 1) × size − 1].
* **Hit:** the block is present. **Miss** (compulsory or after eviction): the block is filled into an empty line, or into the **least recently used** line when the cache is full.
* **Write policy:** write-through with write-allocate. Memory is therefore always up to date, and the data shown for a cache line is read from memory.
* **Timing:** the memory stage of a load or store takes *hit latency + miss penalty × (number of missing blocks)* cycles. An unaligned access can touch two blocks. If a block is still being filled by an earlier miss, the access counts as a hit but cannot finish before the fill completes. This is why load #9 in §6.3 has a memory stage of 13–15.
* So a load's total time is *address stage (load latency) + memory stage (cache time)*; nothing is added twice.

The Cache & memory page shows every line (valid bit, block, address range, data bytes, load cycle, last access as hit or miss, LRU rank, hit count), the hit, miss and eviction counters, the cache event history, every address the program uses with its current value, and a hex/typed memory inspector that highlights the bytes changed in the current cycle.

## 11. Address-clash handling

Loads and stores compare **byte ranges**, not just starting addresses. An effective address becomes known at the end of the address stage. The rules are:

**Load L may access memory in cycle c only if:**
1. every older in-flight store has a known address (otherwise L waits; this is conservative); and
2. no older in-flight store overlaps L's bytes. If some do, let S be the **youngest** overlapping older store:
   * if S covers **all** of L's bytes and S's data is ready → **store-to-load forwarding**: the bytes S will write are extracted and reinterpreted with L's type, with no cache access and a 1-cycle memory stage;
   * otherwise (S's data is not ready yet, or the overlap is only partial) → L waits until S commits.

**Store S may write in cycle c only if:**
1. every older load and store has a known address;
2. every older **overlapping load** has already read memory (WAR through memory);
3. every older **overlapping store** has committed (WAW through memory).

A store commits (writes memory) in the cycle after its cache access ends, in the write-result phase, so loads that run later in the same cycle already see the new data.

Tests that cover these rules:

* *clash:* `L.D F6, 0(R1)` follows `S.D F2, 0(R1)` while F2 is still being computed by a 40-cycle divide. Memory holds a stale 99, but the load receives 5 by forwarding.
* *overlap:* `SD` writes bytes 96–103, then `LW` (96–99) receives forwarded data. `SW` (100–103) waits for `SD` to commit (WAW). `LD` (96–103) only partially overlaps the younger `SW`, so it waits for the commit and reads 1000 + 7·2³² (both writes merged correctly).
* A store after a load to the same address does not overwrite memory before the load reads it.
* A load waits while an older store's address register is still pending.

## 12. Branch prediction: our approach

**Predictor:** one 2-bit saturating counter per static branch, in an unbounded table indexed by the instruction index, so there is no aliasing. The states are 00 Strongly Not Taken, 01 Weakly Not Taken (the default initial state, which is configurable), 10 Weakly Taken and 11 Strongly Taken. A branch is predicted taken when the counter is ≥ 10. The counter changes only when a branch *resolves*, toward the actual outcome. The prediction is made at fetch, so a later instance of a loop branch fetched before an earlier instance resolves uses the counter value at its own fetch time.

**Approach: predicted-path issue with deferred execution.** The specification asks for no speculation but requires flushing wrongly issued instructions. Our design does both:

1. **Fetch** follows the prediction: the queue is filled with the predicted path.
2. Instructions after an unresolved branch are **issued** normally. They occupy stations, read available operands, rename their destination registers, and can capture values broadcast on the CDB.
3. **Rule:** such an instruction may *not start execution* while any older branch is unresolved. Because nothing on the predicted path executes, computes an address, accesses the cache, broadcasts on the CDB or writes memory, wrong-path instructions have **no irreversible effect**. This is what "no speculation" means in our design: the prediction steers fetch and issue, never execution.
4. When a branch issues, a **checkpoint** of both register-status tables (Qi and value) is saved. Every CDB broadcast also updates the checkpoints, so a register produced by an older instruction after the branch issued is not lost when the checkpoint is restored.
5. **Resolution:** a branch executes when its operands are ready (in the integer stations) and resolves in its last execute cycle.
   * **Correct prediction:** its checkpoint is dropped, and the younger instructions may start executing from the next cycle.
   * **Misprediction:** every younger issued instruction is **flushed** (marked flushed, its station freed), the queue is emptied, the register status is restored from the branch's checkpoint (newer checkpoints are discarded), fetch is redirected to the correct target or fall-through, and issue is skipped for that cycle. The correct-path instruction issues in the next cycle.
6. Branches resolve in program order, because a branch is itself blocked by an older unresolved branch.

The GUI shows the prediction for every queued branch, the predictor table (counter, last transition, predictions and mispredictions), the actual outcome, "miss" badges, red *Flushed* bars and struck-through rows in the timeline, and the flush events in the log. Tests check that flushed instructions never executed, that the wrong-path registers (R5, R7, F6 in the *mispredict* example) keep their old values, that no register is left with a dangling `Qi`, that the flush happens in the resolution cycle, and that the correct path issues in the next cycle. For the official loop the predictor gives the expected 2 mispredictions out of 4 (the first iteration is predicted not taken, and the final exit is predicted taken).

## 13. Regular pipeline (no out-of-order execution)

This mode is a classic in-order **IF → ID → EX → MEM → WB** pipeline built as a separate engine on the same parser, memory, cache and predictor.

* One instruction per stage. **EX is a single non-pipelined unit**: an instruction occupies it for its configured latency (FP, integer, branch, or the load/store address latency), so a long divide blocks everything behind it (structural hazard). An instruction waits in EX if MEM is busy.
* **MEM:** loads and stores access the data cache (same timing rules as in §10); other instructions pass through in 1 cycle. Stores write memory here.
* **WB** writes the register file in the first half of the cycle.
* **Hazards** are detected in ID. **With forwarding** (the default), an ALU result can be used in EX in the cycle after the producer's EX ends, and load data in the cycle after the producer's MEM ends. **Without forwarding**, the consumer may enter EX only in the cycle after the producer's WB. All source operands, including store data, are required at EX entry (a conservative choice). WAR and WAW cannot occur because execution is in order.
* **Branches** are predicted at IF with the same predictor and resolve at the end of EX. A misprediction flushes the IF and ID stages, and the correct path is fetched in the next cycle. A wrong-path instruction can never reach EX.

In the timeline, the pipeline mode shows IF, ID, EX, MEM, WB, stall and flushed phases. A stage diagram shows what each stage holds and why it is stalled.

## 14. GUI design

The interface aims to look like a professional engineering tool. It is dark by default, with a matching light theme. It uses a consistent design system: surfaces, borders, typography, and colours that each carry one meaning: cyan for execution, teal for memory, green for completion, amber for waiting or stalls, orange for CDB contention, red for mispredictions and flushes, and purple for FP registers.

* **Shell:** a top bar (logo, program name, mode, status, theme and settings) and a sidebar (Workspace, Editor, Configuration, Architecture state, Cache & memory, Performance, Test programs, Documentation) that collapses to icons on small screens.
* **Simulation controls:** Start, Reset, Previous cycle, Run/Pause/Resume, Next cycle, To end, a speed setting (1–32 cycles/s), a cycle slider and a cycle number box. Keyboard: → next, ← previous, Space run/pause, Esc close details.
* **Execution timeline:** a Gantt chart with one row per *dynamic* instruction (loop iterations appear as separate rows) and one colour per phase: issue stall, issue, waiting for operands, waiting for a branch, executing, address, memory-ordering stall, memory, waiting for the CDB, write result, store commit and flushed. Hovering a bar explains it; clicking a row opens the instruction details. A classic instruction-status table is available as a tab.
* **Instruction details:** station, timing, operands with their producing instructions (clickable), consumers, effective address, hit, miss or forwarding source, prediction and outcome, and a compressed cycle-by-cycle history. The instruction's producers and consumers are highlighted in the timeline and the stations, and its source and destination registers in the register files.
* **Panels:** reservation stations and buffers, instruction queue, CDB, both register files (pending tags shown in amber, changed values flash), predictor, cache lines, memory inspector, and an event log with filters. The log messages are generated by the engine as events happen.
* **Editor:** line numbers, syntax highlighting (labels, opcodes by unit, R and F registers, immediates, comments), error and warning markers in the gutter and on the line, a diagnostics list, the decoded program, file open and save, examples, and a syntax reference.
* **Configuration:** validated numeric inputs with units and help, reset-to-defaults per section, and a lock while a simulation is loaded so the displayed state can never disagree with the program or settings that produced it.
* **Performance:** speed-up and cycle KPIs, a small bar chart for each metric (cycles, CPI, IPC, stalls, cache hits and misses, mispredictions, flushes), a line chart of completed instructions over time with hover details, stall and utilisation breakdowns, and a full table view. The two series colours were checked with a colour-vision-deficiency palette validator in both themes.

## 15. Testing methodology

The engine is tested with **Vitest**, without the GUI. The tests check *results and timing*, not just whether components exist:

| Suite | Tests | Covers |
|---|---|---|
| `parser.test.ts` | 9 | official example, labels (own line or inline, end of program), comments, case, optional `#`, negative, hex and missing offsets, register-type checking, line-numbered errors, duplicate labels, empty program, R0 warning, aliases, every built-in example parses |
| `memory-cache.test.ts` | 12 | little-endian byte layout, round trip for every width, out-of-range errors, overlap and containment, forwarding between widths, block numbers, cold miss then hit, hit on a block still filling, LRU eviction, two-block unaligned access, 2-bit counter saturation and transitions, per-branch counters |
| `tomasulo.test.ts` | 22 | exact issue/execute/memory/write cycles of a RAW chain, producer tags, latencies taken from the configuration, CDB oldest-first arbitration with exact cycles, two CDBs, first-completed policy, station-full stall with exact cycles, station reuse in the next cycle, WAW, WAR, R0, initial registers, forwarding, partial-overlap waiting, memory WAR, unknown older store address, out-of-range error, misprediction flush with no side effects and exact timing, branch-blocked execution, official loop (4 branches, 2 mispredictions), cycle limit, independent snapshots |
| `pipeline-and-examples.test.ts` | 38 | pipeline forwarding and no-forwarding stalls (exact cycles), load-use stall with a cache miss, structural EX stall, pipeline flush, Tomasulo faster on independent long operations, and **all 16 built-in programs in both modes** compared against their expected final registers and memory, checking that no register is left pending |

The timing expectations were worked out by hand from the rules in §6.2 before the tests were run. Running every example in **both** engines and comparing them with independently calculated results is the strongest correctness check. The two engines share only the parser, memory, cache and predictor. Their scheduling logic is completely different, yet they must produce the same architectural state.

The production build (`npm run build`, which runs `tsc` type checking and then the Vite build) was also run, and the GUI was checked in a browser: every page, the editor's error markers, stepping forward and back, run to end, the misprediction display, comparison charts, the light theme, and tablet and narrow layouts. No console errors appeared.

## 16. Test results

The latest run (full log in `docs/test-results.txt`):

```
 Test Files  4 passed (4)
      Tests  81 passed (81)
```

`npm run build`: type check passed, production bundle built successfully.

Comparison of the official program with the default configuration, measured by the simulator:

| Metric | Tomasulo | Regular pipeline |
|---|---|---|
| Total cycles | 53 | 96 |
| Completed instructions | 26 | 26 |
| CPI | 2.04 | 3.69 |
| Front-end stall cycles | 10 (issue stalls, stations full) | 64 (24 RAW + 40 structural) |
| Cache hits / misses | 6 / 2 | 6 / 2 |
| Branch mispredictions | 2 | 2 |
| Flushed instructions | 1 | 2 |

Tomasulo is **1.81× faster** here because the long MUL.D and the cache misses of different iterations overlap, while the in-order pipeline serialises them in its single EX unit. The two modes flush a different number of instructions because each fetches along the predicted path at a different time. The completed instruction counts and the final values are identical.

## 17. Design decisions and assumptions

| Topic | Decision |
|---|---|
| Functional units | Each reservation station has its own execution slot (no limit on functional units beyond the stations). Structural hazards come from station capacity, the CDB and the in-order queue. |
| Operand-ready timing | A value broadcast in *w* can be used from *w+1*; an instruction issuing in *w* reads it from the register file. |
| Station reuse | A station freed in cycle *w* is usable by issue from *w+1*. |
| Loads/stores | Address stage = load/store latency (≥ 1), then memory stage = cache time. Forwarding takes a 1-cycle memory stage. Loads/stores have no memory-port limit. |
| Store completion | Stores commit in the write-result phase of the cycle after their cache access ends, without using the CDB. |
| Branch timing | Branches use the integer stations and the branch latency, resolve in their last execute cycle, and do not use the CDB. Issue is skipped in the redirect cycle. |
| Fetch | The queue refills to capacity at the end of every cycle along the predicted path (ideal fetch bandwidth). The branch target is known at fetch. |
| Single precision | `.S` operations and `L.S`/`S.S` round to IEEE single precision (`Math.fround`). The F registers hold the value. |
| Integer width | R registers hold integers exactly up to ±2⁵³ (JavaScript numbers). LW sign-extends 32 bits; LD and SD use full 64-bit encoding. |
| Safety limit | The simulation stops after a configurable cycle limit (default 5000) with an explanation, so the application never freezes. |
| Lecture syntax | The Lecture 1–3 slides were not available; the syntax follows the project PDF and standard MIPS notation (§5). |

## 18. Limitations

* The predictor is a per-branch 2-bit table with an ideal branch target. There is no BTB size limit or aliasing.
* There is no reorder buffer. By design, younger instructions do not execute past an unresolved branch, so there is no speculative execution (as the specification allows). On branch-heavy code this costs performance compared with a ROB-based design.
* Functional units are not modelled separately from the stations (§17). Loads and stores are not limited by a memory port.
* Integer arithmetic does not model 64-bit overflow beyond ±2⁵³.
* The data cache keeps tags only and reads data from memory, which is equivalent under write-through. A write-back policy is not offered.
* The GUI keeps a snapshot of every cycle in memory. This is fine for the course-sized programs and the 5000-cycle default limit, but not meant for very long traces.

## 19. Conclusion

The project delivers a cycle-accurate Tomasulo simulator. It handles register renaming, all three data hazards, configurable stations, buffers and latencies, a single-CDB arbitration policy with defined rules, byte-addressed memory with a fully associative LRU data cache, address-clash handling (including partial overlaps and store-to-load forwarding), and 2-bit branch prediction with flush on misprediction and no speculative side effects. A regular in-order pipeline built on the same components serves as the baseline for comparison. The GUI exposes every architectural structure cycle by cycle, lets the user go back to any earlier cycle, and explains why each instruction is waiting. 81 automated tests, including every built-in program run in both modes, confirm the engines' correctness.
