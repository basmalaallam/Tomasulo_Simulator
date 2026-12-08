import { cloneConfig, DEFAULT_CONFIG } from '../engine/config';
import type { MemInit, MemInitKind, SimConfig } from '../engine/types';

export interface ExpectedValues {
  R?: Record<number, number>;
  F?: Record<number, number>;
  memory?: { address: number; kind: MemInitKind; value: number }[];
}

export interface ExampleProgram {
  id: string;
  title: string;
  category: 'Basics' | 'Hazards' | 'CDB' | 'Memory' | 'Branches' | 'Loops' | 'Resources';
  description: string;
  focus: string;
  code: string;
  registers?: { R?: Record<number, number>; F?: Record<number, number> };
  memory?: MemInit[];
  overrides?: {
    latencies?: Partial<SimConfig['latencies']>;
    stations?: Partial<SimConfig['stations']>;
    cache?: Partial<SimConfig['cache']>;
    predictorInitial?: number;
    queueSize?: number;
  };
  expect: ExpectedValues;
}

const dbl = (address: number, value: number): MemInit => ({ address, kind: 'double', value });

export const EXAMPLES: ExampleProgram[] = [
  {
    id: 'official',
    title: 'Official project example',
    category: 'Loops',
    description: 'The loop from the project PDF: Y[i] = X[i] * F4 + F6 for 4 doubles at addresses 0, 8, 16, 24.',
    focus: 'Loop, RAW chains, loads/stores, branch prediction and flush on loop exit.',
    code: `ADDI R1, R0, #0
ADDI R2, R0, #32
LOOP:
L.D F0, 0(R1)
MUL.D F2, F0, F4
ADD.D F2, F2, F6
S.D F2, 0(R1)
ADDI R1, R1, #8
BNE R1, R2, LOOP
`,
    // Memory = the course values from the updated clarifications (4, 2, 3, 6, ... at 0, 8, 16, 24, ...).
    registers: { F: { 4: 2, 6: 1 } },
    expect: {
      R: { 1: 32, 2: 32 },
      F: { 0: 6, 2: 13, 4: 2, 6: 1 },
      memory: [
        { address: 0, kind: 'double', value: 9 },
        { address: 8, kind: 'double', value: 5 },
        { address: 16, kind: 'double', value: 7 },
        { address: 24, kind: 'double', value: 13 },
      ],
    },
  },
  {
    id: 'basic',
    title: 'Basic arithmetic',
    category: 'Basics',
    description: 'Independent integer and floating-point operations of every ALU type.',
    focus: 'All functional units working in parallel with different latencies.',
    code: `; Independent operations: no hazards
ADDI R1, R0, #10
SUBI R2, R1, #3
ADD.D F2, F4, F6
SUB.D F8, F4, F6
MUL.D F10, F4, F6
DIV.D F12, F4, F6
`,
    registers: { F: { 4: 6, 6: 2 } },
    expect: { R: { 1: 10, 2: 7 }, F: { 2: 8, 8: 4, 10: 12, 12: 3 } },
  },
  {
    id: 'raw',
    title: 'RAW dependency chain',
    category: 'Hazards',
    description: 'Each instruction consumes the result of the previous one (read after write).',
    focus: 'Qj/Qk tags, waiting stations, values arriving over the CDB.',
    code: `L.D F0, 0(R1)
MUL.D F2, F0, F4
ADD.D F6, F2, F8
S.D F6, 8(R1)
`,
    registers: { R: { 1: 16 }, F: { 4: 2, 8: 1 } },
    memory: [dbl(16, 3)],
    expect: { F: { 0: 3, 2: 6, 6: 7 }, memory: [{ address: 24, kind: 'double', value: 7 }] },
  },
  {
    id: 'war',
    title: 'WAR dependency',
    category: 'Hazards',
    description: 'SUB.D writes F8 while the older ADD.D still has to read F8.',
    focus: 'Operands are copied into the station at issue, so the younger write cannot corrupt the older read.',
    code: `DIV.D F2, F0, F4    ; slow producer of F2
ADD.D F6, F2, F8    ; reads F8 (old value 1)
SUB.D F8, F10, F12  ; writes F8 early -> WAR
MUL.D F14, F8, F4   ; reads the new F8
`,
    registers: { F: { 0: 20, 4: 4, 8: 1, 10: 9, 12: 2 } },
    expect: { F: { 2: 5, 6: 6, 8: 7, 14: 28 } },
  },
  {
    id: 'waw',
    title: 'WAW dependency',
    category: 'Hazards',
    description: 'A slow DIV.D and a fast ADD.D both write F2; the ADD.D finishes first.',
    focus: 'Register renaming: only the latest writer (Qi) updates F2.',
    code: `DIV.D F2, F0, F4    ; slow write to F2
ADD.D F2, F6, F8    ; fast write to F2 (final value)
ADD.D F10, F2, F6   ; must read the ADD.D result
`,
    registers: { F: { 0: 40, 4: 4, 6: 3, 8: 4 } },
    expect: { F: { 2: 7, 10: 10 } },
  },
  {
    id: 'cdb',
    title: 'CDB contention',
    category: 'CDB',
    description: 'Instructions with different latencies finish in the same cycle and compete for the single CDB.',
    focus: 'Arbitration: the oldest instruction publishes first, the others retry next cycle.',
    code: `ADDI R1, R0, #1
ADD.D F2, F0, F4
ADDI R2, R0, #2     ; finishes with ADD.D -> conflict
SUB.D F6, F0, F4
ADDI R3, R0, #3     ; finishes with SUB.D -> conflict
ADD.D F8, F2, F6    ; consumer of both
`,
    registers: { F: { 0: 5, 4: 3 } },
    expect: { R: { 1: 1, 2: 2, 3: 3 }, F: { 2: 8, 6: 2, 8: 10 } },
  },
  {
    id: 'cache',
    title: 'Cache hits, misses & eviction',
    category: 'Memory',
    description: '2-line cache with 16-byte blocks. Loads touch blocks 0, 0, 1, 2 and 0 again.',
    focus: 'Compulsory misses, a hit after the block is loaded, LRU eviction and a later re-miss.',
    code: `L.D F0, 0(R0)     ; block 0: miss
L.D F2, 8(R0)     ; block 0: hit
L.D F4, 16(R0)    ; block 1: miss
L.D F6, 32(R0)    ; block 2: miss, evicts LRU block 0
L.D F8, 0(R0)     ; block 0 again: miss
`,
    overrides: { cache: { size: 32, blockSize: 16, hitLatency: 1, missPenalty: 6 } },
    memory: [dbl(0, 1), dbl(8, 2), dbl(16, 3), dbl(32, 4)],
    expect: { F: { 0: 1, 2: 2, 4: 3, 6: 4, 8: 1 } },
  },
  {
    id: 'clash',
    title: 'Load/store address clash',
    category: 'Memory',
    description: 'Loads follow stores to the same address while the store data is still being computed.',
    focus: 'Lecture 13: a load whose address matches a store in the store buffer is not issued until that store finishes, so it reads 5, not the stale 99.',
    code: `ADDI R1, R0, #64
DIV.D F2, F0, F4     ; slow producer of store data
S.D F2, 0(R1)        ; store to 64
L.D F6, 0(R1)        ; same address: must see 5, not 99
ADD.D F8, F6, F4
S.D F8, 8(R1)        ; store to 72
L.D F10, 8(R1)       ; same address again
`,
    registers: { F: { 0: 10, 4: 2 } },
    memory: [dbl(64, 99), dbl(72, 99)],
    expect: {
      F: { 2: 5, 6: 5, 8: 7, 10: 7 },
      memory: [
        { address: 64, kind: 'double', value: 5 },
        { address: 72, kind: 'double', value: 7 },
      ],
    },
  },
  {
    id: 'overlap',
    title: 'Overlapping byte ranges',
    category: 'Memory',
    description: 'Stores and loads of different widths overlap without starting at the same address.',
    focus: 'Clashes are detected on overlapping bytes, not only equal addresses: each access waits until the overlapping older one is done.',
    code: `ADDI R1, R0, #96
ADDI R2, R0, #1000
ADDI R3, R0, #7
SD R2, 0(R1)      ; bytes 96..103
LW R4, 0(R1)      ; bytes 96..99: overlaps the SD -> waits (RAW)
SW R3, 4(R1)      ; bytes 100..103: overlaps the SD -> waits (WAW)
LD R5, 0(R1)      ; bytes 96..103: overlaps the SW -> waits
LW R6, 4(R1)      ; bytes 100..103 = 7
`,
    expect: {
      R: { 4: 1000, 5: 1000 + 7 * 4294967296, 6: 7 },
      memory: [{ address: 96, kind: 'dword', value: 1000 + 7 * 4294967296 }],
    },
  },
  {
    id: 'taken',
    title: 'Branch taken (predicted taken)',
    category: 'Branches',
    description: 'BNE is taken. The prediction bits start at 11 (Strongly Taken), so the prediction is correct.',
    focus: 'Correct prediction: the predicted path is kept and nothing is flushed. Bits 11 stay 11.',
    code: `ADDI R1, R0, #1
ADDI R2, R0, #2
BNE R1, R2, SKIP    ; taken
ADDI R3, R0, #99    ; skipped
SKIP:
ADDI R4, R0, #4
`,
    expect: { R: { 1: 1, 2: 2, 3: 0, 4: 4 } },
  },
  {
    id: 'not-taken',
    title: 'Branch not taken (mispredicted)',
    category: 'Branches',
    description: 'BNE compares equal registers and falls through, but the bits start at 11 so it is predicted taken.',
    focus: 'Misprediction: the instruction fetched at the target is flushed, the correct path is fetched. Bits 11 -> 10.',
    code: `ADDI R1, R0, #5
ADDI R2, R0, #5
BNE R1, R2, SKIP    ; not taken
ADDI R3, R0, #3
SKIP:
ADDI R4, R0, #4
`,
    expect: { R: { 3: 3, 4: 4 } },
  },
  {
    id: 'mispredict',
    title: 'Loop exit misprediction & flush',
    category: 'Branches',
    description: 'A 2-iteration loop with a store. At the exit the branch is predicted taken, so a wrong 3rd iteration (including a store to address 16) is issued.',
    focus: 'Wrong-path instructions are issued but never execute, then flushed: memory[16] keeps 100 and the register status is restored.',
    code: `ADDI R1, R0, #0
ADDI R2, R0, #16
LOOP:
L.D F0, 0(R1)
ADD.D F0, F0, F2
S.D F0, 0(R1)
ADDI R1, R1, #8
BNE R1, R2, LOOP    ; exit predicted taken -> wrong path
SUBI R3, R0, #1
`,
    registers: { F: { 2: 10 } },
    memory: [dbl(0, 1), dbl(8, 2), dbl(16, 100)],
    expect: {
      R: { 1: 16, 3: -1 },
      F: { 0: 12 },
      memory: [
        { address: 0, kind: 'double', value: 11 },
        { address: 8, kind: 'double', value: 12 },
        { address: 16, kind: 'double', value: 100 },
      ],
    },
  },
  {
    id: 'loop',
    title: 'Array sum loop',
    category: 'Loops',
    description: 'Sums five doubles with a loop and stores the total at address 64.',
    focus: 'Repeated dynamic instances of the same static instructions; predictor learning.',
    code: `ADDI R1, R0, #0      ; byte index
ADDI R2, R0, #40     ; end (5 doubles)
LOOP:
L.D F2, 0(R1)
ADD.D F0, F0, F2
ADDI R1, R1, #8
BNE R1, R2, LOOP
S.D F0, 64(R0)
`,
    memory: [dbl(0, 1), dbl(8, 2), dbl(16, 3), dbl(24, 4), dbl(32, 5)],
    expect: { R: { 1: 40 }, F: { 0: 15 }, memory: [{ address: 64, kind: 'double', value: 15 }] },
  },
  {
    id: 'countdown',
    title: 'Countdown loop (SUBI + BNEZ)',
    category: 'Loops',
    description: 'A counter decremented with SUBI controls the loop.',
    focus: 'SUBI + BNEZ; loop-carried dependency on F2.',
    code: `ADDI R1, R0, #4
LOOP: ADD.D F2, F2, F4
SUBI R1, R1, #1
BNEZ R1, LOOP
`,
    registers: { F: { 4: 2.5 } },
    expect: { R: { 1: 0 }, F: { 2: 10 } },
  },
  {
    id: 'rs-full',
    title: 'Reservation stations full',
    category: 'Resources',
    description: 'Three multiplies with only two FP Mul/Div stations: the third must stall at issue.',
    focus: 'Structural hazard: in-order issue blocks everything behind the stalled instruction.',
    code: `MUL.D F2, F0, F4
MUL.D F6, F0, F4
MUL.D F8, F0, F4    ; no free Mul station -> stalls
ADD.D F10, F0, F4   ; stuck behind it (in-order issue)
`,
    overrides: { stations: { fpMul: 2 } },
    registers: { F: { 0: 3, 4: 4 } },
    expect: { F: { 2: 12, 6: 12, 8: 12, 10: 7 } },
  },
  {
    id: 'mixed',
    title: 'Mixed integer & floating point',
    category: 'Basics',
    description: 'Double-precision FP, 32/64-bit integer loads/stores and integer arithmetic together.',
    focus: 'Separate R and F register files and every load/store width.',
    code: `ADDI R1, R0, #0
L.D F1, 0(R1)
L.D F2, 8(R1)
MUL.D F3, F1, F2
ADD.D F4, F3, F1
S.D F4, 16(R1)
LW R3, 24(R1)
ADDI R4, R3, #100
SW R4, 28(R1)
LD R5, 32(R1)
SUBI R6, R5, #1
SD R6, 40(R1)
`,
    memory: [
      dbl(0, 1.5),
      dbl(8, 4),
      { address: 24, kind: 'word', value: -20 },
      { address: 32, kind: 'dword', value: 123456789012 },
    ],
    expect: {
      R: { 3: -20, 4: 80, 5: 123456789012, 6: 123456789011 },
      F: { 1: 1.5, 2: 4, 3: 6, 4: 7.5 },
      memory: [
        { address: 16, kind: 'double', value: 7.5 },
        { address: 28, kind: 'word', value: 80 },
        { address: 40, kind: 'dword', value: 123456789011 },
      ],
    },
  },
  {
    id: 'fp-pipelined',
    title: 'Independent FP divides (pipelined)',
    category: 'Resources',
    description: 'Two independent DIV.D (40 cycles each). In the regular pipeline the divider is pipelined, so the second enters one cycle after the first.',
    focus: 'Pipelined FP units: both divisions are in flight at the same time (D1..D40 overlap).',
    code: `DIV.D F0, F2, F4
DIV.D F6, F2, F4
ADD.D F8, F2, F4
ADD.D F10, F2, F4
`,
    registers: { F: { 2: 20, 4: 2 } },
    expect: { F: { 0: 10, 6: 10, 8: 22, 10: 22 } },
  },
  {
    id: 'mem-ports',
    title: 'Two memory ports',
    category: 'Memory',
    description: 'Three loads to three different cache blocks (16-byte blocks). Only two memory operations can run at the same time.',
    focus: 'The third load waits for a free memory port, then all three complete.',
    code: `L.D F0, 0(R0)    ; block 0
L.D F2, 16(R0)   ; block 1
L.D F4, 32(R0)   ; block 2 -> waits for a port
`,
    memory: [dbl(0, 1), dbl(16, 2), dbl(32, 3)],
    expect: { F: { 0: 1, 2: 2, 4: 3 } },
  },
  {
    id: 'same-block',
    title: 'Same cache block',
    category: 'Memory',
    description: 'Two loads in the same 16-byte block (addresses 0 and 8). Two simultaneous accesses must use different blocks.',
    focus: 'The second load waits until the first finishes, then hits on the block the first one brought in.',
    code: `L.D F0, 0(R0)    ; block 0: miss
L.D F2, 8(R0)    ; block 0 too: waits, then hit
`,
    memory: [dbl(0, 1.25), dbl(8, 2.5)],
    expect: { F: { 0: 1.25, 2: 2.5 } },
  },
  {
    id: 'lecture13',
    title: 'Lecture 13 loop (SUBI / BNEZ)',
    category: 'Loops',
    description: 'The loop from Lecture 13: multiply 10 doubles (addresses 80 down to 8) by F2 = 1.33.',
    focus: 'BNEZ loop control with SUBI, memory ordering of the load and store of each iteration.',
    code: `LOOP:
L.D F0, 0(R1)
MUL.D F4, F0, F2
S.D F4, 0(R1)
SUBI R1, R1, #8
BNEZ R1, LOOP
`,
    registers: { R: { 1: 80 }, F: { 2: 1.33 } },
    expect: { R: { 1: 0 } },
  },
];

/** Builds the full simulation configuration for an example on top of a base config. */
export function configForExample(ex: ExampleProgram, base: SimConfig = DEFAULT_CONFIG): SimConfig {
  const c = cloneConfig(base);
  c.initialRegisters = { R: { ...(ex.registers?.R ?? {}) }, F: { ...(ex.registers?.F ?? {}) } };
  c.initialMemory = (ex.memory ?? []).map((m) => ({ ...m }));
  const o = ex.overrides;
  if (o) {
    if (o.latencies) Object.assign(c.latencies, o.latencies);
    if (o.stations) Object.assign(c.stations, o.stations);
    if (o.cache) Object.assign(c.cache, o.cache);
    if (o.predictorInitial !== undefined) c.predictorInitial = o.predictorInitial;
    if (o.queueSize !== undefined) c.queueSize = o.queueSize;
  }
  return c;
}
