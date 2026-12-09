# Tomasulo Algorithm Simulator — Project Report

**Course:** CSEN 702 Microprocessors, Winter 2026, German University in Cairo
**Team:** TeamXX (members listed in `GROUP_INFO.txt`)
**Deliverable:** a GUI simulator for the Tomasulo algorithm, plus a regular in-order pipeline mode for comparison

---

## 1. Introduction

The Tomasulo algorithm issues instructions in order and lets them execute out of order. Reservation stations rename registers, which removes WAR and WAW hazards, and the Common Data Bus (CDB) sends each result to every waiting instruction at once. This project models the algorithm cycle by cycle and shows everything in a browser GUI: the instruction queue, every reservation station and buffer, both register files, the CDB, the memory ports, the data cache, main memory and the branch predictor.

The same program can also run on a regular 5-stage in-order pipeline with forwarding and pipelined FP units. Its output is a timing table in the same style as the Tutorial 2 solutions.

Only one architecture is active at a time; the user picks it before pressing Start.

## 2. Requirements and where they are met

| Requirement (project description + clarifications) | Where |
|---|---|
| Load MIPS assembly from a text file, run it cycle by cycle | Program editor (*Open .txt*), parser (§5), cycle controls |
| Show stations/buffers, register files, cache, queue | Workspace and Architecture state pages |
| Loops, RAW / WAR / WAW | §6, §8; tests C, G–I, O, Q, R, S |
| ADD.D SUB.D MUL.D DIV.D, ADDI SUBI, LW LD L.D, SW SD S.D, BNE BEQ BNEZ BEQZ (no `.S`) | §5 |
| Cache: user-set size, block size, hit latency, miss penalty; data accesses only; starts empty; miss = hit latency + miss penalty | §10 |
| Memory starts with 4, 2, 3, 6, 5, 10, 7, 8, 9, 9 in bytes 0–79 (updated clarifications); memory shows binary, FP registers show decimals | §10 |
| User can preload integer and FP registers | Configuration → initial register values |
| Address clashes as in Lecture 13 (Part 2, slide 25) | §11 |
| Two memory operations at the same time, always on different cache blocks | §10, §11; tests D, E, F, M |
| Integer instructions and branches go through the integer stations | §7 |
| User-set latency for each instruction type, and size of each station group | Configuration page |
| Register file pre-loaded or user-loaded | Configuration → initial register values |
| Two results ready in the same cycle: handle and explain | §9 |
| 2-bit predictor starting at 11, one branch (no table), no speculation, flush wrongly issued instructions | §12; tests N, O |
| Regular pipeline: forwarding, all FP ops (DIV.D too) pipelined, structural hazards handled by hardware, Tutorial 2 style timing table | §13; tests A, B |
| Write policy: own choice, justified | §10 |

## 3. Architecture overview

```
           ┌──────────────┐   predicted path    ┌────────────────────┐
 program → │ Fetch + 2-bit│ ──────────────────► │ Instruction queue  │
           │  predictor   │                     └─────────┬──────────┘
           └──────────────┘                in-order issue │ (loads/stores: address
                                                          │  computed + clash check)
                    ┌──────────────┬──────────────┬───────┴──────┬──────────────┐
                    ▼              ▼              ▼              ▼              ▼
              FP Add/Sub     FP Mul/Div    Integer/Branch   Load buffers   Store buffers
              (Add1..n)      (Mul1..n)     (Int1..n)        (Load1..n)     (Store1..n)
                    ▼              ▼              ▼              ▼              ▼
                 FP adder      FP mul/div     integer ALU /   2 memory ports ─► data cache ◄─► memory
                                              branch compare  (different blocks)  (fully assoc., LRU)
                    └──────────────┴──── one CDB (oldest first) ─┴──────────────┘
```

There are two register files: 32 integer registers (R0–R31) and 32 FP registers (F0–F31). Each register has a value and a *Qi* tag, which names the station that will write it.

## 4. Code structure

TypeScript, React 19, Vite, Zustand; tests with Vitest. The engine (`src/engine`) does not import React, so the tests run it directly.

| File | What it does |
|---|---|
| `engine/types.ts` | Shared types |
| `engine/isa.ts` | Opcode table, ALU and branch semantics |
| `engine/parser/parser.ts` | Assembly parser with line-numbered errors |
| `engine/memory/memory.ts` | Byte-addressable little-endian memory, course initial values (or seeded random / zero) |
| `engine/cache/cache.ts` | Fully associative LRU cache |
| `engine/branchPredictor/predictor.ts` | One 2-bit counter |
| `engine/tomasulo/tomasulo.ts` | Tomasulo engine |
| `engine/pipeline/pipeline.ts` | Regular pipeline engine |
| `engine/simulator.ts` | `createSimulator(mode, program, config)` and run helpers |
| `data/programs.ts` | 20 built-in programs with expected results |
| `store/simStore.ts` | GUI state and a snapshot of every cycle |
| `store/migrate.ts` | Upgrades settings saved in the browser by older versions |
| `tests/reference.ts` | Plain sequential interpreter used to check both engines |

Both engines implement the same interface: `step()`, `snapshot()`, `stats()`, plus the list of dynamic instructions and an event log. After each step the GUI saves a copy of the state, so the user can go back to any earlier cycle. Every value on screen comes from the engine.

## 5. Instruction set and parsing

| Class | Instructions | Operands | Station group |
|---|---|---|---|
| FP add/sub | `ADD.D SUB.D` | `Fd, Fs, Ft` | FP Add/Sub |
| FP mul/div | `MUL.D DIV.D` | `Fd, Fs, Ft` | FP Mul/Div |
| Integer | `ADDI SUBI` (aliases `DADDI`, `DADDUI`) | `Rd, Rs, imm` | Integer |
| Loads | `LW` (4 B int), `LD` (8 B int), `L.D` (8 B double) | `Rd/Fd, off(Rb)` | Load buffer |
| Stores | `SW SD S.D` | `Rs/Fs, off(Rb)` | Store buffer |
| Branches | `BNE BEQ` (`Rs, Rt, LABEL`), `BNEZ BEQZ` (`Rs, LABEL`) | | Integer |

* A label is on its own line (`LOOP:`) or before an instruction. A label at the end of the program means "exit".
* `#` before an immediate is optional; immediates and offsets may be negative or hexadecimal; `(R2)` means `0(R2)`.
* Comments start with `;` or `//`.
* Operand types are checked (FP ops need F registers, `L.D` needs an F destination, the base must be an R register).
* Errors are reported with line numbers; nothing is rewritten silently.
* `.S` instructions are rejected, because the clarifications say they are not needed.

## 6. Tomasulo implementation

### 6.1 Order of work inside one cycle

Each cycle runs four phases in this fixed order:

1. **Write result.** Stores whose cache access has ended write memory and free their buffer. Of the finished instructions, the **oldest** sends its result on the CDB. Every station waiting for that tag takes the value. A register is updated only if its Qi still equals the tag. The others wait for the next cycle.
2. **Execute** (oldest first). An instruction starts when its operands arrived in an *earlier* cycle and no older branch is still unresolved. ALU and branch instructions take their configured latency. Loads and stores take the cache time and need a free memory port (§10).
3. **Issue** (one per cycle, from the queue head). The instruction needs a free station of its group; a station freed in cycle *c* can be reused from *c+1*. A load or store also computes its effective address here (§11).
4. **Fetch.** The queue is refilled along the path the predictor chooses.

As a result:
* issue in *t* → execution starts at *t+1* at the earliest;
* execution ends at *e* → the result is written at *e+1* at the earliest;
* a value broadcast in *w* can be used from *w+1*.

### 6.2 Worked example: the official program (default configuration)

Default configuration:
* Latencies: ADD.D/SUB.D 2, MUL.D 10, DIV.D 40, integer 1, branch 1.
* Cache: 64 B, 16-byte blocks, hit 1, miss penalty 10.
* Registers: F4 = 2, F6 = 1. Memory: the course values 4, 2, 3, 6 at addresses 0, 8, 16, 24.

Measured Tomasulo timing (the "Mem" column is the cache access):

| # | Instruction | Issue | Execute | Mem | Write | Stalls |
|---|---|---|---|---|---|---|
| 1 | ADDI R1, R0, #0 | 1 | 2 | | 3 | |
| 2 | ADDI R2, R0, #32 | 2 | 3 | | 4 | |
| 3 | L.D F0, 0(R1) | 3 | | 4–14 (miss) | 15 | |
| 4 | MUL.D F2, F0, F4 | 4 | 16–25 | | 26 | |
| 5 | ADD.D F2, F2, F6 | 5 | 27–28 | | 29 | |
| 6 | S.D F2, 0(R1) | 16 | | 30 | 31 | 10 (WAR clash with #3) |
| 7 | ADDI R1, R1, #8 | 17 | 18 | | 19 | |
| 8 | BNE R1, R2, LOOP | 18 | 20 | | | |
| 9 | L.D F0, 0(R1) | 19 | | 21 (hit) | 22 | |
| … | 3 more iterations | | | | | |
| 26 | BNE R1, R2, LOOP | 50 | 53 | | | mispredicted: exit |

* S.D #6 has the same address as L.D #3, which is still in its load buffer. So the store is not issued until the load has written its result in cycle 15 (WAR through memory, Lecture 13). Because issue is in order, everything behind it waits too.
* The predictor starts at 11. It predicts the 3 loop-back branches correctly, then mispredicts the exit (11 → 10). The wrong-path `L.D` issued in cycle 52 is flushed in cycle 53 without ever executing.
* Final state: R1 = R2 = 32, F0 = 6, F2 = 13, memory = 9, 5, 7, 13 (each X·2 + 1). 26 instructions complete in **63 cycles**.

## 7. Reservation stations and buffers

| Group | Default size | Used by |
|---|---|---|
| FP Add/Sub (Add1…) | 3 | ADD.D, SUB.D |
| FP Mul/Div (Mul1…) | 2 | MUL.D, DIV.D |
| Integer (Int1…) | 3 | ADDI, SUBI, all branches |
| Load buffers (Load1…) | 3 | LW, LD, L.D |
| Store buffers (Store1…) | 3 | SW, SD, S.D |

All sizes and the queue size (default 8) can be changed in Configuration. Each station shows Busy, Op, Vj, Vk, Qj, Qk and A, plus the remaining cycles.

## 8. Register renaming and hazards

* **RAW:** a source whose register has a Qi tag gets the tag (Qj/Qk) instead of a value, and the instruction waits for that tag on the CDB.
* **WAR:** a source that is ready is copied into the station at issue, so a later write cannot change it.
* **WAW:** the newest writer puts its tag in Qi. An older writer that finishes later finds a different tag and does not change the register.
* R0 is never renamed and always reads 0.

## 9. CDB: two results ready in the same cycle

There is **one CDB**, so one result is broadcast per cycle. If several instructions finish together, the **oldest** one (program order) uses the bus. The others keep their result in their station, show "waiting for CDB", and try again next cycle. Using program order is simple, can never starve an instruction, and gives the same result every time. Stores and branches do not use the CDB. Test S checks that there is never more than one broadcast in a cycle.

## 10. Cache and memory

* **Memory** is a byte array (1024 bytes by default), little-endian.
* **Initial memory (updated clarifications):** bytes 0–79 hold the 10 doubles 4, 2, 3, 6, 5, 10, 7, 8, 9, 9 (8 bytes each), the rest is 0. Each value is stored as its 8-byte IEEE-754 binary representation, little-endian (4.00 = bytes `00 00 00 00 00 00 10 40`). The *Cache & memory* page shows memory as bytes in hex or in binary (one double per row), and the FP register file shows decimal values (4.00). Seeded random values 1–10 or all-zero can still be chosen in Configuration. Values set in Configuration or by an example overwrite these.
* **Memory size:** at least 64 bytes. With the course values the memory must have **at least 80 bytes** (10 doubles); a smaller size is rejected by the configuration check with a clear message, and `createMemory` itself refuses to build a partial course image, so no entry path can silently drop values. The other fill modes still accept 64 bytes.
* **Cache:**
  * Fully associative with LRU replacement; starts empty; data accesses only.
  * Block number = ⌊address / block size⌋.
  * Access time: **hit latency** on a hit, **hit latency + miss penalty** on a miss. A misaligned access that touches two blocks pays one penalty per missing block.
* **Write policy: write-through with write-allocate.** A store writes memory and brings its block into the cache. We chose this because the cache never holds data that memory does not have: there are no dirty lines and no write-backs on eviction. This makes the cache easy to show and to check, and the same miss rule applies to loads and stores.
* **Two memory ports:** at most two loads/stores access the cache at the same time, and the two must use **different blocks**. A second access to a block already being used waits (test E), then usually hits. A block in use by one port is never chosen for replacement by the other, and a misaligned access that touches two blocks never replaces one of its own blocks to load the other. If no line can be replaced, the access waits (test M).
* The GUI shows the two ports, the blocks they use, and lines that are still "filling".

## 11. Address clashes (Lecture 13, Part 2)

Effective addresses are computed **at issue, in program order**, so a load or store needs its base register ready before it can issue (test K). The address is then compared with every older load or store still in a buffer. The comparison uses the bytes each access covers, not just the start address (test J).

| New instruction | Clashes with an older… | Hazard | Action |
|---|---|---|---|
| Load | store with overlapping bytes | RAW | not issued until the store has written memory |
| Store | load with overlapping bytes | WAR | not issued until the load has written its result |
| Store | store with overlapping bytes | WAW | not issued until the older store has written memory |

Because issue is in order, everything behind a stalled instruction waits too. There is **no store-to-load forwarding**: a load always reads memory after the store is finished. A buffer freed in cycle *c* stops causing a clash from cycle *c+1* (the same rule as for stations). The queue panel shows why the head cannot issue.

## 12. Branch prediction

* There is **one 2-bit predictor**, because the clarifications say the code has a single branch, so no table is needed. It starts at **11** (strongly taken). This is the default, it is restored by Reset, and it is the same in both architectures.
* It predicts taken in states 11 and 10. When a branch resolves, the state changes **once per branch**, following the state diagram of Lectures 1–3 (slide 78):

  | State | Taken | Not taken |
  |---|---|---|
  | 11 | 11 | 10 |
  | 10 | 11 | 00 |
  | 01 | 11 | 00 |
  | 00 | 01 | 00 |

  A second miss in a row moves straight to the strong state of the other side (10 → 00, 01 → 11). This is the lecture's diagram, not a plain up/down counter.
* **No speculation:** instructions after an unresolved branch are issued (they take stations and rename registers) but may **not execute**.
  * When the branch issues, a copy of the register status is saved. CDB broadcasts keep this copy up to date.
  * On a misprediction, every younger instruction is flushed, the queue is cleared, the register status is restored from the copy, and fetch restarts at the correct address. Issue is skipped in that cycle.
  * Wrong-path instructions never execute, so they cannot change registers, memory or the cache (test O checks that a wrong-path store changes nothing).

## 13. Regular pipeline

IF → ID → EX → MEM → WB, with instructions leaving ID in program order.

| EX unit | Instructions | Time | Label in table |
|---|---|---|---|
| INT | ADDI, SUBI, branches, load/store address | 1 cycle | EX |
| FP-ADD | ADD.D, SUB.D | configured latency | A1 … An |
| FP-MUL | MUL.D | configured latency | M1 … Mn |
| FP-DIV | DIV.D | configured latency | D1 … Dn |

* **All units are pipelined** (as the clarifications require, DIV.D included). A new operation can enter every cycle, so independent FP operations overlap (test A). Structural hazards are handled by hardware, as allowed.
* **Forwarding is always on.** An ALU result can be used the cycle after its last EX cycle; a load value the cycle after its last MEM cycle (test B).
* **ID stalls** for RAW (the source is not ready yet), for WAW (an older instruction writing the same register has not finished, so write-backs stay in order) and for an unresolved older branch.
* **MEM:** loads and stores take the cache time, one at a time, in program order. A store's data must be ready when it enters MEM.
* **WB:** one register write per cycle.
* **Branches** are predicted at IF and resolved at the end of EX. A misprediction flushes IF and ID.

The *Timing table* tab prints rows = instructions, columns = cycles, with IF / ID / EX / A1.. / M1.. / D1.. / MEM / WB and **s** for stall cycles, like the Tutorial 2 solutions. The official example's first iteration gives exactly the tutorial pattern, for example `ID s s … M1 … M10` for the MUL.D that waits for the L.D.

## 14. GUI

* **Workspace:** controls (Start, Reset, previous/next cycle, run/pause, to end, speed, cycle slider) and three views:
  * the timing table (Tutorial 2 style, default);
  * an execution timeline (Gantt chart);
  * a classic instruction-status table.

  Beside them are panels for the stations and buffers, the queue (with the reason the head cannot issue), the CDB, the memory ports, the predictor (4 states, the current one highlighted) and the pipeline stages.
* **Instruction details:** click a row to see the station, operands and producers, the address, cache hit or miss, prediction and outcome, and the cycle-by-cycle history.
* **Architecture state / Cache & memory:** both register files (pending tags in amber), the cache lines (valid, block, filling), and a memory inspector.
* **Editor:** syntax highlighting, error markers, the decoded program, file open/save, and a syntax reference.
* **Configuration:** latencies, station sizes, queue, cache, predictor start, initial memory mode and seed, initial registers and memory. It is locked while a simulation is loaded.
* **Performance:** both architectures on the same program, with charts and a table.

## 15. Testing

The engine is tested without the GUI (Vitest):

| Suite | Tests | Covers |
|---|---|---|
| `parser.test.ts` | 13 | official example, labels, comments, `#`, negative/hex offsets, register checks, line-numbered errors, BNEZ/BEQZ, `.S` rejected, all 16 required instructions |
| `memory-cache.test.ts` | 16 | byte layout, every width, range errors, overlap, random memory option (P), hit/miss timing (L), LRU, busy-block protection, 1-line cache, every arrow of the lecture 2-bit predictor diagram |
| `compliance.test.ts` | 119 | tests A–T from the correction list (below) |
| `clarifications.test.ts` | 15 | updated clarifications: memory starts with 4, 2, 3, 6, 5, 10, 7, 8, 9, 9 (exact bytes, both architectures), a store 3.00 → 6.00 writes the bytes of 6.00, FP registers display 4.00, preloaded R and F registers, one-branch loop with the loop index updated by an integer instruction, empty cache |
| `setup-bugs.test.ts` | 23 | course memory size (64 and 79 bytes rejected, 80 and 1024 accepted, other modes keep 64, every entry path refuses a partial image); saved-settings migration (fresh defaults, obsolete official preset from versions 2 and 3, custom values kept, a custom or edited program with the same four values keeps them, Windows line endings, idempotent, input not modified) |
| `audit-scenarios.test.ts` | 24 | delayed stores with a younger overwrite (FP and integer, slow producers), misaligned accesses spanning two blocks (LRU, other port busy, 1-line cache), exact 64-bit integers (LD/SD, ADDI/SUBI, wrap-around, LW/SW), input limits (parser, configuration) |

Compliance tests:

| Test | What is checked |
|---|---|
| A | Two independent DIV.D overlap in EX (both modes); in the pipeline the second starts one cycle after the first (D1..D40) |
| B | Forwarding ALU→ALU, load-use, FP→FP |
| C | WAW: F2 ends as 7 (the younger write) |
| D, F | ≤ 2 memory operations at once; two loads to different blocks overlap; a third waits for a port |
| E | Two accesses to one block are serialized; the second hits |
| G, H, I | Memory RAW / WAR / WAW clashes stall issue until the older access is done |
| J | Clashes found from overlapping bytes |
| K | Addresses computed in order: a load with an unready base blocks younger instructions |
| L | Hit = 2 cycles, miss = 2 + 7 = 9 cycles (both modes) |
| M | A 1-line cache never serves two blocks at once |
| N | Predictor = 11 at start, after reset, and in the other architecture |
| O | Loop (R2 = 4): R1 = 4, 4 branches, 1 misprediction, final counter 10, wrong-path store does not change memory |
| Q | Official example in both modes, on the course memory: R1 = R2 = 32, F0 = 6, F2 = 13, memory 9/5/7/13, 26 completed, 4 branches, 1 misprediction, counter 10 |
| R | Lecture 13 loop (R1 = 80, F2 = 1.33, SUBI/BNEZ): 10 branches, 1 misprediction, every element multiplied by 1.33 |
| S | Renaming tags, one CDB broadcast per cycle, WAR, full stations, latencies, flushes, error cases |
| T | **Differential testing:** all 20 examples and 40 random programs (with loops and every instruction type) run in both modes. Final registers, all memory bytes and the instruction count must equal the sequential reference interpreter. |

Every run in tests D–T also checks these **invariants in every cycle**:
* R0 = 0;
* at most 2 memory ports busy, and on different blocks;
* at most 1 CDB broadcast.

At the end of each run:
* no register is left with a pending tag;
* flushed instructions never executed, accessed memory or wrote;
* Tomasulo issues in order;
* the pipeline leaves ID in order, accesses memory one at a time in order, and writes back at most one register per cycle.

## 16. Results

Test run: **210 tests passed** (full log in `docs/test-results.txt`). `npm run build` (type check + production build) succeeds.

Cycles for every built-in program with the default configuration, measured by the simulator:

| Program | Instr. | Tomasulo cycles | CPI | Pipeline cycles | CPI | Speed-up | Mispred./branches |
|---|---|---|---|---|---|---|---|
| official | 26 | 63 | 2.42 | 90 | 3.46 | 1.43× | 1/4 |
| basic | 6 | 47 | 7.83 | 49 | 8.17 | 1.04× | 0/0 |
| raw | 4 | 29 | 7.25 | 28 | 7.00 | 0.97× | 0/0 |
| war | 4 | 45 | 11.25 | 57 | 14.25 | 1.27× | 0/0 |
| waw | 3 | 42 | 14.00 | 48 | 16.00 | 1.14× | 0/0 |
| cdb | 6 | 10 | 1.67 | 11 | 1.83 | 1.10× | 0/0 |
| cache | 5 | 18 | 3.60 | 33 | 6.60 | 1.83× | 0/0 |
| clash | 7 | 66 | 9.43 | 60 | 8.57 | 0.91× | 0/0 |
| overlap | 8 | 24 | 3.00 | 22 | 2.75 | 0.92× | 0/0 |
| taken | 4 | 7 | 1.75 | 8 | 2.00 | 1.14× | 0/1 |
| not-taken | 5 | 9 | 1.80 | 11 | 2.20 | 1.22× | 1/1 |
| mispredict | 13 | 30 | 2.31 | 31 | 2.38 | 1.03× | 1/2 |
| loop | 23 | 50 | 2.17 | 74 | 3.22 | 1.48× | 1/5 |
| countdown | 13 | 16 | 1.23 | 17 | 1.31 | 1.06× | 1/4 |
| rs-full | 4 | 24 | 6.00 | 16 | 4.00 | 0.67× | 0/0 |
| mixed | 12 | 33 | 2.75 | 58 | 4.83 | 1.76× | 0/0 |
| fp-pipelined | 4 | 43 | 10.75 | 45 | 11.25 | 1.05× | 0/0 |
| mem-ports | 3 | 24 | 8.00 | 37 | 12.33 | 1.54× | 0/0 |
| same-block | 2 | 14 | 7.00 | 16 | 8.00 | 1.14× | 0/0 |
| lecture13 | 50 | 143 | 2.86 | 184 | 3.68 | 1.29× | 1/10 |

**Discussion.**
* Tomasulo wins where independent work can overlap: different loop iterations, loads to different blocks (two ports), and long FP operations next to integer work.
* The pipeline wins in three cases:
  * **clash** and **overlap:** in Tomasulo the Lecture 13 rule holds back the whole issue stream until the older access is finished, while the pipeline only needs in-order memory access.
  * **rs-full:** only 2 FP Mul/Div stations, while the pipelined divider in the regular pipeline accepts a new DIV.D every cycle.
* Both modes always end with the same registers and memory, and the same values as the reference interpreter.

## 17. Design decisions and assumptions

| Topic | Decision |
|---|---|
| Functional units (Tomasulo) | Each station has its own execution slot; limits come from station counts, the CDB and the two memory ports |
| Operand timing | A value broadcast in *w* is used from *w+1*; an instruction issuing in *w* reads the register file after the broadcast |
| Station and buffer reuse | Freed in *w* → usable (and no longer clashing) from *w+1* |
| Store completion | A store writes memory in the cycle after its cache access ends, without the CDB |
| Branches | Integer stations, branch latency, resolve in their last execute cycle, no CDB |
| Fetch | The queue refills along the predicted path every cycle; the branch target is known at fetch |
| Pipeline store data | The producer of a store's data is fixed in ID (program order). A younger instruction that overwrites the register later cannot change what the store writes (WAR). |
| Pipeline WB conflicts | Only one register write per cycle; the younger instruction waits in MEM (shown as a stall) |
| Integers | R registers are **exact 64-bit two's-complement integers** (JavaScript BigInt), as in MIPS64 (Lectures 1–3, slide 25). LD/SD copy all 64 bits exactly; LW sign-extends 32 bits to 64; SW stores the low 32 bits; ADDI/SUBI wrap around at 64 bits like the hardware. Values typed by the user (immediates, offsets, initial registers and memory in Configuration) must be within ±(2⁵³ − 1) and are rejected with an error otherwise, never rounded. |
| Safety | The run stops after a cycle limit (default 5000) with a message |
| Saved settings | The GUI saves its settings in the browser (version 4). On load, `store/migrate.ts` upgrades older saves step by step: v1 → defaults; v2 → course memory; v3 → the obsolete official preset (X = 1.5, 2.5, 3.5, 4.5 at 0, 8, 16, 24) is removed so the official example uses the course memory. This happens only when the save is the unedited official example (it is the selected example and its program text is the official code); a custom program that uses the same four values keeps them. Other settings and custom memory values are kept, and running the migration twice gives the same result. |

### Java version

`java/` contains a port of the simulator to plain Java with a Swing GUI (same classes and method names as the TypeScript files). `npm run java:scenarios` records 1579 inputs (every simulation, parse and configuration check of the 210 TypeScript tests, all 20 examples in both modes with 16 configurations each, 150 random programs) with a SHA-256 of the full per-cycle TypeScript trace. The Java tests (`java/test.bat`) rebuild the same trace and all 1579 match, plus 257 readable engine checks pass. Deliberately changing one predictor arrow made 26 scenarios fail, and changing the cache LRU tie-break made 8 fail, so the comparison does detect differences. The Java GUI does not save settings between runs and recomputes earlier cycles by re-running from cycle 0 instead of keeping snapshots.

## 18. Limitations

* No reorder buffer: instructions after an unresolved branch issue but do not execute, as the project allows. This costs some performance on branch-heavy code.
* The cache stores tags only and reads data from memory, which gives the same result under write-through. Write-back is not offered.
* Integer registers are full 64-bit, but values the user *types* (immediates, offsets, Configuration values) are limited to ±(2⁵³ − 1); larger values are rejected. A larger value can still be placed in memory as two 32-bit words and loaded with LD. ADDI/SUBI overflow wraps around instead of raising an exception.
* The saved-settings migration removes the obsolete official preset only when the save is the unedited official example with exactly those four values. If a user had kept the unedited official program selected and typed exactly 1.5, 2.5, 3.5, 4.5 at 0, 8, 16, 24 on purpose, those values are replaced by the course memory once; any edit to the program, or any other program, keeps them.
* The GUI keeps a snapshot of every cycle in memory. This is fine for course-sized programs and the 5000-cycle limit.

## 19. Conclusion

The simulator models Tomasulo's algorithm with renaming, one CDB with oldest-first arbitration, configurable stations and latencies, a fully associative LRU cache with two memory ports on different blocks, Lecture 13 address-clash handling, and a 2-bit predictor (starting at 11) without speculation. A regular pipeline with forwarding and pipelined FP units gives a baseline and a Tutorial 2 style timing table. 210 automated tests pass. They include cycle-by-cycle invariants and a differential check of both engines against a sequential reference on every example and on 40 random programs.
