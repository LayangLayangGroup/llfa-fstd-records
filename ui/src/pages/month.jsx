// F09 Monthly Log Summary tab, and the F08A register generator.
import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call } from '../api.js';
import { genF09, genF08A } from '../forms.js';
import { useApp, useData, Err, Modal, Field, Input, Area, Select, RecStatus, ReasonModal, dmy, rid, monthName, todayIso, airacEffective } from '../ui.jsx';
import { GenerateFooter, getMaster, saveGenerated, sealInfo, attachSigned, openRecord, hasSignedMaster } from '../formsui.jsx';
import { bytesToB64 } from '../api.js';

const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

function LineModal({ sim, month, line, onClose, onDone }) {
  const { user } = useApp();
  const [f, setF] = useState(line || { date: todayIso().slice(0, 7) === month ? todayIso() : `${month}-01`, work: '', done_by: user.short_name, comments: 'Satisfied' });
  const [err, setErr] = useState('');
  return (
    <Modal title={line ? 'Change F09 line' : 'Add F09 line'} sub="Lines are printed on the Monthly Log Summary in date order" onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" onClick={async () => {
        try { await call(line ? 'activity_update' : 'activity_add', { ...f, sim, id: line?.id }); onDone(); onClose(); } catch (e) { setErr(e.message); }
      }}>Save line</button>]}>
      <Err msg={err} />
      <div class="form">
        <Field label="Date"><input class="i" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.currentTarget.value })} /></Field>
        <Field label="Done by"><Input value={f.done_by} onInput={(v) => setF({ ...f, done_by: v })} /></Field>
        <Field label="Work done" full><Input value={f.work} onInput={(v) => setF({ ...f, work: v })} /></Field>
        <Field label="Comments" full><Input value={f.comments} onInput={(v) => setF({ ...f, comments: v })} /></Field>
      </div>
    </Modal>
  );
}

/** "2610, 2611" + "01/10/2026, 29/10/2026" -> [{cycle, effective}]; a missing date is worked out from the cycle. */
function airacList(cycleTxt, effTxt) {
  const ids = String(cycleTxt || '').split(/[^0-9]+/).filter((x) => /^\d{4}$/.test(x));
  const effs = String(effTxt || '').split(/\s*[,;&]\s*|\s+(?:and|\/)\s+/i).map((x) => x.trim()).filter(Boolean);
  if (!ids.length) return effs.length ? [{ cycle: String(cycleTxt || '').trim(), effective: effs.join(', ') }] : [];
  return ids.map((c, i) => ({ cycle: c, effective: effs[i] || airacEffective(c) }));
}

function F09Modal({ ov, onClose, onDone }) {
  const { user, toast } = useApp();
  const sim = ov.sim;
  const openAtEnd = ov.defects.filter((d) => d.status !== 'C' || (d.closed_date || '') > `${ov.month}-31`);
  const auto = openAtEnd.some((d) => d.impact === 'G') ? 'unserviceable' : openAtEnd.some((d) => d.impact === 'L') ? 'limitation' : 'serviceable';
  const caamD = ov.defects.find((d) => d.caam_required && (d.raised_at || '').startsWith(ov.month));
  const [o, setO] = useState({
    service: auto,
    limitations: openAtEnd.filter((d) => d.impact !== 'N').map((d) => `${d.id}: ${d.description}`).join('; '),
    caamRequired: !!caamD, caamRef: caamD?.caam_ref || '', caamDate: caamD?.caam_date || '',
    airac: ov.airac.length ? 'completed' : 'notdue', cycle: ov.airac.map((a) => a.cycle).join(', '), effective: ov.airac.map((a) => dmy(a.effective)).join(', '),
    checkedName: lsGet('frs.checkedName') || user.full_name, ackName: '',
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState('');
  useEffect(() => { call('settings_get').then((s) => setO((x) => ({ ...x, ackName: s.settings.ack_name || '' }))).catch(() => {}); }, []);
  const set = (k) => (v) => setO({ ...o, [k]: v });
  const build = async ({ signed }) => {
    const m = await getMaster('LLFA-SIM-F09', signed);
    setWarn(m.warn);
    lsSet('frs.checkedName', o.checkedName);
    return genF09({
      ...(await sealInfo()), master: m.bytes, signed: m.signed, masterRef: m.docNo, simShort: sim.short, month: ov.month, lines: ov.activities,
      service: o.service, limitations: o.service === 'serviceable' ? '' : o.limitations,
      caam: { required: o.caamRequired, ref: o.caamRef, date: o.caamDate },
      airac: { status: o.airac, cycles: airacList(o.cycle, o.effective) },
      checkedName: o.checkedName, ackName: o.ackName,
    });
  };
  return (
    <Modal wide title={`Monthly Log Summary (F09) - ${monthName(ov.month)}`} sub={`${sim.id} · ${ov.activities.length} line${ov.activities.length === 1 ? '' : 's'} in date order`} onClose={onClose}
      note="Issue on signed form files it as the official record at once."
      footer={<GenerateFooter formRef="LLFA-SIM-F09" onClose={onClose} busy={busy} setBusy={setBusy} setErr={setErr} build={build}
        save={async (bytes, status) => { const id = await saveGenerated({ sim: sim.id, rtype: 'F09', period: ov.month, title: `Monthly Log Summary ${monthName(ov.month)}`, bytes, status }); toast(`F09 ${status === 'signed' ? 'issued' : 'saved'} as ${rid(id)}`); onDone(); }} />}>
      <Err msg={err} />
      {warn && <div class="notebox">{warn}</div>}
      {ov.activities.length > 15 && <div class="notebox">{ov.activities.length} lines: the F09 will run to {Math.ceil(ov.activities.length / 15)} pages.</div>}
      <div class="form3">
        <Field label="Overall monthly PM status" hint={`Suggested from defects open at month end: ${auto}`}>
          <Select value={o.service} onChange={set('service')} options={[['serviceable', 'Device fully serviceable'], ['limitation', 'Serviceable with limitation'], ['unserviceable', 'Device unserviceable']]} />
        </Field>
        <Field label="CAAM notification required?">
          <Select value={o.caamRequired ? 'y' : 'n'} onChange={(v) => setO({ ...o, caamRequired: v === 'y' })} options={[['n', 'No'], ['y', 'Yes']]} />
        </Field>
        <Field label="AIRAC cycle update">
          <Select value={o.airac} onChange={set('airac')} options={[['completed', 'Completed'], ['notdue', 'Not due this visit'], ['deferred', 'Deferred (reason in Defect Log)']]} />
        </Field>
        {o.service !== 'serviceable' && <Field label="Limitations / restrictions in effect" full><Area value={o.limitations} onInput={set('limitations')} rows={2} /></Field>}
        {o.caamRequired && <><Field label="Notification ref."><Input value={o.caamRef} onInput={set('caamRef')} /></Field><Field label="Date notified"><input class="i" type="date" value={o.caamDate} onChange={(e) => set('caamDate')(e.currentTarget.value)} /></Field><span /></>}
        {o.airac === 'completed' && <><Field label="New AIRAC cycle no." hint={(ov.airac_cycles || []).length > 1 ? `Two cycles this month: ${ov.airac_cycles.map((c) => c.cycle).join(' and ')}. Enter both, e.g. ${ov.airac_cycles.map((c) => c.cycle).join(', ')}` : 'e.g. 2612. For two cycles: 2610, 2611'}><Input value={o.cycle} onInput={(v) => setO({ ...o, cycle: v, effective: airacList(v, '').map((x) => dmy(x.effective)).join(', ') })} /></Field><Field label="Effective" hint="Filled from the cycle; change it if needed"><Input value={o.effective} onInput={set('effective')} /></Field><span /></>}
        <Field label="Checked by (blank form only)"><Input value={o.checkedName} onInput={set('checkedName')} /></Field>
        <Field label="Acknowledged by (blank form only)"><Input value={o.ackName} onInput={set('ackName')} /></Field>
      </div>
    </Modal>
  );
}

/** Builds the F08A for one simulator and qualification year from register data. */
async function buildF08A(sim, data, signed, names) {
  const m = await getMaster('LLFA-SIM-F08A', signed);
  return {
    warn: m.warn,
    bytes: await genF08A({
      ...(await sealInfo()), master: m.bytes, signed: m.signed, masterRef: m.docNo,
      periodLabel: `QY ${data.label}`,
      periodNote: `${sim.id} · qualification year ${data.label} (${dmy(data.from)} to ${dmy(data.to)}) · status as at ${dmy(data.as_at)}${data.summary.carried_in ? ` · ${data.summary.carried_in} defect${data.summary.carried_in > 1 ? 's' : ''} carried in from the previous year` : ''}`,
      defects: data.defects, summary: data.summary, compiledName: names.compiled, reviewedName: names.reviewed,
    }),
  };
}

const regTitle = (data) => `Master Defect Register ${data.label} (${dmy(data.from)} to ${dmy(data.to)})`;

/**
 * Brings the simulator's Master Defect Register up to date after a defect is raised or changed:
 * the register of the year the defect was raised in, and this year's register too when the defect
 * is carried into it. Uses the approved signed form when there is one (official at once), otherwise
 * the blank form for wet signature. Each new revision supersedes the earlier one for that year.
 */
export async function updateRegister(sim, dates, user) {
  const regs = [];
  for (const date of [...new Set(dates.filter(Boolean).map((d) => d.slice(0, 10)))]) {
    const data = await call('defect_register', { sim: sim.id, date });
    if (!regs.some((r) => r.period === data.period) && (data.defects.length || regs.length === 0)) regs.push(data);
  }
  let reviewed = '';
  try { reviewed = (await call('settings_get')).settings.ack_name || ''; } catch {}
  const names = { compiled: lsGet('frs.checkedName') || user?.full_name || '', reviewed };
  const signed = await hasSignedMaster('LLFA-SIM-F08A');
  const out = [];
  for (const data of regs) {
    const { bytes } = await buildF08A(sim, data, signed, names);
    const r = await call('record_save_generated', { sim: sim.id, rtype: 'F08A', period: data.period, title: regTitle(data), status: signed ? 'signed' : 'draft', b64: bytesToB64(bytes) });
    out.push({ id: r.record_id, label: data.label, signed });
  }
  return out;
}

/** Runs updateRegister and reports the result in one toast. Never blocks the defect itself. */
export async function updateRegisterToast(sim, dates, user, toast) {
  try {
    const out = await updateRegister(sim, dates, user);
    if (out.length) toast(`Master Defect Register ${out.map((o) => `${o.label} (${rid(o.id)})`).join(', ')} updated${out[0].signed ? '' : ' - print, sign and attach the scan'}`);
  } catch (e) {
    toast(`The defect is saved, but the Master Defect Register was not updated: ${e.message}. Use Update F08A now on the Defects tab.`);
  }
}

export function F08AModal({ sim, year, onClose, onDone }) {
  const { user, toast } = useApp();
  const { data } = useData('defect_register', { sim: sim.id, year });
  const [names, setNames] = useState({ compiled: lsGet('frs.checkedName') || user.full_name, reviewed: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState('');
  useEffect(() => { call('settings_get').then((s) => setNames((x) => ({ ...x, reviewed: s.settings.ack_name || '' }))).catch(() => {}); }, []);
  return (
    <Modal wide title={`Master Defect Register (F08A) - ${sim.short || sim.id} ${data ? data.label : ''}`} sub={data ? `${sim.id} · qualification year ${dmy(data.from)} to ${dmy(data.to)} · status as at ${dmy(data.as_at)}` : sim.id} onClose={onClose}
      note="This issues a new revision of the year's register. The earlier revision is kept on file as superseded."
      footer={data && <GenerateFooter formRef="LLFA-SIM-F08A" onClose={onClose} busy={busy} setBusy={setBusy} setErr={setErr}
        build={async ({ signed }) => { const b = await buildF08A(sim, data, signed, names); setWarn(b.warn); return b.bytes; }}
        save={async (bytes, status) => { const id = await saveGenerated({ sim: sim.id, rtype: 'F08A', period: data.period, title: regTitle(data), bytes, status }); toast(`F08A ${data.label} ${status === 'signed' ? 'issued' : 'saved'} as ${rid(id)}`); onDone(); }} />}>
      <Err msg={err} />
      {warn && <div class="notebox">{warn}</div>}
      {data && (
        <>
          <p>{data.defects.length ? `${data.defects.length} defect${data.defects.length > 1 ? 's' : ''} on the register` : 'No defects raised this qualification year yet.'} · opened {data.summary.opened} · closed {data.summary.closed} · still open {data.summary.carried}{data.summary.carried_in ? ` · carried in ${data.summary.carried_in}` : ''}</p>
          {data.defects.length > 10 && <div class="notebox">{data.defects.length} defects: the F08A will run to {Math.ceil(data.defects.length / 10)} pages.</div>}
          <div class="form">
            <Field label="Compiled by (blank form only)"><Input value={names.compiled} onInput={(v) => setNames({ ...names, compiled: v })} /></Field>
            <Field label="Reviewed by (blank form only)"><Input value={names.reviewed} onInput={(v) => setNames({ ...names, reviewed: v })} /></Field>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Generated forms of one type for a month, with "attach signed copy" for blank-form drafts. */
export function FormRecords({ sim, month, rtype, onChanged, emptyText, yearly }) {
  const { toast } = useApp();
  const { data, reload } = useData('records_list', yearly ? { sim, period: month, rtype, yearly: '1' } : { sim, period: month, rtype });
  const rows = (data || []).filter((r) => r.status !== 'superseded');
  return (
    <div class="tablewrap"><table class="log"><thead><tr><th>Record</th><th>Title</th><th>Filed</th><th>Status</th><th /></tr></thead><tbody>
      {rows.length === 0 && <tr><td colSpan={5} class="empty">{emptyText || `Not issued for ${monthName(month)} yet.`}</td></tr>}
      {rows.map((r) => (
        <tr>
          <td><button class="btn ghost sm" onClick={() => openRecord(r.id, toast)}>{rid(r.id)}</button></td><td>{r.title}</td><td class="small nowrap">{dmy(r.activity_date)} · {r.created_by}</td><td><RecStatus r={r} /></td>
          <td class="right">{r.kind === 'generated' && ['draft', 'e_signed'].includes(r.status) && !r.signed_copy && <button class="btn sm primary" onClick={() => attachSigned(r, toast, () => { reload(); onChanged?.(); })}>Attach signed scan</button>}</td>
        </tr>
      ))}
    </tbody></table></div>
  );
}

export function F09Tab({ sim, month, onChanged }) {
  const { data: ov, error, reload } = useData('month_overview', { sim, month });
  const [modal, setModal] = useState(null);
  const close = () => setModal(null);
  const done = () => { reload(); onChanged?.(); };
  return (
    <div>
      <Err msg={error} />
      <div class="tabhead">
        <div><h2 style={{ margin: 0 }}>Monthly log summary (F09) · {monthName(month)}</h2><p class="small muted" style={{ margin: '2px 0 0' }}>Lines come from the checks you tick, AIRAC, QTG and closed defects. Add or correct lines, then issue the F09.</p></div>
        <div class="row"><button class="btn" onClick={() => setModal({ k: 'line' })}>Add line</button><button class="btn primary" disabled={!ov} onClick={() => setModal({ k: 'f09' })}>Generate F09</button></div>
      </div>
      {ov && (
        <div class="tablewrap">
          <table class="log">
            <thead><tr><th style={{ width: 40 }}>No</th><th>Date</th><th>Work done</th><th>Done by</th><th>Comments</th><th>Record</th><th /></tr></thead>
            <tbody>
              {ov.activities.length === 0 && <tr><td colSpan={7} class="empty">No work recorded for {monthName(month)} yet.</td></tr>}
              {ov.activities.map((a, i) => (
                <tr>
                  <td class="muted">{i + 1}</td><td class="nowrap">{dmy(a.date)}</td><td>{a.work}</td><td>{a.done_by}</td><td>{a.comments}</td>
                  <td class="small">{a.record_id ? rid(a.record_id) : ''}</td>
                  <td class="right nowrap"><button class="btn ghost sm" onClick={() => setModal({ k: 'line', line: a })}>Change</button><button class="btn ghost sm" onClick={() => setModal({ k: 'rm', line: a })}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3>F09 issued for {monthName(month)}</h3>
      <FormRecords key={`${month}-${modal ? 1 : 0}`} sim={sim} month={month} rtype="F09" onChanged={done} />
      {modal?.k === 'line' && <LineModal sim={sim} month={month} line={modal.line} onClose={close} onDone={done} />}
      {modal?.k === 'f09' && ov && <F09Modal ov={ov} onClose={close} onDone={done} />}
      {modal?.k === 'rm' && <ReasonModal title="Remove F09 line" sub={`${dmy(modal.line.date)} · ${modal.line.work}`} action="Remove line" danger onClose={close} onSubmit={async (r) => { await call('activity_void', { id: modal.line.id, reason: r }); done(); }} />}
    </div>
  );
}

export default F09Tab;
