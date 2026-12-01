import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import * as pdfjs from 'pdfjs-dist/build/pdf.js';
import { call, pick, b64ToBytes } from '../api.js';
import { parseFlightLogger, composeRemarks, hmToHours, hoursToHm } from '../flightlogger.js';
import { genF07, reliabilityFigures } from '../forms.js';
import { useApp, useData, Err, Modal, Field, Input, Area, SimSwitch, MonthStepper, RecStatus, Pill, dmy, rid, monthName, baseName } from '../ui.jsx';
import { GenerateFooter, getMaster, saveGenerated, sealInfo, attachSigned, openRecord } from '../formsui.jsx';

pdfjs.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';

const parseHours = (s) => {
  const t = String(s ?? '').trim();
  if (!t) return 0;
  const hm = hmToHours(t);
  if (hm != null) return hm;
  const n = Number(t.replace(',', '.'));
  if (!isFinite(n)) throw new Error(`"${t}" is not a number of hours (use 20:00 or 20.0)`);
  return n;
};
const pctTxt = (v) => (v == null ? '-' : `${v.toFixed(Math.abs(v - Math.round(v)) < 0.05 ? 0 : 1)}%`);

export default function Reliability({ params }) {
  const { sims, sim, setSim, toast, user, today } = useApp();
  const [month, setMonth] = useState(params.month || today.slice(0, 7));
  const { data, reload, error } = useData('reliability_get', { sim, month });
  const hist = useData('reliability_history', { sim });
  const [f, setF] = useState(null);
  const [fl, setFl] = useState(null);
  const [err, setErr] = useState('');
  const [gen, setGen] = useState(false);
  const [busy, setBusy] = useState(false);
  const forms = useData('records_list', { sim, period: month, rtype: 'F07' });
  const simRow = sims.find((s) => s.id === sim);
  useEffect(() => {
    if (!data) return;
    const s = data.saved;
    setFl(null);
    setF(s ? { scheduled: hoursToHm(s.scheduled_h), actual: hoursToHm(s.actual_h), downtime: hoursToHm(s.downtime_h), maint: hoursToHm(s.maint_h), sessions: String(s.sessions ?? 0), lost: String(s.sessions_lost ?? 0), remarks: s.remarks || '', source_record: s.source_record, sessions_list: s.sessions_json ? JSON.parse(s.sessions_json) : null }
      : { scheduled: '', actual: '', downtime: hoursToHm(data.defect_downtime_h || 0), maint: '0:00', sessions: '', lost: '0', remarks: '', source_record: null, sessions_list: null });
  }, [data]);
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const nums = () => ({ scheduled_h: parseHours(f.scheduled), actual_h: parseHours(f.actual), downtime_h: parseHours(f.downtime), maint_h: parseHours(f.maint), sessions: Number(f.sessions || 0), sessions_lost: Number(f.lost || 0) });
  let figs = null;
  try { figs = f && reliabilityFigures(nums()); } catch {}

  const importFL = async () => {
    setErr('');
    const p = await pick({ title: 'FlightLogger aircraft report (PDF)', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (!p) return;
    const path = Array.isArray(p) ? p[0] : p;
    try {
      const file = await call('file_b64', { path });
      const r = await parseFlightLogger(pdfjs, b64ToBytes(file.b64));
      if (r.from && r.from.slice(0, 7) !== month) r.warnings.push(`This report is for ${r.from} to ${r.to}, not ${monthName(month)}.`);
      if (r.aircraft && simRow?.flight_logger_name && r.aircraft.replace(/\s/g, '') !== simRow.flight_logger_name.replace(/\s/g, '')) r.warnings.push(`The report is for ${r.aircraft}; ${sim} is "${simRow.flight_logger_name}" in FlightLogger.`);
      setFl({ ...r, path, name: file.name });
    } catch (e) { setErr(`Could not read the report: ${e.message}`); }
  };
  const useFL = async () => {
    try {
      const cands = await call('task_candidates', { sim, rtype: 'FLOG', date: fl.to || `${month}-28` });
      const t = cands.find((c) => c.period_key === month);
      const date = fl.to && fl.to <= today ? fl.to : today;
      const r = await call('record_import', { sim, rtype: 'FLOG', path: fl.path, date, period: month, title: `Flight Logger report ${monthName(month)}`, task_ids: t ? [t.id] : [] });
      const remarks = composeRemarks({ simId: sim, monthName: monthName(month).replace(/^(\w{3})\w*/, '$1'), sessions: fl.sessions, defects: data.defects, qtg: data.qtg, reportName: baseName(fl.name).replace(/\.pdf$/i, '') });
      setF({ ...f, scheduled: hoursToHm(fl.totalHours), actual: hoursToHm(fl.totalHours), sessions: String(fl.sessions.length), remarks, source_record: r.record_ids[0], sessions_list: fl.sessions });
      toast(`Flight Logger report filed as ${rid(r.record_ids[0])}. Check scheduled hours if any planned session did not fly.`);
      setFl(null);
    } catch (e) { setErr(e.message); }
  };
  const save = async () => {
    setErr('');
    try {
      await call('reliability_save', { sim, month, ...nums(), remarks: f.remarks, source_record: f.source_record, sessions_list: f.sessions_list });
      toast(`Reliability figures saved for ${monthName(month)}`);
      reload();
      hist.reload();
      return true;
    } catch (e) { setErr(e.message); return false; }
  };
  return (
    <div class="page">
      <div class="head">
        <div><h1>Utilisation and reliability (F07)</h1><p>Hours and sessions from the FlightLogger report, downtime from closed defects. Technical availability is the headline figure.</p></div>
        <div class="tools"><SimSwitch sims={sims} value={sim} onChange={setSim} /><MonthStepper value={month} onChange={setMonth} /></div>
      </div>
      <Err msg={error || err} />
      {f && data && (
        <>
          <div class="sheet pad">
            <div class="row"><h3 style={{ margin: 0 }} class="grow">FlightLogger report</h3><button class="btn" onClick={importFL}>Read report PDF…</button></div>
            {data.flight_logger.length > 0 && !fl && <p class="small muted">Filed: {data.flight_logger.map((r) => <button class="btn ghost sm" onClick={() => openRecord(r.id, toast)}>{rid(r.id)} {r.orig_name}</button>)}</p>}
            {!fl && data.flight_logger.length === 0 && <p class="small muted">Export the aircraft report for {simRow?.flight_logger_name || 'this simulator'} for {monthName(month)} from FlightLogger, then read it here.</p>}
            {fl && (
              <div>
                {fl.warnings.map((w) => <div class="notebox" style={{ margin: '8px 0' }}>{w}</div>)}
                <p class="small">{fl.aircraft} · {dmy(fl.from)} to {dmy(fl.to)} · {fl.sessions.length} sessions · {hoursToHm(fl.totalHours)} hr{fl.reportTotal ? ` (report total ${fl.reportTotal})` : ''}</p>
                <div class="tablewrap" style={{ maxHeight: 260 }}><table class="log"><thead><tr><th>Date</th><th>Type</th><th>Block</th><th>Instructor</th><th>Student</th><th>Flight ID</th></tr></thead><tbody>
                  {fl.sessions.map((s) => <tr><td class="nowrap">{dmy(s.date)}</td><td>{s.type}</td><td class="num">{s.block}</td><td>{s.instructor.name} <span class="muted small">{s.instructor.code}</span></td><td>{s.student.name} <span class="muted small">{s.student.code}</span></td><td class="mono">{s.flight_id}</td></tr>)}
                </tbody></table></div>
                <div class="row" style={{ marginTop: 10 }}><button class="btn primary" onClick={useFL}>File report and use these figures</button><button class="btn" onClick={() => setFl(null)}>Cancel</button></div>
              </div>
            )}
          </div>

          <h2>Monthly hours and sessions</h2>
          <div class="sheet pad">
            <div class="form3">
              <Field label="Scheduled / planned training hours" hint="h:mm"><Input value={f.scheduled} onInput={set('scheduled')} /></Field>
              <Field label="Actual training hours delivered"><Input value={f.actual} onInput={set('actual')} /></Field>
              <Field label="Downtime hours (unscheduled, technical)" hint={`From defects this month: ${hoursToHm(data.defect_downtime_h)}`}><Input value={f.downtime} onInput={set('downtime')} /></Field>
              <Field label="Maintenance hours (scheduled PM / QTG)"><Input value={f.maint} onInput={set('maint')} /></Field>
              <Field label="Total scheduled sessions this month"><input class="i" type="number" min="0" value={f.sessions} onInput={(e) => set('sessions')(e.currentTarget.value)} /></Field>
              <Field label="Sessions cancelled / delayed due to technical defect"><input class="i" type="number" min="0" value={f.lost} onInput={(e) => set('lost')(e.currentTarget.value)} /></Field>
            </div>
            {figs && (
              <div class="figs" style={{ marginTop: 16 }}>
                <div class="fig"><b>{pctTxt(figs.ta)}</b><span>Technical availability (headline)</span></div>
                <div class="fig"><b>{pctTxt(figs.dispatch)}</b><span>Session dispatch reliability</span></div>
                <div class="fig"><b>{pctTxt(figs.util)}</b><span>Utilisation rate</span></div>
                <div class="fig"><b>{pctTxt(figs.burden)}</b><span>Maintenance burden</span></div>
              </div>
            )}
            <div style={{ height: 14 }} />
            <Field label="Remarks / notes" full hint="Reasons for downtime, significant maintenance, sessions lost, QTG results this month">
              <Area value={f.remarks} onInput={set('remarks')} rows={4} />
            </Field>
            <div class="row" style={{ marginTop: 12 }}>
              <button class="btn" onClick={() => setF({ ...f, remarks: composeRemarks({ simId: sim, monthName: monthName(month).replace(/^(\w{3})\w*/, '$1'), sessions: f.sessions_list || [], defects: data.defects, qtg: data.qtg, reportName: data.flight_logger[0]?.orig_name?.replace(/\.pdf$/i, '') }) })}>Write remarks from the data</button>
              <span class="grow" />
              <button class="btn" onClick={save}>Save figures</button>
              <button class="btn primary" onClick={async () => { if (await save()) setGen(true); }}>Save and generate F07</button>
            </div>
          </div>

          <h2>F07 forms for {monthName(month)}</h2>
          <div class="tablewrap"><table class="log"><thead><tr><th>Record</th><th>Title</th><th>Filed</th><th>Status</th><th /></tr></thead><tbody>
            {(forms.data || []).filter((r) => r.status !== 'superseded').length === 0 && <tr><td colSpan={5} class="empty">No F07 for this month yet.</td></tr>}
            {(forms.data || []).filter((r) => r.status !== 'superseded').map((r) => <tr><td><button class="btn ghost sm" onClick={() => openRecord(r.id, toast)}>{rid(r.id)}</button></td><td>{r.title}</td><td class="small">{dmy(r.activity_date)} · {r.created_by}</td><td><RecStatus r={r} /></td><td class="right">{r.kind === 'generated' && !r.signed_copy && <button class="btn sm primary" onClick={() => attachSigned(r, toast, forms.reload)}>Attach signed copy</button>}</td></tr>)}
          </tbody></table></div>

          <h2>Last months</h2>
          <div class="tablewrap"><table class="log"><thead><tr><th>Month</th><th>Scheduled</th><th>Actual</th><th>Downtime</th><th>Sessions</th><th>Lost</th><th>Tech. availability</th></tr></thead><tbody>
            {(hist.data || []).map((r) => { const g = reliabilityFigures(r); return <tr class="click" onClick={() => setMonth(r.month)}><td>{monthName(r.month)}</td><td class="num">{hoursToHm(r.scheduled_h)}</td><td class="num">{hoursToHm(r.actual_h)}</td><td class="num">{hoursToHm(r.downtime_h)}</td><td class="num">{r.sessions}</td><td class="num">{r.sessions_lost}</td><td><Pill kind={g.ta == null ? 'off' : g.ta >= 95 ? 'go' : g.ta >= 85 ? 'caution' : 'warn'}>{pctTxt(g.ta)}</Pill></td></tr>; })}
            {hist.data?.length === 0 && <tr><td colSpan={7} class="empty">No months saved yet.</td></tr>}
          </tbody></table></div>
        </>
      )}
      {gen && f && (
        <Modal title={`Generate F07 - ${monthName(month)}`} sub={sim} onClose={() => setGen(false)} note="Print, get the CFI's acknowledgement, scan and attach the signed copy."
          footer={<GenerateFooter onClose={() => setGen(false)} busy={busy} setBusy={setBusy} setErr={setErr} purpose={`F07 ${sim} ${month}`}
            build={async (esign) => { const s = await call('settings_get'); return genF07({ ...(await sealInfo()), master: (await getMaster('LLFA-SIM-F07')).bytes, simShort: simRow?.short, month, data: { ...nums(), remarks: f.remarks }, compiledName: (() => { try { return localStorage.getItem('frs.checkedName'); } catch { return null; } })() || user.full_name, ackName: s.settings.ack_name, esign: esign && { ...esign, role: 'compiled by' } }); }}
            save={async (bytes, status) => { const id = await saveGenerated({ sim, rtype: 'F07', period: month, title: `Utilisation / Reliability Report ${monthName(month)}`, bytes, status }); toast(`F07 saved as ${rid(id)}`); forms.reload(); }} />}>
          <Err msg={err} />
          <p>Technical availability <b>{pctTxt(figs?.ta)}</b> · dispatch reliability {pctTxt(figs?.dispatch)} · utilisation {pctTxt(figs?.util)} · maintenance burden {pctTxt(figs?.burden)}</p>
        </Modal>
      )}
    </div>
  );
}
