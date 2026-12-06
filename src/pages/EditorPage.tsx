import { useMemo, useRef } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileCode2, FolderOpen, ListTree, Lock, Rocket, RotateCcw, BookOpen } from 'lucide-react';
import { CodeEditor } from '../components/editor/CodeEditor';
import { Badge, Panel } from '../components/common/ui';
import { useSim } from '../store/simStore';
import { parseProgram } from '../engine/parser/parser';
import { EXAMPLES } from '../data/programs';
import { GROUP_LABEL, GROUP_OF_CLASS, OPCODES } from '../engine/isa';
import { downloadText } from '../utils/view';

export function EditorPage() {
  const { source, setSource, programName, setProgramName, loadFile, loadExample, sim, reset, start, setPage, toast, activeExampleId } = useSim();
  const fileRef = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => parseProgram(source), [source]);
  const errors = parsed.diagnostics.filter((d) => d.severity === 'error');
  const warnings = parsed.diagnostics.filter((d) => d.severity === 'warning');
  const locked = !!sim;

  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 200_000) {
      toast('error', 'File is too large for an assembly program (max 200 KB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => loadFile(f.name, String(reader.result ?? ''));
    reader.onerror = () => toast('error', `Could not read ${f.name}.`);
    reader.readAsText(f);
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Program editor</h1>
          <p className="page-desc">Write MIPS assembly in the course format, load a <span className="mono">.txt</span> file, validate it and send it to the simulator.</p>
        </div>
        <div className="row wrap">
          <input ref={fileRef} type="file" accept=".txt,.asm,.s,text/plain" style={{ display: 'none' }} onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
          <button className="btn" onClick={() => fileRef.current?.click()} disabled={locked}>
            <FolderOpen size={15} /> Open .txt
          </button>
          <button className="btn" onClick={() => downloadText(`${(programName || 'program').replace(/[^\w.-]+/g, '_')}.txt`, source)}>
            <Download size={15} /> Save as .txt
          </button>
          <select className="select" style={{ width: 230 }} value={activeExampleId ?? ''} onChange={(e) => e.target.value && loadExample(e.target.value)} disabled={locked} aria-label="Load example">
            <option value="">Load an example…</option>
            {EXAMPLES.map((e) => (
              <option key={e.id} value={e.id}>{e.title}</option>
            ))}
          </select>
          <button
            className="btn primary"
            disabled={!parsed.ok}
            onClick={() => {
              if (locked || start()) setPage('workspace');
            }}
          >
            <Rocket size={15} /> {locked ? 'Back to simulation' : 'Simulate'}
          </button>
        </div>
      </div>

      {locked && (
        <div className="callout warn" style={{ marginBottom: 14 }}>
          <Lock size={16} />
          <div style={{ flex: 1 }}>The program is locked while a simulation is loaded so the displayed state stays consistent with the source.</div>
          <button className="btn sm" onClick={reset}>
            <RotateCcw size={13} /> Reset simulation to edit
          </button>
        </div>
      )}

      <div className="workspace-grid">
        <section className="panel">
          <header className="panel-head">
            <div className="panel-title">
              <FileCode2 size={15} />
              <input
                className="input"
                style={{ height: 28, width: 260, fontWeight: 600 }}
                value={programName}
                onChange={(e) => setProgramName(e.target.value)}
                aria-label="Program name"
              />
            </div>
            <div className="panel-actions">
              {errors.length ? (
                <Badge tone="red" dot>{errors.length} error{errors.length > 1 ? 's' : ''}</Badge>
              ) : (
                <Badge tone="green" dot>Valid · {parsed.program?.instructions.length} instructions</Badge>
              )}
              {warnings.length > 0 && <Badge tone="amber">{warnings.length} warning{warnings.length > 1 ? 's' : ''}</Badge>}
            </div>
          </header>
          <CodeEditor value={source} onChange={setSource} diagnostics={parsed.diagnostics} readOnly={locked} />
        </section>

        <div className="stack">
          <Panel title="Validation" icon={errors.length ? <AlertTriangle size={15} color="var(--red)" /> : <CheckCircle2 size={15} color="var(--green)" />} flush>
            {parsed.diagnostics.length === 0 ? (
              <div className="panel-body muted">No problems found. Labels resolved: {Object.keys(parsed.program?.labels ?? {}).join(', ') || 'none'}.</div>
            ) : (
              <div style={{ maxHeight: 260, overflow: 'auto' }}>
                {parsed.diagnostics.map((d, k) => (
                  <div key={k} style={{ display: 'grid', gridTemplateColumns: '64px 1fr', gap: 8, padding: '7px 14px', borderBottom: '1px solid var(--border)', fontSize: 12.5 }}>
                    <span className="mono" style={{ color: d.severity === 'error' ? 'var(--red)' : 'var(--amber)' }}>line {d.line}</span>
                    <span>{d.message}</span>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Decoded program" icon={<ListTree size={15} />} sub="what the simulator will execute" flush>
            {parsed.ok ? (
              <div className="table-wrap" style={{ maxHeight: 300 }}>
                <table className="t">
                  <thead>
                    <tr><th>PC</th><th>Instruction</th><th>Unit</th><th>Target</th></tr>
                  </thead>
                  <tbody>
                    {parsed.program!.instructions.map((i) => (
                      <tr key={i.pc}>
                        <td className="mono faint">{i.pc}</td>
                        <td className="mono">
                          {i.labels.length > 0 && <span style={{ color: 'var(--orange)' }}>{i.labels.join(', ')}: </span>}
                          {i.text}
                        </td>
                        <td className="faint">{GROUP_LABEL[GROUP_OF_CLASS[i.cls]]}</td>
                        <td className="mono faint">{i.target !== undefined ? `→ ${i.target}` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="panel-body faint">Fix the errors to see the decoded program.</div>
            )}
          </Panel>

          <Panel title="Syntax reference" icon={<BookOpen size={15} />} collapsible defaultOpen={false}>
            <div style={{ fontSize: 12.5 }} className="stack">
              <div className="mono" style={{ whiteSpace: 'pre', lineHeight: 1.7, overflowX: 'auto' }}>
{`LOOP:                    ; label (own line or before an instruction)
ADD.D  F2, F4, F6        ; FP ops: ADD.D SUB.D MUL.D DIV.D
ADDI   R1, R1, #8        ; integer: ADDI / SUBI  Rd, Rs, #imm
L.D    F0, 0(R1)         ; loads: LW LD L.D       Rd, off(Rb)
S.D    F2, -8(R1)        ; stores: SW SD S.D      Rs, off(Rb)
BNE    R1, R2, LOOP      ; branches: BNE / BEQ    Rs, Rt, LABEL
BNEZ   R1, LOOP          ;           BNEZ / BEQZ  Rs, LABEL`}
              </div>
              <div className="faint">Comments start with <span className="mono">;</span> or <span className="mono">//</span> (<span className="mono">#</span> marks immediates). R registers hold integers, F registers floating-point values; R0 is always 0. DADDUI/DADDI are accepted as ADDI.</div>
              <div className="row wrap" style={{ gap: 4 }}>
                {Object.keys(OPCODES).map((o) => (
                  <span key={o} className="badge mono">{o}</span>
                ))}
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
