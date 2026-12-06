import { useMemo, type ReactNode } from 'react';
import { ALIASES, OPCODES } from '../../engine/isa';
import type { Diagnostic, Opcode } from '../../engine/types';

/** Syntax highlighting for one line of course assembly. */
function highlight(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = line;
  let commentIdx = -1;
  const semi = rest.indexOf(';');
  const sl = rest.indexOf('//');
  if (semi >= 0) commentIdx = semi;
  if (sl >= 0 && (commentIdx < 0 || sl < commentIdx)) commentIdx = sl;
  let comment = '';
  if (commentIdx >= 0) {
    comment = rest.slice(commentIdx);
    rest = rest.slice(0, commentIdx);
  }
  const re = /([A-Za-z_][A-Za-z0-9_.]*\s*:)|([A-Za-z_][A-Za-z0-9_.]*)|(#?[+-]?(?:0[xX][0-9a-fA-F]+|\d+))|(\s+)|([^\sA-Za-z0-9_#+-]+|[+-])/g;
  let m: RegExpExecArray | null;
  let firstWord = true;
  let k = 0;
  let isBranch = false;
  while ((m = re.exec(rest))) {
    const t = m[0];
    if (m[1]) {
      out.push(<span key={k++} className="tk-label">{t}</span>);
    } else if (m[2]) {
      const up = t.toUpperCase();
      if (firstWord) {
        firstWord = false;
        const op = (OPCODES[up as Opcode] ? up : ALIASES[up]) as Opcode | undefined;
        if (op) {
          const cls = OPCODES[op].cls;
          isBranch = cls === 'branch';
          out.push(<span key={k++} className={`tk-op tk-op-${cls}`}>{t}</span>);
        } else out.push(<span key={k++} className="tk-bad">{t}</span>);
      } else if (/^[Rr]\d{1,2}$/.test(t)) out.push(<span key={k++} className="tk-reg-r">{t}</span>);
      else if (/^[Ff]\d{1,2}$/.test(t)) out.push(<span key={k++} className="tk-reg-f">{t}</span>);
      else out.push(<span key={k++} className={isBranch ? 'tk-label' : 'tk-ident'}>{t}</span>);
    } else if (m[3]) {
      out.push(<span key={k++} className="tk-num">{t}</span>);
    } else {
      out.push(<span key={k++} className="tk-punct">{t}</span>);
    }
  }
  if (comment) out.push(<span key={k++} className="tk-comment">{comment}</span>);
  return out;
}

export function CodeEditor({ value, onChange, diagnostics, readOnly }: { value: string; onChange: (v: string) => void; diagnostics: Diagnostic[]; readOnly?: boolean }) {
  const lines = value.split('\n');
  const byLine = useMemo(() => {
    const m = new Map<number, Diagnostic>();
    for (const d of diagnostics) {
      const cur = m.get(d.line);
      if (!cur || (cur.severity === 'warning' && d.severity === 'error')) m.set(d.line, d);
    }
    return m;
  }, [diagnostics]);
  return (
    <div className="code-editor">
      <div className="code-gutter" aria-hidden>
        {lines.map((_, i) => {
          const d = byLine.get(i + 1);
          return (
            <div key={i} className={`gl ${d ? `gl-${d.severity}` : ''}`} title={d?.message}>
              {i + 1}
            </div>
          );
        })}
      </div>
      <div className="code-scroll">
        <div className="code-stack">
          <pre className="code-hl" aria-hidden>
            {lines.map((l, i) => {
              const d = byLine.get(i + 1);
              return (
                <div key={i} className={`cl ${d ? `cl-${d.severity}` : ''}`}>
                  {highlight(l)}
                  {'\n'}
                </div>
              );
            })}
          </pre>
          <textarea
            className="code-input"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            readOnly={readOnly}
            aria-label="Assembly source code"
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                e.preventDefault();
                const el = e.currentTarget;
                const s = el.selectionStart;
                const v = el.value.slice(0, s) + '    ' + el.value.slice(el.selectionEnd);
                onChange(v);
                requestAnimationFrame(() => el.setSelectionRange(s + 4, s + 4));
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}
