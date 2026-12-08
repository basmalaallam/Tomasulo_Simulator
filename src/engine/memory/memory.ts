import { MEM_WIDTH } from '../isa';
import type { MemInit, MemInitKind, RandomMemoryMode, Val } from '../types';
import { SimulationError } from '../types';

/**
 * Main memory: an array of bytes (byte addressable). Multi-byte values are
 * stored little-endian (lowest byte at the lowest address):
 *   LW/SW  4 bytes, signed integer
 *   LD/SD  8 bytes, signed integer
 *   L.D/S.D 8 bytes, IEEE-754 double
 */

/** Small seeded random generator (mulberry32) so the same seed gives the same memory. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Updated project clarifications: the first 80 bytes hold these 10 doubles (8 bytes each). */
export const COURSE_MEMORY = [4, 2, 3, 6, 5, 10, 7, 8, 9, 9];

/** Bytes needed to hold all the course doubles (10 x 8 = 80). */
export const COURSE_MEMORY_BYTES = COURSE_MEMORY.length * 8;

/**
 * Creates the memory:
 *  - 'course': bytes 0..79 = the 10 doubles of COURSE_MEMORY, the rest 0
 *  - 'double' / 'word': every slot gets a random value 1..10 (seeded)
 *  - 'zero': all 0
 * Then the explicit values from the configuration overwrite their bytes.
 */
export function createMemory(size: number, init: MemInit[] = [], mode: RandomMemoryMode = 'zero', seed = 1): Uint8Array {
  const mem = new Uint8Array(size);
  if (mode === 'course') {
    // Never build a partial course image: a smaller memory is a configuration error.
    if (size < COURSE_MEMORY_BYTES) {
      throw new SimulationError(`Course memory needs at least ${COURSE_MEMORY_BYTES} bytes (10 doubles); memory size is ${size}`);
    }
    COURSE_MEMORY.forEach((v, i) => writeValue(mem, i * 8, 'double', v));
  } else if (mode !== 'zero') {
    const rand = seededRandom(seed);
    const step = mode === 'double' ? 8 : 4;
    for (let addr = 0; addr + step <= size; addr += step) {
      writeValue(mem, addr, mode, 1 + Math.floor(rand() * 10));
    }
  }
  for (const m of init) writeValue(mem, m.address, m.kind, m.value);
  return mem;
}

export function encodeValue(kind: MemInitKind, value: Val): Uint8Array {
  const buf = new ArrayBuffer(8);
  const dv = new DataView(buf);
  // Integers are written exactly from their 64-bit value (SW keeps the low 32 bits).
  const big = typeof value === 'bigint' ? value : BigInt(Math.trunc(Number.isFinite(value) ? value : 0));
  const v = Number(big);
  switch (kind) {
    case 'byte':
      dv.setUint8(0, Math.trunc(v) & 0xff);
      break;
    case 'word':
      dv.setInt32(0, Number(BigInt.asIntN(32, big)), true);
      break;
    case 'dword':
      dv.setBigInt64(0, BigInt.asIntN(64, big), true);
      break;
    case 'double':
      dv.setFloat64(0, Number(value), true);
      break;
  }
  return new Uint8Array(buf, 0, MEM_WIDTH[kind]);
}

export function decodeValue(kind: MemInitKind, bytes: Uint8Array): number {
  const copy = new Uint8Array(8);
  copy.set(bytes.subarray(0, MEM_WIDTH[kind]));
  const dv = new DataView(copy.buffer);
  switch (kind) {
    case 'byte':
      return dv.getInt8(0);
    case 'word':
      return dv.getInt32(0, true);
    case 'dword':
      return Number(dv.getBigInt64(0, true));
    case 'double':
      return dv.getFloat64(0, true);
  }
}

export function checkRange(mem: Uint8Array, address: number, width: number): void {
  if (!Number.isInteger(address) || address < 0 || address + width > mem.length) {
    throw new SimulationError(
      `Memory access out of range: address ${address} (width ${width} bytes) is outside 0..${mem.length - 1}`,
    );
  }
}

export function readValue(mem: Uint8Array, address: number, kind: MemInitKind): number {
  const w = MEM_WIDTH[kind];
  checkRange(mem, address, w);
  return decodeValue(kind, mem.subarray(address, address + w));
}

/**
 * Load used by the engines. Integer loads give exact BigInt values (LW
 * sign-extends 32 bits to 64, LD reads all 64 bits); L.D gives a number.
 */
export function loadValue(mem: Uint8Array, address: number, kind: MemInitKind): Val {
  const w = MEM_WIDTH[kind];
  checkRange(mem, address, w);
  const dv = new DataView(mem.buffer, mem.byteOffset + address, w);
  if (kind === 'word') return BigInt(dv.getInt32(0, true));
  if (kind === 'dword') return dv.getBigInt64(0, true);
  return readValue(mem, address, kind);
}

export function writeValue(mem: Uint8Array, address: number, kind: MemInitKind, value: Val): void {
  const w = MEM_WIDTH[kind];
  checkRange(mem, address, w);
  mem.set(encodeValue(kind, value), address);
}

/** True if byte ranges [a, a+aw) and [b, b+bw) share at least one byte (an address clash). */
export function rangesOverlap(a: number, aw: number, b: number, bw: number): boolean {
  return a < b + bw && b < a + aw;
}
