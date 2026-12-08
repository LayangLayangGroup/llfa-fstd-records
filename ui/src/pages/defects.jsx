import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call } from '../api.js';
import { genF08 } from '../forms.js';
import { useApp, useData, Err, Modal, Field, Input, Area, Select, SimSwitch, Pill, RecStatus, dmy, dmyhm, rid, todayIso, simShort, monthName, durText, DurationInput } from '../ui.jsx';
import { F08AModal, FormRecords, updateRegisterToast } from './month.jsx';
import { GenerateFooter, getMaster, saveGenerated, sealInfo, attachSigned, openRecord } from '../formsui.jsx';

const SEV = { S: 'Severe', M: 'Moderate', m: 'Minor' };
const IMPACT = { G: ['warn', 'Grounded'], L: ['caution', 'Limitation'], N: ['off', 'No impact'] };
const STATUS = { O: ['caution', 'Open'], C: ['go', 'Closed'], D: ['info', 'Deferred'] };
const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

function RaiseModal({ onClose, onDone, simFixed, onRegister }) {
  const { sims, sim: ctxSim, toast, user } = useApp();
  const sim = simFixed || ctxSim;
  const [f, setF] = useState({ sim, raised_at: nowLocal(), reported_by: '', source: 'Flight Session', severity: 'M', impact: 'N', description: '', system: '', caam_required: false });
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF({ ...f, [k]: v });
  return (
    <Modal wide title="Raise a defect (F08 Section 1)" sub="The Defect ID is given automatically and is never reused" onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" onClick={async () => {
        let r;
        try { r = await call('defect_create', f); } catch (e) { setErr(e.message); return; }
        toast(`Defect ${r.id} raised`); onDone(r.id); onClose();
        const simRow = sims.find((s) => s.id === f.sim);
        if (simRow) updateRegisterToast(simRow, [f.raised_at, todayIso()], user, toast).then(() => onRegister?.());
      }}>Raise defect</button>]}>
      <Err msg={err} />
      <div class="form3">
        <Field label="Simulator"><Select value={f.sim} onChange={set('sim')} options={sims.map((s) => [s.id, s.label])} /></Field>
        <Field label="Date / time raised" hint="Check AM / PM against the paper form"><input class="i" type="datetime-local" value={f.raised_at} onChange={(e) => set('raised_at')(e.currentTarget.value)} /></Field>
        <Field label="Reported by (name / position)" hint="Section 1 is completed by the Flight Instructor"><Input value={f.reported_by} onInput={set('reported_by')} placeholder="Capt. ... / Instructor" /></Field>
        <Field label="Source"><Select value={f.source} onChange={set('source')} options={['Flight Session', 'Daily', 'Weekly', 'Monthly', '3-6 Month', 'QTG', 'Other']} /></Field>
        <Field label="Severity"><Select value={f.severity} onChange={set('severity')} options={[['S', 'Severe (S)'], ['M', 'Moderate (M)'], ['m', 'Minor (m)']]} /></Field>
        <Field label="Immediate impact"><Select value={f.impact} onChange={set('impact')} options={[['G', 'Device grounded, unusable'], ['L', 'Usable with limitation'], ['N', 'No immediate impact on training']]} /></Field>
        <Field label="Description of defect" full><Area value={f.description} onInput={set('description')} rows={3} /></Field>
        <Field label="System / equipment / area affected" full><Input value={f.system} onInput={set('system')} /></Field>
        <Field label="Information to the Authority" full hint="Does this affect FSTD qualification level or safety of training? [CAD 1003 2.3]">
          <label class="f check"><input type="checkbox" checked={f.caam_required} onChange={(e) => set('caam_required')(e.currentTarget.checked)} /><span>CAAM notification required</span></label>
        </Field>
      </div>
    </Modal>
  );
}

function DefectModal({ id, onClose, onChanged }) {
  const { sims, toast, user } = useApp();
  const { data, reload, error } = useData('defect_get', { id });
  const [f, setF] = useState(null);
  const [err, setErr] = useState('');
  const [gen, setGen] = useState(false);
  const [fix, setFix] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setF({ ...data.defect, caam_required: !!data.defect.caam_required, ccs_required: !!data.defect.ccs_required, released: data.defect.released == null ? true : !!data.defect.released, performed_by: data.defect.performed_by || user.full_name, released_by: data.defect.released_by || user.full_name });
  }, [data]);
  if (error) return <Modal title={id} onClose={onClose}><Err msg={error} /></Modal>;
  if (!data || !f) return null;
  const d = data.defect;
  const closed = d.status === 'C';
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const fields = ['caam_required', 'caam_ref', 'caam_date', 'corrective', 'parts', 'performed_by', 'action_at', 'ccs_required', 'ccs_ref', 'downtime_h', 'deferral_reason', 'deferral_caam_ref', 'back_in_service', 'released', 'release_reason', 'released_by', 'description', 'system', 'impact', 'severity'];
  const save = async (status) => {
    setErr('');
    try {
      const payload = {};
      for (const k of fields) if (f[k] !== d[k] && !(f[k] === '' && d[k] == null)) payload[k] = f[k];
      await call('defect_update', { id, status, fields: payload });
      toast(status === 'C' ? `${id} closed and released` : status === 'D' ? `${id} deferred` : `${id} saved`);
      reload();
      onChanged();
    } catch (e) { setErr(e.message); return; }
    const simRow = sims.find((s) => s.id === d.sim_id);
    if (simRow) updateRegisterToast(simRow, [d.raised_at, todayIso()], user, toast).then(() => onChanged());
  };
  const simRow = sims.find((s) => s.id === d.sim_id);
  const RO = closed ? { disabled: true } : {};
  return (
    <Modal wide title={`${d.id}${d.former_id ? ` (was ${d.former_id})` : ''} · ${d.sim_id}`} sub={`${SEV[d.severity]} · ${IMPACT[d.impact][1]} · raised ${dmyhm(d.raised_at)} by ${d.reported_by}`} onClose={onClose}
      note={closed ? 'Closed defect records are locked. Raise a new defect if the fault comes back.' : 'Closing needs Section 2 and 3 filled in; CAAM ref is required where notification applies.'}
      footer={[
        <button class="btn" onClick={() => setFix(true)} title="Correct any entry so it matches the signed paper F08; the change and its reason go into the audit trail">Correct to match paper F08…</button>,
        <button class="btn" onClick={() => setGen(true)}>Generate F08</button>,
        !closed && <button class="btn" onClick={() => save(d.status)}>Save</button>,
        !closed && <button class="btn" onClick={() => save('D')}>Defer</button>,
        !closed && <button class="btn primary" onClick={() => save('C')}>Close and release to training</button>,
        closed && <button class="btn" onClick={onClose}>Close window</button>,
      ]}>
      <Err msg={err} />
      <div class="row" style={{ marginBottom: 10 }}><Pill kind={STATUS[d.status][0]}>{STATUS[d.status][1]}</Pill><Pill kind={IMPACT[d.impact][0]}>{IMPACT[d.impact][1]}</Pill>{d.caam_required ? <Pill kind={d.caam_ref ? 'go' : 'warn'}>CAAM {d.caam_ref || 'notification not recorded'}</Pill> : null}</div>
      <h3>Section 1 · Open</h3>
      <p class="small" style={{ margin: '0 0 8px' }}>Raised <b>{dmyhm(d.raised_at)}</b> · reported by <b>{d.reported_by}</b>{d.source ? ` · ${d.source}` : ''} <span class="muted">(to change these, use Correct to match paper F08)</span></p>
      <div class="form3">
        <Field label="Description" full><Area value={f.description} onInput={set('description')} rows={2} {...RO} /></Field>
        <Field label="System / area"><Input value={f.system} onInput={set('system')} {...RO} /></Field>
        <Field label="Severity"><Select value={f.severity} onChange={set('severity')} options={[['S', 'Severe'], ['M', 'Moderate'], ['m', 'Minor']]} {...RO} /></Field>
        <Field label="Impact"><Select value={f.impact} onChange={set('impact')} options={[['G', 'Grounded'], ['L', 'Usable with limitation'], ['N', 'No impact']]} {...RO} /></Field>
        <Field label="CAAM notification"><label class="f check"><input type="checkbox" checked={f.caam_required} onChange={(e) => set('caam_required')(e.currentTarget.checked)} {...RO} /><span>Required</span></label></Field>
        {f.caam_required && <><Field label="Notification ref."><Input value={f.caam_ref} onInput={set('caam_ref')} {...RO} /></Field><Field label="Date notified"><input class="i" type="date" value={f.caam_date || ''} onChange={(e) => set('caam_date')(e.currentTarget.value)} {...RO} /></Field></>}
      </div>
      <h3>Section 2 · Corrective action</h3>
      <div class="form3">
        <Field label="Corrective action taken" full><Area value={f.corrective} onInput={set('corrective')} rows={2} {...RO} /></Field>
        <Field label="Parts / consumables used"><Input value={f.parts} onInput={set('parts')} {...RO} /></Field>
        <Field label="Performed by (name / position)"><Input value={f.performed_by} onInput={set('performed_by')} {...RO} /></Field>
        <Field label="Date / time of action"><input class="i" type="datetime-local" value={f.action_at || ''} onChange={(e) => set('action_at')(e.currentTarget.value)} {...RO} /></Field>
        <Field label="Configuration change?" hint="Software, hardware or configuration changed (not a like-for-like swap)"><label class="f check"><input type="checkbox" checked={f.ccs_required} onChange={(e) => set('ccs_required')(e.currentTarget.checked)} {...RO} /><span>Needs an F05 CCS</span></label></Field>
        {f.ccs_required && <Field label="F05 CCS reference"><Input value={f.ccs_ref} onInput={set('ccs_ref')} {...RO} /></Field>}
      </div>
      <h3>Section 3 · Close / release to training</h3>
      <div class="form3">
        <Field label="Downtime" hint={`Technical downtime (hours and minutes); feeds the F07.${f.downtime_h != null && f.downtime_h !== '' ? ` Now: ${durText(f.downtime_h)}` : ''}`}><DurationInput value={f.downtime_h} onChange={set('downtime_h')} disabled={closed} /></Field>
        <Field label="Back to serviceable"><input class="i" type="datetime-local" value={f.back_in_service || ''} onChange={(e) => set('back_in_service')(e.currentTarget.value)} {...RO} /></Field>
        <Field label="Released by"><Input value={f.released_by} onInput={set('released_by')} {...RO} /></Field>
        <Field label="Released to training?"><Select value={f.released ? 'y' : 'n'} onChange={(v) => set('released')(v === 'y')} options={[['y', 'Yes'], ['n', 'No']]} {...RO} /></Field>
        {!f.released && <Field label="Reason not released"><Input value={f.release_reason} onInput={set('release_reason')} {...RO} /></Field>}
        <Field label="Deferral reason" hint="Only if deferring"><Input value={f.deferral_reason} onInput={set('deferral_reason')} {...RO} /></Field>
        <Field label="CAAM approval ref. (deferral)"><Input value={f.deferral_caam_ref} onInput={set('deferral_caam_ref')} {...RO} /></Field>
      </div>
      <h3>F08 forms and evidence</h3>
      {data.records.length === 0 && <p class="small muted">No F08 generated yet.</p>}
      {data.records.filter((r) => r.status !== 'superseded').map((r) => (
        <div class="row small" style={{ padding: '4px 0' }}>
          <button class="btn ghost sm" onClick={() => openRecord(r.id, toast)}>{rid(r.id)}</button><span>{r.title}</span><RecStatus r={r} />
          {r.kind === 'generated' && ['draft', 'e_signed'].includes(r.status) && !r.signed_copy && <button class="btn sm" onClick={() => attachSigned(r, toast, reload)}>Attach signed scan</button>}
        </div>
      ))}
      <details style={{ marginTop: 12 }}><summary class="small muted">History ({data.events.length} entries)</summary>
        {data.events.map((e) => <div class="small"><span class="muted">#{e.seq} {dmyhm(e.ts)} {e.user}</span> · {e.action.replace(/_/g, ' ')}</div>)}
      </details>
      {gen && (
        <F08Gen d={d} simRow={simRow} onClose={() => setGen(false)} onDone={reload} />
      )}
      {fix && <CorrectModal d={d} onClose={() => setFix(false)} onDone={() => { reload(); onChanged(); if (simRow) updateRegisterToast(simRow, [d.raised_at, todayIso()], user, toast).then(() => onChanged()); }} />}
    </Modal>
  );
}

const SOURCES = ['Flight Session', 'Daily', 'Weekly', 'Monthly', '3-6 Month', 'QTG', 'Other'];
const dt16 = (v) => (v ? String(v).slice(0, 16) : '');

/** Corrects a defect (open or closed) so FRS matches the signed paper F08. Needs a reason; audit-logged. */
function CorrectModal({ d, onClose, onDone }) {
  const { toast } = useApp();
  const [f, setF] = useState({
    raised_at: dt16(d.raised_at), reported_by: d.reported_by || '', source: d.source || '', severity: d.severity, impact: d.impact,
    description: d.description || '', system: d.system || '', caam_required: !!d.caam_required, caam_ref: d.caam_ref || '', caam_date: d.caam_date || '',
    corrective: d.corrective || '', parts: d.parts || '', performed_by: d.performed_by || '', action_at: dt16(d.action_at),
    downtime_h: d.downtime_h, back_in_service: dt16(d.back_in_service), released_by: d.released_by || '',
  });
  const [reason, setReason] = useState('Correction to match the signed paper F08');
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const order = (() => {
    const r = f.raised_at, a = f.action_at, b = f.back_in_service;
    if (r && a && a < r) return 'The action time is before the raised time. Check AM / PM.';
    if (r && b && b < r) return 'Back to serviceable is before the raised time. Check AM / PM.';
    if (a && b && b < a) return 'Back to serviceable is before the action time.';
    return '';
  })();
  const submit = async () => {
    setErr('');
    const fields = {};
    for (const [k, v] of Object.entries(f)) {
      const old = ['raised_at', 'action_at', 'back_in_service'].includes(k) ? dt16(d[k]) : k === 'caam_required' ? !!d[k] : d[k] ?? '';
      if (v !== old && !(v === '' && old == null) && !(k === 'downtime_h' && Number(v) === Number(d[k]) && d[k] != null)) fields[k] = v;
    }
    if (!Object.keys(fields).length) { setErr('Nothing was changed'); return; }
    try {
      await call('defect_correct', { id: d.id, fields, reason });
      toast(`${d.id} corrected (${Object.keys(fields).length} entr${Object.keys(fields).length === 1 ? 'y' : 'ies'}). Generate the F08 again if you need a new copy.`);
      onDone();
      onClose();
    } catch (e) { setErr(e.message); }
  };
  const closed = d.status === 'C';
  return (
    <Modal wide title={`Correct ${d.id} to match the paper F08`} sub="Type each entry exactly as on the signed form. The old and new values and your reason go into the audit trail; the Defect ID stays." onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={!!order} onClick={submit}>Save correction</button>]}>
      <Err msg={err || order} />
      <h3>Section 1 · Open</h3>
      <div class="form3">
        <Field label="Date / time raised" hint="Check AM / PM against the paper form (11:25 AM is morning, 11:25 PM is night)"><input class="i" type="datetime-local" value={f.raised_at} onChange={(e) => set('raised_at')(e.currentTarget.value)} /></Field>
        <Field label="Reported by (name / position)"><Input value={f.reported_by} onInput={set('reported_by')} /></Field>
        <Field label="Source"><Select value={f.source} onChange={set('source')} options={SOURCES.includes(f.source) || !f.source ? SOURCES : [f.source, ...SOURCES]} /></Field>
        <Field label="Severity"><Select value={f.severity} onChange={set('severity')} options={[['S', 'Severe (S)'], ['M', 'Moderate (M)'], ['m', 'Minor (m)']]} /></Field>
        <Field label="Immediate impact"><Select value={f.impact} onChange={set('impact')} options={[['G', 'Grounded'], ['L', 'Usable with limitation'], ['N', 'No impact']]} /></Field>
        <Field label="CAAM notification"><label class="f check"><input type="checkbox" checked={f.caam_required} onChange={(e) => set('caam_required')(e.currentTarget.checked)} /><span>Required</span></label></Field>
        {f.caam_required && <><Field label="Notification ref."><Input value={f.caam_ref} onInput={set('caam_ref')} /></Field><Field label="Date notified"><input class="i" type="date" value={f.caam_date} onChange={(e) => set('caam_date')(e.currentTarget.value)} /></Field><span /></>}
        <Field label="Description" full><Area value={f.description} onInput={set('description')} rows={2} /></Field>
        <Field label="System / equipment / area" full><Input value={f.system} onInput={set('system')} /></Field>
      </div>
      {(closed || d.corrective || d.action_at) && (
        <>
          <h3>Section 2 · Corrective action</h3>
          <div class="form3">
            <Field label="Corrective action taken" full><Area value={f.corrective} onInput={set('corrective')} rows={2} /></Field>
            <Field label="Parts / consumables"><Input value={f.parts} onInput={set('parts')} /></Field>
            <Field label="Performed by"><Input value={f.performed_by} onInput={set('performed_by')} /></Field>
            <Field label="Date / time of action"><input class="i" type="datetime-local" value={f.action_at} onChange={(e) => set('action_at')(e.currentTarget.value)} /></Field>
          </div>
          <h3>Section 3 · Close</h3>
          <div class="form3">
            <Field label="Downtime"><DurationInput value={f.downtime_h} onChange={set('downtime_h')} /></Field>
            <Field label="Back to serviceable"><input class="i" type="datetime-local" value={f.back_in_service} onChange={(e) => set('back_in_service')(e.currentTarget.value)} /></Field>
            <Field label="Released by"><Input value={f.released_by} onInput={set('released_by')} /></Field>
          </div>
        </>
      )}
      <Field label="Reason for the correction" full><Input value={reason} onInput={setReason} /></Field>
    </Modal>
  );
}

function F08Gen({ d, simRow, onClose, onDone }) {
  const { toast } = useApp();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Generate F08 for ${d.id}`} sub="Fills the LLFA Defect Log Form with what is recorded now" onClose={onClose}
      footer={<GenerateFooter formRef="LLFA-SIM-F08" onClose={onClose} busy={busy} setBusy={setBusy} setErr={setErr}
        build={async ({ signed }) => { const m = await getMaster('LLFA-SIM-F08', signed); return genF08({ ...(await sealInfo()), master: m.bytes, signed: m.signed, masterRef: m.docNo, simShort: simRow?.short, defect: d }); }}
        save={async (bytes, status) => { const id = await saveGenerated({ sim: d.sim_id, rtype: 'F08', period: (d.raised_at || '').slice(0, 7), title: `Defect Log ${d.id}`, bytes, status, linked_entity: 'defect', linked_id: d.id }); toast(`F08 ${status === 'signed' ? 'issued' : 'saved'} as ${rid(id)}`); onDone(); }} />}>
      <Err msg={err} />
      <p>Status now: <b>{STATUS[d.status][1]}</b>. {d.status !== 'C' ? 'Issue it again after the defect is closed; the earlier version is kept as superseded.' : 'The signed form carries the approved Released By signature and stamp.'}</p>
    </Modal>
  );
}

export default function Defects({ params = {}, embedded, sim: simProp, month, onChanged }) {
  const { sims } = useApp();
  const [simSel, setSim] = useState('');
  const sim = simProp || simSel;
  const [status, setStatus] = useState('all');
  const { data, reload, error } = useData('defects_list', { sim, status });
  const [open, setOpen] = useState(params.open || null);
  const [raise, setRaise] = useState(false);
  const [reg, setReg] = useState(false);
  const [regKey, setRegKey] = useState(0);
  const simRow = sims.find((s) => s.id === sim);
  const changed = () => { reload(); onChanged?.(); };
  return (
    <div class={embedded ? '' : 'page'}>
      {embedded ? (
        <div class="tabhead">
          <div><h2 style={{ margin: 0 }}>Defects (F08) and register (F08A)</h2><p class="small muted" style={{ margin: '2px 0 0' }}>One F08 per defect: Open, Corrective action, Close. Each simulator numbers its own defects (e.g. MEP-2026-001), restarting each qualification year. IDs are never reused.</p></div>
          <div class="row">
            <div class="seg">{[['all', 'All'], ['open', 'Open'], ['C', 'Closed']].map(([k, t]) => <button class={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{t}</button>)}</div>
            <button class="btn primary" onClick={() => setRaise(true)}>Raise defect</button>
          </div>
        </div>
      ) : (
        <div class="head">
          <div><h1>Defects</h1><p>One F08 per defect, through Open, Corrective action and Close. Each simulator numbers its own defects (e.g. MEP-2026-001, SEP-2026-001), restarting each qualification year. IDs are never reused.</p></div>
          <div class="tools">
            <SimSwitch sims={sims} value={simSel} onChange={setSim} allowAll />
            <div class="seg">{[['all', 'All'], ['open', 'Open & deferred'], ['C', 'Closed']].map(([k, t]) => <button class={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{t}</button>)}</div>
            <button class="btn primary" onClick={() => setRaise(true)}>Raise defect</button>
          </div>
        </div>
      )}
      <Err msg={error} />
      <div class="tablewrap">
        <table class="log">
          <thead><tr><th>Defect ID</th>{!embedded && <th>Simulator</th>}<th>Raised</th><th>Description</th><th>Severity</th><th>Impact</th><th>CAAM</th><th>Downtime</th><th>Status</th></tr></thead>
          <tbody>
            {data?.length === 0 && <tr><td colSpan={9} class="empty">No defects recorded. Raise one as soon as a fault is found, however small.</td></tr>}
            {data?.map((d) => (
              <tr class="click" onClick={() => setOpen(d.id)}>
                <td class="nowrap"><b>{d.id}</b>{d.former_id && <div class="small muted">was {d.former_id}</div>}</td>{!embedded && <td>{simShort(d.sim_id)}</td>}<td class="nowrap small">{dmy(d.raised_at)}</td><td>{d.description}</td><td>{SEV[d.severity]}</td>
                <td><Pill kind={IMPACT[d.impact][0]}>{IMPACT[d.impact][1]}</Pill></td>
                <td>{d.caam_required ? (d.caam_ref ? 'Notified' : <Pill kind="warn">Pending</Pill>) : 'No'}</td>
                <td class="num nowrap">{durText(d.downtime_h)}</td>
                <td><Pill kind={STATUS[d.status][0]}>{STATUS[d.status][1]}</Pill>{d.closed_date && <div class="small muted">{dmy(d.closed_date)}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {embedded && simRow && <Register sim={simRow} regKey={regKey} onIssue={(y) => setReg(y)} onChanged={onChanged} />}
      {raise && <RaiseModal simFixed={simProp} onClose={() => setRaise(false)} onDone={(id) => { changed(); setOpen(id); }} onRegister={() => setRegKey((x) => x + 1)} />}
      {open && <DefectModal id={open} onClose={() => setOpen(null)} onChanged={() => { changed(); setRegKey((x) => x + 1); }} />}
      {reg && simRow && <F08AModal sim={simRow} year={reg} onClose={() => setReg(false)} onDone={() => { setRegKey((x) => x + 1); onChanged?.(); }} />}
    </div>
  );
}

/** One simulator's Master Defect Register (F08A) for a qualification year, with its issued revisions. */
function Register({ sim, regKey, onIssue, onChanged }) {
  const { toast, user } = useApp();
  const [year, setYear] = useState(null);
  const { data, reload } = useData('defect_register', year ? { sim: sim.id, year } : { sim: sim.id }, [regKey]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data && year == null) setYear(data.year); }, [data]);
  if (!data) return null;
  return (
    <>
      <div class="tabhead" style={{ marginTop: 22 }}>
        <div>
          <h3 style={{ margin: 0 }}>Master Defect Register (F08A) · {sim.short || sim.id} · qualification year {data.label}</h3>
          <p class="small muted" style={{ margin: '2px 0 0' }}>One register for this simulator for {dmy(data.from)} to {dmy(data.to)}. FRS updates it each time a defect is raised, changed or closed: the new revision replaces the earlier one, which stays on file. {data.defects.length} defect{data.defects.length === 1 ? '' : 's'} on it · {data.summary.carried} still open.</p>
        </div>
        <div class="row">
          <div class="seg"><button onClick={() => setYear(data.year - 1)} title="Previous qualification year">‹</button><button class="on">{data.label}</button><button onClick={() => setYear(data.year + 1)} title="Next qualification year">›</button></div>
          <button class="btn" disabled={busy} onClick={async () => { setBusy(true); await updateRegisterToast(sim, [data.from], user, toast); setBusy(false); reload(); onChanged?.(); }}>Update F08A now</button>
          <button class="btn primary" onClick={() => onIssue(data.year)}>Issue F08A…</button>
        </div>
      </div>
      <FormRecords key={`f08a-${data.period}-${regKey}`} sim={sim.id} month={data.period} rtype="F08A" yearly onChanged={onChanged} emptyText={`No F08A issued for ${data.label} yet. It is issued automatically with the next defect, or use Update F08A now.`} />
    </>
  );
}
