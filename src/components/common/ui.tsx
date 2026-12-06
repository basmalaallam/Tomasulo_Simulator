import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Tone } from '../../utils/view';

export function Panel(props: {
  title: ReactNode;
  icon?: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  collapsible?: boolean;
  defaultOpen?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(props.defaultOpen ?? true);
  return (
    <section className={`panel ${props.className ?? ''} ${open ? '' : 'panel-collapsed'}`} style={props.style}>
      <header className="panel-head">
        {props.collapsible && (
          <button className="icon-btn sm" onClick={() => setOpen(!open)} aria-label={open ? 'Collapse panel' : 'Expand panel'} aria-expanded={open}>
            {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>
        )}
        <div className="panel-title">
          {props.icon}
          {props.title}
        </div>
        {props.sub && <span className="panel-sub">{props.sub}</span>}
        {props.actions && <div className="panel-actions">{props.actions}</div>}
      </header>
      {open && <div className={`panel-body ${props.flush ? 'flush' : ''}`}>{props.children}</div>}
    </section>
  );
}

export function Badge({ tone = 'neutral', children, dot, pulse, title }: { tone?: Tone; children: ReactNode; dot?: boolean; pulse?: boolean; title?: string }) {
  return (
    <span className={`badge ${tone === 'neutral' ? '' : tone} ${pulse ? 'pulse' : ''}`} title={title}>
      {dot && <span className="dot" />}
      {children}
    </span>
  );
}

export function Kpi({ label, value, unit, foot, icon }: { label: string; value: ReactNode; unit?: string; foot?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="kpi">
      <div className="kpi-label">
        {icon}
        {label}
      </div>
      <div className="kpi-value">
        {value}
        {unit && <small>{unit}</small>}
      </div>
      {foot !== undefined && <div className="kpi-foot">{foot}</div>}
    </div>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <b>{title}</b>
      {children && <div style={{ maxWidth: 420 }}>{children}</div>}
    </div>
  );
}

/** Numeric input that keeps the user's text while typing and reports parse errors. */
export function NumberField(props: {
  label: ReactNode;
  value: number;
  onChange: (v: number) => void;
  help?: ReactNode;
  error?: string;
  suffix?: string;
  integer?: boolean;
  disabled?: boolean;
  min?: number;
  step?: number;
  mono?: boolean;
  compact?: boolean;
  title?: string;
}) {
  const [text, setText] = useState(String(props.value));
  const [localErr, setLocalErr] = useState<string | null>(null);
  useEffect(() => {
    setText((t) => (Number(t) === props.value && t.trim() !== '' ? t : String(props.value)));
  }, [props.value]);
  const commit = (t: string) => {
    setText(t);
    const v = Number(t);
    if (t.trim() === '' || !Number.isFinite(v)) {
      setLocalErr('Enter a number');
      return;
    }
    if (props.integer !== false && !Number.isInteger(v)) {
      setLocalErr('Must be a whole number');
      return;
    }
    setLocalErr(null);
    props.onChange(v);
  };
  const err = localErr ?? props.error;
  const input = (
    <input
      className={`input ${props.mono !== false ? 'mono' : ''} ${err ? 'invalid' : ''}`}
      inputMode="decimal"
      value={text}
      disabled={props.disabled}
      onChange={(e) => commit(e.target.value)}
      onBlur={() => {
        if (!localErr) setText(String(props.value));
      }}
      aria-invalid={!!err}
      title={props.title}
    />
  );
  return (
    <label className="field">
      {props.label !== '' && <span className="field-label">{props.label}</span>}
      {props.suffix ? (
        <div className="input-suffix">
          {input}
          <span>{props.suffix}</span>
        </div>
      ) : (
        input
      )}
      {err ? <span className="field-error">{err}</span> : props.help ? <span className="field-help">{props.help}</span> : null}
    </label>
  );
}

/** Lightweight cursor-following tooltip. */
export interface TipState {
  x: number;
  y: number;
  content: ReactNode;
}
export function Tooltip({ tip }: { tip: TipState | null }) {
  if (!tip) return null;
  const w = 340;
  const left = Math.min(tip.x + 14, window.innerWidth - w - 10);
  const top = tip.y + 16 + 120 > window.innerHeight ? tip.y - 110 : tip.y + 16;
  return (
    <div className="tooltip" style={{ left, top }} role="tooltip">
      {tip.content}
    </div>
  );
}
