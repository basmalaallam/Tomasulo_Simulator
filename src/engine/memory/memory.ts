import { MEM_WIDTH } from '../isa';
import type { MemInit, MemInitKind } from '../types';
import { SimulationError } from '../types';

/**
 * Byte-addressable, little-endian main memory: a flat Uint8Array where every
 * element is one byte. Multi-byte values are encoded with a DataView.
 */

export function createMemory(size: number, init: MemInit[] = []): Uint8Array {
  const mem = new Uint8Array(size);
  for (const m of init) writeValue(mem, m.address, m.kind, m.value);
  return mem;
}

export function encodeValue(kind: MemInitKind, value: number): Uint8Array {
  const buf = new ArrayBuffer(8);
  const dv = new DataView(buf);
  const v = Number.isFinite(value) ? value : 0;
  switch (kind) {
    case 'byte':
      dv.setUint8(0, Math.trunc(v) & 0xff);
      break;
    case 'word':
      dv.setInt32(0, Math.trunc(v) | 0, true);
      break;
    case 'dword':
      dv.setBigInt64(0, BigInt.asIntN(64, BigInt(Math.trunc(v))), true);
      break;
    case 'single':
      dv.setFloat32(0, value, true);
      break;
    case 'double':
      dv.setFloat64(0, value, true);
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
    case 'single':
      return dv.getFloat32(0, true);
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

export function writeValue(mem: Uint8Array, address: number, kind: MemInitKind, value: number): void {
  const w = MEM_WIDTH[kind];
  checkRange(mem, address, w);
  mem.set(encodeValue(kind, value), address);
}

/** True if byte ranges [a, a+aw) and [b, b+bw) overlap. */
export function rangesOverlap(a: number, aw: number, b: number, bw: number): boolean {
  return a < b + bw && b < a + aw;
}

/** True if [outer, outer+ow) fully contains [inner, inner+iw). */
export function rangeContains(outer: number, ow: number, inner: number, iw: number): boolean {
  return inner >= outer && inner + iw <= outer + ow;
}

/**
 * Store-to-load forwarding: extract the bytes a load needs from the bytes a
 * store will write, then reinterpret them with the load's type.
 */
export function forwardValue(
  storeKind: MemInitKind,
  storeAddr: number,
  storeValue: number,
  loadKind: MemInitKind,
  loadAddr: number,
): number {
  const bytes = encodeValue(storeKind, storeValue);
  const start = loadAddr - storeAddr;
  return decodeValue(loadKind, bytes.subarray(start, start + MEM_WIDTH[loadKind]));
}
