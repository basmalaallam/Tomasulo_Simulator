import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Info, Play, Table2, TrendingUp, Zap } from 'lucide-react';
import { useSim, type ComparisonResult, type ModeResult } from '../store/simStore';
import { Empty, Kpi, Panel, Tooltip, type TipState } from '../components/common/ui';
import type { SimStats } from '../engine/types';

const SERIES = [
  { key: 'tomasulo' as const, name: 'Tomasulo', color: 'var(--series-1)' },
  { key: 'pipeline' as const, name: 'Regular pipeline', color: 'var(--series-2)' },
];

function SeriesLegend() {
  return (
    <div className="legend" aria-label="Legend">
      {SERIES.map((s) => (
        <span key={s.key}>
          <i style={{ background: s.color }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}

interface Metric {
  label: string;
  get: (s: SimStats) => number;
  fmt: (v: number) => string;
  better: 'lower' | 'higher';
  hint: string;
}

const METRICS: Metric[] = [
  { label: 'Total cycles', get: (s) => s.cycles, fmt: (v) => String(v), better: 'lower', hint: 'Execution time in cycles until the last instruction finished.' },
  { label: 'CPI', get: (s) => s.cpi, fmt: (v) => v.toFixed(2), better: 'lower', hint: 'Cycles per completed (non-flushed) instruction.' },
  { label: 'IPC', get: (s) => s.ipc, fmt: (v) => v.toFixed(3), better: 'higher', hint: 'Completed instructions per cycle.' },
  { label: 'Front-end stall cycles', get: (s) => s.stallCycles, fmt: (v) => String(v), better: 'lower', hint: 'Tomasulo: cycles the queue head could not issue (stations full). Pipeline: cycles the ID instruction could not advance.' },
  { label: 'Cache misses', get: (s) => s.cacheMisses, fmt: (v) => String(v), better: 'lower', hint: 'Data-cache accesses with at least one missing block.' },
  { label: 'Cache hits', get: (s) => s.cacheHits, fmt: (v) => String(v), better: 'higher', hint: 'Data-cache accesses where every block was present.' },
  { label: 'Branch mispredictions', get: (s) => s.mispredictions, fmt: (v) => String(v), better: 'lower', hint: 'Resolved branches whose 2-bit prediction was wrong.' },
  { label: 'Flushed instructions', get: (s) => s.flushed, fmt: (v) => String(v), better: 'lower', hint: 'Wrong-path instructions removed after a misprediction.' },
];

function MiniBars({ metric, cmp, setTip }: { metric: Metric; cmp: ComparisonResult; setTip: (t: TipState | null) => void }) {
  const vals = SERIES.map((s) => metric.get(cmp[s.key].stats));
  const max = Math.max(...vals, 1e-9);
  const best = metric.better === 'lower' ? Math.min(...vals) : Math.max(...vals);
  return (
    <div className="kpi" style={{ padding: '10px 12px 12px' }}>
      <div className="kpi-label" title={metric.hint}>{metric.label}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
        {SERIES.map((s, k) => (
          <div
            key={s.key}
            style={{ display: 'grid', gridTemplateColumns: '1fr 62px', alignItems: 'center', gap: 8, padding: '2px 0', cursor: 'default' }}
            onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, content: <><div className="tt-title">{metric.label}</div><div><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: s.color, marginRight: 6 }} />{s.name}: <b className="mono">{metric.fmt(vals[k])}</b></div><div className="tt-row" style={{ fontSize: 11.5, marginTop: 4 }}>{metric.hint}</div></> })}
            onMouseLeave={() => setTip(null)}
          >
            <div style={{ height: 14, background: 'var(--surface-2)', borderRadius: '0 4px 4px 0', position: 'relative' }}>
              <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${(vals[k] / max) * 100}%`, minWidth: vals[k] > 0 ? 3 : 0, background: s.color, borderRadius: '0 4px 4px 0' }} />
            </div>
            <span className="mono" style={{ fontSize: 12.5, textAlign: 'right', fontWeight: vals[k] === best && vals[0] !== vals[1] ? 650 : 400 }}>
              {metric.fmt(vals[k])}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Cumulative completed instructions over time — one line per mode. */
function ProgressChart({ cmp }: { cmp: ComparisonResult }) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(320, Math.floor(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 240;
  const pad = { l: 44, r: 150, t: 14, b: 30 };
  const series = SERIES.map((s) => {
    const r: ModeResult = cmp[s.key];
    const fin = r.insts.filter((i) => i.state === 'finished').map((i) => i.finishedCycle!).sort((a, b) => a - b);
    const pts: number[] = [0];
    let k = 0;
    for (let c = 1; c <= r.stats.cycles; c++) {
      while (k < fin.length && fin[k] <= c) k++;
      pts.push(k);
    }
    return { ...s, pts, cycles: r.stats.cycles, total: fin.length };
  });
  const maxX = Math.max(...series.map((s) => s.cycles), 1);
  const maxY = Math.max(...series.map((s) => s.total), 1);
  const x = (c: number) => pad.l + (c / maxX) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / maxY) * (H - pad.t - pad.b);
  const ticksX = Array.from({ length: 6 }, (_, i) => Math.round((i * maxX) / 5));
  const ticksY = Array.from({ length: 5 }, (_, i) => Math.round((i * maxY) / 4));
  return (
    <div ref={box} style={{ position: 'relative' }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }} role="img" aria-label="Completed instructions over time for both modes"
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          const c = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * maxX);
          setHover(c >= 0 && c <= maxX ? c : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {ticksY.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--text-3)">{t}</text>
          </g>
        ))}
        {ticksX.map((t) => (
          <text key={t} x={x(t)} y={H - 10} textAnchor="middle" fontSize={11} fill="var(--text-3)">{t}</text>
        ))}
        <text x={W - pad.r} y={H - 10} textAnchor="start" dx={6} fontSize={11} fill="var(--text-3)">cycle</text>
        {series.map((s) => (
          <g key={s.key}>
            <polyline fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" points={s.pts.map((v, c) => `${x(c)},${y(v)}`).join(' ')} />
            <circle cx={x(s.cycles)} cy={y(s.pts[s.pts.length - 1])} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
            <text x={x(s.cycles) + 8} y={y(s.pts[s.pts.length - 1]) + (s.key === 'tomasulo' ? -4 : 12)} fontSize={11.5} fill="var(--text-2)">
              {s.name} · {s.cycles}c
            </text>
          </g>
        ))}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="var(--text-3)" strokeDasharray="3 3" />
            {series.map((s) => (
              <circle key={s.key} cx={x(hover)} cy={y(s.pts[Math.min(hover, s.pts.length - 1)])} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
            ))}
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ position: 'absolute', left: `${(x(hover) / W) * 100}%`, top: 8, transform: 'translateX(12px)' }}>
          <div className="tt-title">Cycle {hover}</div>
          {series.map((s) => (
            <div key={s.key}>
              <i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: s.color, marginRight: 6 }} />
              {s.name}: <b className="mono">{s.pts[Math.min(hover, s.pts.length - 1)]}</b> completed
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Breakdown({ title, stats, color }: { title: string; stats: SimStats; color: string }) {
  const entries = Object.entries(stats.stallBreakdown);
  const max = Math.max(...entries.map((e) => e[1]), 1);
  return (
    <div>
      <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 8 }}>{title}</div>
      {entries.map(([k, v]) => (
        <div key={k} style={{ display: 'grid', gridTemplateColumns: '190px 1fr 44px', gap: 8, alignItems: 'center', fontSize: 12, padding: '3px 0' }}>
          <span className="muted">{k}</span>
          <div style={{ height: 10, background: 'var(--surface-2)', borderRadius: '0 4px 4px 0' }}>
            <div style={{ width: `${(v / max) * 100}%`, minWidth: v ? 3 : 0, height: '100%', background: color, borderRadius: '0 4px 4px 0' }} />
          </div>
          <span className="mono" style={{ textAlign: 'right' }}>{v}</span>
        </div>
      ))}
      <div style={{ fontWeight: 600, fontSize: 12.5, margin: '12px 0 8px' }}>Resource utilisation</div>
      {stats.utilization.map((u) => (
        <div key={u.name} style={{ display: 'grid', gridTemplateColumns: '190px 1fr 44px', gap: 8, alignItems: 'center', fontSize: 12, padding: '3px 0' }}>
          <span className="muted">{u.name}</span>
          <div style={{ height: 10, background: 'var(--surface-2)', borderRadius: '0 4px 4px 0' }}>
            <div style={{ width: `${u.value * 100}%`, minWidth: u.value ? 3 : 0, height: '100%', background: color, borderRadius: '0 4px 4px 0' }} />
          </div>
          <span className="mono" style={{ textAlign: 'right' }}>{Math.round(u.value * 100)}%</span>
        </div>
      ))}
    </div>
  );
}

export function ComparePage() {
  const { comparison: cmp, runComparison, programName } = useSim();
  const [tip, setTip] = useState<TipState | null>(null);
  const speedup = useMemo(() => (cmp ? cmp.pipeline.stats.cycles / Math.max(cmp.tomasulo.stats.cycles, 1) : 0), [cmp]);
  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Performance comparison</h1>
          <p className="page-desc">Runs the current program with the same configuration and initial state in both modes. Every number below is computed from those two simulations.</p>
        </div>
        <button className="btn primary" onClick={runComparison}>
          <Play size={15} /> {cmp ? 'Re-run comparison' : 'Run comparison'}
        </button>
      </div>
      {!cmp ? (
        <Panel title="No comparison yet" icon={<BarChart3 size={15} />}>
          <Empty icon={<BarChart3 size={28} />} title={`Compare Tomasulo and the regular pipeline on "${programName}"`}>
            Both simulations run to completion in the background (they do not affect the workspace).
            <div style={{ marginTop: 12 }}>
              <button className="btn primary" onClick={runComparison}>
                <Play size={15} /> Run comparison
              </button>
            </div>
          </Empty>
        </Panel>
      ) : (
        <div className="stack">
          {(cmp.tomasulo.error || cmp.pipeline.error) && (
            <div className="callout warn">
              <Info size={16} />
              <div>{cmp.tomasulo.error && <div>Tomasulo: {cmp.tomasulo.error}</div>}{cmp.pipeline.error && <div>Pipeline: {cmp.pipeline.error}</div>}</div>
            </div>
          )}
          <div className="grid cols-4">
            <Kpi label="Speed-up" icon={<Zap size={12} />} value={`${speedup.toFixed(2)}×`} foot={`Tomasulo ${speedup >= 1 ? 'faster' : 'slower'} by ${Math.abs(cmp.pipeline.stats.cycles - cmp.tomasulo.stats.cycles)} cycles`} />
            <Kpi label="Tomasulo cycles" value={cmp.tomasulo.stats.cycles} foot={`CPI ${cmp.tomasulo.stats.cpi.toFixed(2)} · ${cmp.tomasulo.stats.completed} completed`} />
            <Kpi label="Pipeline cycles" value={cmp.pipeline.stats.cycles} foot={`CPI ${cmp.pipeline.stats.cpi.toFixed(2)} · ${cmp.pipeline.stats.completed} completed`} />
            <Kpi label="Program" value={<span style={{ fontSize: 15 }}>{cmp.programName}</span>} foot={new Date(cmp.ranAt).toLocaleTimeString()} />
          </div>

          <Panel title="Metrics" icon={<BarChart3 size={15} />} actions={<SeriesLegend />}>
            <div className="grid cols-4" style={{ gap: 10 }}>
              {METRICS.map((m) => (
                <MiniBars key={m.label} metric={m} cmp={cmp} setTip={setTip} />
              ))}
            </div>
          </Panel>

          <Panel title="Completed instructions over time" icon={<TrendingUp size={15} />} actions={<SeriesLegend />}>
            <ProgressChart cmp={cmp} />
          </Panel>

          <div className="grid cols-2" style={{ alignItems: 'start' }}>
            <Panel title="Tomasulo: where cycles go" icon={<span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--series-1)', display: 'inline-block' }} />}>
              <Breakdown title="Waiting / stall cycles (summed over instructions)" stats={cmp.tomasulo.stats} color="var(--series-1)" />
            </Panel>
            <Panel title="Regular pipeline: where cycles go" icon={<span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--series-2)', display: 'inline-block' }} />}>
              <Breakdown title="Stall cycles" stats={cmp.pipeline.stats} color="var(--series-2)" />
            </Panel>
          </div>

          <Panel title="Table view" icon={<Table2 size={15} />} flush>
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr><th>Metric</th><th className="num">Tomasulo</th><th className="num">Regular pipeline</th><th>Note</th></tr>
                </thead>
                <tbody>
                  {[
                    ...METRICS,
                    { label: 'Dynamic instructions (incl. flushed)', get: (s: SimStats) => s.issued, fmt: (v: number) => String(v), better: 'lower' as const, hint: 'Tomasulo counts issued instructions; the pipeline counts fetched ones.' },
                    { label: 'Instructions completed', get: (s: SimStats) => s.completed, fmt: (v: number) => String(v), better: 'higher' as const, hint: 'Should match: both modes execute the same correct path.' },
                    { label: 'Branch prediction accuracy', get: (s: SimStats) => s.predictionAccuracy, fmt: (v: number) => (v * 100).toFixed(0) + '%', better: 'higher' as const, hint: '' },
                    { label: 'Forwarded operands', get: (s: SimStats) => s.forwards, fmt: (v: number) => String(v), better: 'higher' as const, hint: 'Regular pipeline only (Tomasulo uses the CDB).' },
                    { label: 'CDB conflicts', get: (s: SimStats) => s.cdbConflicts, fmt: (v: number) => String(v), better: 'lower' as const, hint: 'Tomasulo only (pipeline writes back in order).' },
                  ].map((m) => (
                    <tr key={m.label}>
                      <td>{m.label}</td>
                      <td className="num mono">{m.fmt(m.get(cmp.tomasulo.stats))}</td>
                      <td className="num mono">{m.fmt(m.get(cmp.pipeline.stats))}</td>
                      <td className="faint" style={{ whiteSpace: 'normal', fontSize: 12 }}>{m.hint}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <div className="callout info">
            <Info size={16} />
            <div>
              The number of <b>dynamic</b> instructions can differ between the modes: each mode fetches along the predicted path at different times, so a different number of wrong-path instructions get issued/fetched and then flushed. Completed (correct-path) instruction counts and final register/memory values are identical — this is verified by the automated tests.
            </div>
          </div>
        </div>
      )}
      <Tooltip tip={tip} />
    </div>
  );
}
