import { h, createContext } from 'preact';
import { useContext, useEffect, useState, useCallback } from 'preact/hooks';
import { call } from './api.js';

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

// ---------- formatting ----------
export const dmy = (iso) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso || '');
/** Hours as plain words: 0.25 -> "15 min", 1 -> "1 h", 1.5 -> "1 h 30 min". Internally FRS keeps decimal hours. */
export const durText = (h) => {
  if (h == null || h === '') return '';
  const mins = Math.round((Number(h) || 0) * 60);
  if (mins === 0) return '0 min';
  const hh = Math.floor(mins / 60), mm = mins % 60;
  return [hh ? `${hh} h` : '', mm ? `${mm} min` : ''].filter(Boolean).join(' ');
};

/** Hours + minutes entry for a duration; gives decimal hours to onChange (or '' when empty). */
export function DurationInput({ value, onChange, disabled }) {
  const empty = value == null || value === '';
  const mins = empty ? 0 : Math.round((Number(value) || 0) * 60);
  const hh = Math.floor(mins / 60), mm = mins % 60;
  const put = (H, M) => onChange(Math.round(((Number(H) || 0) + (Number(M) || 0) / 60) * 10000) / 10000);
  const opts = Array.from({ length: 12 }, (_, i) => i * 5);
  if (!opts.includes(mm)) opts.push(mm);
  return (
    <div class="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
      <input class="i" type="number" min="0" step="1" style={{ width: 70 }} value={empty ? '' : hh} disabled={disabled} onInput={(e) => put(e.currentTarget.value, mm)} />
      <span class="small muted">h</span>
      <select class="i" style={{ width: 80 }} value={mm} disabled={disabled} onChange={(e) => put(hh, e.currentTarget.value)}>
        {opts.sort((a, b) => a - b).map((m) => <option value={m}>{m}</option>)}
      </select>
      <span class="small muted">min</span>
    </div>
  );
}

export const dmyhm = (iso) => (iso && iso.length >= 16 ? `${dmy(iso)} ${iso.slice(11, 16)}` : dmy(iso));
export const rid = (id) => (id ? `R${String(id).padStart(6, '0')}` : '');
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (m) => (m ? `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : '');
export const addMonth = (m, k) => {
  const idx = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + k;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
};
export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const nowStamp = () => {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const p = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${todayIso()} ${p(d.getHours())}:${p(d.getMinutes())} ${off >= 0 ? '+' : '-'}${p(off / 60)}:${p(off % 60)}`;
};
export const bytes = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n > 1e3 ? `${Math.round(n / 1e3)} kB` : `${n || 0} B`);
export const baseName = (p) => String(p || '').split(/[\\/]/).pop();
export const simShort = (id) => (String(id).startsWith('TRC4000') ? 'SEP' : String(id).startsWith('TRC5000') ? 'MEP' : id);

// ---------- data hook ----------
export function useData(cmd, args, deps = []) {
  const [state, set] = useState({ data: null, error: null, loading: true });
  const load = useCallback(async () => {
    set((s) => ({ ...s, loading: true }));
    try {
      set({ data: await call(cmd, args), error: null, loading: false });
    } catch (e) {
      set({ data: null, error: e.message, loading: false });
    }
  }, [cmd, JSON.stringify(args)]);
  useEffect(() => {
    load();
  }, [load, ...deps]);
  return { ...state, reload: load };
}

// ---------- components ----------
export function Modal({ title, sub, onClose, children, footer, wide, note }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div class="veil" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div class={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h3>{title}</h3>
          {sub && <p>{sub}</p>}
        </header>
        <div class="body">{children}</div>
        {footer && (
          <footer>
            {note && <span class="note">{note}</span>}
            {footer}
          </footer>
        )}
      </div>
    </div>
  );
}

export function Field({ label, hint, full, children, check }) {
  return (
    <label class={`f ${full ? 'full' : ''} ${check ? 'check' : ''}`}>
      {check ? children : null}
      <span>{label}</span>
      {!check && children}
      {hint && <span class="hint">{hint}</span>}
    </label>
  );
}

export function Input({ value, onInput, ...p }) {
  return <input class="i" value={value ?? ''} onInput={(e) => onInput(e.currentTarget.value)} {...p} />;
}
export function Area({ value, onInput, ...p }) {
  return <textarea class="i" value={value ?? ''} onInput={(e) => onInput(e.currentTarget.value)} {...p} />;
}
export function Select({ value, onChange, options, ...p }) {
  return (
    <select class="i" value={value ?? ''} onChange={(e) => onChange(e.currentTarget.value)} {...p}>
      {options.map((o) => (Array.isArray(o) ? <option value={o[0]}>{o[1]}</option> : <option value={o}>{o}</option>))}
    </select>
  );
}

export function Err({ msg }) {
  return msg ? <div class="errbox" role="alert">{msg}</div> : null;
}

export function Pill({ kind = 'off', children }) {
  return <span class={`pill ${kind}`}>{children}</span>;
}

const REC_STATUS = {
  official: ['go', 'Filed'],
  draft: ['off', 'Draft'],
  e_signed: ['info', 'E-signed'],
  superseded: ['off', 'Superseded'],
  void: ['warn', 'Voided'],
};
export function RecStatus({ r }) {
  if (r.kind === 'generated' && r.signed_copy) return <Pill kind="go">Signed copy filed</Pill>;
  if (r.kind === 'generated' && r.status === 'official') return <Pill kind="go">Issued on signed form</Pill>;
  if (r.signed_of) return <Pill kind="go">Signed copy</Pill>;
  const [k, t] = REC_STATUS[r.status] || ['off', r.status];
  return <Pill kind={k}>{t}</Pill>;
}

export const TASK_STATUS = { done: ['go', 'Done'], na: ['off', 'Not applicable'] };
export function TaskStatus({ t, today }) {
  if (t.status === 'done') return <Pill kind="go">Done {dmy(t.done_on)}</Pill>;
  if (t.status === 'na') return <Pill kind="off">N/A</Pill>;
  if (t.due_date < today) return <Pill kind="warn">Overdue</Pill>;
  if (t.window_start > today) return <Pill kind="off">Not open yet</Pill>;
  return <Pill kind="caution">Open</Pill>;
}

export function SimSwitch({ sims, value, onChange, allowAll }) {
  return (
    <div class="seg" role="tablist" aria-label="Simulator">
      {sims.map((s) => (
        <button role="tab" aria-selected={value === s.id} class={value === s.id ? 'on' : ''} onClick={() => onChange(s.id)} title={s.label}>
          {s.id.split('-')[0]} <span class="small" style={{ opacity: 0.8 }}>{s.short}</span>
        </button>
      ))}
      {allowAll && (
        <button class={value === '' ? 'on' : ''} onClick={() => onChange('')}>
          Both
        </button>
      )}
    </div>
  );
}

export function MonthStepper({ value, onChange }) {
  return (
    <div class="stepper">
      <button class="btn sm" onClick={() => onChange(addMonth(value, -1))} aria-label="Previous month">
        ‹
      </button>
      <b>{monthName(value)}</b>
      <button class="btn sm" onClick={() => onChange(addMonth(value, 1))} aria-label="Next month">
        ›
      </button>
      <input class="i" type="month" value={value} onChange={(e) => e.currentTarget.value && onChange(e.currentTarget.value)} style={{ width: 150 }} aria-label="Choose month" />
    </div>
  );
}

/** Asks for a reason (void, N/A, reopen...). */
export function ReasonModal({ title, sub, label = 'Reason', action = 'Confirm', danger, initial = '', onClose, onSubmit }) {
  const [v, setV] = useState(initial);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={title}
      sub={sub}
      onClose={onClose}
      footer={[
        <button class="btn" onClick={onClose}>
          Cancel
        </button>,
        <button
          class={`btn ${danger ? 'danger' : 'primary'}`}
          disabled={busy || v.trim().length < 3}
          onClick={async () => {
            setBusy(true);
            try {
              await onSubmit(v.trim());
              onClose();
            } catch (e) {
              setErr(e.message);
              setBusy(false);
            }
          }}
        >
          {action}
        </button>,
      ]}
    >
      <Err msg={err} />
      <Field label={label} full>
        <Area value={v} onInput={setV} rows={3} autoFocus />
      </Field>
      <p class="small muted">This is written to the audit trail with your name and the time.</p>
    </Modal>
  );
}

/** Password re-entry before an electronic signature. */
export function ESignModal({ purpose, onClose, onSigned }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const { user } = useApp();
  const go = async () => {
    setBusy(true);
    try {
      const s = await call('esign_verify', { password: pw, purpose });
      await onSigned(s);
      onClose();
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Sign electronically"
      sub={purpose}
      onClose={onClose}
      footer={[
        <button class="btn" onClick={onClose}>
          Cancel
        </button>,
        <button class="btn bronze" disabled={busy || !pw} onClick={go}>
          Sign as {user?.full_name}
        </button>,
      ]}
    >
      <Err msg={err} />
      <p>
        Enter your password to sign as <b>{user?.full_name}</b> {user?.staff_id && `(${user.staff_id})`}. Your name, staff ID, the time and an audit-trail reference are printed on the form.
      </p>
      <Field label="Password">
        <input class="i" type="password" value={pw} onInput={(e) => setPw(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && pw && go()} autoFocus />
      </Field>
      <p class="small muted" style={{ marginTop: 12 }}>
        The electronic signature is for internal routing. Print the form for the wet signatures, then file the signed scan - that copy is the official record.
      </p>
    </Modal>
  );
}

/** AIRAC effective date (ISO) for a cycle id such as "2610" (28-day cycle, matches the EUROCONTROL table). */
export function airacEffective(id) {
  const m = /^(\d{2})(\d{2})$/.exec(String(id || '').trim());
  if (!m) return '';
  const y = 2000 + +m[1], n = +m[2];
  const ref = Date.UTC(2026, 0, 22), day = 864e5, jan1 = Date.UTC(y, 0, 1);
  const k = Math.ceil((jan1 - ref) / day / 28);
  const d = new Date(ref + (k + n - 1) * 28 * day);
  return d.getUTCFullYear() === y ? d.toISOString().slice(0, 10) : '';
}

/** Last day of the current month (ISO): the latest date a checklist entry may carry. */
export function monthEndIso() {
  const t = new Date();
  return new Date(Date.UTC(t.getFullYear(), t.getMonth() + 1, 0)).toISOString().slice(0, 10);
}
