import { ChevronLeft, ChevronRight, FastForward, Pause, Play, RotateCcw, Rocket, Gauge } from 'lucide-react';
import { useSim } from '../../store/simStore';
import { useSimView } from '../../hooks/useSimView';
import { Kpi } from '../common/ui';
import { phaseAt } from '../../utils/view';

const SPEEDS = [1, 2, 4, 8, 16, 32];

export function ControlBar() {
  const s = useSim();
  const { sim, c, lastCycle } = useSimView();
  const running = s.status === 'running';
  const atEnd = !!sim && sim.done && c >= lastCycle;
  return (
    <div className="panel" style={{ padding: '10px 12px' }}>
      <div className="row wrap" style={{ gap: 10 }}>
        <div className="seg" role="group" aria-label="Simulation mode">
          <button className={s.mode === 'tomasulo' ? 'on' : ''} onClick={() => s.setMode('tomasulo')} title="Out-of-order Tomasulo execution">
            Tomasulo
          </button>
          <button className={s.mode === 'pipeline' ? 'on' : ''} onClick={() => s.setMode('pipeline')} title="In-order 5-stage pipeline, no out-of-order execution">
            Regular pipeline
          </button>
        </div>

        {!sim ? (
          <button className="btn primary" onClick={() => s.start()}>
            <Rocket size={15} /> Start simulation
          </button>
        ) : (
          <button className="btn" onClick={() => s.reset()} title="Discard the simulation and unlock editing">
            <RotateCcw size={15} /> Reset
          </button>
        )}

        <div className="btn-group">
          <button className="btn" onClick={s.stepBack} disabled={!sim || c === 0} title="Previous cycle (←)" aria-label="Previous cycle">
            <ChevronLeft size={16} />
          </button>
          {running ? (
            <button className="btn" onClick={s.pause} title="Pause (Space)">
              <Pause size={15} /> Pause
            </button>
          ) : (
            <button className="btn" onClick={s.play} title={sim ? 'Resume (Space)' : 'Start and run automatically'}>
              <Play size={15} /> {sim && !atEnd && c > 0 ? 'Resume' : atEnd ? 'Replay' : 'Run'}
            </button>
          )}
          <button
            className="btn"
            onClick={() => {
              if (running) s.pause();
              s.stepForward();
            }}
            disabled={atEnd}
            title="Next cycle (→)"
          >
            Next cycle <ChevronRight size={16} />
          </button>
          <button className="btn" onClick={s.runAll} disabled={atEnd} title="Run until the program completes (or hits the safety limit)">
            <FastForward size={15} /> To end
          </button>
        </div>

        <div className="row" style={{ gap: 6 }} title="Automatic run speed">
          <Gauge size={15} className="faint" />
          <select className="select" style={{ width: 104, height: 30 }} value={s.speed} onChange={(e) => s.setSpeed(Number(e.target.value))} aria-label="Speed">
            {SPEEDS.map((v) => (
              <option key={v} value={v}>
                {v} cycle{v > 1 ? 's' : ''}/s
              </option>
            ))}
          </select>
        </div>

        <div className="row" style={{ flex: 1, minWidth: 220, gap: 10 }}>
          <span className="faint nowrap" style={{ fontSize: 12 }}>
            Cycle
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(lastCycle, 0)}
            value={c}
            disabled={!sim || lastCycle <= 0}
            onChange={(e) => s.goto(Number(e.target.value))}
            style={{ flex: 1 }}
            aria-label="Select cycle"
          />
          <input
            className="input mono"
            style={{ width: 70, height: 30 }}
            type="number"
            min={0}
            max={lastCycle}
            value={c}
            disabled={!sim}
            onChange={(e) => s.goto(Number(e.target.value))}
            aria-label="Cycle number"
          />
          <span className="faint nowrap mono" style={{ fontSize: 12 }}>
            / {Math.max(lastCycle, 0)}
            {sim && !sim.done ? '+' : ''}
          </span>
        </div>
      </div>
    </div>
  );
}

export function KpiStrip() {
  const { sim, snap, c, insts } = useSimView();
  const completed = insts.filter((i) => i.finishedCycle !== null && i.finishedCycle <= c).length;
  const flushed = insts.filter((i) => i.flushedCycle !== null && i.flushedCycle <= c).length;
  const inFlight = insts.length - completed - flushed;
  const stalled = insts.filter((i) => {
    const p = phaseAt(i, c);
    return p && ['stall-issue', 'wait-operands', 'wait-branch', 'mem-wait', 'wait-cdb', 'stall'].includes(p.kind);
  }).length;
  const branches = insts.filter((i) => i.cls === 'branch' && i.actualTaken !== null && (i.finishedCycle ?? i.execEnd ?? Infinity) <= c);
  const mis = branches.filter((b) => b.mispredicted).length;
  const cache = snap?.cache;
  const queueHead = snap?.mode === 'tomasulo' && snap.queue[0] && snap.queue[0].stalls.length > 0 ? 1 : 0;
  return (
    <div className="kpis">
      <Kpi label="Cycle" value={c} foot={sim ? (sim.done ? `of ${sim.cycle} total` : 'simulation in progress') : 'not started'} />
      <Kpi label="Completed" value={completed} unit="instr" foot={`${inFlight} in flight · ${flushed} flushed`} />
      <Kpi label="CPI" value={completed ? (c / completed).toFixed(2) : '—'} foot={completed ? `IPC ${(completed / Math.max(c, 1)).toFixed(2)}` : 'no instruction completed yet'} />
      <Kpi label="Stalled now" value={stalled + queueHead} foot="waiting / stalled this cycle" />
      <Kpi
        label="Cache"
        value={cache && cache.accesses ? `${Math.round((cache.hits / cache.accesses) * 100)}%` : '—'}
        foot={cache ? `${cache.hits} hit · ${cache.misses} miss · ${cache.evictions} evict` : 'empty'}
      />
      <Kpi label="Branches" value={branches.length ? `${mis}` : '—'} unit={branches.length ? 'mispredicted' : undefined} foot={`${branches.length} resolved`} />
    </div>
  );
}
