// Simulator hours: total since first use, this month and month by month, from FlightLogger.
import { h } from 'preact';
import { useState } from 'preact/hooks';
import * as pdfjs from 'pdfjs-dist/build/pdf.js';
import { call, b64ToBytes } from '../api.js';
import { useApp, useData, Err, Modal, Pill, monthName, baseName } from '../ui.jsx';
import { parseFlightLogger, hoursToHm } from '../flightlogger.js';
import { pickScans } from '../scan.js';

pdfjs.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';

const fmt = (x) => (x == null ? "-" : (Math.abs(Number(x)) < 0.05 ? 0 : Number(x)).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const prevMonth = (m) => { const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 2, 1)); return d.toISOString().slice(0, 7); };
const lastMonths = (m, n) => { const out = [m]; while (out.length < n) out.unshift(prevMonth(out[0])); return out; };

function Trend({ now, before }) {
  if (now == null) return <span class="ind flat">not recorded yet this month</span>;
  if (before == null || (!now && !before)) return <span class="ind flat" title="No earlier month to compare">no comparison</span>;
  const d = (now || 0) - before;
  if (Math.abs(d) < 0.05) return <span class="ind flat">same as last month</span>;
  return <span class={`ind ${d > 0 ? 'up' : 'down'}`} title={`Last month ${fmt(before)} h`}>{d > 0 ? '▲' : '▼'} {fmt(Math.abs(d))} h on last month</span>;
}

/** One card per simulator: total hours since first use, this month, this year, last 12 months. */
export function HoursCards({ month, compact }) {
  const { data, reload, error } = useData('hours_summary', { month });
  const [imp, setImp] = useState(false);
  if (error) return <Err msg={error} />;
  if (!data) return null;
  const months = lastMonths(month, 12);
  return (
    <div>
      <div class="hours">
        {data.map((s) => {
          const by = Object.fromEntries((s.months || []).map((r) => [r.month, r.hours]));
          const max = Math.max(1, ...months.map((m) => by[m] || 0));
          const prev = by[prevMonth(month)];
          return (
            <div class="hrs">
              <div class="hrs-head"><b>{s.sim}</b><span class="small muted">{s.first_month ? `since ${monthName(s.first_month)}` : 'no hours recorded'}</span></div>
              <div class="hrs-nums">
                <div><strong>{fmt(s.total_h)}</strong><small>total hours ({hoursToHm(s.total_h || 0)})</small></div>
                <div><strong>{fmt(s.month_h)}</strong><small>{monthName(month)}</small></div>
                {!compact && <div><strong>{fmt(s.ytd_h)}</strong><small>{month.slice(0, 4)} so far</small></div>}
                {!compact && <div><strong>{s.sessions || 0}</strong><small>sessions in total</small></div>}
              </div>
              <div style={{ marginBottom: 8 }}><Trend now={by[month]} before={prev} /> {s.avg_h > 0 && <span class="small muted">average {fmt(s.avg_h)} h in a month flown</span>}</div>
              <div class="bars" role="img" aria-label={`Hours by month, last 12 months, ${s.sim}`}>
                {months.map((m) => <i class={m === month ? 'cur' : ''} style={{ height: `${Math.max(3, ((by[m] || 0) / max) * 100)}%`, opacity: by[m] == null ? 0.35 : 1 }} title={`${monthName(m)}: ${by[m] == null ? 'not recorded' : `${fmt(by[m])} h`}`} />)}
              </div>
              <div class="bars-x">{months.map((m) => <span>{monthName(m).slice(0, 1)}</span>)}</div>
            </div>
          );
        })}
      </div>
      <div class="row"><button class="btn sm" onClick={() => setImp(true)}>Add FlightLogger hours (earlier months)…</button><span class="small muted">Hours come from the F07 each month. For months before FRS, load the FlightLogger aircraft reports.</span></div>
      {imp && <HoursImport onClose={() => setImp(false)} onDone={reload} />}
    </div>
  );
}

/** Reads FlightLogger aircraft reports (one month or many months each) and records the hours by month. */
export function HoursImport({ onClose, onDone }) {
  const { sims, toast } = useApp();
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const simFor = (ac) => {
    const a = String(ac || '').replace(/\s/g, '').toUpperCase();
    return sims.find((s) => s.flight_logger_name && s.flight_logger_name.replace(/\s/g, '').toUpperCase() === a)?.id
      || sims.find((s) => (/5000/.test(a) && /5000/.test(s.id)) || (/4000/.test(a) && /4000/.test(s.id)))?.id || '';
  };
  const choose = async () => {
    const ps = await pickScans('FlightLogger aircraft report(s) - choose one or more');
    if (!ps.length) return;
    setErr(''); setBusy('Reading the reports…');
    try {
      const have = await call('hours_summary', {});
      const out = [];
      for (const path of ps) {
        const f = await call('file_b64', { path });
        const r = await parseFlightLogger(pdfjs, b64ToBytes(f.b64));
        const sim = simFor(r.aircraft);
        const by = {};
        for (const x of r.sessions) (by[x.date.slice(0, 7)] ||= []).push(x);
        const span = r.from && r.to ? (r.from.slice(0, 7) === r.to.slice(0, 7) ? monthName(r.from.slice(0, 7)) : `${monthName(r.from.slice(0, 7))} - ${monthName(r.to.slice(0, 7))}`) : '';
        for (const [m, list] of Object.entries(by).sort()) {
          const hrs = list.reduce((a, x) => a + (x.hours || 0), 0);
          const old = have.find((x) => x.sim === sim)?.months?.find((x) => x.month === m);
          out.push({ path, name: f.name, aircraft: r.aircraft, sim, month: m, hours: Math.round(hrs * 100) / 100, sessions: list.length, list, span, from: r.from, to: r.to, warnings: r.warnings, old, use: !old || Math.abs(old.hours - hrs) > 0.01, replace: !!old });
        }
        if (!Object.keys(by).length) out.push({ path, name: f.name, aircraft: r.aircraft, sim, month: '', hours: 0, sessions: 0, warnings: r.warnings.length ? r.warnings : ['No sessions found'], use: false });
      }
      setRows(out);
    } catch (e) { setErr(`Could not read the report: ${e.message}`); }
    setBusy('');
  };
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = async () => {
    setErr('');
    let n = 0;
    try {
      for (const r of rows.filter((x) => x.use && x.month && x.sim)) {
        setBusy(`Recording ${r.sim} ${monthName(r.month)}…`);
        await call('hours_import', {
          sim: r.sim, month: r.month, hours: r.hours, sessions: r.sessions, replace: r.replace, source: 'FlightLogger report',
          sessions_list: r.list.map((x) => ({ date: x.date, hours: x.hours, type: x.type })),
          path: r.path, report_title: `FlightLogger report ${r.span}`.trim(), report_period: r.from ? r.from.slice(0, 7) : r.month, report_date: r.to,
        });
        n++;
      }
      toast(`Hours recorded for ${n} month(s)`);
      onDone(); onClose();
    } catch (e) { setErr(`${n ? `${n} recorded, then: ` : ''}${e.message}`); onDone(); }
    setBusy('');
  };
  const total = (rows || []).filter((r) => r.use).reduce((a, r) => a + r.hours, 0);
  return (
    <Modal wide title="Add FlightLogger hours" sub="Choose FlightLogger aircraft reports for either simulator. A report may cover one month or many (from first use until now): FRS splits the sessions by month. Each report is filed with the records." onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={!!busy || !rows || !rows.some((r) => r.use && r.sim && r.month)} onClick={save}>{busy || `Record ${(rows || []).filter((r) => r.use).length} month(s), ${fmt(total)} h`}</button>]}>
      <Err msg={err} />
      <div class="row" style={{ marginBottom: 10 }}><button class="btn" disabled={!!busy} onClick={choose}>{rows ? 'Choose other reports…' : 'Choose report(s)…'}</button><span class="small muted">{busy}</span></div>
      {rows && (
        <div class="tablewrap" style={{ maxHeight: 440, overflow: 'auto' }}><table class="log">
          <thead><tr><th /><th>Report</th><th>Simulator</th><th>Month</th><th class="right">Sessions</th><th class="right">Hours</th><th>Already recorded</th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr>
              <td><input type="checkbox" checked={r.use} disabled={!r.month} onChange={(e) => set(i, 'use', e.currentTarget.checked)} /></td>
              <td class="small">{baseName(r.name)}<div class="tiny muted">{r.aircraft}</div>{r.warnings?.map((w) => <div class="tiny" style={{ color: 'var(--caution)' }}>{w}</div>)}</td>
              <td><select class="i" value={r.sim} onChange={(e) => set(i, 'sim', e.currentTarget.value)}><option value="">Which simulator?</option>{sims.map((s) => <option value={s.id}>{s.id}</option>)}</select></td>
              <td class="nowrap">{r.month ? monthName(r.month) : '-'}</td>
              <td class="right">{r.sessions}</td>
              <td class="right nowrap">{fmt(r.hours)} <span class="tiny muted">({hoursToHm(r.hours)})</span></td>
              <td class="small">{r.old ? <>{fmt(r.old.hours)} h from {r.old.source === 'F07' ? 'the F07' : 'FlightLogger'}{Math.abs(r.old.hours - r.hours) > 0.01 ? <Pill kind="caution">differs</Pill> : <Pill kind="go">same</Pill>}</> : ''}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <p class="small muted">A month already recorded is only changed if you tick it; the old figure stays in the audit trail. Hours of later months come from the F07 each month.</p>
    </Modal>
  );
}
