// Simulator hours: total since first use, this month and month by month, from FlightLogger.
import { h } from 'preact';
import { useState } from 'preact/hooks';
import * as pdfjs from 'pdfjs-dist/build/pdf.js';
import { call, b64ToBytes } from '../api.js';
import { useApp, useData, Err, Modal, Pill, monthName, baseName, durText } from '../ui.jsx';
import { parseFlightLogger, hoursToHm } from '../flightlogger.js';
import { pickScans } from '../scan.js';

pdfjs.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';

const fmt = (x) => (x == null ? "-" : (Math.abs(Number(x)) < 0.05 ? 0 : Number(x)).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const prevMonth = (m) => { const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 2, 1)); return d.toISOString().slice(0, 7); };
const lastMonths = (m, n) => { const out = [m]; while (out.length < n) out.unshift(prevMonth(out[0])); return out; };

/** Last complete month against the month before it (the current month is still running). */
function Trend({ now, before, label, prevLabel }) {
  if (now == null) return <span class="ind flat">{label}: not recorded yet</span>;
  if (before == null || (!now && !before)) return <span class="ind flat">{label}: {fmt(now)} h</span>;
  const d = now - before;
  if (Math.abs(d) < 0.05) return <span class="ind flat">{label}: same as {prevLabel}</span>;
  return <span class={`ind ${d > 0 ? 'up' : 'down'}`} title={`${prevLabel}: ${fmt(before)} h`}>{label}: {fmt(now)} h, {d > 0 ? '▲' : '▼'} {fmt(Math.abs(d))} h on {prevLabel}</span>;
}

/** One card per simulator: total hours since first use, this month, this year, last 12 months. */
export function HoursCards({ month, compact }) {
  const { nav } = useApp();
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
          return (
            <div class="hrs">
              <div class="hrs-head"><b>{s.sim}</b><span class="small muted">{s.first_month ? `since ${monthName(s.first_month)}` : 'no hours recorded'}</span></div>
              <div class="hrs-nums">
                <div><strong>{fmt(s.total_h)}</strong><small>total hours ({hoursToHm(s.total_h || 0)})</small></div>
                <div><strong>{fmt(s.month_h)}</strong><small>{monthName(month)}</small></div>
                {!compact && <div><strong>{fmt(s.ytd_h)}</strong><small>{month.slice(0, 4)} so far</small></div>}
                {!compact && <div><strong>{s.sessions || 0}</strong><small>sessions in total</small></div>}
              </div>
              <div style={{ marginBottom: 8 }}><Trend now={by[prevMonth(month)]} before={by[prevMonth(prevMonth(month))]} label={monthName(prevMonth(month)).slice(0, 3)} prevLabel={monthName(prevMonth(prevMonth(month))).slice(0, 3)} /> {s.avg_h > 0 && <span class="small muted">average {fmt(s.avg_h)} h in a month flown</span>}</div>
              <div class="bars" role="img" aria-label={`Hours by month, last 12 months, ${s.sim}`}>
                {months.map((m) => <i class={m === month ? 'cur' : ''} style={{ height: `${Math.max(3, ((by[m] || 0) / max) * 100)}%`, opacity: by[m] == null ? 0.35 : 1 }} title={`${monthName(m)}: ${by[m] == null ? 'not recorded' : `${fmt(by[m])} h`}`} />)}
              </div>
              <div class="bars-x">{months.map((m) => <span>{monthName(m).slice(0, 1)}</span>)}</div>
            </div>
          );
        })}
      </div>
      <div class="row"><button class="btn sm primary" onClick={() => nav('hours')}>By year and month…</button> <button class="btn sm" onClick={() => setImp(true)}>Add FlightLogger hours (earlier months)…</button><span class="small muted">Hours come from the F07 each month. For months before FRS, load the FlightLogger aircraft reports.</span></div>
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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SIM_COLORS = ['#1f4e8c', '#b5862b', '#2e8b57', '#8b3fa8'];
const sum = (a) => a.reduce((x, y) => x + (y || 0), 0);
const pct = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);

/** Grouped bars: one group per month, one bar per simulator. */
function MonthChart({ sims, onPick, pick }) {
  const W = 960, H = 230, L = 40, B = 26, T = 10;
  const max = Math.max(1, ...sims.flatMap((s) => s.months.map((m) => m.hours || 0)));
  const step = Math.pow(10, Math.floor(Math.log10(max))) * (max / Math.pow(10, Math.floor(Math.log10(max))) > 5 ? 2 : 1);
  const top = Math.ceil(max / step) * step;
  const gw = (W - L) / 12, bw = Math.min(26, (gw - 12) / sims.length);
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const ticks = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} class="hchart" role="img" aria-label="Hours flown each month">
      {ticks.map((v) => <g><line x1={L} x2={W} y1={y(v)} y2={y(v)} class="grid" /><text x={L - 6} y={y(v) + 4} text-anchor="end" class="ax">{v}</text></g>)}
      {MONTHS.map((mn, i) => (
        <g class={`mg ${pick === i ? 'on' : ''}`} onClick={() => onPick(pick === i ? null : i)} style={{ cursor: 'pointer' }}>
          <rect x={L + i * gw + 2} y={T} width={gw - 4} height={H - T - B} class="hit" />
          {sims.map((s, k) => {
            const v = s.months[i].hours;
            const x = L + i * gw + (gw - bw * sims.length) / 2 + k * bw;
            return v == null ? null : <rect x={x} y={y(v)} width={bw - 2} height={Math.max(1, y(0) - y(v))} rx="2" fill={SIM_COLORS[k % SIM_COLORS.length]}><title>{`${s.sim} · ${mn}: ${fmt(v)} h, ${s.months[i].sessions ?? 0} sessions`}</title></rect>;
          })}
          <text x={L + i * gw + gw / 2} y={H - 8} text-anchor="middle" class="ax">{mn}</text>
        </g>
      ))}
    </svg>
  );
}

/** Hours and sessions by year and by month, for the GGM, Head of Training and audits. */
export default function HoursPage() {
  const { today, org } = useApp();
  const all = useData('hours_summary', { month: today.slice(0, 7) });
  const firstYear = Math.min(+today.slice(0, 4), ...(all.data || []).filter((s) => s.first_month).map((s) => +s.first_month.slice(0, 4)));
  const [year, setYear] = useState(+today.slice(0, 4));
  const yr = useData('hours_year', { year });
  const prev = useData('hours_year', { year: year - 1 });
  const [pick, setPick] = useState(null);
  const [imp, setImp] = useState(false);
  const years = [];
  for (let y = +today.slice(0, 4); y >= firstYear; y--) years.push(y);
  const sims = yr.data?.sims || [];
  const curMonth = today.slice(0, 7);
  // Same months last year, to compare like with like while the year is still running
  const upto = year === +today.slice(0, 4) ? +today.slice(5, 7) : 12;
  const reload = () => { all.reload(); yr.reload(); prev.reload(); };
  return (
    <div class="page hourspage">
      <div class="printhead"><b>{org || 'Layang Layang Flying Academy'} · Simulator Department</b><span>Simulator hours {year} · printed {today.split('-').reverse().join('/')}</span></div>
      <div class="head">
        <div><h1>Simulator hours</h1><p>Hours flown and sessions on each simulator, by year and month. Figures come from FlightLogger through the monthly F07.</p></div>
        <div class="tools noprint">
          <div class="stepper"><button class="btn sm" disabled={year <= firstYear} onClick={() => { setYear(year - 1); setPick(null); }}>‹</button><b>{year}</b><button class="btn sm" disabled={year >= +today.slice(0, 4)} onClick={() => { setYear(year + 1); setPick(null); }}>›</button></div>
          <button class="btn" onClick={() => setImp(true)}>Add FlightLogger hours…</button>
          <button class="btn primary" onClick={() => window.print()}>Print / save as PDF</button>
        </div>
      </div>
      <Err msg={yr.error || all.error} />

      <div class="hours">
        {sims.map((s, k) => {
          const hrs = s.months.map((m) => m.hours);
          const total = sum(hrs), sess = sum(s.months.map((m) => m.sessions));
          const flown = s.months.filter((m) => (m.hours || 0) > 0);
          const best = flown.reduce((a, m) => (!a || m.hours > a.hours ? m : a), null);
          const ps = prev.data?.sims.find((x) => x.sim === s.sim);
          const before = ps ? sum(ps.months.slice(0, upto).map((m) => m.hours)) : 0;
          const now = sum(s.months.slice(0, upto).map((m) => m.hours));
          const ch = pct(now, before);
          const tas = s.months.filter((m) => m.ta != null);
          return (
            <div class="hrs" style={{ borderTop: `4px solid ${SIM_COLORS[k % SIM_COLORS.length]}` }}>
              <div class="hrs-head"><b>{s.sim}</b><span class="small muted">{year}</span></div>
              <div class="hrs-nums">
                <div><strong>{fmt(total)}</strong><small>hours ({hoursToHm(total)})</small></div>
                <div><strong>{sess}</strong><small>sessions</small></div>
                <div><strong>{flown.length ? fmt(total / flown.length) : '-'}</strong><small>hours a month flown</small></div>
                <div><strong>{tas.length ? `${(sum(tas.map((m) => m.ta)) / tas.length).toFixed(1)}%` : '-'}</strong><small>technical availability</small></div>
              </div>
              <div class="small">
                {ch == null ? <span class="ind flat">no hours in {year - 1} to compare</span> : <span class={`ind ${ch > 0 ? 'up' : ch < 0 ? 'down' : 'flat'}`}>{ch > 0 ? '▲' : ch < 0 ? '▼' : ''} {Math.abs(ch)}% on {year - 1}{upto < 12 ? ` (Jan-${MONTHS[upto - 1]})` : ''}</span>}
                {best && <span class="muted"> · busiest month {MONTHS[+best.month.slice(5, 7) - 1]} ({fmt(best.hours)} h)</span>}
              </div>
            </div>
          );
        })}
      </div>

      {sims.length > 0 && (
        <div class="sheet pad" style={{ marginBottom: 18 }}>
          <div class="row" style={{ justifyContent: 'space-between' }}><h3 style={{ margin: 0 }}>Hours each month, {year}</h3>
            <div class="legend">{sims.map((s, k) => <span><i style={{ background: SIM_COLORS[k % SIM_COLORS.length] }} />{s.sim}</span>)}</div></div>
          <MonthChart sims={sims} pick={pick} onPick={setPick} />
          <p class="small muted noprint" style={{ margin: 0 }}>Click a month to see its sessions.</p>
        </div>
      )}

      {sims.length > 0 && (
        <div class="tablewrap" style={{ marginBottom: 18 }}>
          <table class="log hourstable">
            <thead>
              <tr><th rowSpan={2}>Month</th>{sims.map((s) => <th colSpan={3} class="grouphead">{s.sim}</th>)}<th rowSpan={2} class="right">All simulators<br />hours</th></tr>
              <tr>{sims.map(() => [<th class="right">Hours</th>, <th class="right">Sessions</th>, <th class="right">Availability</th>])}</tr>
            </thead>
            <tbody>
              {MONTHS.map((mn, i) => {
                const mk = `${year}-${String(i + 1).padStart(2, '0')}`;
                const future = mk > curMonth;
                const any = sims.some((s) => s.months[i].hours != null);
                return [
                  <tr class={`${pick === i ? 'sel' : ''} ${future ? 'future' : ''}`} onClick={() => any && setPick(pick === i ? null : i)} style={{ cursor: any ? 'pointer' : 'default' }}>
                    <td>{mn} {year}{mk === curMonth && <span class="small muted"> (this month)</span>}</td>
                    {sims.map((s) => { const m = s.months[i]; return [
                      <td class="right num">{m.hours == null ? (future ? '' : <span class="muted">-</span>) : fmt(m.hours)}</td>,
                      <td class="right num">{m.sessions ?? (m.hours == null ? '' : '-')}</td>,
                      <td class="right num">{m.ta == null ? '' : `${m.ta.toFixed(1)}%`}</td>,
                    ]; })}
                    <td class="right num"><b>{any ? fmt(sum(sims.map((s) => s.months[i].hours))) : ''}</b></td>
                  </tr>,
                  pick === i && <tr class="detail"><td colSpan={2 + sims.length * 3}><MonthSessions sims={sims} i={i} /></td></tr>,
                ];
              })}
            </tbody>
            <tfoot>
              <tr><td><b>Total {year}</b></td>{sims.map((s) => [<td class="right num"><b>{fmt(sum(s.months.map((m) => m.hours)))}</b></td>, <td class="right num"><b>{sum(s.months.map((m) => m.sessions))}</b></td>, <td />])}<td class="right num"><b>{fmt(sum(sims.flatMap((s) => s.months.map((m) => m.hours))))}</b></td></tr>
            </tfoot>
          </table>
        </div>
      )}

      {all.data && (
        <div class="tablewrap">
          <table class="log hourstable">
            <thead><tr><th>Year</th>{all.data.map((s) => [<th class="right">{s.sim} hours</th>, <th class="right">Sessions</th>])}<th class="right">All simulators</th></tr></thead>
            <tbody>
              {years.map((y) => {
                const per = all.data.map((s) => { const ms = (s.months || []).filter((m) => m.month.startsWith(`${y}-`)); return { h: sum(ms.map((m) => m.hours)), n: sum(ms.map((m) => m.sessions)), any: ms.length > 0 }; });
                return (
                  <tr class={y === year ? 'sel' : ''} onClick={() => { setYear(y); setPick(null); }} style={{ cursor: 'pointer' }}>
                    <td>{y}{y === +today.slice(0, 4) && <span class="small muted"> (so far)</span>}</td>
                    {per.map((p) => [<td class="right num">{p.any ? fmt(p.h) : ''}</td>, <td class="right num">{p.any ? p.n : ''}</td>])}
                    <td class="right num"><b>{fmt(sum(per.map((p) => p.h)))}</b></td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr><td><b>Since first use</b></td>{all.data.map((s) => [<td class="right num"><b>{fmt(s.total_h)}</b></td>, <td class="right num"><b>{s.sessions}</b></td>])}<td class="right num"><b>{fmt(sum(all.data.map((s) => s.total_h)))}</b></td></tr></tfoot>
          </table>
        </div>
      )}
      {imp && <HoursImport onClose={() => setImp(false)} onDone={reload} />}
    </div>
  );
}

function MonthSessions({ sims, i }) {
  return (
    <div class="sessgrid">
      {sims.map((s) => {
        const m = s.months[i];
        const list = Array.isArray(m.list) ? m.list : [];
        const byType = {};
        list.forEach((x) => { const t = x.type || 'Session'; byType[t] = (byType[t] || 0) + (x.hours || 0); });
        return (
          <div>
            <b>{s.sim}</b> <span class="small muted">{m.hours == null ? 'no hours recorded' : `${fmt(m.hours)} h · ${m.sessions ?? list.length} sessions${m.source ? ` · from ${m.source === 'F07' ? 'the F07' : 'FlightLogger'}` : ''}`}</span>
            {m.scheduled_h != null && <div class="small">Scheduled {fmt(m.scheduled_h)} h · downtime {durText(m.downtime_h || 0)}{m.sessions_lost ? ` · ${m.sessions_lost} session(s) lost` : ''}</div>}
            {Object.keys(byType).length > 0 && <div class="small" style={{ margin: '4px 0' }}>{Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([t, h]) => <span class="pill off" style={{ marginRight: 4 }}>{t}: {fmt(h)} h</span>)}</div>}
            {list.length > 0 ? (
              <table class="log mini"><thead><tr><th>Date</th><th>Type</th><th class="right">Hours</th></tr></thead>
                <tbody>{list.map((x) => <tr><td class="nowrap">{(x.date || '').split('-').reverse().join('/')}</td><td>{x.type || ''}</td><td class="right num">{fmt(x.hours)}</td></tr>)}</tbody></table>
            ) : m.hours != null && <div class="small muted">Session list not kept for this month.</div>}
          </div>
        );
      })}
    </div>
  );
}
