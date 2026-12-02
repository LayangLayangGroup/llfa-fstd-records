import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call, pick, openPath, autostart, isDesktop, bytesToB64, b64ToBytes } from '../api.js';
import { useApp, useData, Err, Modal, Field, Input, Select, Pill, dmy, dmyhm, baseName, todayIso } from '../ui.jsx';
import { FORM_MASTERS, openRecord } from '../formsui.jsx';

function Org({ data, reload }) {
  const { toast, isManager } = useApp();
  const [v, setV] = useState({ ...data.settings });
  const keys = [['org_name', 'Organisation'], ['dept_name', 'Department'], ['ack_name', 'Acknowledged / reviewed by (name on forms)'], ['ack_title', 'Their title'], ['default_comment', 'Default F09 comment'], ['idle_lock_minutes', 'Lock after idle (minutes)'], ['backup_reminder_days', 'Remind to back up after (days)'], ['integrity_check_days', 'Remind to run integrity check after (days)'], ['programme_start', 'Checklist starts from (YYYY-MM)'], ['org_address', 'Address (dossier)'], ['org_phone', 'Phone (dossier)'], ['org_email', 'Email (dossier)']];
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

function Sims({ data, reload }) {
  return data.sims.map((s) => <SimCard key={s.id} s={s} reload={reload} />);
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

function Users() {
  const { toast, isManager, user } = useApp();
  const { data, reload } = useData('users_list', {});
  const [edit, setEdit] = useState(null);
  const [pw, setPw] = useState(null);
  const [err, setErr] = useState('');
  if (!isManager) return <p class="muted">Only the Simulator Manager manages user accounts.</p>;
  return (
    <div>
      <div class="row" style={{ marginBottom: 10 }}><span class="grow muted">People are deactivated, never deleted, so their name stays on the records they filed.</span><button class="btn primary" onClick={() => { setErr(''); setEdit({ role: 'staff', active: 1, isNew: true }); }}>Add user</button></div>
      <div class="tablewrap"><table class="log"><thead><tr><th>Name</th><th>User name</th><th>Staff ID</th><th>Position</th><th>Role</th><th>Signature image</th><th>Status</th><th /></tr></thead><tbody>
        {(data || []).map((u) => <tr><td>{u.full_name}</td><td class="small">{u.username}</td><td class="small">{u.staff_id}</td><td class="small">{u.position}</td><td>{u.role === 'manager' ? 'Simulator Manager' : 'Staff'}</td><td>{u.has_signature ? 'Yes' : <span class="muted small">No</span>}</td><td>{u.active ? <Pill kind="go">Active</Pill> : <Pill>Deactivated</Pill>}{u.must_change ? <div class="small muted">Must set own password</div> : ''}</td>
          <td class="right nowrap"><button class="btn ghost sm" onClick={() => { setErr(''); setEdit({ ...u }); }}>Change</button><button class="btn ghost sm" onClick={() => setPw({ id: u.id, name: u.full_name, password: '' })}>Reset password</button></td></tr>)}
      </tbody></table></div>
      {edit && (
        <Modal title={edit.isNew ? 'Add user' : `Change ${edit.full_name}`} onClose={() => setEdit(null)} footer={[<button class="btn" onClick={() => setEdit(null)}>Cancel</button>, <button class="btn primary" onClick={async () => {
          try { if (edit.isNew) await call('user_create', edit); else await call('user_update', { ...edit, active: !!edit.active }); toast('User saved'); setEdit(null); reload(); } catch (e) { setErr(e.message); }
        }}>Save</button>]}>
          <Err msg={err} />
          <div class="form">
            <Field label="Full name" full><Input value={edit.full_name} onInput={(v) => setEdit({ ...edit, full_name: v })} /></Field>
            <Field label="Name on forms"><Input value={edit.short_name} onInput={(v) => setEdit({ ...edit, short_name: v })} /></Field>
            <Field label="Staff ID"><Input value={edit.staff_id} onInput={(v) => setEdit({ ...edit, staff_id: v })} /></Field>
            <Field label="Position"><Input value={edit.position} onInput={(v) => setEdit({ ...edit, position: v })} /></Field>
            <Field label="Role"><Select value={edit.role} onChange={(v) => setEdit({ ...edit, role: v })} options={[['staff', 'Staff'], ['manager', 'Simulator Manager']]} /></Field>
            {edit.isNew && <><Field label="User name"><Input value={edit.username} onInput={(v) => setEdit({ ...edit, username: v })} /></Field><Field label="First password" hint="They must change it at first sign-in"><input class="i" type="password" value={edit.password || ''} onInput={(e) => setEdit({ ...edit, password: e.currentTarget.value })} /></Field></>}
            {!edit.isNew && edit.id !== user.id && <Field label="Active" check><input type="checkbox" checked={!!edit.active} onChange={(e) => setEdit({ ...edit, active: e.currentTarget.checked })} /></Field>}
          </div>
        </Modal>
      )}
      {pw && (
        <Modal title={`Reset password for ${pw.name}`} onClose={() => setPw(null)} footer={[<button class="btn" onClick={() => setPw(null)}>Cancel</button>, <button class="btn primary" onClick={async () => { try { await call('user_reset_password', pw); toast('Password reset; they must change it at next sign-in'); setPw(null); reload(); } catch (e) { toast(e.message, true); } }}>Reset</button>]}>
          <Field label="Temporary password" hint="At least 8 characters"><input class="i" type="password" value={pw.password} onInput={(e) => setPw({ ...pw, password: e.currentTarget.value })} /></Field>
        </Modal>
      )}
    </div>
  );
}

function Me() {
  const { toast, user, onState } = useApp();
  const [f, setF] = useState({ old: '', new: '', new2: '' });
  return (
    <div class="split">
      <div class="sheet pad">
        <h3 style={{ marginTop: 0 }}>Change password</h3>
        <div class="form">
          <Field label="Current password" full><input class="i" type="password" value={f.old} onInput={(e) => setF({ ...f, old: e.currentTarget.value })} /></Field>
          <Field label="New password"><input class="i" type="password" value={f.new} onInput={(e) => setF({ ...f, new: e.currentTarget.value })} /></Field>
          <Field label="Repeat"><input class="i" type="password" value={f.new2} onInput={(e) => setF({ ...f, new2: e.currentTarget.value })} /></Field>
        </div>
        <button class="btn primary" style={{ marginTop: 12 }} onClick={async () => { try { if (f.new !== f.new2) throw new Error('The two new passwords are different'); onState(await call('change_password', { old: f.old, new: f.new })); toast('Password changed'); setF({ old: '', new: '', new2: '' }); } catch (e) { toast(e.message, true); } }}>Change password</button>
      </div>
    </div>
  );
}

function System({ data }) {
  const { toast, version } = useApp();
  const [auto, setAuto] = useState(null);
  useEffect(() => { autostart().then(setAuto).catch(() => {}); }, []);
  return (
    <div class="sheet pad">
      <dl class="kv">
        <dt>Records folder</dt><dd>{data.root} <button class="btn ghost sm" onClick={() => openPath(data.root)}>Open</button></dd>
        <dt>Version</dt><dd>FRS v{version}</dd>
        <dt>Network</dt><dd>FRS makes no network connections. Records stay on this PC and your backups.</dd>
      </dl>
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

function Forms() {
  const { toast, isManager } = useApp();
  const { data, reload } = useData('docs_list', { category: 'FORM' });
  const [rep, setRep] = useState(null);
  const cur = (no) => (data || []).find((d) => d.doc_no === no && d.status === 'current');
  const hist = (no) => (data || []).filter((d) => d.doc_no === no && d.status === 'superseded');
  return (
    <div>
      <p class="muted">FRS fills these four forms. <b>Signed</b> is the approved form with the signatures and stamp already on it (approved by CFI, HoT, Safety, Quality and GGM); forms issued on it are official at once. <b>Blank</b> is for wet signatures. When a signatory changes, replace the signed form here.</p>
      <div class="tablewrap"><table class="log"><thead><tr><th>Form</th><th>Version</th><th>Current file</th><th>Added</th><th>Signed by / note</th><th>Earlier versions</th><th /></tr></thead><tbody>
        {FORM_MASTERS.flatMap(([ref, title]) => [[`${ref}-SIGNED`, `${title} (approved, signed)`, 'Signed'], [ref, `${title} (blank)`, 'Blank']]).map(([no, title, kind]) => {
          const c = cur(no);
          return (
            <tr>
              <td><b>{no.replace('-SIGNED', '')}</b> <Pill kind={kind === 'Signed' ? 'bronze' : 'off'}>{kind}</Pill><div class="small muted">{title.replace(/ \((approved, signed|blank)\)/, '')}</div></td>
              <td class="small nowrap">{c ? `Issue ${c.issue || '-'} Rev ${c.revision || '-'}` : <Pill kind="warn">Missing</Pill>}</td>
              <td>{c && <button class="btn ghost sm" onClick={() => openRecord(c.record_id, toast)}>Open</button>}</td>
              <td class="small nowrap">{c ? `${dmy(c.created_at)} · ${c.created_by}` : ''}</td>
              <td class="small">{c?.notes && c.notes !== 'Built-in master' ? c.notes : kind === 'Signed' && c ? 'Mohamad Shakirin / Capt. Norzi Azman (as supplied)' : ''}</td>
              <td class="small">{hist(no).length || ''}</td>
              <td class="right">{isManager && <button class="btn sm" onClick={() => setRep({ no, title, c })}>Replace…</button>}</td>
            </tr>
          );
        })}
      </tbody></table></div>
      {rep && <ReplaceForm docNo={rep.no} title={rep.title} current={rep.c} onClose={() => setRep(null)} onDone={reload} />}
    </div>
  );
}

export default function Settings() {
  const [tab, setTab] = useState('sims');
  const { data, reload, error } = useData('settings_get', {});
  const TABS = [['sims', 'Simulators'], ['forms', 'Forms & signatures'], ['org', 'Organisation & dossier'], ['users', 'Users'], ['me', 'My account'], ['prog', 'Checklist programme'], ['sys', 'System']];
  return (
    <div class="page">
      <div class="head"><div><h1>Settings</h1><p>Changes are written to the audit trail. Only the Simulator Manager can change the programme, simulators and users.</p></div></div>
      <div class="seg" style={{ marginBottom: 16 }}>{TABS.map(([k, t]) => <button class={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>)}</div>
      <Err msg={error} />
      {data && tab === 'org' && <Org data={data} reload={reload} />}
      {tab === 'forms' && <Forms />}
      {data && tab === 'sims' && <Sims data={data} reload={reload} />}
      {data && tab === 'prog' && <Programme data={data} reload={reload} />}
      {tab === 'users' && <Users />}
      {tab === 'me' && <Me />}
      {data && tab === 'sys' && <System data={data} />}
    </div>
  );
}
