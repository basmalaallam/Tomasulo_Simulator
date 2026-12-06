import { X, ArrowUpRight, ArrowDownLeft } from 'lucide-react';
import { fmtNum, hex } from '../../engine/common';
import { OPCODES } from '../../engine/isa';
import { useSim } from '../../store/simStore';
import { useSimView } from '../../hooks/useSimView';
import { at, instStatusAt, PHASE_META } from '../../utils/view';
import { Badge } from '../common/ui';

export function InstDrawer() {
  const { sim, selected: inst, c, relations } = useSimView();
  const select = useSim((s) => s.select);
  if (!sim || !inst) return null;
  const st = instStatusAt(inst, c);
  const mode = sim.mode;
  const row = (label: string, v: React.ReactNode) => (
    <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: 8, padding: '4px 0', fontSize: 12.5 }}>
      <span className="faint">{label}</span>
      <span>{v}</span>
    </div>
  );
  const cyc = (v: number | null) => (at(v, c) === null ? <span className="dash">{v !== null ? `— (cycle ${v} is in the future)` : '—'}</span> : <span className="mono">cycle {v}</span>);
  const consumers = sim.insts.filter((i) => relations.consumers.has(i.id));
  // collapse consecutive identical phases into ranges
  const phases: { from: number; to: number; kind: (typeof inst.phases)[number]['kind']; detail?: string }[] = [];
  for (const p of inst.phases) {
    if (p.cycle > c) break;
    const last = phases[phases.length - 1];
    const same = last && last.kind === p.kind && last.to === p.cycle - 1 && (last.detail === p.detail || p.kind === 'exec');
    if (same) {
      last.to = p.cycle;
      last.detail = p.kind === 'exec' ? undefined : p.detail;
    } else phases.push({ from: p.cycle, to: p.cycle, kind: p.kind, detail: p.kind === 'exec' ? undefined : p.detail });
  }
  return (
    <aside
      style={{ position: 'fixed', right: 14, top: 66, bottom: 14, width: 'min(420px, calc(100vw - 28px))', zIndex: 50, display: 'flex', flexDirection: 'column', boxShadow: '0 24px 60px -18px rgba(0,0,0,.55)' }}
      className="panel"
      aria-label="Instruction details"
    >
      <header className="panel-head">
        <div style={{ minWidth: 0 }}>
          <div className="faint" style={{ fontSize: 11.5 }}>Dynamic instruction #{inst.id} · static PC {inst.pc}</div>
          <div className="mono" style={{ fontWeight: 650, fontSize: 14.5 }}>{inst.text}</div>
        </div>
        <div className="panel-actions">
          <Badge tone={st.tone}>{st.label}</Badge>
          <button className="icon-btn sm" onClick={() => select(null)} aria-label="Close details">
            <X size={15} />
          </button>
        </div>
      </header>
      <div style={{ overflow: 'auto', padding: '10px 14px 16px' }}>
        <div className="faint" style={{ fontSize: 12, marginBottom: 8 }}>{OPCODES[inst.opcode].description}</div>
        {mode === 'tomasulo' && row('Station / buffer', <span className="mono">{inst.tag}</span>)}
        {mode === 'pipeline' && row('Fetched (IF)', cyc(inst.fetchCycle))}
        {row(mode === 'tomasulo' ? 'Issued' : 'Decoded (ID)', cyc(inst.issueCycle))}
        {inst.stallCycles > 0 && row(mode === 'tomasulo' ? 'Issue stall' : 'Stall cycles', <span className="mono" style={{ color: 'var(--amber)' }}>{inst.stallCycles} cycle(s)</span>)}
        {(inst.cls === 'load' || inst.cls === 'store') && mode === 'tomasulo' && row('Address stage', at(inst.addrStart, c) !== null ? <span className="mono">{inst.addrStart}–{at(inst.addrEnd, c) ?? '…'}</span> : <span className="dash">—</span>)}
        {!(mode === 'tomasulo' && (inst.cls === 'load' || inst.cls === 'store')) && row('Execute', at(inst.execStart, c) !== null ? <span className="mono">cycles {inst.execStart}–{at(inst.execEnd, c) ?? '…'}</span> : <span className="dash">—</span>)}
        {(inst.cls === 'load' || inst.cls === 'store') && row('Memory access', at(inst.memStart, c) !== null ? <span className="mono">cycles {inst.memStart}–{at(inst.memEnd, c) ?? '…'}</span> : <span className="dash">—</span>)}
        {inst.cls !== 'branch' && row(inst.cls === 'store' && mode === 'tomasulo' ? 'Commit to memory' : mode === 'tomasulo' ? 'Write result (CDB)' : 'Write back', cyc(inst.writeCycle))}
        {inst.flushedCycle !== null && at(inst.flushedCycle, c) !== null && row('Flushed', <span style={{ color: 'var(--red)' }}>cycle {inst.flushedCycle} by branch #{inst.flushedBy}</span>)}

        <div className="divider" />
        <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 6 }}>Operands & dependencies</div>
        {inst.sources.length === 0 && <div className="faint" style={{ fontSize: 12.5 }}>No register operands.</div>}
        {inst.sources.map((s, k) => (
          <div key={k} className="row" style={{ fontSize: 12.5, padding: '3px 0' }}>
            <ArrowDownLeft size={14} className="faint" />
            <span className="mono" style={{ width: 40 }}>{s.reg}</span>
            {s.producerId ? (
              <>
                <span className="muted">from</span>
                <button className="btn sm" onClick={() => select(s.producerId)}>
                  #{s.producerId} {sim.insts[s.producerId - 1]?.text}
                </button>
                {s.tag && <span className="qtag">{s.tag}</span>}
                <Badge tone="amber">RAW</Badge>
              </>
            ) : (
              <span className="muted">{mode === 'tomasulo' ? 'value read from register file at issue' : 'value from register file'}</span>
            )}
          </div>
        ))}
        {inst.dest && row('Destination', <span className="mono">{inst.dest}{mode === 'tomasulo' && inst.dest !== 'R0' ? ` (renamed to ${inst.tag})` : ''}</span>)}
        {consumers.length > 0 && (
          <div style={{ marginTop: 6 }}>
            <div className="faint" style={{ fontSize: 12, marginBottom: 4 }}>Consumers of this result</div>
            <div className="row wrap" style={{ gap: 4 }}>
              {consumers.map((u) => (
                <button key={u.id} className="btn sm" onClick={() => select(u.id)}>
                  <ArrowUpRight size={12} /> #{u.id} {u.text}
                </button>
              ))}
            </div>
          </div>
        )}

        {(inst.cls === 'load' || inst.cls === 'store' || inst.cls === 'branch' || inst.result !== null) && <div className="divider" />}
        {inst.address !== null && at(inst.addrEnd ?? inst.execStart, c) !== null && row('Effective address', <span className="mono">{inst.address} ({hex(inst.address)})</span>)}
        {at(inst.memStart, c) !== null && row('Data source', inst.forwardedFrom ? <span>forwarded from store <button className="btn sm" onClick={() => select(inst.forwardedFrom)}>#{inst.forwardedFrom}</button></span> : inst.cacheHit ? <Badge tone="teal">cache hit</Badge> : <Badge tone="amber">cache miss</Badge>)}
        {inst.cls !== 'branch' && inst.result !== null && at(inst.completedCycle ?? inst.memStart ?? inst.execStart, c) !== null && row(inst.cls === 'store' ? 'Stored value' : 'Result', <span className="mono">{fmtNum(inst.result)}</span>)}
        {inst.cls === 'branch' && (
          <>
            {row('Prediction', <Badge tone="purple">{inst.predictedTaken ? 'Taken' : 'Not taken'}</Badge>)}
            {at(inst.execEnd, c) !== null && inst.actualTaken !== null
              ? row('Outcome', <span>{inst.actualTaken ? 'Taken' : 'Not taken'} {inst.mispredicted ? <Badge tone="red">mispredicted → flush</Badge> : <Badge tone="green">correct</Badge>}</span>)
              : row('Outcome', <span className="dash">unresolved</span>)}
          </>
        )}

        <div className="divider" />
        <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 6 }}>Cycle-by-cycle history</div>
        {phases.map((p) => (
          <div key={p.from} style={{ display: 'grid', gridTemplateColumns: '64px 12px 1fr', gap: 8, alignItems: 'start', padding: '3px 4px', fontSize: 12.5, background: p.to === c ? 'var(--accent-soft)' : undefined, borderRadius: 4 }}>
            <span className="mono faint">{p.from === p.to ? `c${p.from}` : `c${p.from}–${p.to}`}</span>
            <span className={`ph-${p.kind}`} style={{ width: 10, height: 10, borderRadius: 3, marginTop: 4 }} />
            <span>
              <b style={{ fontWeight: 560 }}>{PHASE_META[p.kind].label}</b>
              {p.detail && <span className="muted"> — {p.detail}</span>}
            </span>
          </div>
        ))}
      </div>
    </aside>
  );
}
