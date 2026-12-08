// Shared UI for filing records and producing LLFA forms.
import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call, pick, openPath, asset, b64ToBytes, bytesToB64 } from './api.js';
import { KNOWN_MASTERS } from './forms.js';
import { useApp, Modal, Field, Input, Area, Select, Err, ESignModal, dmy, baseName, todayIso, nowStamp, rid } from './ui.jsx';

export const RTYPE_OPTIONS = [
  ['F01', 'F01 Daily / Weekly Check'],
  ['F02', 'F02 Monthly (50 Hours) Check'],
  ['F03', 'F03 3 / 6 Month Check'],
  ['SUBJ', 'TRC Subjective Test'],
  ['F04', 'F04 Flight & Discrepancy Log'],
  ['F06', 'F06 Safety Briefing Attendance'],
  ['FLOG', 'Flight Logger report'],
  ['F05', 'F05 Configuration Control Sheet (CCS)'],
  ['TN', 'Technical Note'],
  ['CERT', 'Certificate (CoQ / UAC)'],
  ['OTHER', 'Other evidence'],
];

const VERSION = '2.3.1';

async function sha256hex(bytes) {
  try {
    const d = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return ''; }
}

/**
 * The master to fill for a form. With signed=true the approved, pre-signed master
 * (doc no. "<ref>-SIGNED") is used when the library has one.
 */
export async function getMaster(ref, signed = false) {
  for (const docNo of signed ? [`${ref}-SIGNED`, ref] : [ref]) {
    try {
      const m = await call('form_master_b64', { form_ref: docNo });
      if (m?.b64) {
        const bytes = b64ToBytes(m.b64);
        const sha = await sha256hex(bytes);
        const known = Object.values(KNOWN_MASTERS).includes(sha);
        return { bytes, signed: docNo.endsWith('-SIGNED'), docNo, warn: known ? '' : `The ${docNo} master in the library is a newer version (Issue ${m.issue || '-'} Rev ${m.revision || '-'}). Check the first form FRS fills on it lines up before you issue it.` };
      }
    } catch {}
  }
  const name = signed ? `${ref}-SIGNED` : ref;
  try { return { bytes: await asset(`forms/${name}.pdf`), signed, docNo: name, warn: '' }; } catch {}
  return { bytes: await asset(`forms/${ref}.pdf`), signed: false, docNo: ref, warn: '' };
}

export async function hasSignedMaster(ref) {
  try { const m = await call('form_master_b64', { form_ref: `${ref}-SIGNED` }); return !!m?.b64; } catch { return false; }
}

/** Saves a generated PDF as a record and opens it. */
export async function saveGenerated({ sim, rtype, period, title, bytes, status, linked_entity, linked_id }) {
  const r = await call('record_save_generated', { sim, rtype, period, date: todayIso(), title, status, b64: bytesToB64(bytes), linked_entity, linked_id });
  const p = await call('record_path', { id: r.record_id });
  openPath(p.path).catch(() => {});
  return r.record_id;
}

/**
 * Footer for form generators. "Issue on signed form" fills the approved, pre-signed
 * master and files it as the official record at once. "Blank form" fills the blank
 * master for wet signatures (attach the signed scan afterwards).
 * build({signed}) returns the PDF bytes; save(bytes, status) stores it.
 */
export function GenerateFooter({ onClose, build, save, busy, setBusy, setErr, formRef }) {
  const [signedOk, setSignedOk] = useState(null);
  useEffect(() => { hasSignedMaster(formRef).then(setSignedOk); }, [formRef]);
  const run = async (signed) => {
    setBusy(true);
    setErr('');
    try {
      const bytes = await build({ signed });
      await save(bytes, signed ? 'signed' : 'draft');
      onClose();
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };
  return [
    <button class="btn" onClick={onClose}>Cancel</button>,
    <button class="btn" disabled={busy} onClick={() => run(false)} title="Fills the blank form; print it, sign by hand, then attach the scan">Blank form for wet signature</button>,
    <button class="btn bronze" disabled={busy || signedOk === false} onClick={() => run(true)} title={signedOk === false ? 'No approved signed form in Settings → Forms & signatures' : 'Fills the approved signed form and files it as the official record'}>Issue on signed form</button>,
  ];
}

export function sealInfo() {
  return Promise.all([call('seal_head'), call('settings_get').catch(() => ({ settings: {} }))]).then(([seal, st]) => ({ seal, version: VERSION, generatedAt: nowStamp(), footer: st.settings?.form_footer === '1' }));
}

/** File one or more scanned/collected documents as a record, closing checklist items. */
export function FileRecordModal({ sim, rtype: rt0, task, date: d0, onClose, onDone, fixedType }) {
  const { toast, user, state } = useApp();
  const [rtype, setRtype] = useState(rt0 || task?.rtype || 'F01');
  const [date, setDate] = useState(d0 || (task && task.due_date < todayIso() ? task.due_date : todayIso()));
  const [paths, setPaths] = useState([]);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [cands, setCands] = useState([]);
  const [sel, setSel] = useState(task ? [task.id] : []);
  const [addLine, setAddLine] = useState(!!(task?.f09_text));
  const [f09, setF09] = useState({ work: task?.f09_text || '', comments: 'Satisfied', done_by: user.short_name || '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    call('task_candidates', { sim, rtype, date })
      .then((c) => {
        const merged = task && !c.find((x) => x.id === task.id) ? [task, ...c] : c;
        setCands(merged);
        if (!task && merged[0]) {
          setSel([merged[0].id]);
          if (merged[0].f09_text) {
            setAddLine(true);
            setF09((f) => ({ ...f, work: merged[0].f09_text }));
          }
        }
      })
      .catch(() => setCands(task ? [task] : []));
  }, [rtype, date]);
  const toggle = (id) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
  const choose = async () => {
    const p = await pick({ multiple: true, title: 'Choose the scanned record', filters: [{ name: 'Documents', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'tif', 'tiff', 'docx', 'xlsx', 'csv', 'txt'] }, { name: 'All files', extensions: ['*'] }] });
    if (p) setPaths(Array.isArray(p) ? p : [p]);
  };
  const submit = async () => {
    setErr('');
    setBusy(true);
    try {
      if (!paths.length) throw new Error('Choose the file to file (the signed scan).');
      const r = await call('record_import', { sim, rtype, paths, date, title: title || undefined, notes: notes || undefined, task_ids: sel, f09: addLine && f09.work ? f09 : undefined });
      toast(`Filed ${r.record_ids.map(rid).join(', ')}${r.tasks_done.length ? ` · ${r.tasks_done.length} checklist item${r.tasks_done.length > 1 ? 's' : ''} closed` : ''}`);
      onDone?.();
      onClose();
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={task ? task.title : 'File a record'}
      sub={`${sim} · the file is copied into the records folder, fingerprinted and set read-only`}
      onClose={onClose}
      wide
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={busy} onClick={submit}>File record</button>]}
    >
      <Err msg={err} />
      <div class="form3">
        <Field label="Record type">
          <Select value={rtype} onChange={setRtype} options={RTYPE_OPTIONS} disabled={fixedType} />
        </Field>
        <Field label="Date the work was done" hint="As written on the form">
          <input class="i" type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.currentTarget.value)} />
        </Field>
        <Field label="Title (optional)">
          <Input value={title} onInput={setTitle} placeholder={RTYPE_OPTIONS.find((o) => o[0] === rtype)?.[1]} />
        </Field>
        <Field label="Files" full hint="Scan the completed, signed form as one PDF where possible">
          <div class="row">
            <button class="btn" onClick={choose}>Choose files…</button>
            <span class="small muted">{paths.length ? paths.map(baseName).join(', ') : 'No file chosen'}</span>
          </div>
        </Field>
      </div>
      <h3>Checklist items this record completes</h3>
      {cands.length === 0 && <p class="small muted">No open checklist item matches this record type and date. It will be filed without closing an item.</p>}
      {cands.map((c) => (
        <label class="f check">
          <input type="checkbox" checked={sel.includes(c.id)} onChange={() => toggle(c.id)} />
          <span>{c.title} <span class="muted small">· window {dmy(c.window_start)} - {dmy(c.due_date)}{c.due_date < date ? ' · completed late' : ''}</span></span>
        </label>
      ))}
      <h3>Monthly Log Summary (F09)</h3>
      <label class="f check">
        <input type="checkbox" checked={addLine} onChange={(e) => setAddLine(e.currentTarget.checked)} />
        <span>Add a line to the F09 for this month</span>
      </label>
      {addLine && (
        <div class="form3" style={{ marginTop: 8 }}>
          <Field label="Work done"><Input value={f09.work} onInput={(v) => setF09({ ...f09, work: v })} /></Field>
          <Field label="Done by"><Input value={f09.done_by} onInput={(v) => setF09({ ...f09, done_by: v })} /></Field>
          <Field label="Comments"><Input value={f09.comments} onInput={(v) => setF09({ ...f09, comments: v })} /></Field>
        </div>
      )}
      <Field label="Notes (optional)" full>
        <Area value={notes} onInput={setNotes} rows={2} />
      </Field>
    </Modal>
  );
}

/** Attach the wet-signed scan of a generated form. */
export async function attachSigned(record, toast, after) {
  const p = await pick({ title: `Signed scan of ${record.title}`, filters: [{ name: 'PDF or image', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'tif', 'tiff'] }] });
  if (!p) return;
  try {
    const r = await call('record_attach_signed', { record_id: record.id, path: Array.isArray(p) ? p[0] : p });
    toast(`Signed copy filed as ${rid(r.record_id)}${r.tasks_done?.length ? ' · checklist item closed' : ''}`);
    after?.();
  } catch (e) {
    toast(e.message, true);
  }
}

export async function openRecord(id, toast) {
  try {
    const p = await call('record_path', { id });
    await openPath(p.path);
  } catch (e) {
    toast?.(e.message, true);
  }
}

export const FORM_MASTERS = [
  ['LLFA-SIM-F07', 'FSTD Utilisation / Reliability Report'],
  ['LLFA-SIM-F08', 'FSTD Defect Log Form'],
  ['LLFA-SIM-F08A', 'FSTD Master Defect Register'],
  ['LLFA-SIM-F09', 'FSTD Monthly Log Summary'],
];
/** Forms filled in by hand (FRS keeps the current approved copy for printing). */
export const HAND_FORMS = [
  ['LLFA-SIM-F01', 'FSTD Daily / Weekly Check'],
  ['LLFA-SIM-F02', 'FSTD Monthly (50 Hours) Check'],
  ['LLFA-SIM-F03', 'FSTD 3 / 6 Month Check'],
  ['LLFA-SIM-F04', 'FSTD Flight / Discrepancy Log'],
  ['LLFA-SIM-F05', 'Configuration Control Sheet (CCS)'],
  ['LLFA-SIM-F06', 'Safety Briefing'],
  ['TRC-SUBJ', 'TRC Subjective Test Form (every 3 months)'],
];

/** Which form a file is, from its name and folder: "LLFA_FSTD_Forms_LLFA-SIM-F01 (Daily_Weekly).pdf" -> LLFA-SIM-F01. */
export function recogniseForm(rel) {
  const name = String(rel || '');
  const signed = /sign/i.test(name) && !/unsign/i.test(name);
  if (/subjective/i.test(name)) return { ref: 'TRC-SUBJ', signed };
  const m = /SIM[-_ ]?F\s?0?(\d{1,2})(A?)(?![0-9])/i.exec(name.split(/[\\/]/).pop()) || /(?:^|[^A-Z0-9])F\s?0?(\d{1,2})(A?)(?![0-9])/i.exec(name.split(/[\\/]/).pop());
  if (!m) return { ref: '', signed };
  return { ref: `LLFA-SIM-F${String(+m[1]).padStart(2, '0')}${m[2] ? 'A' : ''}`, signed };
}

export const SIGNED_NOTE = 'Approved signed form: Checked/Compiled by Mohamad Shakirin, Acknowledged/Reviewed by Capt. Norzi Azman';

export async function seedFormMasters() {
  const items = [];
  for (const [ref, title] of FORM_MASTERS) {
    items.push({ form_ref: ref, title: `${title} (blank)`, issue: '3', revision: '0', b64: bytesToB64(await asset(`forms/${ref}.pdf`)) });
    items.push({ form_ref: `${ref}-SIGNED`, title: `${title} (approved, signed)`, issue: '3', revision: '0', b64: bytesToB64(await asset(`forms/${ref}-SIGNED.pdf`)) });
  }
  return call('form_masters_seed', { items });
}

