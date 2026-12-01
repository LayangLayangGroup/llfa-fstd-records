import { h } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { call } from '../api.js';
import { genF09, genF08A } from '../forms.js';
import { useApp, useData, Err, Modal, Field, Input, Area, Select, SimSwitch, MonthStepper, TaskStatus, RecStatus, ReasonModal, Pill, dmy, rid, monthName, todayIso } from '../ui.jsx';
import { FileRecordModal, GenerateFooter, getMaster, saveGenerated, sealInfo, attachSigned, openRecord } from '../formsui.jsx';
import { AiracModal } from './airac.jsx';

const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

function LineModal({ sim, month, line, onClose, onDone }) {
  const { user } = useApp();
  const [f, setF] = useState(line || { date: todayIso().slice(0, 7) === month ? todayIso() : `${month}-01`, work: '', done_by: user.short_name, comments: 'Satisfied' });
  const [err, setErr] = useState('');
  return (
    <Modal title={line ? 'Change F09 line' : 'Add F09 line'} sub="Lines are printed on the Monthly Log Summary in date order" onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" onClick={async () => {
        try {
          await call(line ? 'activity_update' : 'activity_add', { ...f, sim, id: line?.id });
          onDone();
          onClose();
        } catch (e) { setErr(e.message); }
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

function F09Modal({ ov, onClose, onDone }) {
  const { user, state, toast } = useApp();
  const sim = ov.sim;
  const openAtEnd = ov.defects.filter((d) => d.status !== 'C' || (d.closed_date || '') > `${ov.month}-31`);
  const auto = openAtEnd.some((d) => d.impact === 'G') ? 'unserviceable' : openAtEnd.some((d) => d.impact === 'L') ? 'limitation' : 'serviceable';
  const caamD = ov.defects.find((d) => d.caam_required && (d.raised_at || '').startsWith(ov.month));
  const air = ov.airac[ov.airac.length - 1];
  const [o, setO] = useState({
    service: auto,
    limitations: openAtEnd.filter((d) => d.impact !== 'N').map((d) => `${d.id}: ${d.description}`).join('; '),
    caamRequired: !!caamD, caamRef: caamD?.caam_ref || '', caamDate: caamD?.caam_date || '',
    airac: air ? 'completed' : 'notdue', cycle: ov.airac.map((a) => a.cycle).join(' / '), effective: ov.airac.map((a) => dmy(a.effective)).join(' / '),
    checkedName: lsGet('frs.checkedName') || user.full_name, ackName: '',
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState('');
  useEffect(() => { call('settings_get').then((s) => setO((x) => ({ ...x, ackName: s.settings.ack_name || '' }))).catch(() => {}); }, []);
  const set = (k) => (v) => setO({ ...o, [k]: v });
  const build = async (esign) => {
    const m = await getMaster('LLFA-SIM-F09');
    setWarn(m.warn);
    lsSet('frs.checkedName', o.checkedName);
    return genF09({
      ...(await sealInfo()), master: m.bytes, simShort: sim.short, month: ov.month, lines: ov.activities,
      service: o.service, limitations: o.service === 'serviceable' ? '' : o.limitations,
      caam: { required: o.caamRequired, ref: o.caamRef, date: o.caamDate },
      airac: { status: o.airac, cycle: o.cycle, effective: o.airac === 'completed' && ov.airac.length === 1 ? ov.airac[0].effective : '' },
      checkedName: o.checkedName, ackName: o.ackName, esign: esign && { ...esign, role: 'checked by' },
    });
  };
  return (
    <Modal wide title={`Monthly Log Summary (F09) - ${monthName(ov.month)}`} sub={`${sim.id} · ${ov.activities.length} line${ov.activities.length === 1 ? '' : 's'} in date order`} onClose={onClose}
      note="After signing, print it, get the CFI's signature, scan it and attach the signed copy."
      footer={<GenerateFooter onClose={onClose} busy={busy} setBusy={setBusy} setErr={setErr} purpose={`F09 ${sim.id} ${ov.month}`} build={build}
        save={async (bytes, status) => { const id = await saveGenerated({ sim: sim.id, rtype: 'F09', period: ov.month, title: `Monthly Log Summary ${monthName(ov.month)}`, bytes, status }); toast(`F09 saved as ${rid(id)}`); onDone(); }} />}>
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
        {o.airac === 'completed' && <><Field label="New AIRAC cycle no."><Input value={o.cycle} onInput={set('cycle')} /></Field><Field label="Effective"><Input value={o.effective} onInput={set('effective')} /></Field><span /></>}
        <Field label="Checked by (name)"><Input value={o.checkedName} onInput={set('checkedName')} /></Field>
        <Field label="Acknowledged by (name)" hint="CFSI / CFI / Head of Training"><Input value={o.ackName} onInput={set('ackName')} /></Field>
      </div>
    </Modal>
  );
}

function F08AModal({ sim, month, onClose, onDone }) {
  const { user, toast } = useApp();
  const { data } = useData('defect_register', { sim: sim.id, month });
  const [names, setNames] = useState({ compiled: lsGet('frs.checkedName') || user.full_name, reviewed: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { call('settings_get').then((s) => setNames((x) => ({ ...x, reviewed: s.settings.ack_name || '' }))).catch(() => {}); }, []);
  return (
    <Modal wide title={`Master Defect Register (F08A) - ${monthName(month)}`} sub={`${sim.id} · defects open during the month, or raised or closed in it`} onClose={onClose}
      footer={data && <GenerateFooter onClose={onClose} busy={busy} setBusy={setBusy} setErr={setErr} purpose={`F08A ${sim.id} ${month}`}
        build={async (esign) => genF08A({ ...(await sealInfo()), master: (await getMaster('LLFA-SIM-F08A')).bytes, month, defects: data.defects, summary: data.summary, compiledName: names.compiled, reviewedName: names.reviewed, esign: esign && { ...esign, role: 'compiled by' } })}
        save={async (bytes, status) => { const id = await saveGenerated({ sim: sim.id, rtype: 'F08A', period: month, title: `Master Defect Register ${monthName(month)}`, bytes, status }); toast(`F08A saved as ${rid(id)}`); onDone(); }} />}>
      <Err msg={err} />
      {data && (
        <>
          <p>{data.defects.length ? `${data.defects.length} defect${data.defects.length > 1 ? 's' : ''} on the register` : 'No defects this month - the register will show the period with zero counts.'} · opened {data.summary.opened} · closed {data.summary.closed} · carried forward {data.summary.carried}</p>
          <div class="form">
            <Field label="Compiled by (Simulator Operation Manager)"><Input value={names.compiled} onInput={(v) => setNames({ ...names, compiled: v })} /></Field>
            <Field label="Reviewed by (CFSI / CFI / HoT)"><Input value={names.reviewed} onInput={(v) => setNames({ ...names, reviewed: v })} /></Field>
          </div>
        </>
      )}
    </Modal>
  );
}

export default function Month({ params }) {
  const { sims, sim, setSim, toast, nav, today } = useApp();
  const [month, setMonth] = useState(params.month || today.slice(0, 7));
  const { data: ov, error, reload } = useData('month_overview', { sim, month }, []);
  const [modal, setModal] = useState(null);
  const close = () => setModal(null);
  const done = () => reload();
  const simRow = sims.find((s) => s.id === sim);
  const act = (t) => {
    if (t.rtype === 'QTG') return nav('qtg', { task: t.id });
    if (t.rtype === 'F07' || t.rtype === 'FLOG') return nav('reliability', { month });
    if (t.rtype === 'F09') return setModal({ k: 'f09' });
    if (t.rtype === 'F08A') return setModal({ k: 'f08a' });
    if (t.rtype === 'AIRAC') return setModal({ k: 'airac', task: t });
    setModal({ k: 'file', task: t });
  };
  return (
    <div class="page">
      <div class="head">
        <div>
          <h1>Monthly records</h1>
          <p>Checklist, F09 lines and forms for one simulator and month. Closing an item needs the signed record.</p>
        </div>
        <div class="tools">
          <SimSwitch sims={sims} value={sim} onChange={setSim} />
          <MonthStepper value={month} onChange={setMonth} />
        </div>
      </div>
      <Err msg={error} />
      {ov && (
        <>
          <h2>Checklist <span class="sub">{ov.tasks.filter((t) => t.status !== 'open').length} of {ov.tasks.length} closed</span>
            <span class="grow" />
            <button class="btn sm" onClick={() => setModal({ k: 'file' })}>File other record</button>
          </h2>
          <div class="tablewrap">
            <table class="log">
              <thead><tr><th>Item</th><th>Form</th><th>Window</th><th>Due</th><th>Status</th><th>Record</th><th /></tr></thead>
              <tbody>
                {ov.tasks.length === 0 && <tr><td colSpan={7} class="empty">No checklist for this month (before the programme start in Settings).</td></tr>}
                {ov.tasks.map((t) => (
                  <tr>
                    <td>{t.title}</td>
                    <td class="small muted nowrap">{t.form_ref}</td>
                    <td class="small nowrap">{dmy(t.window_start)}</td>
                    <td class="small nowrap">{dmy(t.due_date)}</td>
                    <td><TaskStatus t={t} today={today} />{t.status === 'na' && <div class="small muted">{t.na_reason}</div>}</td>
                    <td class="small">{t.record_id ? <button class="btn ghost sm" onClick={() => openRecord(t.record_id, toast)}>{rid(t.record_id)}</button> : ''}</td>
                    <td class="right nowrap">
                      {t.status === 'open' && <button class="btn sm primary" onClick={() => act(t)}>{t.rtype === 'F09' || t.rtype === 'F08A' ? 'Generate' : t.rtype === 'F07' ? 'Open F07' : t.rtype === 'QTG' ? 'File QTG run' : t.rtype === 'AIRAC' ? 'Record update' : 'File record'}</button>}{' '}
                      {t.status === 'open' && <button class="btn sm" onClick={() => setModal({ k: 'na', task: t })}>N/A</button>}
                      {t.status !== 'open' && <button class="btn ghost sm" onClick={() => setModal({ k: 'reopen', task: t })}>Reopen</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2>Monthly Log Summary lines (F09) <span class="sub">{ov.activities.length} line{ov.activities.length === 1 ? '' : 's'}</span>
            <span class="grow" />
            <button class="btn sm" onClick={() => setModal({ k: 'line' })}>Add line</button>
            <button class="btn sm primary" onClick={() => setModal({ k: 'f09' })}>Generate F09</button>
          </h2>
          <div class="tablewrap">
            <table class="log">
              <thead><tr><th style={{ width: 40 }}>No</th><th>Date</th><th>Work done</th><th>Done by</th><th>Comments</th><th>Record</th><th /></tr></thead>
              <tbody>
                {ov.activities.length === 0 && <tr><td colSpan={7} class="empty">No work recorded yet. Lines are added when you file a check, or add one by hand.</td></tr>}
                {ov.activities.map((a, i) => (
                  <tr>
                    <td class="muted">{i + 1}</td><td class="nowrap">{dmy(a.date)}</td><td>{a.work}</td><td>{a.done_by}</td><td>{a.comments}</td>
                    <td class="small">{a.record_id ? <button class="btn ghost sm" onClick={() => openRecord(a.record_id, toast)}>{rid(a.record_id)}</button> : ''}</td>
                    <td class="right nowrap"><button class="btn ghost sm" onClick={() => setModal({ k: 'line', line: a })}>Change</button><button class="btn ghost sm" onClick={() => setModal({ k: 'rmline', line: a })}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2>Forms for {monthName(month)}
            <span class="grow" />
            <button class="btn sm" onClick={() => setModal({ k: 'f08a' })}>Generate F08A register</button>
            <button class="btn sm" onClick={() => nav('reliability', { month })}>F07 reliability</button>
          </h2>
          <div class="tablewrap">
            <table class="log">
              <thead><tr><th>Record</th><th>Form</th><th>Title</th><th>Filed</th><th>Status</th><th /></tr></thead>
              <tbody>
                {ov.records.filter((r) => r.kind === 'generated' || r.signed_of).length === 0 && <tr><td colSpan={6} class="empty">No F07, F08A or F09 generated for this month yet.</td></tr>}
                {ov.records.filter((r) => (r.kind === 'generated' && r.status !== 'superseded') || r.signed_of).map((r) => (
                  <tr>
                    <td class="nowrap"><button class="btn ghost sm" onClick={() => openRecord(r.id, toast)}>{rid(r.id)}</button></td>
                    <td class="small">{r.form_ref}</td><td>{r.title}</td><td class="small nowrap">{dmy(r.activity_date)} · {r.created_by}</td>
                    <td><RecStatus r={r} /></td>
                    <td class="right">{r.kind === 'generated' && !r.signed_copy && <button class="btn sm primary" onClick={() => attachSigned(r, toast, reload)}>Attach signed copy</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2>All records filed for {monthName(month)} <span class="sub">{ov.records.length}</span></h2>
          <div class="tablewrap">
            <table class="log">
              <thead><tr><th>Record</th><th>Date</th><th>Form</th><th>Title</th><th>Status</th></tr></thead>
              <tbody>
                {ov.records.length === 0 && <tr><td colSpan={5} class="empty">Nothing filed for this month yet.</td></tr>}
                {ov.records.map((r) => (
                  <tr class="click" onClick={() => openRecord(r.id, toast)}>
                    <td class="nowrap">{rid(r.id)}</td><td class="nowrap small">{dmy(r.activity_date)}</td><td class="small">{r.form_ref || r.rtype}</td><td>{r.title}</td><td><RecStatus r={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {modal?.k === 'file' && <FileRecordModal sim={sim} task={modal.task} onClose={close} onDone={done} />}
      {modal?.k === 'airac' && <AiracModal sim={sim} task={modal.task} onClose={close} onDone={done} />}
      {modal?.k === 'line' && <LineModal sim={sim} month={month} line={modal.line} onClose={close} onDone={done} />}
      {modal?.k === 'f09' && ov && <F09Modal ov={ov} onClose={close} onDone={done} />}
      {modal?.k === 'f08a' && simRow && <F08AModal sim={simRow} month={month} onClose={close} onDone={done} />}
      {modal?.k === 'na' && <ReasonModal title={`Mark "${modal.task.title}" not applicable`} sub="Use only when the item genuinely did not apply this month (for example no safety briefing was held)." action="Mark N/A" onClose={close} onSubmit={async (r) => { await call('task_na', { id: modal.task.id, reason: r }); done(); }} />}
      {modal?.k === 'reopen' && <ReasonModal title={`Reopen "${modal.task.title}"`} sub="The record stays on file; the item goes back to open." action="Reopen" onClose={close} onSubmit={async (r) => { await call('task_reopen', { id: modal.task.id, reason: r }); done(); }} />}
      {modal?.k === 'rmline' && <ReasonModal title="Remove F09 line" sub={`${dmy(modal.line.date)} · ${modal.line.work}`} action="Remove line" danger onClose={close} onSubmit={async (r) => { await call('activity_void', { id: modal.line.id, reason: r }); done(); }} />}
    </div>
  );
}
