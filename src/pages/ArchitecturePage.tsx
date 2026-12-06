import { Boxes, Cpu, Workflow, Rocket } from 'lucide-react';
import { useSimView } from '../hooks/useSimView';
import { useSim } from '../store/simStore';
import { ControlBar } from '../components/simulation/ControlBar';
import { CdbPanel, EventLog, PipelineStages, PredictorPanel, QueuePanel, RegisterPanel, StationsPanel } from '../components/simulation/ArchPanels';
import { Empty, Panel } from '../components/common/ui';

export function ArchitecturePage() {
  const { sim, snap, prev, c } = useSimView();
  const start = useSim((s) => s.start);
  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Architecture state</h1>
          <p className="page-desc">Complete processor state at the end of the selected cycle: register files with their pending producer tags, every station and buffer, the queue, the CDB and the branch predictor.</p>
        </div>
      </div>
      <div className="stack">
        <ControlBar />
        {!sim || !snap ? (
          <Panel title="No simulation" icon={<Cpu size={15} />}>
            <Empty icon={<Rocket size={26} />} title="Start a simulation to inspect the architecture">
              <button className="btn primary" style={{ marginTop: 8 }} onClick={() => start()}>
                Start simulation
              </button>
            </Empty>
          </Panel>
        ) : (
          <>
            <div className="grid cols-2" style={{ alignItems: 'start' }}>
              <Panel title="Floating-point register file" icon={<Cpu size={15} />} sub="value · Qi (pending producer)" flush>
                <RegisterPanel regs={snap.regs} prev={prev?.regs ?? null} kind="F" />
              </Panel>
              <Panel title="Integer register file" icon={<Cpu size={15} />} sub="R0 is always 0" flush>
                <RegisterPanel regs={snap.regs} prev={prev?.regs ?? null} kind="R" />
              </Panel>
            </div>
            {snap.mode === 'tomasulo' ? (
              <>
                <Panel title="Reservation stations" icon={<Boxes size={15} />} sub={`cycle ${c}`} flush>
                  <StationsPanel snap={snap} groups={['fpAdd', 'fpMul', 'int']} />
                </Panel>
                <Panel title="Load & store buffers" icon={<Boxes size={15} />} sub="effective addresses, data, status" flush>
                  <StationsPanel snap={snap} groups={['load', 'store']} />
                </Panel>
                <div className="grid cols-2" style={{ alignItems: 'start' }}>
                  <QueuePanel snap={snap} />
                  <CdbPanel snap={snap} />
                </div>
              </>
            ) : (
              <Panel title="Pipeline stages" icon={<Workflow size={15} />} flush>
                <PipelineStages snap={snap} />
              </Panel>
            )}
            <PredictorPanel snap={snap} />
            <EventLog events={sim.events} cycle={c} height={360} onlyCurrentDefault />
          </>
        )}
      </div>
    </div>
  );
}
