import { h } from 'preact';
import { useState } from 'preact/hooks';
import { call, pick } from '../api.js';
import { useApp, useData, Err, Modal, Field, Input, Area, Select, Pill, dmy, baseName, todayIso } from '../ui.jsx';
import { openRecord, seedFormMasters } from '../formsui.jsx';

const STATUS = { current: ['go', 'Current'], draft: ['off', 'Draft'], awaiting_caam: ['caution', 'Awaiting CAAM'], superseded: ['off', 'Superseded'], withdrawn: ['warn', 'Withdrawn'] };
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
        <Field label="Status"><Select value={f.status} onChange={set('status')} options={Object.entries(STATUS).filter(([k]) => k !== 'superseded').map(([k, v]) => [k, v[1]])} /></Field>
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

export default function Library() {
  const { sims, toast, isManager } = useApp();
  const [cat, setCat] = useState('');
  const [showOld, setShowOld] = useState(false);
  const meta = useData('settings_get', {});
  const { data, reload, error } = useData('docs_list', { category: cat });
  const [add, setAdd] = useState(null);
  const [st, setSt] = useState(null);
  const cats = meta.data?.doc_categories || [];
  const rows = (data || []).filter((d) => showOld || !['superseded', 'withdrawn'].includes(d.status));
  return (
    <div class="page">
      <div class="head">
        <div><h1>Document library</h1><p>The regulations, manuals, TPM, form masters and technical notes the department works to, with issue, revision and review dates.</p></div>
        <div class="tools"><button class="btn primary" onClick={() => setAdd({})}>Add document</button></div>
      </div>
      <Err msg={error} />
      <div class="row" style={{ marginBottom: 12 }}>
        <div class="seg"><button class={cat === '' ? 'on' : ''} onClick={() => setCat('')}>All</button>{cats.map((c) => <button class={cat === c.code ? 'on' : ''} onClick={() => setCat(c.code)} title={c.title}>{c.title.split(' (')[0].replace('Department manuals', 'Manuals').replace('Technical / maintenance manuals', 'TPM').replace('Regulatory library', 'Regulatory')}</button>)}</div>
        <label class="f check"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.currentTarget.checked)} /><span>Show superseded</span></label>
      </div>
      <div class="tablewrap">
        <table class="log">
          <thead><tr><th>Document</th><th>Number</th><th>Issue / Rev</th><th>Effective</th><th>Review due</th><th>Applies to</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} class="empty">No documents in this category yet. Add CAD 1003, CS-FSTD(A), the FSTD Manual and the TPM so they are on hand at audit.</td></tr>}
            {rows.map((d) => (
              <tr>
                <td><button class="btn ghost sm" onClick={() => openRecord(d.record_id, toast)}>{d.title}</button>{d.notes && <div class="small muted">{d.notes}</div>}</td>
                <td class="small">{d.doc_no}</td><td class="small nowrap">{d.issue || '-'} / {d.revision || '-'}</td><td class="small nowrap">{dmy(d.effective)}</td>
                <td class="small nowrap">{d.review_due ? (d.review_due < todayIso() ? <Pill kind="warn">{dmy(d.review_due)}</Pill> : dmy(d.review_due)) : ''}</td>
                <td class="small">{d.applies_to === 'ALL' ? 'All' : d.applies_to}</td>
                <td><Pill kind={STATUS[d.status]?.[0]}>{STATUS[d.status]?.[1]}</Pill></td>
                <td class="right nowrap">{d.status !== 'superseded' && <><button class="btn sm" onClick={() => setAdd({ base: d })}>New revision</button> <button class="btn ghost sm" onClick={() => setSt(d)}>Status</button></>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {isManager && <p class="small muted" style={{ marginTop: 14 }}>Form masters F01-F09, F08A and the TRC subjective test form were added at setup. <button class="btn ghost sm" onClick={async () => { const r = await seedFormMasters(); toast(r.added ? `${r.added} form master(s) restored` : 'All built-in form masters are already in the library'); reload(); }}>Add any missing built-in form masters</button></p>}
      {add && meta.data && <AddDoc cats={cats} sims={sims} base={add.base} onClose={() => setAdd(null)} onDone={reload} />}
      {st && (
        <Modal title={`Status of ${st.title}`} onClose={() => setSt(null)} footer={<button class="btn" onClick={() => setSt(null)}>Close</button>}>
          <div class="row">{Object.entries(STATUS).map(([k, v]) => <button class={`btn ${st.status === k ? 'primary' : ''}`} onClick={async () => { try { await call('doc_set_status', { id: st.id, status: k }); toast(`${st.title}: ${v[1]}`); setSt(null); reload(); } catch (e) { toast(e.message, true); } }}>{v[1]}</button>)}</div>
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
  const rows = (data || []).filter((d) => d.applies_to === sim && !['superseded', 'withdrawn'].includes(d.status));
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
        {rows.map((d) => <tr><td><button class="btn ghost sm" onClick={() => openRecord(d.record_id, toast)}>{d.title}</button></td><td class="small">{d.doc_no}</td><td class="small">{d.issue || '-'} / {d.revision || '-'}</td><td class="small">{dmy(d.effective)}</td><td><Pill kind={STATUS[d.status]?.[0]}>{STATUS[d.status]?.[1]}</Pill></td><td class="right"><button class="btn sm" onClick={() => setAdd({ base: d })}>New revision</button></td></tr>)}
      </tbody></table></div>
      {add && meta.data && <AddDoc cats={meta.data.doc_categories} sims={sims} base={add.base} preset={add.preset} onClose={() => setAdd(null)} onDone={reload} />}
    </div>
  );
}
