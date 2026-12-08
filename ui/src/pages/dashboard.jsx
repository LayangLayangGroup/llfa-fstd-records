import { h } from 'preact';
import { useState } from 'preact/hooks';
import { useApp, useData, Err, dmy, simShort, todayIso, monthName } from '../ui.jsx';
import { HoursCards } from './hours.jsx';

const SERVICE = {
  serviceable: ['go', 'Serviceable'],
  limitation: ['caution', 'Limitation'],
  unserviceable: ['warn', 'Unserviceable'],
};
const taOf = (r) => (r && r.scheduled_h > 0 ? ((r.scheduled_h - (r.downtime_h || 0)) / r.scheduled_h) * 100 : null);
const pct = (x) => (x == null ? '-' : `${x.toFixed(x >= 99.95 || x % 1 === 0 ? 0 : 1)}%`);
const fmtH = (x) => (Math.abs(x || 0) < 0.05 ? '0' : Number(x).toLocaleString('en-GB', { maximumFractionDigits: 1 }));

// Plain words for the audit trail on the home page
const ACTIONS = {
  record_filed: 'Filed', task_done: 'Ticked done', tasks_completed: 'Ticked done', task_reopened: 'Reopened', record_voided: 'Voided a record',
  defect_raised: 'Raised a defect', defect_updated: 'Updated a defect', airac_recorded: 'Recorded AIRAC', reliability_saved: 'Saved F07 figures',
  document_added: 'Added to the library', document_edited: 'Corrected a document', doc_group_renamed: 'Renamed a library group', hours_recorded: 'Recorded hours',
  hours_corrected: 'Corrected hours', backup_done: 'Backed up', integrity_run: 'Checked integrity', f09_line_added: 'Added an F09 line', f09_line_voided: 'Removed an F09 line',
  record_moved: 'Moved a record to its folder', settings_changed: 'Changed settings', login: 'Signed in',
};
function eventText(ev) {
  let d = {};
  try { d = JSON.parse(ev.detail || '{}'); } catch {}
  const what = d.title || d.task || d.work || d.description || d.cycle || d.file?.split(/[\\/]/).pop() || ev.entity_id || '';
  return { label: ACTIONS[ev.action] || ev.action.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), what: String(what).slice(0, 80), sim: d.sim };
}

function Kpi({ label, value, sub, tone, onClick }) {
  return (
    <button class={`kpi ${tone || ''}`} onClick={onClick} disabled={!onClick}>
      <span class="kpi-label">{label}</span>
      <strong>{value}</strong>
      <span class="kpi-sub">{sub}</span>
    </button>
  );
}

function Panel({ s, onOpen }) {
  const sim = s.sim;
  const [svc, svcText] = SERVICE[s.service];
  const days = s.days_left;
  const certCls = days == null ? '' : days < 0 ? 'warn' : days <= 60 ? 'warn' : days <= 180 ? 'caution' : 'go';
  const pctDone = s.month_total ? Math.round((s.month_done / s.month_total) * 100) : 0;
  const ta = taOf(s.reliability);
  return (
    <section class="annun" aria-label={`${sim.id} status`}>
      <div class="title">
        <b>{sim.id}</b>
        <span>{sim.short} {sim.qualification} · CAAM {sim.caam_id}</span>
        <button class="go-link" onClick={onOpen}>Open {sim.id.split('-')[0]} ›</button>
      </div>
      <div class="cells">
        <div class={`cell big ${svc}`} title="From open defects (F08)">{svcText}<small>{s.open_defects.length ? `${s.open_defects.length} open defect${s.open_defects.length > 1 ? 's' : ''}` : 'No open defects'}</small></div>
        <div class={`cell ${certCls}`} title={`CoQ ${sim.coq_no} / UAC ${sim.uac_no}`}>CoQ / UAC<small>{days == null ? 'Not set' : days < 0 ? 'Expired' : `${days} days`}</small></div>
        <div class={`cell ${s.airac_installed ? 'go' : 'caution'}`} title="Current AIRAC cycle loaded on this simulator">AIRAC {s.airac_current}<small>{s.airac_installed ? 'Loaded' : 'Not recorded'}</small></div>
        <div class={`cell ${s.overdue ? 'warn' : pctDone === 100 ? 'go' : 'info'}`}>Checklist<small>{s.month_done}/{s.month_total} this month</small><div class="meter"><i style={{ width: `${pctDone}%` }} /></div></div>
        <div class={`cell ${s.overdue ? 'warn' : 'go'}`}>Overdue<small>{s.overdue ? `${s.overdue} item${s.overdue > 1 ? 's' : ''}` : 'None'}</small></div>
        <div class={`cell ${s.last_qtg ? 'go' : 'caution'}`}>QTG {s.last_qtg?.linked_id || ''}<small>{s.last_qtg ? dmy(s.last_qtg.activity_date) : 'No run filed'}</small></div>
        <div class={`cell ${ta == null ? '' : ta >= 95 ? 'go' : ta >= 85 ? 'caution' : 'warn'}`} title="Technical availability from the latest F07">Reliability<small>{ta == null ? 'No F07 yet' : `${pct(ta)} · ${monthName(s.reliability.month).slice(0, 3)}`}</small></div>
      </div>
      <dl class="facts">
        <div><dt>Latest F07</dt><dd>{s.reliability ? `${monthName(s.reliability.month)} · ${fmtH(s.reliability.actual_h)} h, ${s.reliability.sessions ?? 0} sessions` : 'None yet'}</dd></div>
        <div><dt>Availability (3 F07)</dt><dd>{s.ta3 == null ? '-' : pct(s.ta3)}</dd></div>
        <div><dt>{s.next_qtg && s.next_qtg.due_date < todayIso() ? 'QTG overdue' : 'Next QTG'}</dt><dd>{s.next_qtg ? `${(/Q\d.*$/.exec(s.next_qtg.title) || [''])[0]} · ${s.next_qtg.due_date < todayIso() ? 'was due' : 'due'} ${dmy(s.next_qtg.due_date)}`.replace(/^ · /, '') : '-'}</dd></div>
        <div><dt>MQTG</dt><dd>{s.mqtg ? `${s.mqtg.title.slice(0, 34)}` : 'Not filed'}</dd></div>
        <div><dt>AIRAC loaded</dt><dd>{s.last_airac ? `${s.last_airac.cycle} on ${dmy(s.last_airac.installed_on)}` : 'Not recorded'}</dd></div>
        <div><dt>CoQ / UAC valid to</dt><dd>{dmy(sim.valid_until) || '-'}</dd></div>
        <div><dt>Checklist done {todayIso().slice(0, 4)}</dt><dd>{s.compliance_year == null ? '-' : pct(s.compliance_year)}</dd></div>
        <div><dt>Defects {todayIso().slice(0, 4)}</dt><dd>{s.defects_year}</dd></div>
      </dl>
      {s.coming?.length > 0 && (
        <div class="coming">
          <span>Coming up</span>
          {s.coming.slice(0, 3).map((c) => <em>{c.title.replace(/ - [A-Z][a-z]+ \d{4}$/, '')} · {dmy(c.due_date)}</em>)}
        </div>
      )}
    </section>
  );
}

export default function Dashboard() {
  const { go, nav, user } = useApp();
  const { data, error } = useData('dashboard', {});
  const hrs = useData('hours_summary', { month: todayIso().slice(0, 7) });
  const [allAlerts, setAllAlerts] = useState(false);
  if (error) return <div class="page"><Err msg={error} /></div>;
  if (!data) return <div class="page" />;
  const hour = new Date().getHours();
  const year = todayIso().slice(0, 4);
  const lastYear = String(+year - 1);
  const upto = todayIso().slice(5, 7);
  const hsum = (pred) => (hrs.data || []).reduce((a, s) => a + (s.months || []).filter(pred).reduce((x, m) => x + (m.hours || 0), 0), 0);
  const ssum = (pred) => (hrs.data || []).reduce((a, s) => a + (s.months || []).filter(pred).reduce((x, m) => x + (m.sessions || 0), 0), 0);
  const hYear = hsum((m) => m.month.startsWith(year));
  const hLast = hsum((m) => m.month.startsWith(lastYear) && m.month.slice(5, 7) <= upto);
  const change = hLast > 0 ? Math.round(((hYear - hLast) / hLast) * 100) : null;
  const tas = data.sims.map((s) => s.ta3).filter((x) => x != null);
  const openDef = data.sims.reduce((a, s) => a + s.open_defects.length, 0);
  const overdue = data.sims.reduce((a, s) => a + s.overdue, 0);
  const comp = data.sims.map((s) => s.compliance_year).filter((x) => x != null);
  const minDays = Math.min(...data.sims.map((s) => (s.days_left == null ? 99999 : s.days_left)));
  const alerts = allAlerts ? data.alerts : data.alerts.slice(0, 8);
  return (
    <div class="page dash">
      <div class="head">
        <div>
          <h1>{hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}, {user.short_name || user.full_name.split(' ')[0]}</h1>
          <p>{data.month_name} · AIRAC {data.airac.cycle} in force since {dmy(data.airac.effective)} · next cycle {data.airac.next} on {dmy(data.airac.next_effective)}</p>
        </div>
      </div>

      <div class="kpis">
        <Kpi label={`Hours flown ${year}`} value={fmtH(hYear)} sub={change == null ? `${ssum((m) => m.month.startsWith(year))} sessions` : `${change >= 0 ? '▲' : '▼'} ${Math.abs(change)}% on ${lastYear} · ${ssum((m) => m.month.startsWith(year))} sessions`} tone={change == null ? '' : change >= 0 ? 'go' : 'caution'} onClick={() => nav('hours')} />
        <Kpi label="Technical availability" value={tas.length ? pct(tas.reduce((a, b) => a + b, 0) / tas.length) : '-'} sub="average of the last 3 F07s" tone={!tas.length ? '' : Math.min(...tas) >= 95 ? 'go' : 'caution'} onClick={() => nav('hours')} />
        <Kpi label="Open defects" value={openDef} sub={openDef ? 'see Defects F08 / F08A' : 'all simulators serviceable'} tone={openDef ? 'warn' : 'go'} onClick={openDef ? () => nav('sim', { sim: data.sims.find((s) => s.open_defects.length)?.sim.id }) : null} />
        <Kpi label="Overdue checklist items" value={overdue} sub={overdue ? 'oldest first below' : 'nothing overdue'} tone={overdue ? 'warn' : 'go'} onClick={overdue ? () => document.getElementById('todo')?.scrollIntoView({ behavior: 'smooth' }) : null} />
        <Kpi label={`Checklist done, ${year}`} value={comp.length ? pct(comp.reduce((a, b) => a + b, 0) / comp.length) : '-'} sub="of the items due so far this year" tone={!comp.length ? '' : Math.min(...comp) >= 95 ? 'go' : Math.min(...comp) >= 80 ? 'caution' : 'warn'} />
        <Kpi label="CoQ / UAC" value={minDays === 99999 ? '-' : `${minDays} days`} sub={`valid to ${dmy(data.sims[0]?.sim.valid_until)}`} tone={minDays <= 60 ? 'warn' : minDays <= 180 ? 'caution' : 'go'} />
      </div>

      <div class="split">
        {data.sims.map((s) => <Panel s={s} onOpen={() => nav('sim', { sim: s.sim.id })} />)}
      </div>

      <h2>Simulator hours <span class="sub">from FlightLogger, through the monthly F07</span></h2>
      <HoursCards month={todayIso().slice(0, 7)} />

      <div class="dash2">
        <div>
          <h2 id="todo">What needs doing <span class="sub">{data.alerts.length ? `${data.alerts.length} item${data.alerts.length > 1 ? 's' : ''}, most urgent first` : ''}</span></h2>
          <div class="sheet alerts">
            {data.alerts.length === 0 && <div class="empty">Nothing is overdue or due this week. Everything on the checklist is up to date.</div>}
            {alerts.map((a) => (
              <div class="alert" onClick={() => go(a.target, a.sim)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && go(a.target, a.sim)}>
                <span class={`lv ${a.level}`}>{a.level}</span>
                <div><b>{a.title}</b><div class="small muted">{a.detail}</div></div>
                <span class="small muted nowrap">{a.sim ? simShort(a.sim) : ''}</span>
              </div>
            ))}
            {data.alerts.length > 8 && <button class="btn ghost sm" style={{ margin: 10 }} onClick={() => setAllAlerts(!allAlerts)}>{allAlerts ? 'Show the first 8' : `Show all ${data.alerts.length}`}</button>}
          </div>
        </div>
        <div>
          <h2>Recent activity <span class="sub">from the audit trail</span></h2>
          <div class="sheet activity">
            {(data.recent || []).map((ev) => { const t = eventText(ev); return (
              <div class="act"><span class="when">{dmy(ev.ts.slice(0, 10))}<br />{ev.ts.slice(11, 16)}</span><div><b>{t.label}</b>{t.what && <span> · {t.what}</span>}<div class="small muted">{ev.user}{t.sim ? ` · ${simShort(t.sim)}` : ''}</div></div></div>
            ); })}
            <button class="btn ghost sm" style={{ margin: 10 }} onClick={() => nav('audit')}>Open the audit trail</button>
          </div>
          {data.reviews_due?.length > 0 && (
            <>
              <h2>Documents due for review</h2>
              <div class="sheet activity">{data.reviews_due.map((d) => <div class="act"><span class="when">{dmy(d.review_due)}</span><div><b>{d.title}</b></div></div>)}</div>
            </>
          )}
        </div>
      </div>

      <h2>Record keeping</h2>
      <div class="split3">
        <div class="sheet pad">
          <h3 style={{ marginTop: 0 }}>Last backup</h3>
          <p class="small">{data.last_backup ? <>{dmy(data.last_backup.ts)} · {data.last_backup.files} files<br /><span class="muted">{data.last_backup.dest}</span></> : <span class="muted">No backup yet.</span>}</p>
          <button class="btn sm" onClick={() => nav('backup')}>Back up now</button>
        </div>
        <div class="sheet pad">
          <h3 style={{ marginTop: 0 }}>Integrity check</h3>
          <p class="small">{data.last_integrity ? <>{dmy(data.last_integrity.ts)} · {data.last_integrity.ok ? 'every record intact' : <b style={{ color: 'var(--warn)' }}>problems found</b>}</> : <span class="muted">Not run yet.</span>}</p>
          <button class="btn sm" onClick={() => nav('audit')}>Run integrity check</button>
        </div>
        <div class="sheet pad">
          <h3 style={{ marginTop: 0 }}>Audit trail seal</h3>
          <p class="small">Event #{data.seal.seq}<br /><span class="hash">{data.seal.hash.slice(0, 32)}…</span></p>
          <button class="btn sm" onClick={() => nav('audit')}>View audit trail</button>
        </div>
      </div>
    </div>
  );
}
