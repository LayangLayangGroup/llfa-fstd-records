// One workspace per simulator: every form has its own tab, with a year view
// that shows at a glance which month is complete, open or missed.
import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call, pick } from '../api.js';
import { useApp, useData, Err, Modal, Field, Pill, ReasonModal, MonthStepper, dmy, rid, monthName, baseName, MONTHS } from '../ui.jsx';
import { openRecord } from '../formsui.jsx';
import Reliability from './reliability.jsx';
import Defects from './defects.jsx';
import Qtg from './qtg.jsx';
import Airac from './airac.jsx';
import { F09Tab } from './month.jsx';
import { SimDocs } from './library.jsx';

export const TABS = [
  ['overview', 'Overview', [], null],
  ['weekly', 'Weekly check', ['WEEKLY'], 'Hand-filled checks', 'LLFA-SIM-F01'],
  ['monthly', 'Monthly check', ['MONTHLY'], 'Hand-filled checks', 'LLFA-SIM-F02'],
  ['quarter', '3 / 6 month check', ['QTR', 'SEMI'], 'Hand-filled checks', 'LLFA-SIM-F03'],
  ['subj', 'Subjective test', ['SUBJ'], 'Hand-filled checks', 'TRC form'],
  ['f04', 'Flight & discrepancy log', ['F04'], 'Hand-filled checks', 'LLFA-SIM-F04'],
  ['f06', 'Safety briefing', ['F06'], 'Hand-filled checks', 'LLFA-SIM-F06'],
  ['f07', 'Flight Logger & F07', ['FLOG', 'F07'], 'Monthly reports', 'LLFA-SIM-F07'],
  ['defects', 'Defects F08 / F08A', ['F08A'], 'Monthly reports', 'LLFA-SIM-F08'],
  ['f09', 'Monthly log summary F09', ['F09'], 'Monthly reports', 'LLFA-SIM-F09'],
  ['qtg', 'QTG', ['QTG'], 'Qualification', 'LLFA-SIM-F03A'],
  ['airac', 'AIRAC', ['AIRAC'], 'Qualification', ''],
  ['certs', 'Certificates & manuals', [], 'Qualification', ''],
];
export const TAB_FOR_CODE = Object.fromEntries(TABS.flatMap(([k, , codes]) => codes.map((c) => [c, k])));
const SESSION_CODES = ['FLOG', 'F04', 'F06'];

/** green / red / amber / na / grey / none for a group of tasks */
export function statusOf(tasks, today) {
  if (!tasks.length) return 'none';
  if (tasks.some((t) => t.status === 'open' && t.due_date < today)) return 'over';
  if (tasks.every((t) => t.status === 'na')) return 'na';
  if (tasks.every((t) => t.status !== 'open')) return 'done';
  if (tasks.some((t) => t.status === 'open' && t.window_start <= today)) return 'open';
  return 'future';
}
const ST_LABEL = { done: 'Complete', over: 'Overdue', open: 'Open', na: 'N/A', future: 'Not due yet', none: '' };

function NoSessions({ sim, month, flag, onChange }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const set = async (on) => {
    setBusy(true);
    try {
      await call('month_no_sessions', { sim, month, on });
      toast(on ? `${monthName(month)} marked as no sim sessions: Flight Logger, F04 and F06 closed as N/A` : `${monthName(month)}: sim sessions mark removed`);
      onChange();
    } catch (e) { toast(e.message, true); }
    setBusy(false);
  };
  return flag ? (
    <div class="nosess on"><b>No sim sessions in {monthName(month)}.</b> Flight Logger, F04 and F06 are N/A; the F07 shows zero hours. <button class="btn sm" disabled={busy} onClick={() => set(false)}>Undo</button></div>
  ) : (
    <div class="nosess"><span>No simulator sessions in {monthName(month)}?</span> <button class="btn sm" disabled={busy} onClick={() => set(true)}>Mark "no sim sessions this month"</button></div>
  );
}

export function YearStrip({ tasks, year, month, onMonth, today, start, noSess = [], codes }) {
  return (
    <div class="yearstrip" role="tablist" aria-label="Months">
      {MONTHS.map((name, i) => {
        const m = `${year}-${String(i + 1).padStart(2, '0')}`;
        const mt = tasks.filter((t) => t.month === m && (!codes || codes.includes(t.code)));
        const st = m < (start || '') ? 'none' : statusOf(mt, today);
        const done = mt.filter((t) => t.status !== 'open').length;
        const ns = noSess.includes(m);
        return (
          <button role="tab" aria-selected={m === month} class={`ym st-${st} ${m === month ? 'sel' : ''}`} onClick={() => onMonth(m)} title={`${monthName(m)}: ${ST_LABEL[st] || 'nothing due'}`}>
            <b>{name.slice(0, 3)}</b>
            <span>{mt.length ? `${done}/${mt.length}` : '–'}{ns ? ' · no sim' : ''}</span>
          </button>
        );
      })}
    </div>
  );
}

function TickRow({ t, today, onDone }) {
  const { toast, user } = useApp();
  const [date, setDate] = useState(t.due_date < today ? t.due_date : today);
  const [line, setLine] = useState(!!t.f09_text);
  const [undo, setUndo] = useState(false);
  const [repl, setRepl] = useState(false);
  const [na, setNa] = useState(false);
  const [busy, setBusy] = useState(false);
  const f09 = () => (line && t.f09_text ? { work: t.f09_text, done_by: user.short_name, comments: 'Satisfied', date } : undefined);
  const run = async (fn, msg) => {
    setBusy(true);
    try { await fn(); toast(msg); onDone(); } catch (e) { toast(e.message, true); }
    setBusy(false);
  };
  const upload = async () => {
    const p = await pick({ title: `Scan of ${t.title}`, filters: [{ name: 'PDF or image', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'tif', 'tiff'] }] });
    if (!p) return;
    run(() => call('task_attach_scan', { id: t.id, path: Array.isArray(p) ? p[0] : p, date: t.status === 'open' ? date : undefined, f09: t.status === 'open' ? f09() : undefined }), `Scan filed for ${t.title}`);
  };
  const st = t.status === 'open' ? (t.due_date < today ? 'over' : t.window_start <= today ? 'open' : 'future') : t.status === 'na' ? 'na' : 'done';
  return (
    <div class={`tick st-${st}`}>
      <div class="tick-mark" aria-hidden="true">{st === 'done' ? '✓' : st === 'na' ? '–' : st === 'over' ? '!' : ''}</div>
      <div class="tick-body">
        <b>{t.title}</b>
        <div class="small muted">Window {dmy(t.window_start)} – {dmy(t.due_date)}{st === 'over' ? ' · overdue' : ''}</div>
        {t.status === 'done' && (
          <div class="small">Done {dmy(t.done_on)}{t.done_by ? ` by ${t.done_by}` : ''}
            {t.record_id ? <> · scan <button class="btn ghost sm" onClick={() => openRecord(t.record_id, toast)}>{rid(t.record_id)}</button></> : <span class="muted"> · no scan filed yet</span>}
          </div>
        )}
        {t.status === 'na' && <div class="small">Not applicable: {t.na_reason}</div>}
      </div>
      <div class="tick-act">
        {t.status === 'open' && (
          <>
            <input class="i" type="date" value={date} max={today} onChange={(e) => setDate(e.currentTarget.value)} aria-label="Date done" style={{ width: 150 }} />
            {t.f09_text && <label class="f check small" title="Adds a line to this month's F09"><input type="checkbox" checked={line} onChange={(e) => setLine(e.currentTarget.checked)} /><span>F09 line</span></label>}
            <button class="btn go" disabled={busy || st === 'future' && date < t.window_start} onClick={() => run(() => call('task_tick', { id: t.id, date, f09: f09() }), `${t.title}: done`)}>Tick done</button>
            <button class="btn" disabled={busy} onClick={upload}>Upload scan</button>
            {!!t.allow_na && <button class="btn ghost sm" onClick={() => setNa(true)}>N/A</button>}
          </>
        )}
        {t.status === 'done' && !t.record_id && <button class="btn" disabled={busy} onClick={upload}>Upload scan</button>}
        {t.status === 'done' && !!t.record_id && <button class="btn ghost sm" onClick={() => setRepl(true)}>Replace scan</button>}
        {t.status !== 'open' && <button class="btn ghost sm" onClick={() => setUndo(true)}>Undo</button>}
      </div>
      {undo && <ReasonModal title={`Reopen "${t.title}"`} sub="Any scan stays on file. The F09 line, if any, stays until you remove it in the F09 tab." action="Reopen" onClose={() => setUndo(false)} onSubmit={async (r) => { await call('task_reopen', { id: t.id, reason: r }); onDone(); }} />}
      {repl && <ReasonModal title={`Replace the scan for "${t.title}"`} sub="The wrong scan stays sealed in the records folder, marked void with your reason. The item stays done." label="Why is the filed scan wrong?" action="Choose the correct scan…" onClose={() => setRepl(false)} onSubmit={async (r) => {
        if (r.length < 5) throw new Error('Say why the scan is wrong (at least a few words)');
        const p = await pick({ title: `Correct scan of ${t.title}`, filters: [{ name: 'PDF or image', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'tif', 'tiff'] }] });
        if (!p) throw new Error('No file chosen');
        await call('task_attach_scan', { id: t.id, path: Array.isArray(p) ? p[0] : p, replace_reason: r });
        toast(`Scan replaced for ${t.title}`); onDone();
      }} />}
      {na && <ReasonModal title={`Mark "${t.title}" not applicable`} action="Mark N/A" onClose={() => setNa(false)} onSubmit={async (r) => { await call('task_na', { id: t.id, reason: r }); onDone(); }} />}
    </div>
  );
}

function ChecklistTab({ sim, codes, form, title, year, month, setMonth, yd, reload, session }) {
  const { today } = useApp();
  const tasks = yd.tasks.filter((t) => codes.includes(t.code));
  const mt = tasks.filter((t) => t.month === month);
  const noSess = yd.no_sessions.map((f) => f.month);
  return (
    <div>
      <div class="tabhead">
        <div><h2 style={{ margin: 0 }}>{title}</h2><p class="small muted" style={{ margin: '2px 0 0' }}>{form} · filled in by hand. Tick it when done; upload the signed scan now or later. It turns green when done.</p></div>
      </div>
      <YearStrip tasks={tasks} year={year} month={month} onMonth={setMonth} today={today} start={yd.programme_start} noSess={session ? noSess : []} />
      {session && <NoSessions sim={sim} month={month} flag={noSess.includes(month)} onChange={reload} />}
      <h3>{monthName(month)}</h3>
      {month < (yd.programme_start || '') && <p class="muted">Before the checklist start ({monthName(yd.programme_start)}). Change it in Settings to track earlier months.</p>}
      {month >= (yd.programme_start || '') && mt.length === 0 && <p class="muted">Nothing due for this form in {monthName(month)}.</p>}
      <div class="ticks">{mt.map((t) => <TickRow key={`${t.id}-${t.status}-${t.record_id}`} t={t} today={today} onDone={reload} />)}</div>
    </div>
  );
}

function Overview({ sim, year, month, setMonth, setTab, yd, reload }) {
  const { today } = useApp();
  const rows = TABS.filter(([k, , codes]) => codes.length);
  const noSess = yd.no_sessions.map((f) => f.month);
  const cur = rows.map(([k, label, codes]) => [k, label, statusOf(yd.tasks.filter((t) => t.month === month && codes.includes(t.code)), today)]);
  return (
    <div>
      <div class="tabhead"><div><h2 style={{ margin: 0 }}>Overview {year}</h2><p class="small muted" style={{ margin: '2px 0 0' }}>Every form, every month. Click a cell to open that form and month.</p></div></div>
      <div class="tablewrap">
        <table class="matrix">
          <thead><tr><th>Form</th>{MONTHS.map((m, i) => { const mk = `${year}-${String(i + 1).padStart(2, '0')}`; return <th class={mk === month ? 'sel' : ''}><button class="btn ghost sm" onClick={() => setMonth(mk)}>{m.slice(0, 3)}</button>{noSess.includes(mk) && <div class="tiny">no sim</div>}</th>; })}</tr></thead>
          <tbody>
            {rows.map(([k, label, codes]) => (
              <tr>
                <th><button class="btn ghost sm" onClick={() => setTab(k)}>{label}</button></th>
                {MONTHS.map((_, i) => {
                  const mk = `${year}-${String(i + 1).padStart(2, '0')}`;
                  const mt = yd.tasks.filter((t) => t.month === mk && codes.includes(t.code));
                  const st = mk < (yd.programme_start || '') ? 'none' : statusOf(mt, today);
                  return <td class={`mc st-${st} ${mk === month ? 'sel' : ''}`} onClick={() => { setMonth(mk); setTab(k); }} title={`${label} · ${monthName(mk)}: ${ST_LABEL[st] || 'nothing due'}`}>{{ done: '✓', over: '!', open: '•', na: 'N/A', future: '', none: '' }[st]}{mt.length > 1 && st !== 'none' ? <span class="tiny"> {mt.filter((t) => t.status !== 'open').length}/{mt.length}</span> : ''}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div class="legend small"><span class="lg st-done">✓</span> complete <span class="lg st-open">•</span> open <span class="lg st-over">!</span> overdue <span class="lg st-na">N/A</span> not applicable / no sim sessions <span class="lg st-future" /> not due yet</div>
      <h2>{monthName(month)}</h2>
      <NoSessions sim={sim} month={month} flag={noSess.includes(month)} onChange={reload} />
      <div class="tiles">
        {cur.map(([k, label, st]) => <button class={`tile st-${st}`} onClick={() => setTab(k)}><b>{label}</b><span>{ST_LABEL[st] || 'Nothing due'}</span></button>)}
      </div>
    </div>
  );
}

function Certs({ simRow }) {
  const days = simRow.valid_until ? Math.round((new Date(simRow.valid_until) - new Date()) / 864e5) : null;
  return (
    <div>
      <div class="tabhead"><div><h2 style={{ margin: 0 }}>Certificates & manuals</h2><p class="small muted" style={{ margin: '2px 0 0' }}>CoQ / UAC and the documents that apply only to {simRow.id}. Department-wide documents are in the Document library.</p></div></div>
      <div class="sheet pad">
        <dl class="kv">
          <dt>CAAM ID</dt><dd>{simRow.caam_id} · {simRow.qualification}</dd>
          <dt>CoQ</dt><dd>{simRow.coq_no || 'TBC'}{simRow.coq_issued ? `, issued ${dmy(simRow.coq_issued)}` : ''}</dd>
          <dt>UAC</dt><dd>{simRow.uac_no || 'TBC'}{simRow.uac_issued ? `, issued ${dmy(simRow.uac_issued)}` : ''}</dd>
          <dt>Valid until</dt><dd>{dmy(simRow.valid_until) || 'TBC'}{days != null && <> · <Pill kind={days < 0 ? 'warn' : days <= 180 ? 'caution' : 'go'}>{days < 0 ? 'expired' : `${days} days`}</Pill></>}</dd>
        </dl>
        <p class="small muted" style={{ marginBottom: 0 }}>Change these in Settings → Simulators.</p>
      </div>
      <SimDocs sim={simRow.id} />
    </div>
  );
}

export default function SimWorkspace({ params }) {
  const { sims, setSim, today, nav } = useApp();
  const sim = params.sim || sims[0].id;
  const simRow = sims.find((s) => s.id === sim) || sims[0];
  const [tab, setTabRaw] = useState(params.tab || 'overview');
  const [month, setMonth] = useState(params.month || today.slice(0, 7));
  const year = Number(month.slice(0, 4));
  const yd = useData('tasks_year', { sim, year });
  useEffect(() => { setSim(sim); }, [sim]);
  const setTab = (k) => { setTabRaw(k); document.querySelector('.main')?.scrollTo(0, 0); };
  const reload = () => yd.reload();
  const tabDef = TABS.find((t) => t[0] === tab) || TABS[0];
  let group = null;
  return (
    <div class="page wide">
      <div class="head">
        <div>
          <h1>{simRow.id}</h1>
          <p>{simRow.short} {simRow.qualification} · CAAM {simRow.caam_id} · {simRow.kind}</p>
        </div>
        <div class="tools"><MonthStepper value={month} onChange={setMonth} /></div>
      </div>
      <Err msg={yd.error} />
      <div class="ws">
        <nav class="subnav" aria-label={`${simRow.id} forms`}>
          {TABS.map(([k, label, codes, g, form]) => {
            const st = yd.data && codes.length ? statusOf(yd.data.tasks.filter((t) => codes.includes(t.code) && t.month <= today.slice(0, 7) && t.month >= (yd.data.programme_start || '')), today) : null;
            const head = g && g !== group ? (group = g) : null;
            return (
              <>
                {head && <div class="group">{head}</div>}
                <button class={`sub ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)} aria-current={tab === k ? 'page' : undefined}>
                  {st && <i class={`dot st-${st}`} title={ST_LABEL[st]} />}
                  <span>{label}</span>
                </button>
              </>
            );
          })}
        </nav>
        <section class="wsbody">
          {!yd.data && !yd.error && <p class="muted">Loading…</p>}
          {yd.data && tab === 'overview' && <Overview sim={sim} year={year} month={month} setMonth={setMonth} setTab={setTab} yd={yd.data} reload={reload} />}
          {yd.data && ['weekly', 'monthly', 'quarter', 'subj', 'f04', 'f06'].includes(tab) && (
            <ChecklistTab sim={sim} codes={tabDef[2]} form={tabDef[4]} title={tabDef[1]} year={year} month={month} setMonth={setMonth} yd={yd.data} reload={reload} session={tabDef[2].some((c) => SESSION_CODES.includes(c))} />
          )}
          {yd.data && tab === 'f07' && (
            <>
              <YearStrip tasks={yd.data.tasks} codes={['FLOG', 'F07']} year={year} month={month} onMonth={setMonth} today={today} start={yd.data.programme_start} noSess={yd.data.no_sessions.map((f) => f.month)} />
              <NoSessions sim={sim} month={month} flag={yd.data.no_sessions.some((f) => f.month === month)} onChange={reload} />
              <Reliability key={`${sim}-${month}`} embedded sim={sim} month={month} onChanged={reload} />
            </>
          )}
          {yd.data && tab === 'defects' && (
            <>
              <YearStrip tasks={yd.data.tasks} codes={['F08A']} year={year} month={month} onMonth={setMonth} today={today} start={yd.data.programme_start} />
              <Defects key={`${sim}-${month}`} embedded sim={sim} month={month} onChanged={reload} />
            </>
          )}
          {yd.data && tab === 'f09' && (
            <>
              <YearStrip tasks={yd.data.tasks} codes={['F09']} year={year} month={month} onMonth={setMonth} today={today} start={yd.data.programme_start} />
              <F09Tab key={`${sim}-${month}`} sim={sim} month={month} onChanged={reload} />
            </>
          )}
          {yd.data && tab === 'qtg' && (
            <>
              <YearStrip tasks={yd.data.tasks} codes={['QTG']} year={year} month={month} onMonth={setMonth} today={today} start={yd.data.programme_start} />
              <Qtg key={sim} embedded sim={sim} onChanged={reload} params={{}} />
            </>
          )}
          {yd.data && tab === 'airac' && (
            <>
              <YearStrip tasks={yd.data.tasks} codes={['AIRAC']} year={year} month={month} onMonth={setMonth} today={today} start={yd.data.programme_start} />
              <Airac key={sim} embedded sim={sim} month={month} onChanged={reload} />
            </>
          )}
          {tab === 'certs' && <Certs simRow={simRow} />}
        </section>
      </div>
    </div>
  );
}
