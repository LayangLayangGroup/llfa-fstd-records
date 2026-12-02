import { h, render } from 'preact';
import { useEffect, useRef, useState, useCallback } from 'preact/hooks';
import { call, pick, notify, isDesktop } from './api.js';
import { seedFormMasters } from './formsui.jsx';
import { ensureQrtProfile } from './qrtprofile.js';
import { Ctx, Err, Field, Input, todayIso } from './ui.jsx';
import Dashboard from './pages/dashboard.jsx';
import SimWorkspace, { TAB_FOR_CODE } from './pages/sim.jsx';
import Reports from './pages/reports.jsx';
import Library from './pages/library.jsx';
import Explorer from './pages/explorer.jsx';
import Audit from './pages/audit.jsx';
import Backup from './pages/backup.jsx';
import Settings from './pages/settings.jsx';
import Help from './pages/help.jsx';
import './style.css';

const DEPT = [['reports', 'Annual report & dossier'], ['library', 'Document library'], ['explorer', 'Records explorer'], ['audit', 'Audit & integrity'], ['backup', 'Backup']];
const SYS = [['settings', 'Settings'], ['help', 'How to use FRS']];
const PAGES = { dashboard: Dashboard, sim: SimWorkspace, reports: Reports, library: Library, explorer: Explorer, audit: Audit, backup: Backup, settings: Settings, help: Help };

export function Brand({ light }) {
  return (
    <div class={`brandmark ${light ? 'light' : ''}`}>
      <img src="img/llfa_logo.png" alt="" />
      <div>
        <span class="wordmark">Layang Layang<br />Flying Academy</span>
      </div>
    </div>
  );
}

function Gate({ state, onState }) {
  const [step, setStep] = useState(!state.root ? 'folder' : !state.has_users ? 'admin' : 'login');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [root, setRoot] = useState('');
  const [start, setStart] = useState(todayIso().slice(0, 7));
  const [f, setF] = useState({ username: '', full_name: '', short_name: '', staff_id: '', position: 'Simulator Manager', password: '', password2: '' });
  const [login, setLogin] = useState({ username: '', password: '' });
  useEffect(() => {
    if (!state.root) call('suggest_roots').then((r) => setRoot(r[0] || '')).catch(() => {});
  }, []);
  const run = async (fn) => {
    setErr('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  };
  const set = (k) => (v) => setF({ ...f, [k]: v });
  return (
    <div class="gate">
      <div class="side">
        <div>
          <Brand light />
          <h1>FSTD Records System</h1>
          <p>Simulator Department, Layang Layang Flying Academy. Monthly checks, defects, reliability, QTG and AIRAC records for the qualified FNPT II devices, kept sealed and ready for audit.</p>
          <div class="sims">
            <div class="cell go">TRC5000-P2834-014 <small>MEP FNPT II · CAAM MY-3002</small></div>
            <div class="cell go">TRC4000-C172G-31 <small>SEP FNPT II · CAAM MY-3001</small></div>
          </div>
        </div>
        <p class="small">CAD 1003 ISS01/REV02 · CS-FSTD(A) Issue 2 · CAAR 2016</p>
      </div>
      <div class="form-side">
        <div class="card">
          {step === 'folder' && (
            <div>
              <div class="steps"><span class="on" /><span /><span /></div>
              <h2>Choose where the records are kept</h2>
              <p class="muted">FRS creates one folder with a sub-folder for each simulator. Pick a fixed drive on this laptop. To open records that already exist (moved or restored), choose that folder instead.</p>
              <Err msg={err} />
              <div class="form">
                <Field label="Records folder" full hint="A new, empty folder - or an existing FRS records folder">
                  <div class="row">
                    <input class="i grow" value={root} onInput={(e) => setRoot(e.currentTarget.value)} />
                    <button class="btn" onClick={async () => { const p = await pick({ directory: true, title: 'Records folder' }); if (p) setRoot(p); }}>Browse</button>
                  </div>
                </Field>
                <Field label="Start the checklist from" hint="Months before this are not checked for missed items" full>
                  <input class="i" type="month" value={start} onChange={(e) => setStart(e.currentTarget.value)} />
                </Field>
              </div>
              <div class="row" style={{ marginTop: 18 }}>
                <button class="btn primary" disabled={busy || !root} onClick={() => run(async () => {
                  const s = await call('setup_root', { root, programme_start: start });
                  onState(s);
                  setStep(s.has_users ? 'login' : 'admin');
                })}>Create records folder</button>
                <button class="btn" disabled={busy || !root} onClick={() => run(async () => { const s = await call('open_root', { root }); onState(s); setStep(s.has_users ? 'login' : 'admin'); })}>Open existing</button>
              </div>
            </div>
          )}
          {step === 'admin' && (
            <div>
              <div class="steps"><span class="on" /><span class="on" /><span /></div>
              <h2>Create the Simulator Manager account</h2>
              <p class="muted">This account can add staff, change settings and the maintenance programme. Every action is recorded under the person who signed in.</p>
              <Err msg={err} />
              <div class="form">
                <Field label="Full name" full><Input value={f.full_name} onInput={set('full_name')} placeholder="Mohamad Shakirin b Abdullah" /></Field>
                <Field label="Name on forms" hint="As written in 'Done by'"><Input value={f.short_name} onInput={set('short_name')} placeholder="Shakirin" /></Field>
                <Field label="Staff ID"><Input value={f.staff_id} onInput={set('staff_id')} placeholder="IPH081" /></Field>
                <Field label="Position" full><Input value={f.position} onInput={set('position')} /></Field>
                <Field label="User name"><Input value={f.username} onInput={set('username')} placeholder="shakirin" /></Field>
                <span />
                <Field label="Password" hint="At least 8 characters"><input class="i" type="password" value={f.password} onInput={(e) => set('password')(e.currentTarget.value)} /></Field>
                <Field label="Repeat password"><input class="i" type="password" value={f.password2} onInput={(e) => set('password2')(e.currentTarget.value)} /></Field>
              </div>
              <button class="btn primary" style={{ marginTop: 18 }} disabled={busy} onClick={() => run(async () => {
                if (f.password !== f.password2) throw new Error('The two passwords are different');
                const s = await call('create_first_admin', f);
                await seedFormMasters();
                onState(s);
              })}>Create account and start</button>
            </div>
          )}
          {step === 'login' && (
            <div>
              <h2>Sign in</h2>
              <p class="muted small">{state.org || 'Layang Layang Flying Academy'} · records in {state.root}</p>
              <Err msg={err} />
              <form class="form" onSubmit={(e) => { e.preventDefault(); run(async () => onState(await call('login', login))); }}>
                <Field label="User name" full><Input value={login.username} onInput={(v) => setLogin({ ...login, username: v })} autoFocus autocomplete="username" /></Field>
                <Field label="Password" full><input class="i" type="password" autocomplete="current-password" value={login.password} onInput={(e) => setLogin({ ...login, password: e.currentTarget.value })} /></Field>
                <div class="full row">
                  <button class="btn primary" disabled={busy || !login.username || !login.password}>Sign in</button>
                  <button type="button" class="btn ghost" onClick={() => setStep('folder')}>Use a different records folder</button>
                </div>
              </form>
              <p class="small faint" style={{ marginTop: 28 }}>FRS v{state.version}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ChangePassword({ onState, forced }) {
  const [f, setF] = useState({ old: '', new: '', new2: '' });
  const [err, setErr] = useState('');
  return (
    <div class="gate">
      <div class="side"><div><Brand light /><h1>Set your own password</h1><p>{forced ? 'Your password was set by the Simulator Manager. Choose your own before you continue.' : ''}</p></div></div>
      <div class="form-side"><div class="card">
        <h2>Change password</h2>
        <Err msg={err} />
        <div class="form">
          <Field label="Current password" full><input class="i" type="password" value={f.old} onInput={(e) => setF({ ...f, old: e.currentTarget.value })} /></Field>
          <Field label="New password" hint="At least 8 characters"><input class="i" type="password" value={f.new} onInput={(e) => setF({ ...f, new: e.currentTarget.value })} /></Field>
          <Field label="Repeat new password"><input class="i" type="password" value={f.new2} onInput={(e) => setF({ ...f, new2: e.currentTarget.value })} /></Field>
        </div>
        <button class="btn primary" style={{ marginTop: 16 }} onClick={async () => {
          try {
            if (f.new !== f.new2) throw new Error('The two new passwords are different');
            onState(await call('change_password', { old: f.old, new: f.new }));
          } catch (e) { setErr(e.message); }
        }}>Save password</button>
      </div></div>
    </div>
  );
}

function Shell({ state, onState }) {
  const [route, setRoute] = useState({ page: 'dashboard', params: {} });
  const [toasts, setToasts] = useState([]);
  const [alertCount, setAlertCount] = useState({ red: 0, amber: 0 });
  const [sim, setSimRaw] = useState(() => {
    try { return localStorage.getItem('frs.sim') || state.sims[0]?.id; } catch { return state.sims[0]?.id; }
  });
  const setSim = (s) => { setSimRaw(s); try { localStorage.setItem('frs.sim', s); } catch {} };
  const toast = useCallback((msg, err) => {
    const id = Math.random();
    setToasts((t) => [...t, { id, msg, err }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), err ? 9000 : 4500);
  }, []);
  const nav = useCallback((page, params = {}) => {
    setRoute({ page, params });
    document.querySelector('.main')?.scrollTo(0, 0);
  }, []);
  const go = useCallback((target, sim) => {
    const [kind, a, b, c] = String(target || '').split(':');
    if (kind === 'month') nav('sim', { sim: a, month: b, tab: TAB_FOR_CODE[c] || 'overview' });
    else if (kind === 'defect') nav('sim', { sim, tab: 'defects' });
    else if (kind === 'record') nav('explorer', { open: Number(a) });
    else if (kind === 'integrity') nav('audit');
    else if (PAGES[kind]) nav(kind);
  }, [nav]);
  const refreshAlerts = useCallback(async (announce) => {
    try {
      const al = await call('alerts');
      const red = al.filter((a) => a.level === 'critical' || a.level === 'overdue').length;
      const amber = al.filter((a) => a.level === 'due').length;
      setAlertCount({ red, amber });
      if (announce && (red || amber)) notify('LLFA FSTD Records', `${red ? `${red} overdue or critical` : ''}${red && amber ? ', ' : ''}${amber ? `${amber} due this week` : ''}. Open FRS to see the list.`);
    } catch {}
  }, []);
  useEffect(() => {
    // Keeps the four form masters (blank and approved signed) in the library.
    if (state.user?.role === 'manager') seedFormMasters().catch(() => {});
    ensureQrtProfile().catch(() => {});
    refreshAlerts(true);
    const t = setInterval(() => refreshAlerts(false), 30 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  // Idle lock
  const last = useRef(Date.now());
  useEffect(() => {
    const bump = () => (last.current = Date.now());
    ['mousemove', 'keydown', 'mousedown', 'wheel'].forEach((e) => window.addEventListener(e, bump));
    const t = setInterval(async () => {
      if (Date.now() - last.current > (state.idle_lock_minutes || 15) * 60000) {
        onState(await call('logout'));
      }
    }, 20000);
    return () => { clearInterval(t); ['mousemove', 'keydown', 'mousedown', 'wheel'].forEach((e) => window.removeEventListener(e, bump)); };
  }, [state.idle_lock_minutes]);
  const Page = PAGES[route.page] || Dashboard;
  const ctx = { ...state, state, onState, sim, setSim, toast, nav, go, refreshAlerts, isManager: state.user?.role === 'manager' };
  return (
    <Ctx.Provider value={ctx}>
      <div class="shell">
        <aside class="rail">
          <div class="brand"><Brand /><div class="appname">FSTD Records System<span>Simulator Department</span></div></div>
          <nav aria-label="Main">
            <button class={`nav ${route.page === 'dashboard' ? 'on' : ''}`} onClick={() => nav('dashboard')}>Dashboard
              {alertCount.red > 0 && <span class="badge">{alertCount.red}</span>}
              {!alertCount.red && alertCount.amber > 0 && <span class="badge amber">{alertCount.amber}</span>}
            </button>
            <div class="group">Simulators</div>
            {state.sims.map((s) => (
              <button class={`nav simnav ${route.page === 'sim' && (route.params.sim || state.sims[0].id) === s.id ? 'on' : ''}`} onClick={() => nav('sim', { sim: s.id })}>
                <span><b>{s.id.split('-')[0]}</b> {s.short}<small>{s.id}</small></span>
              </button>
            ))}
            <div class="group">Department</div>
            {DEPT.map(([k, t]) => <button class={`nav ${route.page === k ? 'on' : ''}`} onClick={() => nav(k)}>{t}</button>)}
            <div class="group">System</div>
            {SYS.map(([k, t]) => <button class={`nav ${route.page === k ? 'on' : ''}`} onClick={() => nav(k)}>{t}</button>)}
          </nav>
          <div class="me">
            <b>{state.user.full_name}</b>
            <span>{state.user.role === 'manager' ? 'Simulator Manager' : 'Simulator staff'}{state.user.staff_id ? ` · ${state.user.staff_id}` : ''}</span>
            <div class="row">
              <button onClick={async () => onState(await call('logout'))}>Lock / sign out</button>
            </div>
          </div>
        </aside>
        <main class="main">
          <Page key={route.page + JSON.stringify(route.params)} params={route.params} />
        </main>
      </div>
      <div class="toasts" aria-live="polite">
        {toasts.map((t) => <div class={`toast ${t.err ? 'err' : ''}`}>{t.msg}</div>)}
      </div>
    </Ctx.Provider>
  );
}

function App() {
  const [state, setState] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    call('app_state').then(setState).catch((e) => setErr(e.message));
  }, []);
  if (err) return <div class="page"><Err msg={`FRS could not start: ${err}`} /></div>;
  if (!state) return null;
  if (!state.root || !state.user) return <Gate state={state} onState={setState} />;
  if (state.must_change) return <ChangePassword onState={setState} forced />;
  return <Shell state={state} onState={setState} />;
}

render(<App />, document.getElementById('app'));
if (!isDesktop) document.title += ' (development)';
