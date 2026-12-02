import { h } from 'preact';
import { useState } from 'preact/hooks';
import { call, pick } from '../api.js';
import { useApp, useData, Err, Modal, Field, Input, Area, Select, Pill, dmy, baseName, todayIso } from '../ui.jsx';

const EDITABLE = ['title', 'doc_no', 'issue', 'revision', 'effective', 'review_due', 'applies_to', 'notes'];
import { openRecord, seedFormMasters } from '../formsui.jsx';

const STATUS = { current: ['go', 'Current'], draft: ['off', 'Draft'], awaiting_caam: ['caution', 'Awaiting CAAM'], superseded: ['off', 'Superseded'], withdrawn: ['warn', 'Withdrawn'], removed: ['off', 'Removed'] };
const SUGGEST = {
  REG: ['CAD 1003 ISS01/REV02 - Flight Simulation Training Devices', 'CAD 1011', 'Civil Aviation Regulations 2016 (CAAR 2016)', 'CS-FSTD(A) Issue 2 (Easy Access Rules)', 'ICAO Doc 9625 - Manual of Criteria for the Qualification of FSTDs'],
  MANUAL: ['FSTD Manual (LLFA/2026/FSTDM)', 'FSTD Quality Manual (LLFA/2025/FSTDQM)'],
  TPM: ['TRC5000 Technical / Maintenance Manual', 'TRC4000 Technical / Maintenance Manual', 'Brunner CLS2 manual'],
};

export function AddDoc({ cats, sims, base, preset, onClose, onDone }) {
  const { toast } = useApp();
  const [f, setF] = useState(preset ? { category: 'CERT', doc_no: '', title: '', issue: '', revision: '', effective: '', review_due: '', applies_to: 'ALL', status: 'current', notes: '', ...preset } : base ? { category: base.category, doc_no: base.doc_no, title: base.title, issue: base.issue, revision: '', effective: todayIso(), review_due: '', applies_to: base.applies_to, status: 'current', notes: '', supersede_id: base.id } : { category: 'REG', doc_no: '', title: '', issue: '', revision: '', effective: '', review_due: '', applies_to: 'ALL', status: 'current', notes: '' });
  const [path, setPath] = useState('');
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF({ ...f, [k]: v });
  return (
    <Modal wide title={base ? `New revision of ${base.title}` : 'Add a controlled document'} sub={base ? 'The current version becomes Superseded and stays on file.' : 'The file is copied into the library, fingerprinted and set read-only.'} onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" onClick={async () => {
        try {
          if (!path) throw new Error('Choose the document file');
          await call('doc_add', { ...f, path });
          toast(`${f.title} added to the library`);
          onDone();
          onClose();
        } catch (e) { setErr(e.message); }
      }}>Add document</button>]}>
      <Err msg={err} />
      <div class="form3">
        <Field label="Category"><Select value={f.category} onChange={set('category')} options={cats.map((c) => [c.code, c.title])} disabled={!!base} /></Field>
        <Field label="Applies to"><Select value={f.applies_to} onChange={set('applies_to')} options={[['ALL', 'Whole department'], ...sims.map((s) => [s.id, s.label])]} /></Field>
        <Field label="Status"><Select value={f.status} onChange={set('status')} options={Object.entries(STATUS).filter(([k]) => !['superseded', 'removed'].includes(k)).map(([k, v]) => [k, v[1]])} /></Field>
        <Field label="Title" full hint={SUGGEST[f.category] ? `For example: ${SUGGEST[f.category].join(' · ')}` : ''}><Input value={f.title} onInput={set('title')} list="docsuggest" /></Field>
        <Field label="Document number"><Input value={f.doc_no} onInput={set('doc_no')} placeholder="e.g. CAD 1003 / LLFA-SIM-TN-04" /></Field>
        <Field label="Issue"><Input value={f.issue} onInput={set('issue')} /></Field>
        <Field label="Revision"><Input value={f.revision} onInput={set('revision')} /></Field>
        <Field label="Effective date"><input class="i" type="date" value={f.effective} onChange={(e) => set('effective')(e.currentTarget.value)} /></Field>
        <Field label="Review due (optional)" hint="You will be reminded 30 days before"><input class="i" type="date" value={f.review_due} onChange={(e) => set('review_due')(e.currentTarget.value)} /></Field>
        <Field label="File">
          <div class="row"><button class="btn" onClick={async () => { const p = await pick({ title: 'Document file' }); if (p) setPath(Array.isArray(p) ? p[0] : p); }}>Choose…</button><span class="small muted">{path ? baseName(path) : 'None'}</span></div>
        </Field>
        <Field label="Notes" full><Area value={f.notes} onInput={set('notes')} rows={2} /></Field>
      </div>
      <datalist id="docsuggest">{(SUGGEST[f.category] || []).map((s) => <option value={s} />)}</datalist>
    </Modal>
  );
}

/** Fix a document entry: correct its details, replace a wrong file, or remove it. Nothing is deleted. */
export function DocFix({ doc, sims, onClose, onDone }) {
  const { toast } = useApp();
  const [mode, setMode] = useState('edit');
  const [f, setF] = useState(Object.fromEntries(EDITABLE.map((k) => [k, doc[k] || ''])));
  const [path, setPath] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const label = { edit: 'Save corrections', replace: 'Replace file', remove: 'Remove from library' }[mode];
  const go = async () => {
    setBusy(true); setErr('');
    try {
      if (mode === 'edit') {
        await call('doc_edit', { id: doc.id, ...f, reason });
        toast(`${f.title}: details corrected`);
      } else if (mode === 'replace') {
        if (!path) throw new Error('Choose the correct file');
        await call('doc_add', { category: doc.category, status: doc.status === 'superseded' ? 'current' : doc.status, ...f, path, replace_id: doc.id, replace_reason: reason });
        toast(`${f.title}: file replaced. The wrong file is kept on record as void.`);
      } else {
        const r = await call('doc_remove', { id: doc.id, reason });
        toast(`${doc.title} removed from the library${r.restored ? '. The previous revision is current again' : ''}`);
      }
      onDone(); onClose();
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal wide title={`Correct or remove: ${doc.title}`} sub={`Filed as ${doc.orig_name || 'document'}, ${dmy(doc.created_at?.slice(0, 10))}${doc.created_by ? ` by ${doc.created_by}` : ''}`} onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class={`btn ${mode === 'remove' ? 'danger' : 'primary'}`} disabled={busy || reason.trim().length < (mode === 'edit' ? 3 : 5)} onClick={go}>{label}</button>]}>
      <div class="seg" style={{ marginBottom: 14 }}>
        <button class={mode === 'edit' ? 'on' : ''} onClick={() => setMode('edit')}>Correct the details</button>
        <button class={mode === 'replace' ? 'on' : ''} onClick={() => setMode('replace')}>Wrong file: replace it</button>
        <button class={mode === 'remove' ? 'on' : ''} onClick={() => setMode('remove')}>Uploaded by mistake: remove</button>
      </div>
      <Err msg={err} />
      {mode !== 'remove' && (
        <div class="form3">
          <Field label="Title" full><Input value={f.title} onInput={set('title')} /></Field>
          <Field label="Document number"><Input value={f.doc_no} onInput={set('doc_no')} /></Field>
          <Field label="Issue"><Input value={f.issue} onInput={set('issue')} /></Field>
          <Field label="Revision"><Input value={f.revision} onInput={set('revision')} /></Field>
          <Field label="Effective date"><input class="i" type="date" value={f.effective} onChange={(e) => set('effective')(e.currentTarget.value)} /></Field>
          <Field label="Review due"><input class="i" type="date" value={f.review_due} onChange={(e) => set('review_due')(e.currentTarget.value)} /></Field>
          <Field label="Applies to"><Select value={f.applies_to} onChange={set('applies_to')} options={[['ALL', 'Whole department'], ...sims.map((s) => [s.id, s.label])]} /></Field>
          {mode === 'replace' && <Field label="Correct file" full>
            <div class="row"><button class="btn" onClick={async () => { const p = await pick({ title: 'Correct document file' }); if (p) setPath(Array.isArray(p) ? p[0] : p); }}>Choose…</button><span class="small muted">{path ? baseName(path) : 'None'}</span></div>
          </Field>}
          <Field label="Notes" full><Area value={f.notes} onInput={set('notes')} rows={2} /></Field>
        </div>
      )}
      {mode === 'remove' && <p>Use this for a duplicate or a file that should never have been filed. It disappears from the library and the simulator pages.{doc.status === 'current' ? ' If it replaced an earlier revision, that revision becomes current again.' : ''}</p>}
      <Field label={mode === 'edit' ? 'What are you correcting?' : mode === 'replace' ? 'Why is the file wrong?' : 'Why is it being removed?'} full>
        <Area value={reason} onInput={setReason} rows={2} placeholder={mode === 'remove' ? 'e.g. Uploaded twice by mistake' : mode === 'replace' ? 'e.g. UAC filed in place of the CoQ' : 'e.g. Certificate number added'} />
      </Field>
      <p class="small muted">{mode === 'edit' ? 'The filed file is not changed. ' : 'Nothing is deleted: the wrong file stays sealed in the records folder, marked void with your reason. '}Your name, the time and the reason go to the audit trail.</p>
    </Modal>
  );
}

/** Files many documents at once from a CSV list (one row per document). */
function ImportList({ onClose, onDone }) {
  const { toast } = useApp();
  const [path, setPath] = useState('');
  const [rows, setRows] = useState(null);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (check) => {
    setBusy(true); setErr('');
    try {
      const r = await call('doc_import', { path, check });
      setRows(r.rows);
      if (!check) { setDone(true); const n = r.rows.filter((x) => x.result === 'added').length; toast(`${n} document(s) added to the library`); onDone(); }
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const KIND = { ready: 'go', added: 'go', skipped: 'off', error: 'warn' };
  const ready = (rows || []).filter((r) => r.result === 'ready').length;
  return (
    <Modal wide title="Import a document list" sub="A CSV with one row per document: path, category, title, doc_no, issue, revision, effective, review_due, applies_to, status, notes. Paths can be relative to the list." onClose={onClose}
      footer={done ? [<button class="btn primary" onClick={onClose}>Close</button>] : [<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={busy || !rows || !ready} onClick={() => run(false)}>{busy ? 'Filing…' : `Import ${ready} document(s)`}</button>]}>
      <Err msg={err} />
      <div class="row" style={{ marginBottom: 12 }}>
        <button class="btn" disabled={busy || done} onClick={async () => { const p = await pick({ title: 'Document list (CSV)', filters: [{ name: 'CSV list', extensions: ['csv'] }] }); if (p) { const v = Array.isArray(p) ? p[0] : p; setPath(v); setRows(null); } }}>Choose list…</button>
        <span class="small muted">{path ? baseName(path) : 'No list chosen'}</span>
        {path && !done && <button class="btn" disabled={busy} onClick={() => run(true)}>Check the list</button>}
      </div>
      {rows && (
        <div class="tablewrap" style={{ maxHeight: 420, overflow: 'auto' }}><table class="log">
          <thead><tr><th>Row</th><th>Document</th><th>Applies to</th><th>Result</th></tr></thead>
          <tbody>{rows.map((r) => <tr><td class="small">{r.row}</td><td>{r.title}{r.file && <div class="small muted">{r.file}</div>}{r.detail && <div class="small muted">{r.detail}</div>}</td><td class="small">{r.applies_to || ''}</td><td><Pill kind={KIND[r.result]}>{{ ready: 'Ready', added: 'Added', skipped: 'Already filed', error: 'Problem' }[r.result]}</Pill></td></tr>)}</tbody>
        </table></div>
      )}
      <p class="small muted">Files already in the library are skipped, so the same list can be imported again safely. Each document is copied in, fingerprinted and set read-only, like a single upload.</p>
    </Modal>
  );
}

export default function Library() {
  const { sims, toast, isManager } = useApp();
  const [cat, setCat] = useState('');
  const [showOld, setShowOld] = useState(false);
  const meta = useData('settings_get', {});
  const { data, reload, error } = useData('docs_list', { category: cat, include_removed: showOld });
  const [add, setAdd] = useState(null);
  const [st, setSt] = useState(null);
  const [fix, setFix] = useState(null);
  const [imp, setImp] = useState(false);
  const cats = meta.data?.doc_categories || [];
  const rows = (data || []).filter((d) => showOld || !['superseded', 'withdrawn', 'removed'].includes(d.status));
  return (
    <div class="page">
      <div class="head">
        <div><h1>Document library</h1><p>The regulations, manuals, TPM, form masters and technical notes the department works to, with issue, revision and review dates.</p></div>
        <div class="tools"><button class="btn" onClick={() => setImp(true)}>Import a list…</button> <button class="btn primary" onClick={() => setAdd({})}>Add document</button></div>
      </div>
      <Err msg={error} />
      <div class="row" style={{ marginBottom: 12 }}>
        <div class="seg"><button class={cat === '' ? 'on' : ''} onClick={() => setCat('')}>All</button>{cats.map((c) => <button class={cat === c.code ? 'on' : ''} onClick={() => setCat(c.code)} title={c.title}>{c.title.split(' (')[0].replace('Department manuals', 'Manuals').replace('Technical / maintenance manuals', 'TPM').replace('Regulatory library', 'Regulatory')}</button>)}</div>
        <label class="f check"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.currentTarget.checked)} /><span>Show superseded and removed</span></label>
      </div>
      <div class="tablewrap">
        <table class="log">
          <thead><tr><th>Document</th><th>Number</th><th>Issue / Rev</th><th>Effective</th><th>Review due</th><th>Applies to</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} class="empty">No documents in this category yet. Add CAD 1003, CS-FSTD(A), the FSTD Manual and the TPM so they are on hand at audit.</td></tr>}
            {rows.map((d) => (
              <tr>
                <td><button class="btn ghost sm" onClick={() => openRecord(d.record_id, toast)}>{d.title}</button>{d.notes && <div class="small muted">{d.notes}</div>}{d.status === 'removed' && d.removed_reason && <div class="small muted">Removed: {d.removed_reason}</div>}</td>
                <td class="small">{d.doc_no}</td><td class="small nowrap">{d.issue || '-'} / {d.revision || '-'}</td><td class="small nowrap">{dmy(d.effective)}</td>
                <td class="small nowrap">{d.review_due ? (d.review_due < todayIso() ? <Pill kind="warn">{dmy(d.review_due)}</Pill> : dmy(d.review_due)) : ''}</td>
                <td class="small">{d.applies_to === 'ALL' ? 'All' : d.applies_to}</td>
                <td><Pill kind={STATUS[d.status]?.[0]}>{STATUS[d.status]?.[1]}</Pill></td>
                <td class="right nowrap">{!['superseded', 'removed'].includes(d.status) && <><button class="btn sm" onClick={() => setAdd({ base: d })}>New revision</button> <button class="btn ghost sm" onClick={() => setFix(d)}>Correct / remove</button> <button class="btn ghost sm" onClick={() => setSt(d)}>Status</button></>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {isManager && <p class="small muted" style={{ marginTop: 14 }}>Form masters F01-F09, F08A and the TRC subjective test form were added at setup. <button class="btn ghost sm" onClick={async () => { const r = await seedFormMasters(); toast(r.added ? `${r.added} form master(s) restored` : 'All built-in form masters are already in the library'); reload(); }}>Add any missing built-in form masters</button></p>}
      {add && meta.data && <AddDoc cats={cats} sims={sims} base={add.base} onClose={() => setAdd(null)} onDone={reload} />}
      {fix && <DocFix doc={fix} sims={sims} onClose={() => setFix(null)} onDone={reload} />}
      {imp && <ImportList onClose={() => setImp(false)} onDone={reload} />}
      {st && (
        <Modal title={`Status of ${st.title}`} onClose={() => setSt(null)} footer={<button class="btn" onClick={() => setSt(null)}>Close</button>}>
          <div class="row">{Object.entries(STATUS).filter(([k]) => k !== 'removed').map(([k, v]) => <button class={`btn ${st.status === k ? 'primary' : ''}`} onClick={async () => { try { await call('doc_set_status', { id: st.id, status: k }); toast(`${st.title}: ${v[1]}`); setSt(null); reload(); } catch (e) { toast(e.message, true); } }}>{v[1]}</button>)}</div>
        </Modal>
      )}
    </div>
  );
}

/** Documents that apply to one simulator (certificates, TPM, MQTG...). */
export function SimDocs({ sim }) {
  const { sims, toast } = useApp();
  const meta = useData('settings_get', {});
  const { data, reload } = useData('docs_list', {});
  const [add, setAdd] = useState(null);
  const [fix, setFix] = useState(null);
  const rows = (data || []).filter((d) => d.applies_to === sim && !['superseded', 'withdrawn', 'removed'].includes(d.status));
  return (
    <div>
      <div class="tabhead" style={{ marginTop: 22 }}>
        <h3 style={{ margin: 0 }}>Documents for {sim}</h3>
        <div class="row">
          <button class="btn" onClick={() => setAdd({ preset: { category: 'CERT', applies_to: sim, title: 'Certificate of Qualification (CoQ)' } })}>Add certificate</button>
          <button class="btn" onClick={() => setAdd({ preset: { category: 'TPM', applies_to: sim, title: '' } })}>Add manual / TPM</button>
          <button class="btn" onClick={() => setAdd({ preset: { category: 'MQTG', applies_to: sim, title: 'MQTG' } })}>Add MQTG</button>
        </div>
      </div>
      <div class="tablewrap"><table class="log"><thead><tr><th>Document</th><th>Number</th><th>Issue / Rev</th><th>Effective</th><th>Status</th><th /></tr></thead><tbody>
        {rows.length === 0 && <tr><td colSpan={6} class="empty">Add the CoQ and UAC certificates, the TPM and the MQTG for this simulator.</td></tr>}
        {rows.map((d) => <tr><td><button class="btn ghost sm" onClick={() => openRecord(d.record_id, toast)}>{d.title}</button></td><td class="small">{d.doc_no}</td><td class="small">{d.issue || '-'} / {d.revision || '-'}</td><td class="small">{dmy(d.effective)}</td><td><Pill kind={STATUS[d.status]?.[0]}>{STATUS[d.status]?.[1]}</Pill></td><td class="right nowrap"><button class="btn sm" onClick={() => setAdd({ base: d })}>New revision</button> <button class="btn ghost sm" onClick={() => setFix(d)}>Correct / remove</button></td></tr>)}
      </tbody></table></div>
      {add && meta.data && <AddDoc cats={meta.data.doc_categories} sims={sims} base={add.base} preset={add.preset} onClose={() => setAdd(null)} onDone={reload} />}
      {fix && <DocFix doc={fix} sims={sims} onClose={() => setFix(null)} onDone={reload} />}
    </div>
  );
}
