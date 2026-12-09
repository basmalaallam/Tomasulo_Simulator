/**
 * Writes everything a simulation does as plain text: the state after every
 * cycle (stations, queue, CDB, memory ports or pipeline stages, registers,
 * cache, predictor) and the final results (every instruction's timing and
 * phases, the event log, memory, statistics).
 *
 * java/test/tomasulo/Trace.java writes exactly the same text for the Java
 * version, so two equal traces mean the two versions behave the same.
 */
import type { Simulator, Snapshot, Val } from '../../src/engine/types';

const dv = new DataView(new ArrayBuffer(8));
/** Exact bits of a double ("nan" for any NaN). */
export function bitsOf(x: number): string {
  if (Number.isNaN(x)) return 'nan';
  dv.setFloat64(0, x);
  return dv.getBigUint64(0).toString(16);
}
/** A value with its type: i:<integer> or f:<bits of the double>. */
export function vf(v: Val | null | undefined): string {
  if (v === null || v === undefined) return '-';
  return typeof v === 'bigint' ? `i:${v}` : `f:${bitsOf(v)}`;
}
const n = (x: number | null | undefined) => (x === null || x === undefined ? '-' : String(x));
const b = (x: boolean | null | undefined) => (x === null || x === undefined ? '-' : x ? '1' : '0');
const s = (x: string | null | undefined) => (x === null || x === undefined ? '-' : x);
const isZero = (v: Val) => (typeof v === 'bigint' ? v === 0n : bitsOf(v) === '0');

function cycleLines(snap: Snapshot, out: string[]) {
  out.push(`C ${snap.cycle}|pc=${snap.fetchPC}|done=${b(snap.done)}|err=${s(snap.error)}`);
  const p = snap.predictor;
  out.push(`PRED ${p.counter}|${p.predictions}|${p.mispredictions}|${b(p.lastOutcome)}`);
  const regs: string[] = [];
  for (const kind of ['R', 'F'] as const) {
    snap.regs[kind].forEach((r, i) => {
      if (!isZero(r.value) || r.qi) regs.push(`${kind}${i}=${vf(r.value)}/${r.qi ?? ''}`);
    });
  }
  out.push(`REG ${regs.join(' ')}`);
  const c = snap.cache;
  out.push(`CACHE ${c.accesses}|${c.hits}|${c.misses}|${c.evictions}|` + c.lines.map((l) => `${l.valid ? l.block : '-'},${l.lastUsed},${l.loadedCycle},${l.readyCycle},${l.hits},${s(l.lastAccess)},${l.lastAccessCycle}`).join(' '));
  if (snap.mode === 'tomasulo') {
    for (const g of ['fpAdd', 'fpMul', 'int', 'load', 'store'] as const) {
      for (const e of snap.stations[g]) {
        out.push(`S ${e.tag}|${b(e.busy)}|${n(e.instId)}|${s(e.op)}|${vf(e.vj)}|${vf(e.vk)}|${s(e.qj)}|${s(e.qk)}|${n(e.a)}|${e.rj}|${e.rk}|${e.freedCycle}|${e.status}|${n(e.remaining)}|${s(e.note)}`);
      }
    }
    for (const q of snap.queue) out.push(`Q ${q.fetchId}|${q.pc}|${q.fetchedCycle}|${b(q.predictedTaken)}|${q.stalls.map((x) => `${x.cycle}:${x.reason}`).join('~')}`);
    if (snap.cdb) {
      const pub = snap.cdb.published[0];
      out.push(`CDB ${pub.tag}|${pub.instId}|${vf(pub.value)}|${snap.cdb.waiting.map((w) => w.instId).join(',')}`);
    }
    for (const m of snap.memPorts) out.push(`PORT ${m.instId}|${m.address}|${m.blocks.join(',')}|${m.start}|${m.end}|${b(m.hit)}`);
  } else {
    for (const st of ['IF', 'ID', 'EX', 'MEM', 'WB'] as const) {
      for (const x of snap.stages[st]) out.push(`ST ${st}|${x.instId}|${s(x.unit)}|${x.remaining}|${b(x.stalled)}|${s(x.note)}`);
    }
  }
}

/** Runs the simulator to the end and returns the full trace. */
export function traceRun(sim: Simulator): string {
  const out: string[] = [];
  cycleLines(sim.snapshot(), out);
  while (!sim.done) {
    sim.step();
    cycleLines(sim.snapshot(), out);
  }
  out.push(`HALT ${s(sim.haltReason)}|${s(sim.error)}`);
  for (const i of sim.insts) {
    out.push(
      `I ${i.id}|${i.pc}|${i.text}|${i.opcode}|${i.cls}|${s(i.tag)}|${n(i.fetchCycle)}|${n(i.issueCycle)}|${n(i.execStart)}|${n(i.execEnd)}|${n(i.memStart)}|${n(i.memEnd)}|${n(i.completedCycle)}|${n(i.writeCycle)}|${n(i.finishedCycle)}|${n(i.flushedCycle)}|${n(i.flushedBy)}|${i.state}|${vf(i.result)}|${n(i.address)}|${b(i.cacheHit)}|${b(i.predictedTaken)}|${b(i.actualTaken)}|${b(i.mispredicted)}|${s(i.dest)}|${i.stallCycles}|${s(i.waitReason)}`,
    );
    out.push(`PH ${i.phases.map((p) => `${p.cycle}:${p.kind}:${p.detail ?? ''}`).join(';')}`);
    out.push(`SRC ${i.sources.map((x) => `${x.reg},${s(x.tag)},${n(x.producerId)},${x.role}`).join(';')}`);
  }
  for (const e of sim.events) out.push(`E ${e.cycle}|${e.type}|${n(e.instId)}|${e.message}`);
  const mem = sim.snapshot().memory;
  const bytes: string[] = [];
  mem.forEach((v, a) => {
    if (v !== 0) bytes.push(`${a}:${v.toString(16).padStart(2, '0')}`);
  });
  for (let k = 0; k < bytes.length; k += 32) out.push(`MEM ${bytes.slice(k, k + 32).join(' ')}`);
  const st = sim.stats();
  out.push(
    `STATS ${st.mode}|${st.cycles}|${st.completed}|${st.issued}|${st.flushed}|${bitsOf(st.cpi)}|${bitsOf(st.ipc)}|${st.stallCycles}|` +
      `${Object.entries(st.stallBreakdown).map(([k, v]) => `${k}=${v}`).join(',')}|${st.cacheAccesses}|${st.cacheHits}|${st.cacheMisses}|${bitsOf(st.cacheHitRate)}|` +
      `${st.branches}|${st.mispredictions}|${bitsOf(st.predictionAccuracy)}|${st.forwards}|${st.cdbConflicts}|${st.utilization.map((u) => `${u.name}=${bitsOf(u.value)}`).join(',')}`,
  );
  return out.join('\n') + '\n';
}
