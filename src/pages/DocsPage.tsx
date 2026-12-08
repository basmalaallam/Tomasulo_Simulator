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
              <><b>Execute.</b> Instructions are visited oldest first. An instruction starts only if all operands were available <i>before</i> this cycle and no older branch is unresolved. Loads/stores already have their address (computed at issue) and access the cache: at most two at a time, on different cache blocks.</>,
              <><b>Issue.</b> The queue head issues if a station of its group is free. A station freed in this cycle is reusable from the next cycle. A load/store also needs its base register ready (its address is computed now, in program order) and no address clash with an older access still in a buffer. Issue is skipped in a cycle in which a misprediction is detected.</>,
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
          <P>There is one CDB, so one result is published per cycle. If several results are ready, the <b>oldest instruction</b> (smallest dynamic id = program order) wins; the others stay in their stations and retry in the next cycle. Stores and branches never use the CDB.</P>
        </Panel>

        <Panel title="Memory, cache & address clashes" icon={<Database size={15} />}>
          <P>Memory is a byte array (little-endian). LW/SW = 4-byte int, LD/SD = 8-byte int, L.D/S.D = 8-byte double. Effective address = base + offset. Memory starts with the course values from the updated clarifications: bytes 0–79 hold the 10 doubles 4, 2, 3, 6, 5, 10, 7, 8, 9, 9 (8 bytes each), the rest is 0. The memory page shows the bytes (hex or binary); the FP register file shows decimal values (4.00). Values given in the configuration override them. The course values need a memory of at least 80 bytes; a smaller size is rejected (other fill modes allow 64).</P>
          <P>Data cache: fully associative, LRU, write-through with write-allocate, starts empty. Block = ⌊address / blockSize⌋. Access time = hit latency on a hit, hit latency + miss penalty on a miss (per missing block; an unaligned access can touch two blocks). A block used by the other memory port is never replaced.</P>
          <P><b>Address clashes (Lecture 13).</b> Addresses are computed at issue, in program order. A <b>load</b> is not issued while its bytes overlap an older store still in a store buffer (RAW). A <b>store</b> is not issued while its bytes overlap an older load (WAR) or store (WAW) still in a buffer. Because issue is in order, the instructions behind it wait too. There is no store-to-load forwarding.</P><P><b>Memory ports.</b> At most two loads/stores access the cache at the same time, and they must use different cache blocks.</P>
        </Panel>

        <Panel title="Branches: prediction without speculation" icon={<GitBranch size={15} />}>
          <P>Fetch follows one 2-bit predictor that starts at 11 and uses the state diagram from Lectures 1–3: predict taken in 11 and 10; 11 →(not taken) 10 →(not taken) 00; 00 →(taken) 01 →(taken) 11; 10 →(taken) 11; 01 →(not taken) 00. It is updated once per resolved branch. Instructions after an unresolved branch are <b>issued</b> (they occupy stations and rename registers, and can capture CDB values) but are <b>not allowed to execute</b> until every older branch resolves. A checkpoint of the register status is taken when a branch issues and is kept up to date by CDB broadcasts.</P>
          <P>On a correct prediction the younger instructions are released. On a misprediction every younger instruction is flushed (stations freed), the queue is cleared, the register status is restored from the checkpoint and fetch restarts at the correct address. Because wrong-path instructions never execute, they cannot change registers, memory or the cache.</P>
        </Panel>

        <Panel title="Regular pipeline mode" icon={<Workflow size={15} />}>
          <P>IF → ID → EX → MEM → WB, instructions leave ID strictly in order. EX has pipelined units: INT (1 cycle: integer ops, branches, addresses), FP-ADD (A1…An), FP-MUL (M1…Mn) and FP-DIV (D1…Dn), so a new FP operation can enter every cycle and several can be in flight. Forwarding is always on: an ALU result can be used the cycle after its last EX cycle, a load value the cycle after its last MEM cycle. ID stalls on RAW and on WAW (an older write to the same register not finished). Loads/stores use MEM one at a time, in program order, for the cache time. One register write-back per cycle. Branches are predicted at IF and resolved at the end of EX; a misprediction flushes IF and ID. The timing table shows stalls as "s", like the tutorial solutions.</P>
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
