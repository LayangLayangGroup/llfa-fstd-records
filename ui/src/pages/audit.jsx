import { h } from 'preact';
import { useState } from 'preact/hooks';
import { call, openPath, asset, bytesToB64 } from '../api.js';
import { genAuditIndex } from '../forms.js';
import { useApp, useData, Err, Field, Input, Pill, dmy, dmyhm, todayIso, nowStamp, addMonth } from '../ui.jsx';

function Report({ rep }) {
  if (!rep) return null;
  return (
    <div style={{ marginTop: 12 }}>
      {rep.ok ? <div class="okbox">Every record matches its sealed fingerprint ({rep.files_checked} files) and the audit trail chain is intact ({rep.chain.events} events).</div>
        : <div class="errbox"><b>Problems found.</b> Do not delete or replace anything. Restore the affected files from the latest backup, run the check again, and raise it with the Quality Executive.</div>}
      {rep.problems.length > 0 && (
        <div class="tablewrap"><table class="log"><thead><tr><th>Record</th><th>File</th><th>Problem</th></tr></thead><tbody>
          {rep.problems.map((p) => <tr><td>{p.record}</td><td class="small">{p.file}</td><td>{p.problem}</td></tr>)}
        </tbody></table></div>
      )}
      {!rep.chain.ok && <div class="errbox" style={{ marginTop: 8 }}>Audit trail: {rep.chain.problems.map((p) => `#${p.seq} ${p.problem}`).join('; ')}</div>}
      {rep.unregistered.length > 0 && (
        <details style={{ marginTop: 8 }}><summary class="small">{rep.unregistered.length} file(s) in the record folders were not filed through FRS</summary>
          <p class="small muted">These were copied in by hand. They are not part of the sealed record. File them properly (or move them out) so the folders only hold sealed records.</p>
          {rep.unregistered.map((u) => <div class="small mono">{u}</div>)}
        </details>
      )}
    </div>
  );
}

function Pack() {
  const { sims, user, toast, state } = useApp();
  const [f, setF] = useState({ sims: sims.map((s) => s.id), from: `${addMonth(todayIso().slice(0, 7), -11)}-01`, to: todayIso(), include_docs: true });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const make = async () => {
    setBusy(true);
    setErr('');
    setDone(null);
    try {
      const prep = await call('audit_pack_prepare', f);
      let logo = null;
      try { logo = await asset('img/llfa_logo.png'); } catch {}
      const idx = await genAuditIndex({ ...prep, logoPng: logo, generatedAt: nowStamp(), by: user.full_name, integrity: prep.last_integrity ? `last run ${dmy(prep.last_integrity.ts)} - ${prep.last_integrity.ok ? 'pass' : 'problems found'} (re-run for this pack, see INTEGRITY_REPORT.txt)` : 'run for this pack, see INTEGRITY_REPORT.txt' });
      const r = await call('audit_pack_write', { ...f, index_pdf_b64: bytesToB64(idx) });
      setDone(r);
      toast(`Audit pack created with ${r.items} items`);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div class="sheet pad">
      <p class="muted" style={{ marginTop: 0 }}>Copies every record for the period into one folder with an index, the SHA-256 list, the audit trail and a fresh integrity report. Hand it to the auditor on a USB drive, or open it on screen.</p>
      <Err msg={err} />
      <div class="form3">
        <Field label="Simulators">{sims.map((s) => <label class="f check"><input type="checkbox" checked={f.sims.includes(s.id)} onChange={() => setF({ ...f, sims: f.sims.includes(s.id) ? f.sims.filter((x) => x !== s.id) : [...f.sims, s.id] })} /><span>{s.label}</span></label>)}</Field>
        <Field label="From"><input class="i" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.currentTarget.value })} /></Field>
        <Field label="To"><input class="i" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.currentTarget.value })} /></Field>
      </div>
      <label class="f check" style={{ marginTop: 8 }}><input type="checkbox" checked={f.include_docs} onChange={(e) => setF({ ...f, include_docs: e.currentTarget.checked })} /><span>Include the controlled documents in force (manuals, regulations, form masters)</span></label>
      <div class="row" style={{ marginTop: 12 }}><button class="btn primary" disabled={busy || !f.sims.length} onClick={make}>{busy ? 'Building the pack…' : 'Create audit pack'}</button>
        {done && <><span class="small">{done.items} items · integrity {done.integrity_ok ? 'pass' : 'PROBLEMS - see report'}</span><button class="btn" onClick={() => openPath(done.folder)}>Open pack folder</button></>}
      </div>
    </div>
  );
}

export default function Audit() {
  const { toast, refreshAlerts } = useApp();
  const hist = useData('integrity_history', {});
  const [rep, setRep] = useState(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState({ q: '', from: '', to: '' });
  const ev = useData('events_list', { ...q, limit: 400 });
  const last = hist.data?.[0];
  const lastRep = rep || (last ? JSON.parse(last.summary) : null);
  return (
    <div class="page">
      <div class="head"><div><h1>Audit and integrity</h1><p>Prove that every record is exactly as it was filed, and hand the auditor a complete, verifiable pack.</p></div></div>
      <h2>Integrity check <span class="sub">{last ? `last run ${dmyhm(last.ts)} by ${last.by_user}` : 'not run yet'}</span><span class="grow" />
        <button class="btn primary" disabled={busy} onClick={async () => { setBusy(true); try { const r = await call('integrity_check'); setRep(r.report); hist.reload(); refreshAlerts(); toast(r.report.ok ? 'Integrity check passed' : 'Integrity check found problems', !r.report.ok); } catch (e) { toast(e.message, true); } setBusy(false); }}>{busy ? 'Checking every file…' : 'Run integrity check'}</button>
      </h2>
      <Report rep={lastRep} />
      <h2>Audit pack</h2>
      <Pack />
      <h2>Audit trail <span class="sub">append-only, each entry chained to the one before</span></h2>
      <div class="row" style={{ marginBottom: 10 }}>
        <Input value={q.q} onInput={(v) => setQ({ ...q, q: v })} placeholder="Search action, user, record…" style={{ width: 260 }} />
        <input class="i" type="date" value={q.from} onChange={(e) => setQ({ ...q, from: e.currentTarget.value })} aria-label="From" />
        <input class="i" type="date" value={q.to} onChange={(e) => setQ({ ...q, to: e.currentTarget.value })} aria-label="To" />
      </div>
      <div class="tablewrap" style={{ maxHeight: 520 }}>
        <table class="log">
          <thead><tr><th>#</th><th>Time</th><th>User</th><th>Action</th><th>Item</th><th>Details</th></tr></thead>
          <tbody>
            {(ev.data || []).map((e) => {
              let d = e.detail;
              try { const j = JSON.parse(e.detail); d = Object.entries(j).filter(([k, v]) => v !== null && v !== '' && typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join(' · '); } catch {}
              return <tr><td class="num muted">{e.seq}</td><td class="nowrap small">{dmyhm(e.ts)}</td><td class="small">{e.user}</td><td class="small">{e.action.replace(/_/g, ' ')}</td><td class="small">{e.entity} {e.entity_id}</td><td class="small muted">{String(d).slice(0, 220)}</td></tr>;
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
