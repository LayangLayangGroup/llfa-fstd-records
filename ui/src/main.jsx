import { h, render } from 'preact';
import { useEffect, useRef, useState, useCallback } from 'preact/hooks';
import { call, pick, notify, isDesktop } from './api.js';
import { seedFormMasters } from './formsui.jsx';
import { Ctx, Err, Field, Input, todayIso } from './ui.jsx';
import Dashboard from './pages/dashboard.jsx';
import SimWorkspace, { TAB_FOR_CODE } from './pages/sim.jsx';
import Reports from './pages/reports.jsx';
import Library from './pages/library.jsx';
import HoursPage from './pages/hours.jsx';
import Explorer from './pages/explorer.jsx';
import Audit from './pages/audit.jsx';
import Backup from './pages/backup.jsx';
import Settings from './pages/settings.jsx';
import Help from './pages/help.jsx';
import './style.css';

const DEPT = [['hours', 'Simulator hours'], ['reports', 'Annual report & dossier'], ['library', 'Document library'], ['explorer', 'Records explorer'], ['audit', 'Audit & integrity'], ['backup', 'Backup']];
const SYS = [['settings', 'Settings'], ['help', 'How to use FRS']];
const PAGES = { dashboard: Dashboard, sim: SimWorkspace, reports: Reports, library: Library, hours: HoursPage, explorer: Explorer, audit: Audit, backup: Backup, settings: Settings, help: Help };

export function Brand({ light }) {
  // The wordmark is set in Corsiva at the largest size that fits beside the bird; if the font is
  // missing or wider on this PC, it is shrunk to fit instead of being cut off.
  const box = useRef(null);
  const wm = useRef(null);
  useEffect(() => {
    const fit = () => {
      const b = box.current; const w = wm.current;
      if (!b || !w) return;
      w.style.fontSize = '';
      let size = parseFloat(getComputedStyle(w).fontSize);
      const room = b.clientWidth;
      while (size > 14 && w.scrollWidth > room) { size -= 1; w.style.fontSize = `${size}px`; }
    };
    fit();
    document.fonts?.ready?.then(fit);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return (
    <div class={`brandmark ${light ? 'light' : ''}`}>
      {light
        ? <img src="img/llfa_bird_gate@1x.png" srcset="img/llfa_bird_gate@1x.png 1x, img/llfa_bird_gate@2x.png 2x, img/llfa_bird_gate@3x.png 3x" width="80" height="121" alt="Layang Layang Flying Academy" />
        : <img src="img/llfa_bird_rail@1x.png" srcset="img/llfa_bird_rail@1x.png 1x, img/llfa_bird_rail@2x.png 2x, img/llfa_bird_rail@3x.png 3x, img/llfa_bird_rail@4x.png 4x" width="52" height="79" alt="Layang Layang Flying Academy" />}
      <div class="wordbox" ref={box}>
        <div class="wordmark" ref={wm}>Layang Layang<br />Flying Academy</div>
      </div>
    </div>
  );
}

const SIM_IDS = [['TRC5000-P2834-014', 'TRC5000 (MEP)', 'TRC5000 Gmail'], ['TRC4000-C172G-31', 'TRC4000 (SEP)', 'TRC4000 Gmail']];

function FolderPick({ id, label, account, value, onChange, mode }) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    if (!value) { setInfo(null); return; }
    call('inspect_folder', { folder: value }).then(setInfo).catch(() => setInfo(null));
  }, [value]);
  const has = info?.snapshot;
  const hasSim = info?.subfolders?.includes(id);
  let note = '';
  if (info && !info.exists) note = 'New folder: FRS will create it.';
  else if (has) note = `Holds FRS records · last change ${has.last_change ? has.last_change.slice(0, 16).replace('T', ' ') : '?'}${has.person ? ` · ${has.person}` : ''}`;
  else if (hasSim) note = `Has a ${id} folder (no database copy beside it).`;
  else if (info?.empty) note = 'Empty folder.';
  else if (info) note = 'Folder has other files; FRS adds its own folders inside.';
  const warn = mode === 'new' ? !!(has || hasSim) : !!(info && !hasSim);
  return (
    <Field label={`${label} records`} full hint={`A folder in the ${account}'s Google Drive, e.g. G:\\My Drive\\LLFA FSTD Records`}>
      <div class="row">
        <input class="i grow" value={value} onInput={(e) => onChange(e.currentTarget.value)} placeholder="Choose a folder…" />
        <button class="btn" onClick={async () => { const p = await pick({ directory: true, title: `${label} records folder (${account} Google Drive)` }); if (p) onChange(p); }}>Browse</button>
      </div>
      {note && <div class={`small ${warn ? 'warntext' : 'muted'}`} style={{ marginTop: 4 }}>{note}</div>}
    </Field>
  );
}

function Gate({ state, onState }) {
  const [step, setStep] = useState(!state.root ? 'start' : !state.has_users ? 'person' : 'login');
  const [mode, setMode] = useState('new');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [hints, setHints] = useState({ drives: [], library_list: null });
  const [folders, setFolders] = useState({});
  const [start, setStart] = useState(todayIso().slice(0, 7));
  const [f, setF] = useState({ full_name: '', short_name: '', staff_id: '', position: 'Simulator Manager' });
  const [login, setLogin] = useState({ username: '', password: '' });
  const [single, setSingle] = useState('');
  useEffect(() => { call('setup_hints').then(setHints).catch(() => {}); }, []);
  const run = async (fn) => {
    setErr('');
    setBusy(true);
    try { await fn(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const sims = SIM_IDS.map(([id]) => ({ id, folder: folders[id] || '' }));
  const ready = sims.every((x) => x.folder);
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
          {step === 'start' && (
            <div>
              <h2>Set up FRS on this computer</h2>
              <p class="muted">Each simulator keeps its records in its own Google Drive. Before you start, install Google Drive for desktop and sign in with both simulator Gmail accounts.</p>
              <div class="choice">
                <button class="btn primary" onClick={() => { setMode('new'); setStep('folders'); }}>Start new records</button>
                <span class="small muted">First time: FRS creates the folders and the database.</span>
              </div>
              <div class="choice">
                <button class="btn" onClick={() => { setMode('connect'); setStep('folders'); }}>Connect existing records</button>
                <span class="small muted">New computer, or taking over from the previous Simulator Manager: everything done so far is still there.</span>
              </div>
              {hints.drives.length > 0 && <p class="small muted" style={{ marginTop: 14 }}>Google Drive found: {hints.drives.join(' · ')}</p>}
              <p class="small" style={{ marginTop: 18 }}><button class="linkbtn" onClick={() => setStep('single')}>Open an older single-folder records set (FRS 1.x)</button></p>
            </div>
          )}
          {step === 'folders' && (
            <div>
              <h2>{mode === 'new' ? 'Where to keep the records' : 'Connect the two Google Drive folders'}</h2>
              <p class="muted">{mode === 'new'
                ? 'Choose a new folder in each simulator\'s Google Drive. The library, reports and a copy of the database are kept in both.'
                : 'Choose the folder in each simulator\'s Google Drive that holds its FRS records. FRS takes the newest database copy and checks it before opening.'}</p>
              <Err msg={err} />
              <div class="form">
                {SIM_IDS.map(([id, label, account]) => <FolderPick id={id} label={label} account={account} mode={mode} value={folders[id] || ''} onChange={(v) => setFolders({ ...folders, [id]: v })} />)}
                {mode === 'new' && <Field label="Start the checklist from" hint="Months before this are not checked for missed items" full><input class="i" type="month" value={start} onChange={(e) => setStart(e.currentTarget.value)} /></Field>}
              </div>
              <div class="row" style={{ marginTop: 18 }}>
                <button class="btn" onClick={() => { setErr(''); setStep('start'); }}>Back</button>
                {mode === 'new'
                  ? <button class="btn primary" disabled={busy || !ready} onClick={() => run(async () => { const s = await call('setup_split', { sims, programme_start: start }); onState(s); setStep('person'); })}>Create the records</button>
                  : <button class="btn primary" disabled={busy || !ready} onClick={() => run(async () => { const s = await call('connect_split', { sims }); onState(s); })}>{busy ? 'Connecting…' : 'Connect and open'}</button>}
              </div>
            </div>
          )}
          {step === 'person' && (
            <div>
              <h2>Who runs the Simulator Department</h2>
              <p class="muted">Your name goes on the forms and on every entry in the audit trail. There is no password: FRS is for the Simulator Department's own computer. When someone takes over, use Settings → Person & handover.</p>
              <Err msg={err} />
              <div class="form">
                <Field label="Full name" full><Input value={f.full_name} onInput={set('full_name')} placeholder="Mohamad Shakirin b Abdullah" /></Field>
                <Field label="Name on forms" hint="As written in 'Done by'"><Input value={f.short_name} onInput={set('short_name')} placeholder="Shakirin" /></Field>
                <Field label="Staff ID"><Input value={f.staff_id} onInput={set('staff_id')} placeholder="IPH081" /></Field>
                <Field label="Position" full><Input value={f.position} onInput={set('position')} /></Field>
              </div>
              <button class="btn primary" style={{ marginTop: 18 }} disabled={busy || !f.full_name} onClick={() => run(async () => {
                const s = await call('create_first_admin', f);
                await seedFormMasters();
                onState({ ...s, user: null });
                setStep('library');
              })}>Continue</button>
            </div>
          )}
          {step === 'library' && <LibraryStep hints={hints} onDone={async () => onState(await call('app_state'))} />}
          {step === 'single' && (
            <div>
              <h2>Open a single-folder records set</h2>
              <p class="muted">For records made with FRS 1.x (one folder with 00_System\frs.db inside).</p>
              <Err msg={err} />
              <div class="row"><input class="i grow" value={single} onInput={(e) => setSingle(e.currentTarget.value)} /><button class="btn" onClick={async () => { const p = await pick({ directory: true, title: 'Records folder' }); if (p) setSingle(p); }}>Browse</button></div>
              <div class="row" style={{ marginTop: 18 }}>
                <button class="btn" onClick={() => setStep('start')}>Back</button>
                <button class="btn primary" disabled={busy || !single} onClick={() => run(async () => { const s = await call('open_root', { root: single }); onState(s); if (!s.user) setStep(s.has_users ? 'login' : 'person'); })}>Open</button>
              </div>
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
                  <button type="button" class="btn ghost" onClick={() => setStep('start')}>Use different records</button>
                </div>
              </form>
            </div>
          )}
          <p class="small faint" style={{ marginTop: 28 }}>FRS v{state.version}</p>
        </div>
      </div>
    </div>
  );
}

/** Last set-up step: files the department's controlled documents from the prepared list. */
function LibraryStep({ hints, onDone }) {
  const [path, setPath] = useState(hints.library_list || '');
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr('');
    try { const r = await call('doc_import', { path }); setRows(r.rows); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const n = (k) => (rows || []).filter((r) => r.result === k).length;
  return (
    <div>
      <h2>Fill the document library</h2>
      <p class="muted">FRS can file the regulations, manuals, certificates, MQTG and form masters listed in your document list in one go. Each file is copied in, fingerprinted and set read-only.</p>
      <Err msg={err} />
      <div class="row"><input class="i grow" value={path} onInput={(e) => setPath(e.currentTarget.value)} placeholder="FRS_Document_Library_Import.csv" />
        <button class="btn" disabled={busy || !!rows} onClick={async () => { const p = await pick({ title: 'Document list (CSV)', filters: [{ name: 'CSV list', extensions: ['csv'] }] }); if (p) setPath(Array.isArray(p) ? p[0] : p); }}>Browse</button></div>
      {busy && <p class="muted" style={{ marginTop: 12 }}>Filing documents… this can take a minute for large manuals.</p>}
      {rows && (
        <div style={{ marginTop: 12 }}>
          <p><b>{n('added')} added</b>{n('skipped') ? `, ${n('skipped')} already in the library` : ''}{n('error') ? `, ${n('error')} with a problem` : ''}.</p>
          {n('error') > 0 && <ul class="small">{rows.filter((r) => r.result === 'error').map((r) => <li>{r.title}: {r.detail}</li>)}</ul>}
        </div>
      )}
      <div class="row" style={{ marginTop: 18 }}>
        {!rows && <button class="btn primary" disabled={busy || !path} onClick={go}>{busy ? 'Filing…' : 'File the documents'}</button>}
        <button class={`btn ${rows ? 'primary' : ''}`} disabled={busy} onClick={onDone}>{rows ? 'Open FRS' : 'Skip for now'}</button>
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
      if (state.uses_password && Date.now() - last.current > (state.idle_lock_minutes || 15) * 60000) {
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
            <span>{state.user.position || (state.user.role === 'manager' ? 'Simulator Manager' : 'Simulator staff')}{state.user.staff_id ? ` · ${state.user.staff_id}` : ''}</span>
            {state.snapshot_error && <span class="warntext small" title={state.snapshot_error}>Google Drive copy not updated</span>}
            {state.uses_password && <div class="row">
              <button onClick={async () => onState(await call('logout'))}>Lock / sign out</button>
            </div>}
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
