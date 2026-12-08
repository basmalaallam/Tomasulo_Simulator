import { FlaskConical, Play, FileCode2, CheckCircle2 } from 'lucide-react';
import { EXAMPLES } from '../data/programs';
import { useSim } from '../store/simStore';
import { Badge } from '../components/common/ui';
import { fmtNum } from '../engine/common';

const CAT_TONE = { Basics: 'accent', Hazards: 'amber', CDB: 'green', Memory: 'teal', Branches: 'red', Loops: 'purple', Resources: 'neutral' } as const;

export function ProgramsPage() {
  const { loadExample, setPage, start, activeExampleId } = useSim();
  const open = (id: string, run: boolean) => {
    loadExample(id);
    if (run) {
      if (start()) setPage('workspace');
    } else setPage('editor');
  };
  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Test programs</h1>
          <p className="page-desc">
            Executable scenarios, each with its own register and memory initialisation (and configuration overrides where needed). The expected final values listed on each card are checked by the automated tests in both modes.
          </p>
        </div>
      </div>
      <div className="grid cols-3">
        {EXAMPLES.map((ex) => (
          <section key={ex.id} className="panel" style={{ outline: activeExampleId === ex.id ? '1px solid var(--accent)' : undefined }}>
            <header className="panel-head" style={{ alignItems: 'flex-start' }}>
              <div style={{ minWidth: 0 }}>
                <div className="panel-title">
                  <FlaskConical size={15} />
                  {ex.title}
                </div>
                <div className="faint" style={{ fontSize: 12, marginTop: 2 }}>{ex.description}</div>
              </div>
              <div className="panel-actions">
                <Badge tone={CAT_TONE[ex.category]}>{ex.category}</Badge>
              </div>
            </header>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }}>
              <pre className="mono" style={{ margin: 0, fontSize: 11.5, lineHeight: 1.6, background: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px', maxHeight: 170, overflow: 'auto' }}>{ex.code.trim()}</pre>
              <div style={{ fontSize: 12.5 }}>
                <b style={{ fontWeight: 600 }}>Demonstrates: </b>
                <span className="muted">{ex.focus}</span>
              </div>
              <div className="row wrap" style={{ gap: 4, fontSize: 11.5 }}>
                <CheckCircle2 size={13} color="var(--green)" />
                <span className="faint">Expected:</span>
                {Object.entries(ex.expect.R ?? {}).map(([k, v]) => (
                  <span key={`R${k}`} className="badge mono">R{k}={fmtNum(BigInt(v))}</span>
                ))}
                {Object.entries(ex.expect.F ?? {}).map(([k, v]) => (
                  <span key={`F${k}`} className="badge mono">F{k}={fmtNum(v)}</span>
                ))}
                {(ex.expect.memory ?? []).map((m) => (
                  <span key={`M${m.address}`} className="badge mono">[{m.address}]={fmtNum(m.kind === 'double' ? m.value : BigInt(m.value))}</span>
                ))}
              </div>
              <div className="row" style={{ marginTop: 'auto' }}>
                <button className="btn primary sm" onClick={() => open(ex.id, true)}>
                  <Play size={13} /> Load & simulate
                </button>
                <button className="btn sm" onClick={() => open(ex.id, false)}>
                  <FileCode2 size={13} /> Open in editor
                </button>
              </div>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
