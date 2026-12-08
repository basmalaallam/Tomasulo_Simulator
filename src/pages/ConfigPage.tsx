import { useMemo } from 'react';
import { AlertTriangle, Boxes, Database, Lock, MemoryStick, Plus, RotateCcw, Settings2, Timer, Trash2, Cpu } from 'lucide-react';
import { NumberField, Panel } from '../components/common/ui';
import { useSim } from '../store/simStore';
import { validateConfig } from '../engine/config';
import { GROUP_LABEL, LATENCY_LABEL } from '../engine/isa';
import { PREDICTOR_STATE_NAMES } from '../engine/branchPredictor/predictor';
import type { LatencyKey, MemInitKind, StationGroup } from '../engine/types';

const MEM_KINDS: { id: MemInitKind; label: string }[] = [
  { id: 'double', label: 'double (8 B, L.D)' },
  { id: 'dword', label: 'int64 (8 B, LD)' },
  { id: 'word', label: 'int32 (4 B, LW)' },
  { id: 'byte', label: 'byte (1 B)' },
];

export function ConfigPage() {
  const { config, updateConfig, resetConfig, sim, reset } = useSim();
  const locked = !!sim;
  const issues = useMemo(() => validateConfig(config), [config]);
  const err = (field: string) => issues.find((i) => i.field === field)?.message;
  const resetBtn = (section: Parameters<typeof resetConfig>[0]) => (
    <button className="btn sm ghost" disabled={locked} onClick={() => resetConfig(section)} title="Reset this section to defaults">
      <RotateCcw size={13} /> Defaults
    </button>
  );
  const lines = config.cache.blockSize > 0 ? config.cache.size / config.cache.blockSize : 0;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Configuration</h1>
          <p className="page-desc">Every value here is read by the engine when a simulation starts. Invalid values are rejected and block the start.</p>
        </div>
        <button className="btn" disabled={locked} onClick={() => resetConfig('all')}>
          <RotateCcw size={15} /> Reset all to defaults
        </button>
      </div>

      {locked && (
        <div className="callout warn" style={{ marginBottom: 14 }}>
          <Lock size={16} />
          <div style={{ flex: 1 }}>Configuration is locked while a simulation is loaded. Reset the simulation to change it.</div>
          <button className="btn sm" onClick={reset}>
            <RotateCcw size={13} /> Reset simulation
          </button>
        </div>
      )}
      {issues.length > 0 && (
        <div className="callout err" style={{ marginBottom: 14 }}>
          <AlertTriangle size={16} />
          <div>
            <b>{issues.length} invalid setting{issues.length > 1 ? 's' : ''}.</b> {issues.map((i) => i.message).join(' · ')}
          </div>
        </div>
      )}

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <Panel title="Execution latencies" icon={<Timer size={15} />} sub="cycles in the execute stage" actions={resetBtn('latencies')}>
          <div className="grid cols-2" style={{ gap: 12 }}>
            {(Object.keys(config.latencies) as LatencyKey[]).map((k) => (
              <NumberField
                key={k}
                label={LATENCY_LABEL[k]}
                value={config.latencies[k]}
                suffix="cycles"
                disabled={locked}
                error={err(`latencies.${k}`)}
                onChange={(v) => updateConfig((c) => (c.latencies[k] = v))}
              />
            ))}
          </div>
          <div className="callout info" style={{ marginTop: 12 }}>
            <Settings2 size={15} />
            <div>Loads and stores have no latency of their own: their execution time is the data cache time, <b>hit latency</b> on a hit and <b>hit latency + miss penalty</b> on a miss. In Tomasulo the address is computed at issue; in the pipeline it takes the 1-cycle EX stage.</div>
          </div>
        </Panel>

        <Panel title="Reservation stations & buffers" icon={<Boxes size={15} />} sub="entries per group" actions={resetBtn('stations')}>
          <div className="grid cols-2" style={{ gap: 12 }}>
            {(Object.keys(config.stations) as StationGroup[]).map((k) => (
              <NumberField key={k} label={GROUP_LABEL[k]} value={config.stations[k]} suffix="entries" disabled={locked} error={err(`stations.${k}`)} onChange={(v) => updateConfig((c) => (c.stations[k] = v))} />
            ))}
            <NumberField label="Instruction queue" value={config.queueSize} suffix="entries" disabled={locked} error={err('queueSize')} help="Fetched instructions waiting to issue" onChange={(v) => updateConfig((c) => (c.queueSize = v))} />
          </div>
          <div className="faint" style={{ fontSize: 12, marginTop: 10 }}>Branches (BNE/BEQ) and ADDI/SUBI share the integer stations. Tags are named Add1, Mul1, Int1, Load1, Store1…</div>
        </Panel>

        <Panel title="Data cache" icon={<Database size={15} />} sub="fully associative · LRU · write-through + write-allocate" actions={resetBtn('cache')}>
          <div className="grid cols-2" style={{ gap: 12 }}>
            <NumberField label="Total cache size" value={config.cache.size} suffix="bytes" disabled={locked} error={err('cache.size')} onChange={(v) => updateConfig((c) => (c.cache.size = v))} />
            <NumberField label="Block size" value={config.cache.blockSize} suffix="bytes" disabled={locked} error={err('cache.blockSize')} help="Power of two" onChange={(v) => updateConfig((c) => (c.cache.blockSize = v))} />
            <NumberField label="Hit latency" value={config.cache.hitLatency} suffix="cycles" disabled={locked} error={err('cache.hitLatency')} onChange={(v) => updateConfig((c) => (c.cache.hitLatency = v))} />
            <NumberField label="Miss penalty" value={config.cache.missPenalty} suffix="cycles" disabled={locked} error={err('cache.missPenalty')} help="Miss time = hit latency + penalty" onChange={(v) => updateConfig((c) => (c.cache.missPenalty = v))} />
          </div>
          <div className="faint" style={{ fontSize: 12, marginTop: 10 }}>
            {Number.isInteger(lines) && lines > 0 ? `${lines} line${lines > 1 ? 's' : ''}; block number = ⌊address / ${config.cache.blockSize}⌋. The cache starts empty and only data accesses use it.` : 'Cache size must be a multiple of the block size.'}
          </div>
        </Panel>

        <Panel title="Machine options" icon={<Cpu size={15} />} actions={resetBtn('other')}>
          <div className="grid cols-2" style={{ gap: 12 }}>
            <label className="field">
              <span className="field-label">Prediction bits at start</span>
              <select className="select" disabled={locked} value={config.predictorInitial} onChange={(e) => updateConfig((c) => (c.predictorInitial = Number(e.target.value)))}>
                {PREDICTOR_STATE_NAMES.map((n, i) => (
                  <option key={n} value={i}>{i.toString(2).padStart(2, '0')} · {n}{i === 3 ? ' (required)' : ''}</option>
                ))}
              </select>
              <span className="field-help">The project requires 11 (Strongly Taken)</span>
            </label>
            <label className="field">
              <span className="field-label">Initial memory contents</span>
              <select className="select" disabled={locked} value={config.randomMemory} onChange={(e) => updateConfig((c) => (c.randomMemory = e.target.value as typeof c.randomMemory))}>
                <option value="course">Course values: bytes 0-79 = 4, 2, 3, 6, 5, 10, 7, 8, 9, 9 (doubles), rest 0</option>
                <option value="double">Random 1-10 as doubles (one per 8 bytes, for L.D)</option>
                <option value="word">Random 1-10 as 32-bit integers (one per 4 bytes, for LW)</option>
                <option value="zero">All zero</option>
              </select>
              <span className="field-help">The updated clarifications require the course values. Values in "Initial memory values" below override them</span>
            </label>
            <NumberField label="Random seed" value={config.memorySeed} disabled={locked || config.randomMemory === 'zero' || config.randomMemory === 'course'} error={err('memorySeed')} help="Same seed = same memory (both architectures use it)" onChange={(v) => updateConfig((c) => (c.memorySeed = v))} />
            <NumberField label="Memory size" value={config.memorySize} suffix="bytes" disabled={locked} error={err('memorySize')} onChange={(v) => updateConfig((c) => (c.memorySize = v))} />
            <NumberField label="Safety cycle limit" value={config.maxCycles} suffix="cycles" disabled={locked} error={err('maxCycles')} help="Stops runaway loops" onChange={(v) => updateConfig((c) => (c.maxCycles = v))} />
          </div>
        </Panel>

        <Panel title="Initial register values" icon={<MemoryStick size={15} />} sub="R0 is hard-wired to 0" actions={resetBtn('registers')} style={{ gridColumn: '1 / -1' }}>
          {(['F', 'R'] as const).map((kind) => (
            <div key={kind} style={{ marginBottom: 12 }}>
              <div className="field-label" style={{ marginBottom: 6 }}>{kind === 'F' ? 'Floating-point registers (F0–F31)' : 'Integer registers (R0–R31)'}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8 }}>
                {Array.from({ length: 32 }, (_, i) => (
                  <NumberField
                    key={i}
                    compact
                    label={<span className="mono" style={{ color: kind === 'F' ? 'var(--purple)' : 'var(--accent)' }}>{kind}{i}</span>}
                    value={config.initialRegisters[kind][i] ?? 0}
                    integer={kind === 'R'}
                    disabled={locked || (kind === 'R' && i === 0)}
                    error={err(`initialRegisters.${kind}.${i}`)}
                    onChange={(v) =>
                      updateConfig((c) => {
                        if (v === 0) delete c.initialRegisters[kind][i];
                        else c.initialRegisters[kind][i] = v;
                      })
                    }
                  />
                ))}
              </div>
            </div>
          ))}
        </Panel>

        <Panel
          title="Initial memory"
          icon={<Database size={15} />}
          sub="little-endian, byte addressed"
          style={{ gridColumn: '1 / -1' }}
          actions={
            <>
              <button className="btn sm" disabled={locked} onClick={() => updateConfig((c) => c.initialMemory.push({ address: (c.initialMemory.at(-1)?.address ?? -8) + 8, kind: 'double', value: 0 }))}>
                <Plus size={13} /> Add value
              </button>
              {resetBtn('memory')}
            </>
          }
        >
          {config.initialMemory.length === 0 ? (
            <div className="faint">All memory bytes start at 0. Add values to give loads meaningful data.</div>
          ) : (
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr><th style={{ width: 160 }}>Address (bytes)</th><th style={{ width: 220 }}>Type</th><th>Value</th><th /></tr>
                </thead>
                <tbody>
                  {config.initialMemory.map((m, i) => (
                    <tr key={i}>
                      <td>
                        <NumberField label="" value={m.address} disabled={locked} error={err(`initialMemory.${i}`)} onChange={(v) => updateConfig((c) => (c.initialMemory[i].address = v))} />
                      </td>
                      <td>
                        <select className="select" disabled={locked} value={m.kind} onChange={(e) => updateConfig((c) => (c.initialMemory[i].kind = e.target.value as MemInitKind))}>
                          {MEM_KINDS.map((k) => (
                            <option key={k.id} value={k.id}>{k.label}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <NumberField label="" value={m.value} integer={m.kind !== 'double'} disabled={locked} onChange={(v) => updateConfig((c) => (c.initialMemory[i].value = v))} />
                      </td>
                      <td className="num">
                        <button className="icon-btn sm" disabled={locked} onClick={() => updateConfig((c) => c.initialMemory.splice(i, 1))} aria-label="Remove memory value">
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
