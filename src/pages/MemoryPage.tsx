import { useMemo, useState } from 'react';
import { Database, HardDrive, History, Search, Target } from 'lucide-react';
import { useSimView } from '../hooks/useSimView';
import { useSim } from '../store/simStore';
import { createMemory, loadValue } from '../engine/memory/memory';
import { createCache } from '../engine/cache/cache';
import { fmtNum, hex } from '../engine/common';
import { MEM_WIDTH } from '../engine/isa';
import type { CacheState, MemKind } from '../engine/types';
import { Badge, Kpi, Panel } from '../components/common/ui';
import { ControlBar } from '../components/simulation/ControlBar';

function bytesHex(mem: Uint8Array, from: number, n: number) {
  const out: string[] = [];
  for (let i = from; i < Math.min(from + n, mem.length); i++) out.push(mem[i].toString(16).padStart(2, '0').toUpperCase());
  return out.join(' ');
}

export function CachePanel({ cache, memory, cycle }: { cache: CacheState; memory: Uint8Array; cycle: number }) {
  const bs = cache.blockSize;
  const lru = [...cache.lines].filter((l) => l.valid).sort((a, b) => a.lastUsed - b.lastUsed);
  return (
    <Panel title="Data cache" icon={<Database size={15} />} sub={`fully associative · ${cache.numLines} lines × ${bs} B · LRU`} flush>
      <div className="grid cols-4" style={{ padding: 12, gap: 8 }}>
        <Kpi label="Accesses" value={cache.accesses} foot={`${cache.hits} hits · ${cache.misses} misses`} />
        <Kpi label="Hit rate" value={cache.accesses ? `${((cache.hits / cache.accesses) * 100).toFixed(1)}%` : '—'} foot="per access (all blocks must hit)" />
        <Kpi label="Valid lines" value={`${cache.lines.filter((l) => l.valid).length}/${cache.numLines}`} foot="cache starts empty" />
        <Kpi label="Evictions" value={cache.evictions} foot="LRU replacement" />
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Line</th>
              <th>Valid</th>
              <th className="num">Block</th>
              <th>Address range</th>
              <th>Data (from memory, write-through)</th>
              <th className="num">Loaded</th>
              <th>Last access</th>
              <th className="num">LRU rank</th>
              <th className="num">Hits</th>
            </tr>
          </thead>
          <tbody>
            {cache.lines.map((l) => {
              const rank = lru.indexOf(l);
              const fresh = l.lastAccessCycle === cycle;
              return (
                <tr key={l.index} className={l.valid ? '' : 'free'} style={fresh ? { background: l.lastAccess === 'hit' ? 'var(--teal-soft)' : 'var(--amber-soft)' } : undefined}>
                  <td className="mono">{l.index}</td>
                  <td>{l.valid ? <Badge tone="green">valid</Badge> : <Badge>empty</Badge>}</td>
                  <td className="num mono">{l.valid ? l.block : '—'}</td>
                  <td className="mono">{l.valid ? `${hex(l.block * bs)} – ${hex(l.block * bs + bs - 1)}` : '—'}</td>
                  <td className="mono" style={{ fontSize: 11.5, maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis' }}>{l.valid ? bytesHex(memory, l.block * bs, Math.min(bs, 16)) + (bs > 16 ? ' …' : '') : ''}</td>
                  <td className="num mono">{l.valid ? `c${l.loadedCycle}` : '—'}</td>
                  <td>{l.lastAccess ? <span className="mono" style={{ color: l.lastAccess === 'hit' ? 'var(--teal)' : 'var(--orange)' }}>{l.lastAccess} @ c{l.lastAccessCycle}{l.readyCycle > cycle ? ` (fill until c${l.readyCycle})` : ''}</span> : '—'}</td>
                  <td className="num mono">{l.valid ? (rank === 0 && lru.length === cache.numLines ? `${rank + 1} (victim)` : rank + 1) : '—'}</td>
                  <td className="num mono">{l.valid ? l.hits : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/** 'bits' shows each byte in binary, one double (8 bytes) per row. */
type ViewKind = 'bytes' | 'bits' | MemKind;

export function MemoryPage() {
  const { sim, snap, prev, c } = useSimView();
  const config = useSim((s) => s.config);
  const select = useSim((s) => s.select);
  // Before Start the page previews the initial memory. An invalid configuration
  // (e.g. course values with less than 80 bytes) is shown as an error, not as a partial image.
  const { memory, previewError } = useMemo(() => {
    if (snap) return { memory: snap.memory, previewError: null };
    try {
      return { memory: createMemory(config.memorySize, config.initialMemory, config.randomMemory, config.memorySeed), previewError: null };
    } catch (e) {
      return { memory: new Uint8Array(0), previewError: e instanceof Error ? e.message : String(e) };
    }
  }, [snap, config]);
  const cache = useMemo(() => snap?.cache ?? createCache(config.cache), [snap, config]);
  const [start, setStart] = useState(0);
  const [view, setView] = useState<ViewKind>('bytes');

  // addresses touched by the program up to the viewed cycle
  const accesses = useMemo(() => {
    if (!sim) return [];
    return sim.insts
      .filter((i) => (i.cls === 'load' || i.cls === 'store') && i.address !== null && i.memStart !== null && i.memStart <= c)
      .map((i) => ({ inst: i, kind: sim.program.instructions[i.pc].memKind! }));
  }, [sim, c]);
  const touched = useMemo(() => {
    const s = new Set<number>();
    for (const a of accesses) for (let k = 0; k < MEM_WIDTH[a.kind]; k++) s.add(a.inst.address! + k);
    for (const m of config.initialMemory) for (let k = 0; k < MEM_WIDTH[m.kind]; k++) s.add(m.address + k);
    return s;
  }, [accesses, config]);
  const relevant = useMemo(() => {
    const map = new Map<string, { address: number; kind: MemKind; last: string }>();
    for (const m of config.initialMemory) if (m.kind !== 'byte') map.set(`${m.address}:${m.kind}`, { address: m.address, kind: m.kind, last: 'initialised' });
    for (const a of accesses) map.set(`${a.inst.address}:${a.kind}`, { address: a.inst.address!, kind: a.kind, last: `${a.inst.cls === 'load' ? 'read' : 'written'} by #${a.inst.id} (c${a.inst.memStart})` });
    return [...map.values()].sort((a, b) => a.address - b.address);
  }, [accesses, config]);
  const cacheEvents = (sim?.events ?? []).filter((e) => e.cycle <= c && (e.type === 'cache-hit' || e.type === 'cache-miss' || e.type === 'evict' || e.type === 'forward' || e.type === 'commit'));

  const rowBytes = view === 'bits' ? 8 : 16;
  const rows = view === 'bits' ? 16 : 16;
  const step = view === 'bytes' || view === 'bits' ? 1 : MEM_WIDTH[view];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Cache & memory</h1>
          <p className="page-desc">Byte-addressable main memory (one byte per address, little-endian) and the fully associative data cache, at the selected cycle.</p>
        </div>
      </div>
      <div className="stack">
        {sim && <ControlBar />}
        {!sim && <div className="callout info"><Database size={15} /> No simulation loaded: showing the initial memory image and the empty cache.</div>}
        {previewError && <div className="callout err"><Database size={15} /> Invalid memory configuration: {previewError}</div>}
        <CachePanel cache={cache} memory={memory} cycle={c} />

        <div className="grid cols-2" style={{ alignItems: 'start' }}>
          <Panel title="Relevant addresses" icon={<Target size={15} />} sub="initialised or accessed by the program" flush>
            {relevant.length === 0 ? (
              <div className="panel-body faint">No memory accesses yet.</div>
            ) : (
              <div className="table-wrap" style={{ maxHeight: 360 }}>
                <table className="t">
                  <thead>
                    <tr><th>Address</th><th>Type</th><th className="num">Value</th><th>Block</th><th>Last activity</th></tr>
                  </thead>
                  <tbody>
                    {relevant.map((r) => (
                      <tr key={`${r.address}:${r.kind}`} className="clickable" onClick={() => setStart(Math.floor(r.address / 16) * 16)}>
                        <td className="mono">{r.address} <span className="faint">({hex(r.address)})</span></td>
                        <td className="faint">{r.kind}</td>
                        <td className="num mono">{r.address + MEM_WIDTH[r.kind] <= memory.length ? fmtNum(loadValue(memory, r.address, r.kind)) : '—'}</td>
                        <td className="mono faint">{Math.floor(r.address / cache.blockSize)}</td>
                        <td className="faint" style={{ fontSize: 12 }}>{r.last}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel title="Cache & memory events" icon={<History size={15} />} sub={`${cacheEvents.length} up to cycle ${c}`} flush>
            <div style={{ maxHeight: 360, overflow: 'auto' }}>
              {cacheEvents.length === 0 && <div className="panel-body faint">No cache activity yet.</div>}
              {[...cacheEvents].reverse().map((e, k) => (
                <div key={k} onClick={() => e.instId && select(e.instId)} style={{ display: 'grid', gridTemplateColumns: '46px 64px 1fr', gap: 8, padding: '6px 14px', borderBottom: '1px solid var(--border)', fontSize: 12.5, cursor: 'pointer' }}>
                  <span className="mono faint">c{e.cycle}</span>
                  <span>
                    <Badge tone={e.type === 'cache-hit' ? 'teal' : e.type === 'cache-miss' ? 'amber' : e.type === 'evict' ? 'red' : e.type === 'forward' ? 'purple' : 'green'}>
                      {e.type === 'cache-hit' ? 'hit' : e.type === 'cache-miss' ? 'miss' : e.type === 'evict' ? 'evict' : e.type === 'forward' ? 'fwd' : 'store'}
                    </Badge>
                  </span>
                  <span>{e.message}</span>
                </div>
              ))}
            </div>
          </Panel>
        </div>

        <Panel
          title="Memory inspector"
          icon={<HardDrive size={15} />}
          sub={`${memory.length} bytes`}
          actions={
            <>
              <Search size={14} className="faint" />
              <input className="input mono" style={{ width: 110, height: 28 }} type="number" min={0} step={16} value={start} onChange={(e) => setStart(Math.max(0, Math.min(memory.length - rowBytes, Number(e.target.value) || 0)))} aria-label="Start address" />
              <div className="seg">
                {(['bytes', 'bits', 'word', 'dword', 'double'] as ViewKind[]).map((v) => (
                  <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v}</button>
                ))}
              </div>
            </>
          }
          flush
        >
          <div className="table-wrap">
            <table className="t mono" style={{ fontSize: 12 }}>
              <thead>
                <tr>
                  <th>Address</th>
                  {Array.from({ length: rowBytes / step }, (_, k) => (
                    <th key={k} className="num">+{(k * step).toString(16).toUpperCase()}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: rows }, (_, r) => {
                  const base = start + r * rowBytes;
                  if (base >= memory.length) return null;
                  return (
                    <tr key={base}>
                      <td className="faint">{hex(base)} <span style={{ opacity: 0.6 }}>({base})</span></td>
                      {Array.from({ length: rowBytes / step }, (_, k) => {
                        const a = base + k * step;
                        if (a + step > memory.length) return <td key={k} />;
                        let changed = false;
                        let isTouched = false;
                        for (let b = 0; b < step; b++) {
                          if (prev && prev.memory[a + b] !== memory[a + b]) changed = true;
                          if (touched.has(a + b)) isTouched = true;
                        }
                        const val =
                          view === 'bytes' ? memory[a].toString(16).padStart(2, '0').toUpperCase()
                          : view === 'bits' ? memory[a].toString(2).padStart(8, '0')
                          : fmtNum(loadValue(memory, a, view));
                        return (
                          <td key={k} className={`num ${changed ? 'flash' : ''}`} style={{ color: isTouched ? 'var(--text)' : 'var(--text-3)', background: changed ? 'var(--green-soft)' : isTouched ? 'var(--accent-soft)' : undefined }}>
                            {val}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="row faint" style={{ padding: '8px 14px', fontSize: 11.5, gap: 14 }}>
            <span><i style={{ display: 'inline-block', width: 10, height: 10, background: 'var(--accent-soft)', borderRadius: 2, marginRight: 6 }} />initialised / accessed</span>
            <span><i style={{ display: 'inline-block', width: 10, height: 10, background: 'var(--green-soft)', borderRadius: 2, marginRight: 6 }} />changed in this cycle</span>
          </div>
        </Panel>
      </div>
    </div>
  );
}
