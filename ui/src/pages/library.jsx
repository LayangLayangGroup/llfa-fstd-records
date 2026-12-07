import { h } from 'preact';
import { useState } from 'preact/hooks';
import { call, pick } from '../api.js';
import { useApp, useData, Err, Modal, Field, Input, Area, Select, Pill, dmy, baseName, todayIso } from '../ui.jsx';

const EDITABLE = ['title', 'doc_no', 'issue', 'revision', 'effective', 'review_due', 'applies_to', 'notes', 'grp'];
import { openRecord } from '../formsui.jsx';
import { pdfText, issueRev } from '../scan.js';
import { prettyGroup, tidyTitle, proposeTidy } from '../names.js';
import { b64ToBytes } from '../api.js';

const STATUS = { current: ['go', 'Current'], draft: ['off', 'Draft'], awaiting_caam: ['caution', 'Awaiting CAAM'], superseded: ['off', 'Superseded'], withdrawn: ['warn', 'Withdrawn'], removed: ['off', 'Removed'] };
const SUGGEST = {
  REG: ['CAD 1003 ISS01/REV02 - Flight Simulation Training Devices', 'CAD 1011', 'Civil Aviation Regulations 2016 (CAAR 2016)', 'CS-FSTD(A) Issue 2 (Easy Access Rules)', 'ICAO Doc 9625 - Manual of Criteria for the Qualification of FSTDs'],
  MANUAL: ['FSTD Manual (LLFA/2026/FSTDM)', 'FSTD Quality Manual (LLFA/2025/FSTDQM)'],
  TPM: ['TRC5000 Technical / Maintenance Manual', 'TRC4000 Technical / Maintenance Manual', 'Brunner CLS2 manual'],
};

export function AddDoc({ cats, sims, base, preset, groups, onClose, onDone }) {
  const { toast } = useApp();
  const [f, setF] = useState(preset ? { category: 'CERT', doc_no: '', title: '', issue: '', revision: '', effective: '', review_due: '', applies_to: 'ALL', status: 'current', notes: '', ...preset } : base ? { category: base.category, grp: base.grp || '', doc_no: base.doc_no, title: base.title, issue: base.issue, revision: '', effective: todayIso(), review_due: '', applies_to: base.applies_to, status: 'current', notes: '', supersede_id: base.id } : { category: 'REG', doc_no: '', title: '', issue: '', revision: '', effective: '', review_due: '', applies_to: 'ALL', status: 'current', notes: '' });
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
        <Field label="Group" hint="The library heading it is listed under"><Input value={f.grp || ''} onInput={set('grp')} list="docgroups" placeholder="e.g. Regulations" /></Field>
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
      <datalist id="docgroups">{(groups || []).map((g) => <option value={g} />)}</datalist>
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
          <Field label="Group"><Input value={f.grp} onInput={set('grp')} /></Field>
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


/** Guesses what a file is from its group (folder) and name. Everything can be changed before importing. */
function guessCategory(txt) {
  const t = String(txt || '');
  if (/\bCAD\s*\d|CS-FSTD|ICAO|Doc\s*9625|CAAR|regulat|EASA|\bAMC\b|\bGM\b|airworthiness notice/i.test(t)) return 'REG';
  if (/certificate|\bCoQ\b|\bUAC\b|acceptance/i.test(t)) return 'CERT';
  if (/MQTG|\bQTG\b/i.test(t)) return 'MQTG';
  if (/AIRAC|navigation data|navigraph/i.test(t)) return 'AIRAC';
  if (/technical note|\bTN[-_ ]?\d/i.test(t)) return 'TN';
  if (/PM\s*schedule|preventive|maintenance schedule|\bPMS\b/i.test(t)) return 'PMS';
  if (/\bTPM\b|technical (publication|manual)|maintenance manual|user manual|operator.?s? manual|installation|wiring|schematic|CLS2|brunner/i.test(t)) return 'TPM';
  if (/manual|handbook|procedure|FSTDM|FSTDQM|policy/i.test(t)) return 'MANUAL';
  if (/\bforms?\b|LLFA-SIM-F\d/i.test(t)) return 'FORM';
  return 'OTHER';
}
function guessSim(txt, sims) {
  const t = String(txt || '');
  if (/TRC\s*-?\s*5000|P2834|\bMEP\b/i.test(t)) return sims.find((s) => /5000/.test(s.id))?.id || 'ALL';
  if (/TRC\s*-?\s*4000|C172|\bSEP\b/i.test(t)) return sims.find((s) => /4000/.test(s.id))?.id || 'ALL';
  return 'ALL';
}
function guessDocNo(name) {
  const m = /(LLFA-SIM-(?:TN-)?F?\d+A?|LLFA\/\d{4}\/[A-Z]+(?:\/[A-Z]+)?|CAD\s?\d{4}|CS-FSTD\s?\(A\)|Doc\s?9625)/i.exec(name);
  return m ? m[1].replace(/\s+/, ' ') : '';
}

/** Imports a whole folder: every sub-folder becomes a group in the library. */
function ImportFolder({ cats, sims, onClose, onDone }) {
  const { toast } = useApp();
  const [rows, setRows] = useState(null);
  const [root, setRoot] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);
  const choose = async () => {
    const p = await pick({ directory: true, title: 'Folder to import (each sub-folder becomes a group)' });
    if (!p) return;
    setErr(''); setDone(null); setBusy('Reading the folder…');
    try {
      const d = await call('dir_scan', { path: Array.isArray(p) ? p[0] : p, exts: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'jpg', 'jpeg', 'png', 'txt', 'csv', 'zip'] });
      setRoot(d.folder);
      const out = [];
      let k = 0;
      for (const f of d.files) {
        k++;
        const parts = f.rel.split('/');
        const grp = prettyGroup(parts.length > 1 ? parts[0] : d.folder);
        const sub = parts.slice(1, -1).join(' / ');
        const hay = `${f.rel}`;
        const tt = tidyTitle(f.name);
        let ir = tt.issue ? { issue: tt.issue, revision: tt.revision } : issueRev(f.name);
        if (!ir.issue && /\.pdf$/i.test(f.name) && (f.size || 0) < 15e6) {
          setBusy(`Reading ${k} of ${d.files.length}: ${f.name}`);
          try { ir = issueRev(await pdfText(b64ToBytes((await call('file_b64', { path: f.path })).b64), 1)); } catch {}
        }
        out.push({ path: f.path, rel: f.rel, grp, title: tt.title, doc_no: tt.doc_no || guessDocNo(f.name), category: guessCategory(`${grp} ${hay}`), applies_to: guessSim(hay, sims), issue: ir.issue, revision: ir.revision, notes: sub ? `Folder: ${sub}` : '', use: true });
      }
      setRows(out);
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const setGroup = (g, k, v) => setRows(rows.map((r) => (r.grp === g ? { ...r, [k]: v } : r)));
  const run = async () => {
    setErr('');
    const todo = rows.filter((r) => r.use);
    const res = { added: 0, skipped: [], failed: [] };
    for (const [n, r] of todo.entries()) {
      setBusy(`Filing ${n + 1} of ${todo.length}…`);
      try {
        const x = await call('doc_add', { category: r.category, grp: r.grp, title: r.title, doc_no: r.doc_no, issue: r.issue, revision: r.revision, applies_to: r.applies_to, status: 'current', notes: r.notes, path: r.path, skip_duplicate: true });
        if (x.skipped) res.skipped.push(`${r.rel}: ${x.why}`); else res.added++;
      } catch (e) { res.failed.push(`${r.rel}: ${e.message}`); }
    }
    setBusy(''); setDone(res);
    toast(`${res.added} document(s) added to the library`);
    onDone();
  };
  const groups = rows ? [...new Set(rows.map((r) => r.grp))] : [];
  const catOpts = cats.filter((c) => c.code !== 'FORM').map((c) => [c.code, c.title.split(' (')[0]]).concat([['FORM', 'Forms']]);
  const simOpts = [['ALL', 'Whole department'], ...sims.map((s) => [s.id, s.id])];
  return (
    <Modal wide title="Import a folder into the library" sub="Arrange the documents in a folder with one sub-folder per group (e.g. Regulations, FSTD Manual, Certificates, TRC5000 TPM). FRS files every document under its group. Check the list, then import." onClose={onClose}
      footer={done ? [<button class="btn primary" onClick={onClose}>Close</button>] : [<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={!!busy || !rows || !rows.some((r) => r.use)} onClick={run}>{busy && rows ? busy : `Import ${(rows || []).filter((r) => r.use).length} document(s)`}</button>]}>
      <Err msg={err} />
      <div class="row" style={{ marginBottom: 10 }}><button class="btn" disabled={!!busy || !!done} onClick={choose}>{rows ? 'Choose another folder…' : 'Choose folder…'}</button><span class="small muted">{busy || (rows ? `${root}: ${rows.length} file(s) in ${groups.length} group(s)` : 'No folder chosen')}</span></div>
      {done && <div class="notebox">{done.added} added{done.skipped.length ? `, ${done.skipped.length} already in the library` : ''}{done.failed.length ? `, ${done.failed.length} could not be filed:` : '.'}{done.failed.length > 0 && <ul class="small">{done.failed.map((x) => <li>{x}</li>)}</ul>}</div>}
      {rows && !done && (
        <div class="tablewrap" style={{ maxHeight: 460, overflow: 'auto' }}><table class="log">
          <thead><tr><th /><th>Document</th><th>Category</th><th>No.</th><th>Iss</th><th>Rev</th><th>Applies to</th></tr></thead>
          <tbody>{groups.map((g) => [
            <tr class="grouprow"><td colSpan={2}><b>{g}</b> <span class="small muted">{rows.filter((r) => r.grp === g).length} file(s)</span></td>
              <td><Select value="" onChange={(v) => v && setGroup(g, 'category', v)} options={[['', 'Set all…'], ...catOpts]} /></td><td colSpan={3} />
              <td><Select value="" onChange={(v) => v && setGroup(g, 'applies_to', v)} options={[['', 'Set all…'], ...simOpts]} /></td></tr>,
            ...rows.map((r, i) => r.grp !== g ? null : (
              <tr>
                <td><input type="checkbox" checked={r.use} onChange={(e) => set(i, 'use', e.currentTarget.checked)} /></td>
                <td><input class="i" value={r.title} onInput={(e) => set(i, 'title', e.currentTarget.value)} /><div class="tiny muted">{r.rel}</div></td>
                <td><Select value={r.category} onChange={(v) => set(i, 'category', v)} options={catOpts} /></td>
                <td><input class="i" style={{ width: 120 }} value={r.doc_no} onInput={(e) => set(i, 'doc_no', e.currentTarget.value)} /></td>
                <td><input class="i" style={{ width: 44 }} value={r.issue} onInput={(e) => set(i, 'issue', e.currentTarget.value)} /></td>
                <td><input class="i" style={{ width: 44 }} value={r.revision} onInput={(e) => set(i, 'revision', e.currentTarget.value)} /></td>
                <td><Select value={r.applies_to} onChange={(v) => set(i, 'applies_to', v)} options={simOpts} /></td>
              </tr>
            )).filter(Boolean),
          ])}</tbody>
        </table></div>
      )}
      <p class="small muted">Files already in the library are skipped, so the same folder can be imported again after you add to it. Each document is copied in, fingerprinted and set read-only. Certificates, TPM and MQTG marked for one simulator also show on that simulator's page.</p>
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

/** Proposes proper titles and group names for the whole library; you tick what to apply. */
function TidyNames({ docs, onClose, onDone }) {
  const { toast } = useApp();
  const rows = docs.map((d) => ({ d, ch: proposeTidy(d) })).filter((r) => Object.keys(r.ch).length);
  const [use, setUse] = useState(() => Object.fromEntries(rows.map((r) => [r.d.id, true])));
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const apply = async () => {
    setErr('');
    let n = 0;
    try {
      const todo = rows.filter((r) => use[r.d.id]);
      // Group names first, in one step per group
      const groups = [...new Set(todo.filter((r) => r.ch.grp).map((r) => r.d.grp))];
      for (const g of groups) { setBusy(`Renaming group ${g}…`); await call('doc_group_rename', { from: g, to: prettyGroup(g) }); }
      for (const r of todo) {
        const other = { ...r.ch };
        delete other.grp;
        if (!Object.keys(other).length) { n++; continue; }
        setBusy(`Correcting ${n + 1} of ${todo.length}…`);
        const base = Object.fromEntries(EDITABLE.map((k) => [k, r.d[k] ?? '']));
        await call('doc_edit', { id: r.d.id, ...base, grp: r.ch.grp || r.d.grp || '', ...other, reason: 'Name tidied: title, number and issue from the file name' });
        n++;
      }
      toast(`${n} document name(s) tidied`);
      onDone(); onClose();
    } catch (e) { setErr(`${n ? `${n} done, then: ` : ''}${e.message}`); onDone(); }
    setBusy('');
  };
  const show = (k, r) => r.ch[k] !== undefined ? <><span class="tiny muted" style={{ textDecoration: 'line-through', overflowWrap: 'anywhere' }}>{r.d[k] || '(blank)'}</span><br />{r.ch[k]}</> : <span class="small">{r.d[k] || ''}</span>;
  return (
    <Modal wide title="Tidy up names" sub="FRS proposes proper titles and group names (no underscores, standard document numbers and issue / revision read from the file name). Untick anything you want to keep as it is. Every change is in the audit trail." onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={!!busy || !rows.some((r) => use[r.d.id])} onClick={apply}>{busy || `Apply ${rows.filter((r) => use[r.d.id]).length} change(s)`}</button>]}>
      <Err msg={err} />
      {rows.length === 0 ? <p>All the names already look right.</p> : (
        <div class="tablewrap" style={{ maxHeight: 480, overflow: 'auto' }}><table class="log" style={{ tableLayout: 'fixed' }}>
          <colgroup><col style={{ width: 36 }} /><col style={{ width: 170 }} /><col /><col style={{ width: 150 }} /><col style={{ width: 80 }} /></colgroup>
          <thead><tr><th /><th>Group</th><th>Title</th><th>Number</th><th>Iss / Rev</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr>
              <td><input type="checkbox" checked={use[r.d.id]} onChange={(e) => setUse({ ...use, [r.d.id]: e.currentTarget.checked })} /></td>
              <td>{show('grp', r)}</td><td>{show('title', r)}</td><td>{show('doc_no', r)}</td>
              <td class="small">{(r.ch.issue ?? r.d.issue) || '-'} / {(r.ch.revision ?? r.d.revision) || '-'}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Modal>
  );
}

function RenameGroup({ from, onClose, onDone }) {
  const { toast } = useApp();
  const [v, setV] = useState(prettyGroup(from));
  const [err, setErr] = useState('');
  const go = async () => { try { const r = await call('doc_group_rename', { from, to: v }); toast(`Group renamed: ${v} (${r.documents} document(s))`); onDone(); onClose(); } catch (e) { setErr(e.message); } };
  return (
    <Modal title={`Rename group "${from}"`} onClose={onClose} footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={!v.trim() || v === from} onClick={go}>Rename</button>]}>
      <Err msg={err} />
      <Field label="Group name" full><input class="i" value={v} onInput={(e) => setV(e.currentTarget.value)} /></Field>
    </Modal>
  );
}

export default function Library() {
  const { sims, toast } = useApp();
  const [grp, setGrp] = useState('');
  const [showOld, setShowOld] = useState(false);
  const meta = useData('settings_get', {});
  const { data, reload, error } = useData('docs_list', { include_removed: showOld });
  const [add, setAdd] = useState(null);
  const [st, setSt] = useState(null);
  const [fix, setFix] = useState(null);
  const [imp, setImp] = useState(false);
  const [folder, setFolder] = useState(false);
  const [tidyOpen, setTidyOpen] = useState(false);
  const [ren, setRen] = useState(null);
  const cats = meta.data?.doc_categories || [];
  const catTitle = (c) => (cats.find((x) => x.code === c)?.title || c).split(' (')[0];
  // Form masters live in Settings > Forms & signatures unless they were imported into a group
  const all = (data || []).filter((d) => (showOld || !['superseded', 'withdrawn', 'removed'].includes(d.status)) && !(d.category === 'FORM' && !d.grp));
  const groupOf = (d) => (d.grp ? prettyGroup(d.grp) : catTitle(d.category));
  const rawGroup = (g) => all.find((d) => d.grp && prettyGroup(d.grp) === g)?.grp;
  const untidy = all.filter((d) => Object.keys(proposeTidy(d)).length).length;
  const groups = [...new Set(all.map(groupOf))];
  const rows = all.filter((d) => !grp || groupOf(d) === grp);
  const shown = grp ? [grp] : groups;
  return (
    <div class="page">
      <div class="head">
        <div><h1>Document library</h1><p>The regulations, manuals, certificates and technical documents the department works to, in your own groups, with issue, revision and review dates.</p></div>
        <div class="tools">{untidy > 0 && <button class="btn" onClick={() => setTidyOpen(true)}>Tidy up names ({untidy})…</button>} <button class="btn" onClick={() => setImp(true)}>Import a CSV list…</button> <button class="btn" onClick={() => setFolder(true)}>Import a folder…</button> <button class="btn primary" onClick={() => setAdd({})}>Add document</button></div>
      </div>
      <Err msg={error} />
      <div class="libgrid">
      <nav class="libnav" aria-label="Library groups">
        <button class={grp === '' ? 'on' : ''} onClick={() => setGrp('')}><span>All documents</span><b>{all.length}</b></button>
        {groups.map((g) => <button class={grp === g ? 'on' : ''} onClick={() => setGrp(g)}><span>{g}</span><b>{all.filter((d) => groupOf(d) === g).length}</b></button>)}
        <label class="f check" style={{ marginTop: 10 }}><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.currentTarget.checked)} /><span>Show superseded and removed</span></label>
        <p class="tiny muted" style={{ margin: '10px 4px 0' }}>Form masters (F01-F09, F08A, subjective test) are in Settings › Forms & signatures.</p>
      </nav>
      <div class="libmain">
      {all.length === 0 && data && (
        <div class="empty-state sheet pad">
          <h3 style={{ marginTop: 0 }}>The library is empty</h3>
          <p>Put the documents in one folder with a sub-folder for each group (for example <i>Regulations</i>, <i>FSTD Manual</i>, <i>Certificates</i>, <i>TRC5000 TPM</i>), then import the folder. Each sub-folder becomes a group here.</p>
          <button class="btn primary" onClick={() => setFolder(true)}>Import a folder…</button>
        </div>
      )}
      {shown.map((g) => {
        const list = rows.filter((d) => groupOf(d) === g);
        if (!list.length) return null;
        return (
          <section style={{ marginBottom: 18 }}>
            <div class="libhead"><h3>{g} <span class="small muted">{list.length} document{list.length === 1 ? '' : 's'}</span></h3>{rawGroup(g) && <button class="btn ghost sm" onClick={() => setRen(rawGroup(g))}>Rename group</button>}</div>
            <div class="tablewrap">
              <table class="log libtable">
                <thead><tr><th class="doccol">Document</th><th class="numcol">Number</th><th>Issue / Rev</th><th>Dates</th><th>Applies to</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {list.map((d) => (
                    <tr>
                      <td><button class="btn ghost sm doclink" onClick={() => openRecord(d.record_id, toast)}>{d.title}</button>{d.notes && <div class="small muted">{d.notes}</div>}{d.status === 'removed' && d.removed_reason && <div class="small muted">Removed: {d.removed_reason}</div>}</td>
                      <td class="small wrapcell">{d.doc_no}</td><td class="small nowrap">{d.issue || '-'} / {d.revision || '-'}</td><td class="small nowrap">{d.effective && <div>Effective {dmy(d.effective)}</div>}{d.review_due && <div>Review {d.review_due < todayIso() ? <Pill kind="warn">{dmy(d.review_due)}</Pill> : dmy(d.review_due)}</div>}</td>
                      <td class="small nowrap" title={d.applies_to}>{d.applies_to === 'ALL' ? 'All' : d.applies_to.split('-')[0]}</td>
                      <td><Pill kind={STATUS[d.status]?.[0]}>{STATUS[d.status]?.[1]}</Pill></td>
                      <td class="right nowrap">{!['superseded', 'removed'].includes(d.status) && (
                        <details class="menu">
                          <summary class="btn sm">Manage</summary>
                          <div class="menu-pop" onClick={(e) => e.currentTarget.parentElement.removeAttribute('open')}>
                            <button onClick={() => setAdd({ base: d })}>New revision…</button>
                            <button onClick={() => setFix(d)}>Correct or remove…</button>
                            <button onClick={() => setSt(d)}>Change status…</button>
                          </div>
                        </details>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      </div>
      </div>
      {add && meta.data && <AddDoc cats={cats} sims={sims} base={add.base} groups={groups} preset={grp ? { category: 'OTHER', grp } : undefined} onClose={() => setAdd(null)} onDone={reload} />}
      {fix && <DocFix doc={fix} sims={sims} onClose={() => setFix(null)} onDone={reload} />}
      {imp && <ImportList onClose={() => setImp(false)} onDone={reload} />}
      {tidyOpen && <TidyNames docs={all.filter((d) => d.status !== 'removed')} onClose={() => setTidyOpen(false)} onDone={reload} />}
      {ren && <RenameGroup from={ren} onClose={() => setRen(null)} onDone={reload} />}
      {folder && meta.data && <ImportFolder cats={cats} sims={sims} onClose={() => setFolder(false)} onDone={reload} />}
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
        {rows.map((d) => <tr><td><button class="btn ghost sm doclink" onClick={() => openRecord(d.record_id, toast)}>{d.title}</button></td><td class="small">{d.doc_no}</td><td class="small">{d.issue || '-'} / {d.revision || '-'}</td><td class="small">{dmy(d.effective)}</td><td><Pill kind={STATUS[d.status]?.[0]}>{STATUS[d.status]?.[1]}</Pill></td><td class="right nowrap"><button class="btn sm" onClick={() => setAdd({ base: d })}>New revision</button> <button class="btn ghost sm" onClick={() => setFix(d)}>Correct / remove</button></td></tr>)}
      </tbody></table></div>
      {add && meta.data && <AddDoc cats={meta.data.doc_categories} sims={sims} base={add.base} preset={add.preset} onClose={() => setAdd(null)} onDone={reload} />}
      {fix && <DocFix doc={fix} sims={sims} onClose={() => setFix(null)} onDone={reload} />}
    </div>
  );
}
