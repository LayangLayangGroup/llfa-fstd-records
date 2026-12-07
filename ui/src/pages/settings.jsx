import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call, pick, openPath, autostart, isDesktop, bytesToB64, b64ToBytes } from '../api.js';
import { useApp, useData, Err, Modal, Field, Input, Select, Pill, dmy, dmyhm, baseName, todayIso } from '../ui.jsx';
import { FORM_MASTERS, HAND_FORMS, recogniseForm, openRecord } from '../formsui.jsx';
import { pdfText, issueRev } from '../scan.js';

function Org({ data, reload }) {
  const { toast, isManager } = useApp();
  const [v, setV] = useState({ ...data.settings });
  const keys = [['org_name', 'Organisation'], ['dept_name', 'Department'], ['ack_name', 'Acknowledged / reviewed by (name on forms)'], ['ack_title', 'Their title'], ['checked_title', 'Your title on forms (Checked by)'], ['qtg_checker_validation', 'QTG checker validated under (e.g. LLFA-SIM-TN-05, date)'], ['default_comment', 'Default F09 comment'], ['backup_reminder_days', 'Remind to back up after (days)'], ['integrity_check_days', 'Remind to run integrity check after (days)'], ['programme_start', 'Checklist starts from (YYYY-MM)'], ['org_address', 'Address (dossier)'], ['org_phone', 'Phone (dossier)'], ['org_email', 'Email (dossier)']];
  return (
    <div class="sheet pad">
      <div class="form">
        {keys.map(([k, t]) => <Field label={t}><Input value={v[k]} onInput={(x) => setV({ ...v, [k]: x })} disabled={!isManager} /></Field>)}
      </div>
      {isManager && <button class="btn primary" style={{ marginTop: 14 }} onClick={async () => { try { const vals = {}; keys.forEach(([k]) => { if ((v[k] ?? '') !== (data.settings[k] ?? '')) vals[k] = v[k]; }); await call('settings_set', { values: vals }); toast('Settings saved'); reload(); } catch (e) { toast(e.message, true); } }}>Save</button>}
    </div>
  );
}

function SimCard({ s, reload }) {
  const { toast, isManager } = useApp();
  const [v, setV] = useState({ ...s });
  const fields = [['label', 'Label'], ['kind', 'Type / software'], ['caam_id', 'CAAM ID'], ['qualification', 'Qualification'], ['flight_logger_name', 'Name in FlightLogger'], ['coq_no', 'CoQ number'], ['coq_issued', 'CoQ issued (YYYY-MM-DD)'], ['uac_no', 'UAC number'], ['uac_issued', 'UAC issued'], ['valid_until', 'CoQ / UAC valid until'], ['qyear_start', 'Qualification year starts (MM-DD)'], ['status_note', 'Status note']];
  return (
    <div class="sheet pad" style={{ marginBottom: 14 }}>
      <h3 style={{ marginTop: 0 }}>{s.id}</h3>
      <div class="form3">{fields.map(([k, t]) => <Field label={t}><Input value={v[k]} onInput={(x) => setV({ ...v, [k]: x })} disabled={!isManager} /></Field>)}</div>
      {isManager && <button class="btn primary" style={{ marginTop: 12 }} onClick={async () => { try { const f = {}; fields.forEach(([k]) => { if ((v[k] ?? '') !== (s[k] ?? '')) f[k] = v[k] ?? ''; }); await call('sim_update', { id: s.id, fields: f }); toast(`${s.id} saved`); reload(); } catch (e) { toast(e.message, true); } }}>Save {s.short}</button>}
    </div>
  );
}

function AddSim({ data, reload }) {
  const { toast, isManager, onState, layout } = useApp();
  const [open, setOpen] = useState(false);
  const split = (data.layout || layout)?.mode === 'split';
  const [v, setV] = useState({ id: '', short: '', kind: '', caam_id: '', qualification: 'FNPT II', flight_logger_name: '', valid_until: '', host: data.sims[0]?.id || '' });
  const [err, setErr] = useState('');
  if (!isManager) return null;
  if (!open) return <button class="btn" onClick={() => setOpen(true)}>Add a simulator…</button>;
  const set = (k) => (x) => setV({ ...v, [k]: x });
  return (
    <div class="sheet pad" style={{ marginBottom: 14 }}>
      <h3 style={{ marginTop: 0 }}>Add a simulator</h3>
      <p class="small muted">For a new FSTD joining the department. It gets its own records folders, the standard checklist programme (change it in Checklist programme) and its own pages, hours and reports. The ID cannot be changed later.</p>
      <Err msg={err} />
      <div class="form3">
        <Field label="Simulator ID (serial)" hint="e.g. TRC6000-XX-001"><Input value={v.id} onInput={set('id')} /></Field>
        <Field label="Short name" hint="e.g. MEP, SEP, HEL"><Input value={v.short} onInput={set('short')} /></Field>
        <Field label="Type / software"><Input value={v.kind} onInput={set('kind')} /></Field>
        <Field label="CAAM ID"><Input value={v.caam_id} onInput={set('caam_id')} /></Field>
        <Field label="Qualification"><Input value={v.qualification} onInput={set('qualification')} /></Field>
        <Field label="Name in FlightLogger"><Input value={v.flight_logger_name} onInput={set('flight_logger_name')} /></Field>
        <Field label="CoQ / UAC valid until" hint="YYYY-MM-DD, can be added later"><Input value={v.valid_until} onInput={set('valid_until')} /></Field>
        {split && <Field label="Keep its records in" hint="The Google Drive folder of"><Select value={v.host} onChange={set('host')} options={data.sims.map((s) => [s.id, `${s.id}'s Google Drive`])} /></Field>}
      </div>
      <div class="row" style={{ marginTop: 12 }}>
        <button class="btn" onClick={() => setOpen(false)}>Cancel</button>
        <button class="btn primary" disabled={!v.id.trim() || !v.short.trim()} onClick={async () => { setErr(''); try { const st = await call('sim_add', { ...v, host: split ? v.host : undefined }); onState(st); toast(`${v.id.toUpperCase()} added`); setOpen(false); reload(); } catch (e) { setErr(e.message); } }}>Add simulator</button>
      </div>
    </div>
  );
}

function Sims({ data, reload }) {
  return <>{data.sims.map((s) => <SimCard key={s.id} s={s} reload={reload} />)}<AddSim data={data} reload={reload} /></>;
}

const fmtBytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`);

/** This computer's FRS folder, space used by the records, and tidying the folder layout. */
function Storage() {
  const { toast } = useApp();
  const home = useData('home_info', {});
  const st = useData('storage_report', {});
  const plan = useData('records_reorganise', { dry_run: true });
  const [busy, setBusy] = useState(false);
  return (
    <div class="sheet pad" style={{ marginTop: 14 }}>
      <h3 style={{ marginTop: 0 }}>FRS folder on this computer</h3>
      {home.data && <>
        <p class="small">{home.data.home} <button class="btn ghost sm" onClick={() => openPath(home.data.home)}>Open</button></p>
        <dl class="kv small">{home.data.folders.map((f) => <><dt>{f.name}</dt><dd>{f.what} <button class="btn ghost sm" onClick={() => openPath(f.path)}>Open</button></dd></>)}</dl>
      </>}
      <h3>Space used by the records</h3>
      <p class="small muted">The records sync to each simulator's Google account (15 GB free each). Scans at 200 dpi in grey are about 100-300 KB a page. The estimate below assumes the department keeps filing at the same rate.</p>
      {st.data && (
        <div class="tablewrap"><table class="log">
          <thead><tr><th>Folder</th><th class="right">Files</th><th class="right">Used now</th><th class="right">A month (average)</th><th class="right">In 5 years</th><th>Biggest part</th></tr></thead>
          <tbody>{st.data.roots.map((r) => { const big = [...r.folders].sort((a, b) => b.bytes - a.bytes)[0]; return (
            <tr><td>{r.name}<div class="tiny muted">{r.path}</div></td><td class="right">{r.files}</td><td class="right">{fmtBytes(r.bytes)}</td><td class="right">{fmtBytes(r.per_month)}</td>
              <td class="right">{r.five_years > 12e9 ? <Pill kind="warn">{fmtBytes(r.five_years)}</Pill> : r.five_years > 8e9 ? <Pill kind="caution">{fmtBytes(r.five_years)}</Pill> : fmtBytes(r.five_years)}</td>
              <td class="small">{big ? `${big.name} (${fmtBytes(big.bytes)})` : ''}</td></tr>
          ); })}</tbody>
        </table></div>
      )}
      {plan.data && plan.data.to_move > 0 && (
        <div class="notebox" style={{ marginTop: 12 }}>
          <b>{plan.data.to_move} monthly record(s) are in the older folder layout.</b> FRS now keeps each month's scans in <i>Hand_Filled_Forms</i> and its reports in <i>Monthly_Reports</i>.
          <div style={{ marginTop: 8 }}><button class="btn primary sm" disabled={busy} onClick={async () => { setBusy(true); try { const r = await call('records_reorganise', {}); toast(`${r.moved} record(s) moved into the new folders${r.problems.length ? `; ${r.problems.length} left where they were` : ''}`, !!r.problems.length); plan.reload(); st.reload(); } catch (e) { toast(e.message, true); } setBusy(false); }}>{busy ? 'Moving…' : 'Move them now'}</button>
            <span class="small muted"> Each file is checked against its fingerprint before and after; every move is in the audit trail.</span></div>
        </div>
      )}
    </div>
  );
}

function Programme({ data, reload }) {
  const { toast, isManager, sims } = useApp();
  const [sim, setSim] = useState(sims[0].id);
  const [edit, setEdit] = useState(null);
  const rows = data.programme.filter((p) => p.sim_id === sim);
  const FREQ = { weekly: 'Every week (Monday-Sunday)', monthly: 'Every month', months: 'In the listed months', airac: 'Every AIRAC cycle' };
  return (
    <div>
      <p class="muted">Each rule creates checklist items. Months are numbers (2,5,8,11 = Feb, May, Aug, Nov). Due: <span class="mono">eom</span> = end of month, <span class="mono">next:10</span> = 10th of the next month, <span class="mono">sun</span> = Sunday of the week, <span class="mono">eff+7</span> = 7 days after the AIRAC date. Changes rebuild open items from this month on.</p>
      <div class="seg" style={{ marginBottom: 10 }}>{sims.map((s) => <button class={sim === s.id ? 'on' : ''} onClick={() => setSim(s.id)}>{s.id}</button>)}</div>
      <div class="tablewrap"><table class="log"><thead><tr><th>Item</th><th>Form</th><th>When</th><th>Months</th><th>Due</th><th>F09 text</th><th>N/A allowed</th><th>Active</th><th /></tr></thead><tbody>
        {rows.map((p) => <tr><td>{p.title}</td><td class="small">{p.form_ref}</td><td class="small">{FREQ[p.freq]}</td><td class="small">{p.months}</td><td class="small mono">{p.due_rule}</td><td class="small">{p.f09_text}</td><td>{p.allow_na ? 'Yes' : 'No'}</td><td>{p.active ? <Pill kind="go">On</Pill> : <Pill>Off</Pill>}</td><td>{isManager && <button class="btn ghost sm" onClick={() => setEdit({ ...p })}>Change</button>}</td></tr>)}
      </tbody></table></div>
      {edit && (
        <Modal title={`Change "${edit.title}"`} sub={edit.sim_id} onClose={() => setEdit(null)} footer={[<button class="btn" onClick={() => setEdit(null)}>Cancel</button>, <button class="btn primary" onClick={async () => {
          try { await call('programme_update', { id: edit.id, fields: { title: edit.title, months: edit.months || '', due_rule: edit.due_rule || '', f09_text: edit.f09_text || '', active: !!edit.active, allow_na: !!edit.allow_na } }); toast('Programme changed'); setEdit(null); reload(); } catch (e) { toast(e.message, true); }
        }}>Save rule</button>]}>
          <div class="form">
            <Field label="Title" full><Input value={edit.title} onInput={(v) => setEdit({ ...edit, title: v })} /></Field>
            {edit.freq === 'months' && <Field label="Months (1-12, comma separated)"><Input value={edit.months} onInput={(v) => setEdit({ ...edit, months: v })} /></Field>}
            <Field label="Due rule"><Input value={edit.due_rule} onInput={(v) => setEdit({ ...edit, due_rule: v })} /></Field>
            <Field label="F09 line text" full><Input value={edit.f09_text} onInput={(v) => setEdit({ ...edit, f09_text: v })} /></Field>
            <Field label="Allow staff to mark N/A" check><input type="checkbox" checked={!!edit.allow_na} onChange={(e) => setEdit({ ...edit, allow_na: e.currentTarget.checked })} /></Field>
            <Field label="Active" check><input type="checkbox" checked={!!edit.active} onChange={(e) => setEdit({ ...edit, active: e.currentTarget.checked })} /></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Person() {
  const { toast, user, onState, isManager } = useApp();
  const { data, reload } = useData('users_list', {});
  const [f, setF] = useState({ full_name: '', short_name: '', staff_id: '', position: 'Simulator Manager', keep_previous: false });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF({ ...f, [k]: v });
  return (
    <div class="split">
      <div class="sheet pad">
        <h3 style={{ marginTop: 0 }}>Running the department now</h3>
        <dl class="kv"><dt>Name</dt><dd>{user.full_name}</dd><dt>Name on forms</dt><dd>{user.short_name}</dd><dt>Staff ID</dt><dd>{user.staff_id || '-'}</dd><dt>Position</dt><dd>{user.position || '-'}</dd></dl>
        <h3>Everyone who has kept these records</h3>
        <div class="tablewrap"><table class="log"><thead><tr><th>Name</th><th>Staff ID</th><th>Position</th><th>Since</th><th /></tr></thead><tbody>
          {(data || []).map((u) => <tr><td>{u.full_name}</td><td class="small">{u.staff_id}</td><td class="small">{u.position}</td><td class="small">{dmy(u.created_at?.slice(0, 10))}</td><td>{u.active ? <Pill kind="go">Current</Pill> : <Pill>Handed over</Pill>}</td></tr>)}
        </tbody></table></div>
        <p class="small muted">Names are never removed, so every record keeps the name of the person who filed it.</p>
      </div>
      {isManager && <div class="sheet pad">
        <h3 style={{ marginTop: 0 }}>Hand over to a new person</h3>
        <p class="small muted">Use this when someone takes over the Simulator Department. From then on, new entries and forms carry the new person's name. Nothing that was done before changes.</p>
        <Err msg={err} />
        <div class="form">
          <Field label="Full name" full><Input value={f.full_name} onInput={set('full_name')} /></Field>
          <Field label="Name on forms"><Input value={f.short_name} onInput={set('short_name')} /></Field>
          <Field label="Staff ID"><Input value={f.staff_id} onInput={set('staff_id')} /></Field>
          <Field label="Position" full><Input value={f.position} onInput={set('position')} /></Field>
          <Field label={`Keep ${user.short_name} as an active name (for example, still helping)`} check full><input type="checkbox" checked={f.keep_previous} onChange={(e) => set('keep_previous')(e.currentTarget.checked)} /></Field>
        </div>
        <button class="btn primary" style={{ marginTop: 12 }} disabled={busy || !f.full_name} onClick={async () => {
          if (!confirm(`Hand the Simulator Department records over to ${f.full_name}?`)) return;
          setBusy(true); setErr('');
          try { const s = await call('handover', f); toast(`Handed over to ${f.full_name}`); onState(s); reload(); } catch (e) { setErr(e.message); }
          setBusy(false);
        }}>Hand over</button>
      </div>}
    </div>
  );
}

function System({ data }) {
  const { toast, version, snapshot_error, onState } = useApp();
  const [auto, setAuto] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { autostart().then(setAuto).catch(() => {}); }, []);
  const L = data.layout || {};
  return (
    <div class="sheet pad">
      <dl class="kv">
        {L.mode === 'split' ? <>
          {L.sims.map((s) => <><dt>{s.id}</dt><dd>{s.folder} <button class="btn ghost sm" onClick={() => openPath(s.folder)}>Open</button></dd></>)}
          <dt>Department (library, reports)</dt><dd>{L.dept} <button class="btn ghost sm" onClick={() => openPath(L.dept)}>Open</button></dd>
          {L.mirror && <><dt>Second copy</dt><dd>{L.mirror}</dd></>}
          <dt>Database</dt><dd>Kept on this computer ({L.db}). A copy is written to both Department folders after every change and when FRS closes.</dd>
        </> : <><dt>Records folder</dt><dd>{data.root} <button class="btn ghost sm" onClick={() => openPath(data.root)}>Open</button></dd></>}
        <dt>Version</dt><dd>FRS v{version}</dd>
        <dt>Network</dt><dd>FRS itself makes no network connections. Google Drive for desktop uploads the folders to each simulator's Google account.</dd>
      </dl>
      {snapshot_error && <div class="errbox" style={{ marginTop: 10 }}>{snapshot_error}</div>}
      <div class="sheet pad" style={{ marginTop: 14, background: 'var(--paper, #fafbfc)' }}>
        <h3 style={{ marginTop: 0 }}>Use other records on this computer</h3>
        <p class="small muted">Goes back to the set-up screen to start new records (for example in the simulators' Google Drives) or connect existing ones. The records open now are not changed or deleted; you can open them again later from the set-up screen.</p>
        <button class="btn" onClick={async () => { if (!confirm('Close these records and go to the set-up screen? Nothing is deleted.')) return; try { const s = await call('records_close'); onState(s); } catch (e) { toast(e.message, true); } }}>Set up new records or connect other records…</button>
      </div>
      {L.mode === 'split' && <button class="btn" style={{ marginTop: 12 }} disabled={busy} onClick={async () => { setBusy(true); try { const r = await call('mirror_sync'); toast(`Google Drive copies up to date${r.copied ? ` (${r.copied} file(s) copied to the second Department folder)` : ''}${r.different?.length ? `. ${r.different.length} file(s) differ: run Audit & integrity` : ''}`, !!r.different?.length); } catch (e) { toast(e.message, true); } setBusy(false); }}>Bring the Google Drive copies up to date</button>}
      <Storage />
      {isDesktop && auto !== null && (
        <label class="f check" style={{ marginTop: 14 }}><input type="checkbox" checked={auto} onChange={async (e) => { const on = e.currentTarget.checked; try { await autostart(on); setAuto(on); toast(on ? 'FRS will open when Windows starts, with today\'s reminders' : 'FRS will not open at start-up'); } catch (x) { toast(String(x), true); } }} /><span>Open FRS when Windows starts, so reminders show every morning</span></label>
      )}
    </div>
  );
}


function ReplaceForm({ docNo, title, current, onClose, onDone }) {
  const { toast } = useApp();
  const [f, setF] = useState({ issue: current?.issue || '3', revision: current?.revision || '0', effective: todayIso(), notes: '' });
  const [path, setPath] = useState('');
  const [err, setErr] = useState('');
  const signed = docNo.endsWith('-SIGNED');
  return (
    <Modal title={`Replace ${signed ? 'signed' : 'blank'} form ${docNo.replace('-SIGNED', '')}`} sub="The current version is kept on file as Superseded. FRS uses the new one from now on." onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" onClick={async () => {
        try {
          if (!path) throw new Error('Choose the PDF of the new form');
          if (signed && !f.notes.trim()) throw new Error('Say who signed this form (for example: Checked by ..., Acknowledged by ...)');
          await call('doc_add', { category: 'FORM', doc_no: docNo, title, issue: f.issue, revision: f.revision, effective: f.effective, applies_to: 'ALL', status: 'current', notes: f.notes, path, supersede_id: current?.id });
          toast(`${docNo} replaced`);
          onDone();
          onClose();
        } catch (e) { setErr(e.message); }
      }}>Use this form</button>]}>
      <Err msg={err} />
      <div class="form">
        <Field label="New form (PDF)" full><div class="row"><button class="btn" onClick={async () => { const p = await pick({ title: 'Form PDF', filters: [{ name: 'PDF', extensions: ['pdf'] }] }); if (p) setPath(Array.isArray(p) ? p[0] : p); }}>Choose PDF…</button><span class="small muted">{path ? baseName(path) : 'None'}</span></div></Field>
        <Field label="Issue"><Input value={f.issue} onInput={(v) => setF({ ...f, issue: v })} /></Field>
        <Field label="Revision"><Input value={f.revision} onInput={(v) => setF({ ...f, revision: v })} /></Field>
        <Field label="Effective"><input class="i" type="date" value={f.effective} onChange={(e) => setF({ ...f, effective: e.currentTarget.value })} /></Field>
        <Field label={signed ? 'Signed by (who is on this form)' : 'Note'} full><Input value={f.notes} onInput={(v) => setF({ ...f, notes: v })} placeholder={signed ? 'Checked by Mohamad Shakirin; Acknowledged by Capt. Norzi Azman (CFI)' : ''} /></Field>
      </div>
      <p class="small muted">Keep the same layout as the current form so FRS fills it in the right places. FRS warns you on the first fill of a new form so you can check it.</p>
    </Modal>
  );
}

const ALL_FORMS = () => [...HAND_FORMS.slice(0, 6), ...FORM_MASTERS, HAND_FORMS[6]].sort((a, b) => a[0].localeCompare(b[0]));
const formTitle = (ref) => ALL_FORMS().find((f) => f[0] === ref)?.[1] || ref;
const isFilled = (ref) => FORM_MASTERS.some((f) => f[0] === ref);

/** Loads a whole folder of forms: each PDF is recognised by its name (F01 ... F09, F08A, subjective test). */
function LoadFormsFolder({ current, onClose, onDone }) {
  const { toast } = useApp();
  const [rows, setRows] = useState(null);
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const choose = async () => {
    const p = await pick({ directory: true, title: 'Folder with the forms (PDF)' });
    if (!p) return;
    setErr(''); setBusy('Reading the folder…');
    try {
      const d = await call('dir_scan', { path: Array.isArray(p) ? p[0] : p, exts: ['pdf'] });
      setFolder(d.folder);
      const shas = await call('files_sha', { paths: d.files.map((f) => f.path) });
      const seen = new Set();
      const out = [];
      for (const f of d.files) {
        const g = recogniseForm(`${d.folder}/${f.rel}`);
        const no = g.ref ? `${g.ref}${g.signed ? '-SIGNED' : ''}` : '';
        const sha = shas.find((x) => x.path === f.path)?.sha256;
        const cur = no && current(no);
        let ir = { issue: '', revision: '' };
        try { ir = issueRev(await pdfText(b64ToBytes((await call('file_b64', { path: f.path })).b64), 1)); } catch {}
        const same = cur && cur.sha256 === sha;
        out.push({ ...f, ref: g.ref, signed: g.signed, no, sha, issue: ir.issue || cur?.issue || '', revision: ir.revision || cur?.revision || '', use: !!g.ref && !same && !seen.has(no), same, dup: seen.has(no) });
        if (no) seen.add(no);
      }
      setRows(out);
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const set = (i, k, v) => setRows(rows.map((r, j) => {
    if (j !== i) return r;
    const n = { ...r, [k]: v };
    if (k === 'ref' || k === 'signed') n.no = n.ref ? `${n.ref}${n.signed ? '-SIGNED' : ''}` : '';
    if (k === 'ref' && !v) n.use = false;
    return n;
  }));
  const load = async () => {
    setErr('');
    let n = 0;
    try {
      for (const r of rows.filter((x) => x.use && x.no)) {
        setBusy(`Loading ${r.no}…`);
        const cur = current(r.no);
        await call('doc_add', {
          category: 'FORM', doc_no: r.no, title: `${formTitle(r.ref)} (${r.signed ? 'approved, signed' : 'blank'})`, issue: r.issue, revision: r.revision,
          applies_to: 'ALL', status: 'current', path: r.path, supersede_id: cur?.id,
          notes: r.signed ? `Approved signed form, loaded from folder "${folder}"` : `Loaded from folder "${folder}"`,
        });
        n++;
      }
      toast(`${n} form${n === 1 ? '' : 's'} loaded from "${folder}"`);
      onDone(); onClose();
    } catch (e) { setErr(`${n ? `${n} loaded, then: ` : ''}${e.message}`); onDone(); }
    setBusy('');
  };
  const opts = [['', 'Not a form - skip'], ...ALL_FORMS().map(([r, t]) => [r, `${r} - ${t}`])];
  return (
    <Modal wide title="Load forms from a folder" sub={`Put the approved forms in one folder (sub-folders are fine). FRS recognises each form by its number in the file name, and treats a file or folder with "Signed" in its name as the signed copy.`} onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={!!busy || !rows || !rows.some((r) => r.use)} onClick={load}>{busy || `Load ${(rows || []).filter((r) => r.use).length} form(s)`}</button>]}>
      <Err msg={err} />
      <div class="row" style={{ marginBottom: 10 }}><button class="btn" disabled={!!busy} onClick={choose}>{rows ? 'Choose another folder…' : 'Choose folder…'}</button><span class="small muted">{busy || folder || 'No folder chosen'}</span></div>
      {rows && (
        <div class="tablewrap" style={{ maxHeight: 440, overflow: 'auto' }}><table class="log">
          <thead><tr><th>Load</th><th>File</th><th>Recognised as</th><th>Signed</th><th>Issue</th><th>Rev</th><th /></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr>
              <td><input type="checkbox" checked={r.use} disabled={!r.ref} onChange={(e) => set(i, 'use', e.currentTarget.checked)} /></td>
              <td class="small">{r.rel}</td>
              <td><Select value={r.ref} onChange={(v) => set(i, 'ref', v)} options={opts} /></td>
              <td><input type="checkbox" checked={r.signed} onChange={(e) => set(i, 'signed', e.currentTarget.checked)} /></td>
              <td><input class="i" style={{ width: 50 }} value={r.issue} onInput={(e) => set(i, 'issue', e.currentTarget.value)} /></td>
              <td><input class="i" style={{ width: 50 }} value={r.revision} onInput={(e) => set(i, 'revision', e.currentTarget.value)} /></td>
              <td class="small">{r.same ? <Pill kind="go">Same as current</Pill> : r.dup ? <Pill kind="caution">Second file for this form</Pill> : r.ref && current(r.no) ? 'Replaces current' : r.ref ? 'New' : ''}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <p class="small muted">The current form is kept as an earlier version, never deleted. F07, F08, F08A and F09 are filled by FRS: if a new one has a different layout, FRS warns you on the first fill so you can check it.</p>
    </Modal>
  );
}

function Forms() {
  const { toast, isManager } = useApp();
  const { data, reload } = useData('docs_list', { category: 'FORM' });
  const set = useData('settings_get', {});
  const [rep, setRep] = useState(null);
  const [folder, setFolder] = useState(false);
  const cur = (no) => (data || []).find((d) => d.doc_no === no && d.status === 'current');
  const hist = (no) => (data || []).filter((d) => d.doc_no === no && d.status === 'superseded');
  const footer = set.data?.settings?.form_footer === '1';
  const rowsFor = ([ref, title]) => (isFilled(ref) ? [[`${ref}-SIGNED`, title, 'Signed'], [ref, title, 'Blank']] : [[cur(`${ref}-SIGNED`) || !cur(ref) ? `${ref}-SIGNED` : ref, title, 'Hand']]);
  return (
    <div>
      <div class="tabhead">
        <p class="muted" style={{ margin: 0, maxWidth: 900 }}>The department's form set. FRS fills <b>F07, F08, F08A and F09</b> on your forms exactly as they are: <b>Signed</b> is the approved form with signatures and stamp (official at once), <b>Blank</b> is for wet signatures. The other forms are filled in by hand; FRS keeps the current approved copy so you can print it.</p>
        {isManager && <button class="btn primary" onClick={() => setFolder(true)}>Load forms from a folder…</button>}
      </div>
      <div class="tablewrap"><table class="log"><thead><tr><th>Form</th><th>Version</th><th>Current file</th><th>Added</th><th>Note</th><th>Earlier</th><th /></tr></thead><tbody>
        {ALL_FORMS().flatMap(rowsFor).map(([no, title, kind]) => {
          const c = cur(no);
          return (
            <tr>
              <td><b>{no.replace('-SIGNED', '')}</b> <Pill kind={kind === 'Signed' ? 'bronze' : kind === 'Blank' ? 'off' : 'info'}>{kind === 'Hand' ? (c?.doc_no?.endsWith('-SIGNED') ? 'Signed · by hand' : 'By hand') : kind}</Pill><div class="small muted">{title}</div></td>
              <td class="small nowrap">{c ? `Issue ${c.issue || '-'} Rev ${c.revision || '-'}` : <Pill kind="warn">Not loaded</Pill>}</td>
              <td>{c && <button class="btn ghost sm" onClick={() => openRecord(c.record_id, toast)}>Open / print</button>}</td>
              <td class="small nowrap">{c ? `${dmy(c.created_at)} · ${c.created_by}` : ''}</td>
              <td class="small">{c?.notes && c.notes !== 'Built-in master' ? c.notes : kind === 'Signed' && c ? 'As supplied with FRS' : ''}</td>
              <td class="small">{hist(no).length || ''}</td>
              <td class="right">{isManager && <button class="btn sm" onClick={() => setRep({ no, title: `${title} (${kind === 'Blank' ? 'blank' : 'approved, signed'})`, c })}>Replace…</button>}</td>
            </tr>
          );
        })}
      </tbody></table></div>
      {isManager && set.data && (
        <label class="f check" style={{ marginTop: 14 }}>
          <input type="checkbox" checked={footer} onChange={async (e) => { try { await call('settings_set', { values: { form_footer: e.currentTarget.checked ? '1' : '0' } }); set.reload(); toast(e.currentTarget.checked ? 'Generated forms will carry the FRS issue line' : 'Generated forms will look exactly like your forms'); } catch (x) { toast(x.message, true); } }} />
          <span>Print a small FRS issue line (date, audit seal) at the foot of generated forms. Off: the form looks exactly like the approved master; the seal is still kept in the records.</span>
        </label>
      )}
      {rep && <ReplaceForm docNo={rep.no} title={rep.title} current={rep.c} onClose={() => setRep(null)} onDone={reload} />}
      {folder && <LoadFormsFolder current={cur} onClose={() => setFolder(false)} onDone={reload} />}
    </div>
  );
}

export default function Settings() {
  const [tab, setTab] = useState('sims');
  const { data, reload, error } = useData('settings_get', {});
  const TABS = [['sims', 'Simulators'], ['forms', 'Forms & signatures'], ['org', 'Organisation & dossier'], ['person', 'Person & handover'], ['prog', 'Checklist programme'], ['sys', 'Records folders & system']];
  return (
    <div class="page">
      <div class="head"><div><h1>Settings</h1><p>Changes are written to the audit trail. Only the Simulator Manager can change the programme, simulators and users.</p></div></div>
      <div class="seg" style={{ marginBottom: 16 }}>{TABS.map(([k, t]) => <button class={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>)}</div>
      <Err msg={error} />
      {data && tab === 'org' && <Org data={data} reload={reload} />}
      {tab === 'forms' && <Forms />}
      {data && tab === 'sims' && <Sims data={data} reload={reload} />}
      {data && tab === 'prog' && <Programme data={data} reload={reload} />}
      {tab === 'person' && <Person />}
      {data && tab === 'sys' && <System data={data} />}
    </div>
  );
}
