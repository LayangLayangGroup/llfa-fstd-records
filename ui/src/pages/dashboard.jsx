import { h } from 'preact';
import { useApp, useData, Err, dmy, simShort, todayIso } from '../ui.jsx';
import { HoursCards } from './hours.jsx';

const SERVICE = {
  serviceable: ['go', 'Serviceable'],
  limitation: ['caution', 'Limitation'],
  unserviceable: ['warn', 'Unserviceable'],
};

function Panel({ s, onOpen }) {
  const sim = s.sim;
  const [svc, svcText] = SERVICE[s.service];
  const days = s.days_left;
  const certCls = days == null ? '' : days < 0 ? 'warn' : days <= 60 ? 'warn' : days <= 180 ? 'caution' : 'go';
  const pctDone = s.month_total ? Math.round((s.month_done / s.month_total) * 100) : 0;
  const ta = s.reliability && s.reliability.scheduled_h > 0 ? ((s.reliability.scheduled_h - (s.reliability.downtime_h || 0)) / s.reliability.scheduled_h) * 100 : null;
  return (
    <section class="annun" aria-label={`${sim.id} status`}>
      <div class="title">
        <b>{sim.id}</b>
        <span>{sim.short} {sim.qualification} · CAAM {sim.caam_id}</span>
        <button class="go-link" onClick={onOpen}>Open {sim.id.split('-')[0]}</button>
      </div>
      <div class="cells">
        <div class={`cell big ${svc}`} title="From open defects (F08)">{svcText}<small>{s.open_defects.length ? `${s.open_defects.length} open defect${s.open_defects.length > 1 ? 's' : ''}` : 'No open defects'}</small></div>
        <div class={`cell ${certCls}`} title={`CoQ ${sim.coq_no} / UAC ${sim.uac_no}`}>CoQ / UAC<small>{days == null ? 'Not set' : days < 0 ? 'Expired' : `${days} days`}</small></div>
        <div class={`cell ${s.airac_installed ? 'go' : 'caution'}`} title="Current AIRAC cycle loaded on this simulator">AIRAC {s.airac_current}<small>{s.airac_installed ? 'Loaded' : 'Not recorded'}</small></div>
        <div class={`cell ${s.overdue ? 'warn' : pctDone === 100 ? 'go' : 'info'}`}>Checklist<small>{s.month_done}/{s.month_total} this month</small><div class="meter"><i style={{ width: `${pctDone}%` }} /></div></div>
        <div class={`cell ${s.overdue ? 'warn' : 'go'}`}>Overdue<small>{s.overdue ? `${s.overdue} item${s.overdue > 1 ? 's' : ''}` : 'None'}</small></div>
        <div class={`cell ${s.last_qtg ? 'go' : 'caution'}`}>QTG {s.last_qtg?.linked_id || ''}<small>{s.last_qtg ? dmy(s.last_qtg.activity_date) : 'No run filed'}</small></div>
        <div class={`cell ${ta == null ? '' : ta >= 95 ? 'go' : ta >= 85 ? 'caution' : 'warn'}`} title="Technical availability (F07)">Reliability<small>{ta == null ? 'No F07 yet' : `${ta.toFixed(ta % 1 ? 1 : 0)}% · ${s.reliability.month}`}</small></div>
      </div>
    </section>
  );
}

export default function Dashboard() {
  const { go, setSim, nav, user } = useApp();
  const { data, error } = useData('dashboard', {});
  if (error) return <div class="page"><Err msg={error} /></div>;
  if (!data) return <div class="page" />;
  const hour = new Date().getHours();
  return (
    <div class="page">
      <div class="head">
        <div>
          <h1>{hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}, {user.short_name || user.full_name.split(' ')[0]}</h1>
          <p>{data.month_name} · AIRAC cycle {data.airac.cycle} in force since {dmy(data.airac.effective)}</p>
        </div>
      </div>
      <div class="split">
        {data.sims.map((s) => <Panel s={s} onOpen={() => nav('sim', { sim: s.sim.id })} />)}
      </div>

      <h2>Simulator hours <span class="sub">from FlightLogger, through the monthly F07</span></h2>
      <HoursCards month={todayIso().slice(0, 7)} />

      <h2>What needs doing <span class="sub">{data.alerts.length ? `${data.alerts.length} item${data.alerts.length > 1 ? 's' : ''}, most urgent first` : ''}</span></h2>
      <div class="sheet alerts">
        {data.alerts.length === 0 && <div class="empty">Nothing is overdue or due this week. Everything on the checklist is up to date.</div>}
        {data.alerts.map((a) => (
          <div class="alert" onClick={() => go(a.target, a.sim)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && go(a.target, a.sim)}>
            <span class={`lv ${a.level}`}>{a.level}</span>
            <div><b>{a.title}</b><div class="small muted">{a.detail}</div></div>
            <span class="small muted nowrap">{a.sim ? simShort(a.sim) : ''}</span>
          </div>
        ))}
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
