import { useMemo, useState } from 'react';
import { ArrowRight, Bus, Clock3, GitBranch, ListOrdered, ScrollText } from 'lucide-react';
import { fmtNum } from '../../engine/common';
import { GROUP_LABEL } from '../../engine/isa';
import { bits, PREDICTOR_STATE_NAMES } from '../../engine/branchPredictor/predictor';
import type { DynInst, EventType, PipeStage, RegisterFile, SimEvent, Snapshot, StationEntry, StationGroup, TomasuloSnapshot, Val } from '../../engine/types';
import { useSim } from '../../store/simStore';
import { useSimView } from '../../hooks/useSimView';
import { at, instStatusAt, phaseAt, PHASE_META } from '../../utils/view';
import { Badge, Empty, Panel } from '../common/ui';

const V = ({ v }: { v: Val | null }) => (v === null ? <span className="dash">—</span> : <span className="vval">{fmtNum(v)}</span>);
const Q = ({ q }: { q: string | null }) => (q ? <span className="qtag">{q}</span> : <span className="dash">—</span>);

/* ------------------------------------------------------------ status table */
export function StatusTable({ insts, cycle, selectedId, related }: { insts: DynInst[]; cycle: number; selectedId: number | null; related: Set<number> }) {
  const select = useSim((s) => s.select);
  const mode = useSim((s) => s.mode);
  if (!insts.length) return <Empty title="No instructions yet" />;
  const r = (a: number | null, b: number | null) => {
    const x = at(a, cycle);
    const y = at(b, cycle);
    if (x === null) return <span className="dash">—</span>;
    return <span className="mono">{y === null ? `${x}…` : x === y ? x : `${x}–${y}`}</span>;
  };
  const one = (v: number | null) => (at(v, cycle) === null ? <span className="dash">—</span> : <span className="mono">{v}</span>);
  return (
    <div className="table-wrap" style={{ maxHeight: 460 }}>
      <table className="t">
        <thead>
          <tr>
            <th>#</th>
            <th>PC</th>
            <th>Instruction</th>
            {mode === 'tomasulo' && <th>Station</th>}
            {mode === 'pipeline' && <th className="num">IF</th>}
            <th className="num">{mode === 'tomasulo' ? 'Issue' : 'EX start'}</th>
            <th className="num">Execute</th>
            <th className="num">Memory</th>
            <th className="num">{mode === 'tomasulo' ? 'Write result' : 'WB'}</th>
            <th>Status</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {insts.map((i) => {
            const st = instStatusAt(i, cycle);
            const flushed = i.flushedCycle !== null && i.flushedCycle <= cycle;
            const notes: string[] = [];
            if (at(i.memStart, cycle) !== null && i.cacheHit !== null) notes.push(i.cacheHit ? 'cache hit' : 'cache miss');
            if (i.address !== null && at(mode === 'tomasulo' ? i.issueCycle : i.execStart, cycle) !== null) notes.push(`addr ${i.address}`);
            if (i.cls === 'branch') {
              notes.push(`pred ${i.predictedTaken ? 'T' : 'NT'}`);
              if (i.actualTaken !== null && at(i.execEnd, cycle) !== null) notes.push(`actual ${i.actualTaken ? 'T' : 'NT'}`);
            }
            if (i.stallCycles) notes.push(`${mode === 'tomasulo' ? 'issue stall' : 'stalled'} ${i.stallCycles}c`);
            return (
              <tr key={i.id} className={`clickable ${i.id === selectedId ? 'sel' : related.has(i.id) ? 'dep' : ''} ${flushed ? 'flushed' : ''}`} onClick={() => select(i.id === selectedId ? null : i.id)}>
                <td className="mono faint">{i.id}</td>
                <td className="mono faint">{i.pc}</td>
                <td className="mono">{i.text}</td>
                {mode === 'tomasulo' && <td className="tag">{i.tag}</td>}
                {mode === 'pipeline' && <td className="num">{one(i.fetchCycle)}</td>}
                <td className="num">{one(i.issueCycle)}</td>
                <td className="num">{mode === 'tomasulo' && (i.cls === 'load' || i.cls === 'store') ? <span className="dash">—</span> : r(i.execStart, i.execEnd)}</td>
                <td className="num">{mode === 'pipeline' && i.cls !== 'load' && i.cls !== 'store' ? one(i.memStart) : r(i.memStart, i.memEnd)}</td>
                <td className="num">{one(i.writeCycle)}</td>
                <td>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </td>
                <td className="faint" style={{ fontSize: 12 }}>{notes.join(' · ')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------ stations */
function StationTable({ group, entries }: { group: StationGroup; entries: StationEntry[] }) {
  const { selected, relations } = useSimView();
  const select = useSim((s) => s.select);
  const mem = group === 'load' || group === 'store';
  const busy = entries.filter((e) => e.busy).length;
  return (
    <div style={{ minWidth: 0 }}>
      <div className="row" style={{ padding: '10px 14px 6px' }}>
        <b style={{ fontSize: 12.5 }}>{GROUP_LABEL[group]}</b>
        <span className="faint" style={{ fontSize: 12 }}>
          {busy}/{entries.length} busy
        </span>
        <div style={{ display: 'flex', gap: 3, marginLeft: 'auto' }} aria-hidden>
          {entries.map((e) => (
            <span key={e.tag} style={{ width: 14, height: 6, borderRadius: 3, background: e.busy ? `var(--${e.status === 'waiting' ? 'amber' : e.status === 'completed' ? 'green' : e.status === 'memory' ? 'teal' : 'accent'})` : 'var(--surface-3)' }} />
          ))}
        </div>
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Tag</th>
              <th>Status</th>
              <th>Busy</th>
              {!mem && <th>Op</th>}
              <th>{group === 'store' ? 'Vj (base)' : group === 'load' ? 'Vj (base)' : 'Vj'}</th>
              {group !== 'load' && <th>{group === 'store' ? 'Vk (data)' : 'Vk'}</th>}
              <th>Qj</th>
              {group !== 'load' && <th>Qk</th>}
              {(mem || group === 'int') && <th>A</th>}
              <th>Instruction</th>
              <th className="num">Left</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => {
              const isSel = selected && e.instId === selected.id;
              const isDep = e.instId !== null && (relations.producers.has(e.instId) || relations.consumers.has(e.instId));
              return (
                <tr key={e.tag} className={`${e.busy ? 'clickable' : 'free'} ${isSel ? 'sel' : isDep ? 'dep' : ''}`} onClick={() => e.instId && select(e.instId)}>
                  <td className="tag">{e.tag}</td>
                  <td>
                    <span className={`st st-${e.status}`}>{e.status}</span>
                  </td>
                  <td className="mono">{e.busy ? 'yes' : 'no'}</td>
                  {!mem && <td className="mono">{e.op ?? <span className="dash">—</span>}</td>}
                  <td><V v={e.vj} /></td>
                  {group !== 'load' && <td><V v={e.vk} /></td>}
                  <td><Q q={e.qj} /></td>
                  {group !== 'load' && <td><Q q={e.qk} /></td>}
                  {(mem || group === 'int') && <td className="mono">{e.a === null ? <span className="dash">—</span> : mem && e.busy && e.text && e.a !== null ? e.a : e.a}</td>}
                  <td className="mono" style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.text ? `#${e.instId} ${e.text}` : <span className="dash">—</span>}</td>
                  <td className="num mono">{e.remaining ?? <span className="dash">—</span>}</td>
                  <td className="faint" style={{ fontSize: 12, maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis' }} title={e.note ?? undefined}>{e.note ?? ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function StationsPanel({ snap, groups }: { snap: TomasuloSnapshot; groups?: StationGroup[] }) {
  const g = groups ?? (['fpAdd', 'fpMul', 'int', 'load', 'store'] as StationGroup[]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {g.map((k, idx) => (
        <div key={k} style={{ borderTop: idx ? '1px solid var(--border)' : undefined }}>
          <StationTable group={k} entries={snap.stations[k]} />
        </div>
      ))}
      <div style={{ padding: '8px 14px', borderTop: '1px solid var(--border)', fontSize: 11.5 }} className="faint">
        A = effective address for loads/stores (computed at issue, in program order, then checked for clashes), branch target for branches. Vk holds the immediate for ADDI/SUBI. Amber tags (Qj/Qk) are pending producers.
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ pipeline stages */
export function PipelineStages({ snap }: { snap: Extract<Snapshot, { mode: 'pipeline' }> }) {
  const select = useSim((s) => s.select);
  const { selected } = useSimView();
  const stages: PipeStage[] = ['IF', 'ID', 'EX', 'MEM', 'WB'];
  const desc: Record<PipeStage, string> = { IF: 'Fetch', ID: 'Decode / hazards', EX: 'Pipelined units', MEM: 'Data cache', WB: 'Write back' };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 8, padding: 12 }}>
      {stages.map((st, k) => {
        const slots = snap.stages[st];
        return (
          <div key={st} style={{ position: 'relative', border: '1px solid var(--border)', borderRadius: 10, padding: 8, minHeight: 96 }}>
            <div className="row">
              <span className={`ph-${st}`} style={{ width: 8, height: 8, borderRadius: 2 }} />
              <b>{st}</b>
              <span className="faint" style={{ fontSize: 11.5 }}>{desc[st]}</span>
            </div>
            {slots.length === 0 && <div className="faint" style={{ marginTop: 10, fontSize: 12 }}>empty</div>}
            {slots.map((s) => (
              <div
                key={s.instId}
                onClick={() => select(s.instId)}
                style={{
                  marginTop: 6,
                  border: `1px solid ${s.stalled ? 'var(--amber)' : selected?.id === s.instId ? 'var(--accent)' : 'var(--border-strong)'}`,
                  background: s.stalled ? 'var(--amber-soft)' : 'var(--surface-2)',
                  borderRadius: 8,
                  padding: '6px 8px',
                  cursor: 'pointer',
                }}
              >
                <div className="mono" style={{ fontSize: 12 }}>#{s.instId} {s.text}</div>
                <div className="faint" style={{ fontSize: 11 }}>
                  {s.unit ? `${s.unit} unit` : ''}
                  {s.remaining > 0 ? `${s.unit ? ' · ' : ''}${s.remaining} more cycle${s.remaining > 1 ? 's' : ''}` : ''}
                </div>
                {s.note && <div style={{ fontSize: 11, marginTop: 2, color: 'var(--amber)' }}>stall: {s.note}</div>}
              </div>
            ))}
            {k < 4 && <ArrowRight size={14} className="faint hide-sm" style={{ position: 'absolute', right: -11, top: 14 }} />}
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------ registers */
export function RegisterPanel({ regs, prev, kind, compact }: { regs: RegisterFile; prev: RegisterFile | null; kind: 'R' | 'F'; compact?: boolean }) {
  const { selected } = useSimView();
  const [onlyUsed, setOnlyUsed] = useState(!!compact);
  const used = new Set<string>();
  if (selected) {
    if (selected.dest) used.add(selected.dest);
    for (const s of selected.sources) used.add(s.reg);
  }
  const list = regs[kind]
    .map((r, i) => ({ ...r, i, name: `${kind}${i}`, changed: prev ? prev[kind][i].value !== r.value || prev[kind][i].qi !== r.qi : false }))
    .filter((r) => !onlyUsed || Number(r.value) !== 0 || r.qi || used.has(r.name) || r.changed);
  return (
    <div>
      <div className="row" style={{ padding: '8px 12px 0' }}>
        <label className="check" style={{ fontSize: 12 }}>
          <input type="checkbox" checked={onlyUsed} onChange={(e) => setOnlyUsed(e.target.checked)} /> Hide zero, non-pending registers
        </label>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${compact ? 104 : 128}px, 1fr))`, gap: 6, padding: 12 }}>
        {list.map((r) => {
          const hl = used.has(r.name);
          const isDest = selected?.dest === r.name;
          return (
            <div
              key={`${r.name}-${r.value}-${r.qi}`}
              className={r.changed ? 'flash' : ''}
              title={r.qi ? `${r.name} will be produced by ${r.qi}` : `${r.name} = ${r.value}`}
              style={{
                border: `1px solid ${isDest ? 'var(--accent)' : hl ? 'var(--amber)' : r.qi ? 'color-mix(in srgb, var(--amber) 40%, var(--border))' : 'var(--border)'}`,
                borderRadius: 7,
                padding: '5px 8px',
                background: r.qi ? 'var(--amber-soft)' : 'var(--surface-2)',
                minWidth: 0,
              }}
            >
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="mono" style={{ fontSize: 11, color: kind === 'F' ? 'var(--purple)' : 'var(--accent)', fontWeight: 600 }}>{r.name}</span>
                {r.qi && <span className="qtag" style={{ fontSize: 11 }}>{r.qi}</span>}
              </div>
              <div className="mono" style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: r.value === 0 && !r.qi ? 'var(--text-3)' : 'var(--text)' }}>{fmtNum(r.value)}</div>
            </div>
          );
        })}
        {!list.length && <div className="faint" style={{ fontSize: 12 }}>All registers are zero.</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ queue */
export function QueuePanel({ snap }: { snap: TomasuloSnapshot }) {
  const cap = useSim((s) => s.sim?.config.queueSize ?? 0);
  const n = useSim((s) => s.sim?.program.instructions.length ?? 0);
  return (
    <Panel title="Instruction queue" icon={<ListOrdered size={15} />} sub={`${snap.queue.length}/${cap}`} flush>
      {snap.queue.length === 0 ? (
        <Empty title={snap.fetchPC >= n ? 'Queue empty · end of program reached' : 'Queue empty'} />
      ) : (
        <div className="table-wrap" style={{ maxHeight: 230 }}>
          <table className="t">
            <tbody>
              {snap.queue.map((q, k) => (
                <tr key={q.fetchId}>
                  <td style={{ width: 54 }}>{k === 0 ? <Badge tone={q.stalls.length ? 'amber' : 'accent'}>{q.stalls.length ? 'stalled' : 'next'}</Badge> : <span className="faint mono">{k}</span>}</td>
                  <td className="mono faint" style={{ width: 30 }}>{q.pc}</td>
                  <td className="mono">{q.text}</td>
                  <td className="num">
                    {q.predictedTaken !== null && <Badge tone="purple">pred {q.predictedTaken ? 'T' : 'NT'}</Badge>}
                    {q.stalls.length > 0 && <span className="faint" style={{ fontSize: 11.5, marginLeft: 6 }}>{q.stalls.length}c</span>}
                  </td>
                </tr>
              ))}
              {snap.queue[0]?.stalls.at(-1)?.cycle === snap.cycle && (
                <tr>
                  <td colSpan={4} style={{ fontSize: 11.5, color: 'var(--amber)' }}>Why the head cannot issue: {snap.queue[0].stalls.at(-1)!.reason}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <div className="faint" style={{ padding: '6px 14px 10px', fontSize: 11.5, borderTop: '1px solid var(--border)' }}>
        Next fetch: {snap.fetchPC >= n ? 'end of program' : `instruction ${snap.fetchPC}`} (fetch follows the branch predictor)
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------ CDB */
export function CdbPanel({ snap }: { snap: TomasuloSnapshot }) {
  const { sim, c } = useSimView();
  const select = useSim((s) => s.select);
  const history = useMemo(
    () =>
      (sim?.insts ?? [])
        .filter((i) => i.cls !== 'store' && i.cls !== 'branch' && i.writeCycle !== null && i.writeCycle <= c)
        .sort((a, b) => b.writeCycle! - a.writeCycle!)
        .slice(0, 6),
    [sim, c],
  );
  const cdb = snap.cdb;
  const ready = (sim?.insts ?? []).filter((i) => phaseAt(i, c)?.kind === 'wait-cdb');
  return (
    <Panel
      title="Common Data Bus"
      icon={<Bus size={15} />}
      sub="1 bus · the oldest ready instruction publishes first"
    >
      {cdb && cdb.published.length ? (
        <div className="stack" style={{ gap: 8 }}>
          {cdb.published.map((p) => (
            <div key={p.tag} onClick={() => select(p.instId)} style={{ cursor: 'pointer', border: '1px solid color-mix(in srgb, var(--green) 45%, transparent)', background: 'var(--green-soft)', borderRadius: 9, padding: '9px 11px' }}>
              <div className="row">
                <Badge tone="green" dot>
                  Cycle {c} · broadcasting
                </Badge>
                <span className="mono" style={{ marginLeft: 'auto', fontWeight: 600 }}>
                  {p.tag} = {fmtNum(p.value)}
                </span>
              </div>
              <div className="mono" style={{ marginTop: 6, fontSize: 12 }}>#{p.instId} {p.text}</div>
            </div>
          ))}
          {cdb.waiting.length > 0 && (
            <div style={{ border: '1px solid color-mix(in srgb, var(--orange) 45%, transparent)', borderRadius: 9, padding: '8px 11px', background: 'var(--amber-soft)' }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--orange)' }}>Arbitration: {cdb.waiting.length} lost this cycle</div>
              {cdb.waiting.map((w) => (
                <div key={w.tag} className="mono" style={{ fontSize: 12, marginTop: 3, cursor: 'pointer' }} onClick={() => select(w.instId)}>
                  {w.tag} · #{w.instId} {w.text} → retries next cycle
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="faint" style={{ fontSize: 12.5 }}>
          Bus idle in cycle {c}.{ready.length ? '' : ' No completed result is waiting.'}
        </div>
      )}
      {ready.length > 0 && !(cdb && cdb.waiting.length) && (
        <div style={{ marginTop: 8, fontSize: 12 }} className="muted">Waiting for the bus: {ready.map((r) => `#${r.id}`).join(', ')}</div>
      )}
      <div className="divider" />
      <div className="faint" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.06em', fontWeight: 600, marginBottom: 6 }}>Recent broadcasts</div>
      {history.length === 0 ? (
        <div className="faint" style={{ fontSize: 12 }}>None yet.</div>
      ) : (
        history.map((h) => (
          <div key={h.id} className="row mono" style={{ fontSize: 12, padding: '2px 0', cursor: 'pointer' }} onClick={() => select(h.id)}>
            <span className="faint" style={{ width: 34 }}>c{h.writeCycle}</span>
            <span style={{ width: 54, color: 'var(--green)' }}>{h.tag}</span>
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.text}</span>
            <span>{fmtNum(h.result)}</span>
          </div>
        ))
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------ predictor */
export function PredictorPanel({ snap }: { snap: Snapshot }) {
  const program = useSim((s) => s.sim?.program);
  const p = snap.predictor;
  const branches = program?.instructions.filter((i) => i.cls === 'branch') ?? [];
  return (
    <Panel title="2-bit branch predictor" icon={<GitBranch size={15} />} sub={`one counter, starts at ${bits(p.initial)}`}>
      {branches.length === 0 ? (
        <Empty title="No branches in this program" />
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 6 }} title={PREDICTOR_STATE_NAMES[p.counter]}>
            {[0, 1, 2, 3].map((k) => (
              <div key={k} style={{ flex: 1, textAlign: 'center', borderRadius: 8, padding: '6px 0', border: `1px solid ${k === p.counter ? (k >= 2 ? 'var(--green)' : 'var(--amber)') : 'var(--border)'}`, background: k === p.counter ? (k >= 2 ? 'var(--green-soft)' : 'var(--amber-soft)') : 'transparent' }}>
                <div className="mono" style={{ fontWeight: 700 }}>{bits(k)}</div>
                <div className="faint" style={{ fontSize: 10.5 }}>{PREDICTOR_STATE_NAMES[k]}</div>
              </div>
            ))}
          </div>
          <div className="row wrap" style={{ gap: 14, fontSize: 12.5 }}>
            <span>Prediction bits: <b className="mono">{bits(p.counter)}</b></span>
            <span>Next prediction: {p.counter >= 2 ? <Badge tone="green">Taken</Badge> : <Badge>Not taken</Badge>}</span>
            <span>Last outcome: {p.lastOutcome === null ? <span className="dash">—</span> : p.lastOutcome ? 'Taken' : 'Not taken'}</span>
            <span>Last update: {p.lastTransition ? <span className="mono">{bits(p.lastTransition.from)} → {bits(p.lastTransition.to)} (cycle {p.lastTransition.cycle})</span> : <span className="dash">—</span>}</span>
            <span>Resolved: <b className="mono">{p.predictions}</b></span>
            <span>Mispredicted: <b className="mono" style={{ color: p.mispredictions ? 'var(--red)' : undefined }}>{p.mispredictions}</b></span>
          </div>
          <div className="faint" style={{ fontSize: 11.5 }}>Branch{branches.length > 1 ? 'es' : ''}: {branches.map((b) => b.text).join(', ')}. Lecture state diagram: 11 –NT→ 10 –NT→ 00, 00 –T→ 01 –T→ 11, 10 –T→ 11, 01 –NT→ 00.</div>
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------ memory ports */
export function MemPortsPanel({ snap }: { snap: TomasuloSnapshot }) {
  const select = useSim((s) => s.select);
  return (
    <Panel title="Memory ports" icon={<Bus size={15} />} sub={`${snap.memPorts.length}/2 busy · different blocks only`}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {[0, 1].map((k) => {
          const port = snap.memPorts[k];
          return (
            <div key={k} onClick={() => port && select(port.instId)} style={{ cursor: port ? 'pointer' : 'default', border: `1px solid ${port ? 'var(--teal)' : 'var(--border)'}`, background: port ? 'color-mix(in srgb, var(--teal) 10%, transparent)' : 'transparent', borderRadius: 9, padding: '8px 10px', fontSize: 12 }}>
              <b>Port {k + 1}</b>
              {port ? (
                <>
                  <div className="mono" style={{ marginTop: 4 }}>#{port.instId} {port.text}</div>
                  <div className="faint">addr {port.address} · block {port.blocks.join(', ')} · {port.hit ? 'hit' : 'miss'} · cycles {port.start}–{port.end}</div>
                </>
              ) : (
                <div className="faint" style={{ marginTop: 4 }}>free</div>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------ event log */
const FILTERS: { id: string; label: string; types: EventType[] }[] = [
  { id: 'all', label: 'All', types: [] },
  { id: 'issue', label: 'Issue', types: ['issue', 'fetch'] },
  { id: 'exec', label: 'Execute', types: ['exec-start', 'exec-end', 'address', 'writeback'] },
  { id: 'mem', label: 'Memory', types: ['mem-start', 'cache-hit', 'cache-miss', 'evict', 'forward', 'mem-stall', 'commit'] },
  { id: 'cdb', label: 'CDB', types: ['cdb', 'cdb-conflict'] },
  { id: 'branch', label: 'Branch', types: ['branch', 'mispredict', 'flush'] },
  { id: 'stall', label: 'Stalls', types: ['stall', 'mem-stall', 'cdb-conflict'] },
];

const EVENT_TONE: Partial<Record<EventType, string>> = {
  issue: 'var(--indigo)', 'exec-start': 'var(--accent)', 'exec-end': 'var(--accent)', address: 'var(--accent)', cdb: 'var(--green)', commit: 'var(--green)', writeback: 'var(--green)',
  'cache-hit': 'var(--teal)', 'cache-miss': 'var(--orange)', evict: 'var(--orange)', forward: 'var(--teal)', 'mem-start': 'var(--teal)', 'mem-stall': 'var(--amber)',
  stall: 'var(--amber)', 'cdb-conflict': 'var(--orange)', branch: 'var(--purple)', mispredict: 'var(--red)', flush: 'var(--red)', error: 'var(--red)', done: 'var(--green)',
};

export function EventLog({ events, cycle, height = 340, onlyCurrentDefault = false }: { events: SimEvent[]; cycle: number; height?: number; onlyCurrentDefault?: boolean }) {
  const select = useSim((s) => s.select);
  const [filter, setFilter] = useState('all');
  const [onlyCurrent, setOnlyCurrent] = useState(onlyCurrentDefault);
  const f = FILTERS.find((x) => x.id === filter)!;
  const list = events.filter((e) => e.cycle <= cycle && (!onlyCurrent || e.cycle === cycle) && (filter === 'all' || f.types.includes(e.type))).slice(-400).reverse();
  return (
    <Panel
      title="Event log"
      icon={<ScrollText size={15} />}
      sub={`${events.filter((e) => e.cycle === cycle).length} events in cycle ${cycle}`}
      actions={
        <label className="check" style={{ fontSize: 12 }}>
          <input type="checkbox" checked={onlyCurrent} onChange={(e) => setOnlyCurrent(e.target.checked)} /> this cycle
        </label>
      }
      flush
    >
      <div className="row wrap" style={{ padding: '8px 12px', gap: 4, borderBottom: '1px solid var(--border)' }}>
        {FILTERS.map((x) => (
          <button key={x.id} className={`btn sm ${filter === x.id ? '' : 'ghost'}`} onClick={() => setFilter(x.id)}>
            {x.label}
          </button>
        ))}
      </div>
      <div style={{ maxHeight: height, overflow: 'auto', padding: '4px 0' }}>
        {list.length === 0 && <div className="faint" style={{ padding: 14, fontSize: 12.5 }}>No events{onlyCurrent ? ' in this cycle' : ''}.</div>}
        {list.map((e, k) => (
          <div
            key={k}
            onClick={() => e.instId && select(e.instId)}
            style={{ display: 'grid', gridTemplateColumns: '52px 1fr', gap: 8, padding: '5px 12px', fontSize: 12.5, cursor: e.instId ? 'pointer' : 'default', background: e.cycle === cycle ? 'var(--accent-soft)' : undefined, borderLeft: `2px solid ${EVENT_TONE[e.type] ?? 'var(--border-strong)'}` }}
          >
            <span className="mono faint" style={{ fontSize: 11.5 }}>
              <Clock3 size={11} style={{ verticalAlign: -1, marginRight: 3 }} />
              {e.cycle}
            </span>
            <span style={{ color: e.type === 'error' ? 'var(--red)' : 'var(--text)' }}>{e.message}</span>
          </div>
        ))}
      </div>
    </Panel>
  );
}

export function phaseLabelAt(inst: DynInst, c: number): string {
  const p = phaseAt(inst, c);
  return p ? PHASE_META[p.kind].label : '';
}
