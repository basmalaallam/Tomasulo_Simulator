# Tomasulo Simulator - Java implementation overview

Course: CSEN 702 Microprocessors. Team details: see GROUP_INFO.txt; placeholders still need completion.

## Implementation

The application is written in plain Java and uses Java Swing for its desktop UI. The source requires Java 17 or newer. Install JDK 17 or newer to build and run this source checkout. Generated JARs and runtime folders are ignored by Git.

The same program can run using a Tomasulo engine or a regular pipeline. One selected simulation is active at a time. The comparison page executes the modes sequentially using the same program and configuration.

## Source structure

| File or directory | Responsibility |
|---|---|
| src/tomasulo/Parser.java | Assembly parsing, labels, immediate and register validation |
| src/tomasulo/Isa.java | Supported instruction descriptions, ALU semantics and branches |
| src/tomasulo/Value.java | Exact signed 64-bit integer and double-precision FP values |
| src/tomasulo/SimConfig.java | Latencies, station sizes, cache settings and initialization |
| src/tomasulo/Memory.java | Byte-addressable little-endian memory and typed loads/stores |
| src/tomasulo/Cache.java | Fully associative LRU data cache |
| src/tomasulo/Predictor.java | Two-bit predictor following the course diagram |
| src/tomasulo/TomasuloEngine.java | Reservation stations, issue/execute/write result and memory scheduling |
| src/tomasulo/PipelineEngine.java | In-order dispatch, forwarding and pipelined FP units |
| src/tomasulo/Examples.java | Built-in example programs and expected values |
| src/tomasulo/gui/ | Swing window and panels |
| test/tomasulo/ | Engine checks and stored TypeScript trace comparison runner |

## Architecture and memory

Tomasulo issues in program order and schedules ready instructions for execution. Source operands retain their values or producer tags; destination tags prevent older writers from overwriting younger register results. One common data bus publishes the oldest ready result; other completed results wait. Integer operations and branches use integer reservation stations.

Effective memory addresses are calculated in issue order. Conflicting loads/stores wait according to the conservative Lecture 13 rules. Up to two memory operations can access different cache blocks simultaneously. The regular pipeline uses in-order dispatch and a single data-memory port, with forwarding and pipelined FP addition, subtraction, multiplication and division.

Default memory bytes 0-79 hold the doubles `[4, 2, 3, 6, 5, 10, 7, 8, 9, 9]`, eight bytes per value. The default remaining memory is zero-filled. The cache starts invalid/empty. Its write policy is write-through with write-allocate; replacement uses LRU. A miss includes the hit latency plus miss penalty, with a penalty per missing block for a multi-block access. The implementation uses little-endian encoding.

The predictor starts at binary 11. Instructions after an unresolved branch do not execute. Mispredicted issued instructions are flushed and correct register status is restored. The supplied two-bit state diagram is used.

## Run and verification

Double-click run.bat on Windows with JDK 17+ installed. See the root README for build and test instructions. Simulator sources are unchanged from commit c9f3589; test output is recorded in test-results.txt.

The built-in official sample uses F4=2 and F6=1 and transforms the first four course doubles into `[9, 5, 7, 13]`. The previously audited example completed in 63 Tomasulo cycles and 90 regular-pipeline cycles. Those observations are scenario results, not a guarantee for arbitrary configuration values.

The retained Java tests include ordinary example results, initialization, predictor transitions, 64-bit values and 1,579 stored trace comparisons. These reference hashes do not constitute an independent proof of every architecture requirement.

## Remaining work and limitations

- GROUP_INFO.txt still contains the original team placeholders.
- Cache block size zero has a previously confirmed validation bug; simulator source was not changed in this packaging task.
- Direct numeric configuration inputs retain the original safe-number restrictions, while runtime integer registers use exact 64-bit values.
- This copy does not include Node/React sources or tooling to regenerate the stored reference scenarios.
- Use a local JDK 17+ for your operating system. No Java runtime binary is committed to this branch.
