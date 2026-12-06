import { useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import type { DynInst, PhaseKind, SimMode } from '../../engine/types';
import { useSim } from '../../store/simStore';
import { PHASE_META, PIPELINE_LEGEND, TOMASULO_LEGEND, at, cellLabel, instStatusAt, phaseAt } from '../../utils/view';
import { Badge, Tooltip, type TipState } from '../common/ui';
import { fmtNum, hex } from '../../engine/common';

interface Segment {
  kind: PhaseKind;
  from: number;
  to: number;
  detail?: string;
}

export function segments(inst: DynInst, upTo: number): Segment[] {
  const out: Segment[] = [];
  for (const p of inst.phases) {
    if (p.cycle > upTo) break;
    const last = out[out.length - 1];
    if (last && last.kind === p.kind && last.to === p.cycle - 1 && (last.detail === p.detail || p.kind === 'exec' || p.kind === 'EX' || p.kind === 'mem' || p.kind === 'MEM' || p.kind === 'stall')) {
      last.to = p.cycle;
      if (p.kind !== 'exec' && p.kind !== 'EX') last.detail = p.detail;
    } else out.push({ kind: p.kind, from: p.cycle, to: p.cycle, detail: p.detail });
  }
  return out;
}

const LABEL_W = 270;

export function Legend({ mode }: { mode: SimMode }) {
  return (
    <div className="legend">
      {(mode === 'tomasulo' ? TOMASULO_LEGEND : PIPELINE_LEGEND).map((k) => (
        <span key={k} title={PHASE_META[k].desc}>
          <i className={`ph-${k}`} />
          {PHASE_META[k].label}
        </span>
      ))}
    </div>
  );
}

export function Timeline({ insts, mode, cycle, lastCycle, selectedId, related }: {
  insts: DynInst[];
  mode: SimMode;
  cycle: number;
  lastCycle: number;
  selectedId: number | null;
  related: Set<number>;
}) {
  const select = useSim((s) => s.select);
  const [cellW, setCellW] = useState(24);
  const [tip, setTip] = useState<TipState | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const cols = Math.max(lastCycle, cycle, 12);
  const rows = useMemo(() => insts.map((i) => ({ inst: i, segs: segments(i, cycle) })), [insts, cycle]);

  // keep the current cycle in view
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const x = LABEL_W + (cycle - 1) * cellW;
    const viewL = el.scrollLeft + LABEL_W;
    const viewR = el.scrollLeft + el.clientWidth - cellW * 2;
    if (x < viewL || x > viewR) el.scrollLeft = Math.max(0, x - LABEL_W - el.clientWidth * 0.5);
  }, [cycle, cellW]);

  const showEvery = cellW >= 22 ? 1 : cellW >= 14 ? 2 : 5;

  return (
    <div>
      <div className="row wrap" style={{ padding: '8px 14px', gap: 12, borderBottom: '1px solid var(--border)' }}>
        <Legend mode={mode} />
        <div className="row" style={{ marginLeft: 'auto' }}>
          <button className="icon-btn sm" onClick={() => setCellW(Math.max(10, cellW - 4))} aria-label="Zoom out timeline">
            <ZoomOut size={14} />
          </button>
          <button className="icon-btn sm" onClick={() => setCellW(Math.min(44, cellW + 4))} aria-label="Zoom in timeline">
            <ZoomIn size={14} />
          </button>
        </div>
      </div>
      <div ref={scroller} style={{ overflow: 'auto', maxHeight: 460, position: 'relative' }} onMouseLeave={() => setTip(null)}>
        <div style={{ width: LABEL_W + cols * cellW, position: 'relative' }}>
          {/* header */}
          <div style={{ display: 'flex', position: 'sticky', top: 0, zIndex: 6, background: 'var(--surface)', borderBottom: '1px solid var(--border)' }}>
            <div style={{ width: LABEL_W, flexShrink: 0, position: 'sticky', left: 0, background: 'var(--surface)', zIndex: 7, padding: '6px 12px', fontSize: 11, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '.05em', fontWeight: 560 }}>
              Dynamic instruction
            </div>
            {Array.from({ length: cols }, (_, k) => {
              const cyc = k + 1;
              const cur = cyc === cycle;
              return (
                <div key={cyc} className="mono" style={{ width: cellW, flexShrink: 0, textAlign: 'center', fontSize: 10.5, padding: '7px 0', color: cur ? 'var(--accent)' : cyc > cycle ? 'var(--text-3)' : 'var(--text-2)', fontWeight: cur ? 700 : 400, opacity: cyc > cycle ? 0.5 : 1 }}>
                  {cyc % showEvery === 0 || cur || cyc === 1 ? cyc : ''}
                </div>
              );
            })}
          </div>

          {/* current cycle marker */}
          {cycle > 0 && (
            <div style={{ position: 'absolute', top: 0, bottom: 0, left: LABEL_W + (cycle - 1) * cellW, width: cellW, background: 'var(--accent-soft)', borderLeft: '1px solid var(--accent-ring)', borderRight: '1px solid var(--accent-ring)', pointerEvents: 'none', zIndex: 1 }} />
          )}

          {rows.length === 0 && <div className="empty" style={{ position: 'sticky', left: 0, width: 'min(100%, 600px)' }}><b>No instruction has {mode === 'tomasulo' ? 'issued' : 'been fetched'} yet.</b>Press <span className="kbd">→</span> to advance one cycle.</div>}

          {rows.map(({ inst, segs }) => {
            const sel = inst.id === selectedId;
            const rel = related.has(inst.id);
            const flushed = inst.flushedCycle !== null && inst.flushedCycle <= cycle;
            const st = instStatusAt(inst, cycle);
            return (
              <div
                key={inst.id}
                onClick={() => select(sel ? null : inst.id)}
                style={{ display: 'flex', height: 28, borderBottom: '1px solid var(--border)', cursor: 'pointer', position: 'relative', background: sel ? 'var(--accent-soft)' : rel ? 'var(--amber-soft)' : undefined }}
              >
                <div
                  style={{ width: LABEL_W, flexShrink: 0, position: 'sticky', left: 0, zIndex: 4, background: sel ? 'color-mix(in srgb, var(--accent) 12%, var(--surface))' : rel ? 'color-mix(in srgb, var(--amber) 10%, var(--surface))' : 'var(--surface)', display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px', borderRight: '1px solid var(--border)', boxShadow: sel ? 'inset 2px 0 0 var(--accent)' : undefined }}
                >
                  <span className="mono faint" style={{ width: 30, fontSize: 11 }}>#{inst.id}</span>
                  <span className="mono faint" style={{ width: 26, fontSize: 11 }} title="Static instruction index (PC)">{inst.pc}</span>
                  <span className="mono" style={{ fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: flushed ? 'line-through' : undefined, color: flushed ? 'var(--text-3)' : undefined }}>
                    {inst.text}
                  </span>
                  {inst.cls === 'branch' && inst.mispredicted && at(inst.finishedCycle ?? inst.execEnd, cycle) !== null && <Badge tone="red">miss</Badge>}
                  {flushed && <Badge tone="red">flushed</Badge>}
                  {!flushed && st.tone === 'green' && inst.cls !== 'branch' && <span style={{ width: 6, height: 6, borderRadius: 3, background: 'var(--green)' }} title="Done" />}
                </div>
                <div style={{ position: 'relative', flex: 1 }}>
                  {segs.map((sg, k) => (
                    <div
                      key={k}
                      className={`ph-${sg.kind}`}
                      onMouseMove={(e) =>
                        setTip({
                          x: e.clientX,
                          y: e.clientY,
                          content: (
                            <>
                              <div className="tt-title mono">#{inst.id} {inst.text}</div>
                              <div>
                                <b>{PHASE_META[sg.kind].label}</b> · cycle{sg.from !== sg.to ? `s ${sg.from}–${sg.to}` : ` ${sg.from}`}
                              </div>
                              {sg.detail && <div className="tt-row">{sg.detail}</div>}
                              <div className="tt-row" style={{ marginTop: 4, fontSize: 11.5 }}>{PHASE_META[sg.kind].desc}</div>
                              {inst.address !== null && (sg.kind === 'mem' || sg.kind === 'MEM') && <div className="tt-row mono">address {hex(inst.address)}</div>}
                              {sg.kind === 'write' && <div className="tt-row mono">value {fmtNum(inst.result)}</div>}
                            </>
                          ),
                        })
                      }
                      onMouseLeave={() => setTip(null)}
                      style={{
                        position: 'absolute',
                        top: 6,
                        bottom: 6,
                        left: (sg.from - 1) * cellW + 1,
                        width: (sg.to - sg.from + 1) * cellW - 2,
                        borderRadius: 4,
                        zIndex: 2,
                      }}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <Tooltip tip={tip} />
    </div>
  );
}

/**
 * Timing sequence table in the format of the Tutorial 2 answers: one row per
 * instruction, one column per clock cycle, the stage name in each cell
 * (IF, ID, EX / A1.. / M1.. / D1.., MEM, WB, s = stall, X = flushed).
 */
export function TimingTable({ insts, mode, cycle, lastCycle, selectedId }: { insts: DynInst[]; mode: SimMode; cycle: number; lastCycle: number; selectedId: number | null }) {
  const select = useSim((s) => s.select);
  const cols = Math.max(lastCycle, cycle, 1);
  if (!insts.length) return <div className="empty"><b>No instruction yet.</b>Press <span className="kbd">→</span> to advance one cycle.</div>;
  return (
    <div className="table-wrap" style={{ maxHeight: 480 }}>
      <table className="t timing">
        <thead>
          <tr>
            <th style={{ position: 'sticky', left: 0, zIndex: 3, background: 'var(--surface)' }}>Instruction</th>
            {Array.from({ length: cols }, (_, k) => (
              <th key={k} className="num" style={{ color: k + 1 === cycle ? 'var(--accent)' : undefined }}>{k + 1}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {insts.map((i) => {
            const flushed = i.flushedCycle !== null && i.flushedCycle <= cycle;
            return (
              <tr key={i.id} className={`clickable ${i.id === selectedId ? 'sel' : ''} ${flushed ? 'flushed' : ''}`} onClick={() => select(i.id === selectedId ? null : i.id)}>
                <td className="mono" style={{ position: 'sticky', left: 0, zIndex: 2, background: 'var(--surface)', whiteSpace: 'nowrap' }}>
                  {i.text}
                  {flushed && <span className="faint"> (wrong path)</span>}
                </td>
                {Array.from({ length: cols }, (_, k) => {
                  const c = k + 1;
                  const p = c <= cycle ? phaseAt(i, c) : undefined;
                  const label = cellLabel(p);
                  return (
                    <td key={c} className={`mono cell ${p ? `tc-${p.kind}` : ''} ${c === cycle ? 'cur' : ''}`} title={p ? `${PHASE_META[p.kind].label}${p.detail ? ': ' + p.detail : ''}` : undefined}>
                      {label}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="faint" style={{ padding: '6px 12px', fontSize: 11.5 }}>
        {mode === 'pipeline'
          ? 'IF / ID / EX (integer & address) / A1.. (FP add-sub) / M1.. (FP multiply) / D1.. (FP divide) / MEM / WB · s = stall · X = flushed. Hover a cell for the reason.'
          : 'IS = issue · · = waiting · EX = execute · M = cache access · WR = write result on the CDB · C = store writes memory · s = cannot issue · X = flushed. Hover a cell for the reason.'}
      </div>
    </div>
  );
}
