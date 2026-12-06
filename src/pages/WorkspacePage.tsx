import { useState } from 'react';
import { Activity, AlertTriangle, Boxes, Cpu, FileCode2, Rocket, Table2, Workflow } from 'lucide-react';
import { ControlBar, KpiStrip } from '../components/simulation/ControlBar';
import { Timeline, TimingTable } from '../components/simulation/Timeline';
import { CdbPanel, EventLog, MemPortsPanel, PipelineStages, PredictorPanel, QueuePanel, RegisterPanel, StationsPanel, StatusTable } from '../components/simulation/ArchPanels';
import { Badge, Panel } from '../components/common/ui';
import { useSimView } from '../hooks/useSimView';
import { useSim } from '../store/simStore';
import { parseProgram } from '../engine/parser/parser';
import { GROUP_LABEL, GROUP_OF_CLASS } from '../engine/isa';

function ReadyCard() {
  const { source, config, mode, start, setPage, programName } = useSim();
  const parsed = parseProgram(source);
  return (
    <div className="grid cols-2" style={{ alignItems: 'start' }}>
      <Panel title="Program" icon={<FileCode2 size={15} />} sub={programName} actions={<button className="btn sm ghost" onClick={() => setPage('editor')}>Edit</button>} flush>
        {parsed.ok ? (
          <div className="table-wrap" style={{ maxHeight: 360 }}>
            <table className="t">
              <thead>
                <tr><th>PC</th><th>Label</th><th>Instruction</th><th>Unit</th><th className="num">Latency</th></tr>
              </thead>
              <tbody>
                {parsed.program!.instructions.map((i) => (
                  <tr key={i.pc}>
                    <td className="mono faint">{i.pc}</td>
                    <td className="mono" style={{ color: 'var(--orange)' }}>{i.labels.join(', ')}</td>
                    <td className="mono">{i.text}</td>
                    <td className="faint">{GROUP_LABEL[GROUP_OF_CLASS[i.cls]]}</td>
                    <td className="num mono">{i.latencyKey ? config.latencies[i.latencyKey] : 'cache'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="panel-body">
            <div className="callout err"><AlertTriangle size={16} /> The program has {parsed.diagnostics.filter((d) => d.severity === 'error').length} error(s). Open the editor to fix them.</div>
          </div>
        )}
      </Panel>
      <Panel title="Ready to simulate" icon={<Rocket size={15} />}>
        <p className="muted" style={{ marginTop: 0 }}>
          {mode === 'tomasulo'
            ? 'Tomasulo mode: in-order issue into reservation stations, out-of-order execution, results broadcast on the Common Data Bus.'
            : 'Regular pipeline mode: in-order IF → ID → EX → MEM → WB with forwarding and fully pipelined FP units (several FP operations can be in EX at once).'}
        </p>
        <div className="grid cols-2" style={{ gap: 8, fontSize: 12.5 }}>
          <div className="callout info" style={{ flexDirection: 'column', gap: 2 }}>
            <b>Stations</b>
            <span className="mono">Add {config.stations.fpAdd} · Mul {config.stations.fpMul} · Int {config.stations.int}</span>
            <span className="mono">Load {config.stations.load} · Store {config.stations.store} · Queue {config.queueSize}</span>
          </div>
          <div className="callout info" style={{ flexDirection: 'column', gap: 2 }}>
            <b>Data cache</b>
            <span className="mono">{config.cache.size} B · {config.cache.blockSize} B blocks · {config.cache.size / config.cache.blockSize} lines</span>
            <span className="mono">hit {config.cache.hitLatency}c · miss {config.cache.hitLatency}+{config.cache.missPenalty}c · 2 ports</span>
          </div>
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn primary" onClick={() => start()} disabled={!parsed.ok}>
            <Rocket size={15} /> Start simulation
          </button>
          <button className="btn" onClick={() => setPage('config')}>Configure</button>
          <button className="btn ghost" onClick={() => setPage('programs')}>Choose a test program</button>
        </div>
        <div className="faint" style={{ fontSize: 12, marginTop: 12 }}>
          Tip: use <span className="kbd">→</span> to step one cycle, <span className="kbd">←</span> to go back, <span className="kbd">Space</span> to run/pause. Click any instruction to inspect it.
        </div>
      </Panel>
    </div>
  );
}

export function WorkspacePage() {
  const { sim, snap, prev, c, insts, mode, selected, relations, lastCycle } = useSimView();
  const [tab, setTab] = useState<'gantt' | 'timing' | 'table'>('timing');
  const [regTab, setRegTab] = useState<'F' | 'R'>('F');
  const related = new Set([...relations.producers, ...relations.consumers]);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Simulator workspace</h1>
          <p className="page-desc">Cycle-by-cycle view of the processor. Every table, bar and log entry is produced by the simulation engine.</p>
        </div>
      </div>
      <div className="stack">
        <ControlBar />
        {sim && snap ? (
          <>
            <KpiStrip />
            {sim.error && c >= lastCycle && (
              <div className="callout err">
                <AlertTriangle size={16} />
                <div>
                  <b>Simulation halted.</b> {sim.error}
                </div>
              </div>
            )}
            <div className="workspace-grid">
              <div className="stack">
                <section className="panel">
                  <div className="tabs">
                    <button className={`tab ${tab === 'gantt' ? 'on' : ''}`} onClick={() => setTab('gantt')}>
                      <Activity size={14} /> Execution timeline
                    </button>
                    <button className={`tab ${tab === 'timing' ? 'on' : ''}`} onClick={() => setTab('timing')}>
                      <Table2 size={14} /> Timing table
                    </button>
                    <button className={`tab ${tab === 'table' ? 'on' : ''}`} onClick={() => setTab('table')}>
                      <Table2 size={14} /> {mode === 'tomasulo' ? 'Issue / Execute / Write table' : 'Instruction status table'}
                    </button>
                    <span className="faint" style={{ marginLeft: 'auto', alignSelf: 'center', fontSize: 12 }}>
                      {insts.length} dynamic instruction{insts.length === 1 ? '' : 's'}
                      {selected ? ` · #${selected.id} selected` : ' · click a row for details'}
                    </span>
                  </div>
                  {tab === 'gantt' ? (
                    <Timeline insts={insts} mode={mode} cycle={c} lastCycle={lastCycle} selectedId={selected?.id ?? null} related={related} />
                  ) : tab === 'timing' ? (
                    <TimingTable insts={insts} mode={mode} cycle={c} lastCycle={lastCycle} selectedId={selected?.id ?? null} />
                  ) : (
                    <StatusTable insts={insts} cycle={c} selectedId={selected?.id ?? null} related={related} />
                  )}
                </section>
                {snap.mode === 'tomasulo' ? (
                  <Panel title="Reservation stations & buffers" icon={<Boxes size={15} />} sub={`state at the end of cycle ${c}`} flush>
                    <StationsPanel snap={snap} />
                  </Panel>
                ) : (
                  <Panel title="Pipeline stages" icon={<Workflow size={15} />} sub={`forwarding on · pipelined FP units · state in cycle ${c}`} flush>
                    <PipelineStages snap={snap} />
                  </Panel>
                )}
              </div>
              <div className="stack">
                {snap.mode === 'tomasulo' && <QueuePanel snap={snap} />}
                {snap.mode === 'tomasulo' && <CdbPanel snap={snap} />}
                {snap.mode === 'tomasulo' && <MemPortsPanel snap={snap} />}
                <PredictorPanel snap={snap} />
                <section className="panel">
                  <div className="tabs">
                    <button className={`tab ${regTab === 'F' ? 'on' : ''}`} onClick={() => setRegTab('F')}>
                      <Cpu size={14} /> FP registers
                    </button>
                    <button className={`tab ${regTab === 'R' ? 'on' : ''}`} onClick={() => setRegTab('R')}>
                      Integer registers
                    </button>
                    {snap.mode === 'tomasulo' && (
                      <span style={{ marginLeft: 'auto', alignSelf: 'center' }}>
                        <Badge tone="amber">tag = pending producer</Badge>
                      </span>
                    )}
                  </div>
                  <RegisterPanel regs={snap.regs} prev={prev?.regs ?? null} kind={regTab} compact />
                </section>
                <EventLog events={sim.events} cycle={c} height={300} />
              </div>
            </div>
          </>
        ) : (
          <ReadyCard />
        )}
      </div>
    </div>
  );
}
