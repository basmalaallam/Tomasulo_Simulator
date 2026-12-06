import type { ReactNode } from 'react';
import { BookOpen, Bus, Database, GitBranch, Layers, ListOrdered, Workflow, Keyboard } from 'lucide-react';
import { Panel } from '../components/common/ui';
import { Legend } from '../components/simulation/Timeline';

const P = ({ children }: { children: ReactNode }) => <p style={{ margin: '0 0 8px', color: 'var(--text-2)' }}>{children}</p>;
const Ol = ({ items }: { items: ReactNode[] }) => (
  <ol style={{ margin: '0 0 8px', paddingLeft: 20, color: 'var(--text-2)', display: 'flex', flexDirection: 'column', gap: 4 }}>
    {items.map((i, k) => (
      <li key={k}>{i}</li>
    ))}
  </ol>
);

export function DocsPage() {
  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Documentation</h1>
          <p className="page-desc">How the simulator models the machine. These are the exact rules the engine implements; the full rationale is in the project report.</p>
        </div>
      </div>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <Panel title="Cycle order (Tomasulo)" icon={<ListOrdered size={15} />}>
          <P>Every cycle is processed in this fixed order, which defines all timing:</P>
          <Ol
            items={[
              <><b>Write result.</b> Stores whose cache access ended in an earlier cycle commit to memory. Results that finished executing in an earlier cycle compete for the CDB; winners update waiting stations, registers (only if Qi still matches) and free their station.</>,
              <><b>Execute.</b> Instructions are visited oldest first. An instruction starts only if all operands were available <i>before</i> this cycle and no older branch is unresolved. Loads/stores: address stage, then memory stage after the address-clash checks.</>,
              <><b>Issue.</b> The queue head issues if a station of its group is free. A station freed in this cycle is reusable from the next cycle. Issue is skipped in a cycle in which a misprediction is detected.</>,
              <><b>Fetch.</b> The instruction queue is refilled following the 2-bit predictor.</>,
            ]}
          />
          <P>Consequences: issue in cycle <i>t</i> → earliest execute <i>t+1</i>; execute ends in <i>e</i> → earliest write result <i>e+1</i>; a value broadcast in <i>w</i> lets a waiting instruction start in <i>w+1</i>.</P>
        </Panel>

        <Panel title="Reservation stations & renaming" icon={<Layers size={15} />}>
          <P>Groups: FP Add/Sub (Add1…), FP Mul/Div (Mul1…), Integer & branches (Int1…), Load buffers (Load1…), Store buffers (Store1…). Sizes are configurable.</P>
          <P>At issue each source operand is either copied as a value (Vj/Vk) or replaced by its producer tag (Qj/Qk). The destination register's Qi is set to the station tag, so later writers rename it (WAW) and earlier readers already hold their copy (WAR). A broadcast only updates a register whose Qi still equals the broadcasting tag.</P>
          <P>R0 is never renamed and always reads 0.</P>
        </Panel>

        <Panel title="Common Data Bus" icon={<Bus size={15} />}>
          <P>By default there is one CDB, so one result is published per cycle. If several results are ready, the <b>oldest instruction</b> (smallest dynamic id = program order) wins; the others stay in their stations and retry in the next cycle. The alternative policy "first completed first" and more than one bus can be selected in Configuration. Stores and branches never use the CDB.</P>
        </Panel>

        <Panel title="Memory, cache & address clashes" icon={<Database size={15} />}>
          <P>Memory is a byte array (little-endian). LW/SW = 4-byte int, LD/SD = 8-byte int, L.S/S.S = 4-byte float, L.D/S.D = 8-byte double. Effective address = base + offset.</P>
          <P>Data cache: fully associative, LRU, write-through with write-allocate, starts empty. Block = ⌊address / blockSize⌋. Access time = hit latency + miss penalty × missing blocks (an unaligned access can touch two blocks). A block still being filled counts as a hit but finishes with the fill.</P>
          <P><b>Loads</b> wait while any older store has an unknown address. If older stores overlap the load's bytes, the load receives forwarded data from the youngest overlapping store when that store covers all of its bytes and its data is ready; otherwise it waits for that store to commit. <b>Stores</b> wait until every older load/store has a known address, older overlapping loads have read memory (WAR) and older overlapping stores have committed (WAW).</P>
        </Panel>

        <Panel title="Branches: prediction without speculation" icon={<GitBranch size={15} />}>
          <P>Fetch follows a per-branch 2-bit saturating counter (SNT 00 → WNT 01 → WT 10 → ST 11; predict taken when ≥ 10). Instructions after an unresolved branch are <b>issued</b> (they occupy stations and rename registers, and can capture CDB values) but are <b>not allowed to execute</b> until every older branch resolves. A checkpoint of the register status is taken when a branch issues and is kept up to date by CDB broadcasts.</P>
          <P>On a correct prediction the younger instructions are released. On a misprediction every younger instruction is flushed (stations freed), the queue is cleared, the register status is restored from the checkpoint and fetch restarts at the correct address. Because wrong-path instructions never execute, they cannot change registers, memory or the cache.</P>
        </Panel>

        <Panel title="Regular pipeline mode" icon={<Workflow size={15} />}>
          <P>IF → ID → EX → MEM → WB, one instruction per stage, strictly in order. EX is a single unit occupied for the instruction's latency, so long operations block the instructions behind them. Loads/stores access the same data cache in MEM. Hazards are detected in ID: with forwarding, ALU results are usable the cycle after EX finishes and load data the cycle after MEM finishes; without forwarding, the cycle after WB. Branches are predicted at IF and resolved at the end of EX; a misprediction flushes IF and ID.</P>
        </Panel>

        <Panel title="Timeline legend" icon={<BookOpen size={15} />}>
          <div className="stack" style={{ gap: 10 }}>
            <div><div className="field-label" style={{ marginBottom: 6 }}>Tomasulo</div><Legend mode="tomasulo" /></div>
            <div><div className="field-label" style={{ marginBottom: 6 }}>Regular pipeline</div><Legend mode="pipeline" /></div>
            <P>Hover a bar for an explanation; click a row to open the instruction details with its producers and consumers highlighted across the dashboard.</P>
          </div>
        </Panel>

        <Panel title="Controls" icon={<Keyboard size={15} />}>
          <P><span className="kbd">→</span> next cycle · <span className="kbd">←</span> previous cycle · <span className="kbd">Space</span> run / pause · <span className="kbd">Esc</span> close details.</P>
          <P>Every cycle is snapshotted, so any earlier cycle can be selected with the slider or the cycle box and its full state inspected. The program and configuration are locked while a simulation is loaded; Reset unlocks them. A safety cycle limit stops programs that never terminate.</P>
        </Panel>
      </div>
    </div>
  );
}
