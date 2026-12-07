// One workspace per simulator: every form has its own tab, with a year view
// that shows at a glance which month is complete, open or missed.
import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call, pick } from '../api.js';
import { useApp, useData, Err, Modal, Field, Pill, ReasonModal, MonthStepper, dmy, rid, monthName, baseName, MONTHS, monthEndIso } from '../ui.jsx';
import { openRecord } from '../formsui.jsx';
import Reliability from './reliability.jsx';
import Defects from './defects.jsx';
import Qtg from './qtg.jsx';
import Airac from './airac.jsx';
import { F09Tab } from './month.jsx';
import { SimDocs } from './library.jsx';
import { ScanPages } from '../scanui.jsx';
import { pickScans, mergeToPdf, thumbnails, extractPages, tempFile, oneFile, rangesText } from '../scan.js';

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
  const [date, setDate] = useState(t.due_date < today ? t.due_date : t.window_start > today && t.window_start <= monthEndIso() ? t.window_start : today);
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
  const [scanning, setScanning] = useState(false);
  const upload = async (given) => {
    // One or several files (PDF pages or photos): several are joined into one PDF in the order chosen
    const ps = Array.isArray(given) ? given : await pickScans(`Scan(s) of ${t.title} - choose one or more files`);
    if (!ps.length) return;
    run(async () => {
      const path = await oneFile(ps, `${t.title} (scan).pdf`);
      await call('task_attach_scan', { id: t.id, path, date: t.status === 'open' ? date : undefined, f09: t.status === 'open' ? f09() : undefined });
    }, ps.length > 1 ? `${ps.length} files joined and filed for ${t.title}` : `Scan filed for ${t.title}`);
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
            <input class="i" type="date" value={date} max={monthEndIso()} onChange={(e) => setDate(e.currentTarget.value)} aria-label="Date done" style={{ width: 150 }} />
            {t.f09_text && <label class="f check small" title="Adds a line to this month's F09"><input type="checkbox" checked={line} onChange={(e) => setLine(e.currentTarget.checked)} /><span>F09 line</span></label>}
            <button class="btn go" disabled={busy || st === 'future' && date < t.window_start} onClick={() => run(() => call('task_tick', { id: t.id, date, f09: f09() }), `${t.title}: done`)}>Tick done</button>
            <button class="btn" disabled={busy} onClick={() => upload()}>Upload scan</button>
            <button class="btn ghost sm" disabled={busy} onClick={() => setScanning(true)} title="Scan from the scanner">Scan…</button>
            {!!t.allow_na && <button class="btn ghost sm" onClick={() => setNa(true)}>N/A</button>}
          </>
        )}
        {t.status === 'done' && !t.record_id && <><button class="btn" disabled={busy} onClick={() => upload()}>Upload scan</button><button class="btn ghost sm" disabled={busy} onClick={() => setScanning(true)} title="Scan from the scanner">Scan…</button></>}
        {scanning && <ScanPages title={t.title} onClose={() => setScanning(false)} onDone={(ps) => upload(ps)} />}
        {t.status === 'done' && !!t.record_id && <button class="btn ghost sm" onClick={() => setRepl(true)}>Replace scan</button>}
        {t.status !== 'open' && <button class="btn sm" title="Reopen this item" onClick={() => setUndo(true)}>Undo</button>}
      </div>
      {undo && <ReasonModal title={`Undo "${t.title}"`} sub="The item goes back to open. The F09 line it added is removed (kept in the audit trail). A scan already filed stays sealed on file." initial={t.status === 'na' ? 'Marked N/A by mistake' : 'Ticked done by mistake'} action="Undo" onClose={() => setUndo(false)} onSubmit={async (r) => { const x = await call('task_reopen', { id: t.id, reason: r }); toast(`${t.title}: reopened${x.f09_voided ? ' and its F09 line removed' : ''}`); onDone(); }} />}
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

const COLORS = ['#1f6feb', '#b5651d', '#2e8b57', '#8b3fa8', '#c0392b', '#00838f', '#6d4c41'];

/** One scanned PDF (or several files) for the whole month: pages are shared out across the items. */
function BulkScan({ items, title, onClose, onDone }) {
  const { toast, user, today } = useApp();
  const [scan, setScan] = useState(null);
  const [thumbs, setThumbs] = useState([]);
  const [assign, setAssign] = useState([]);
  const [dates, setDates] = useState(() => Object.fromEntries(items.map((t) => [t.id, t.status === 'done' ? t.done_on : t.due_date < today ? t.due_date : t.window_start > today ? t.window_start : today])));
  const [lines, setLines] = useState(() => Object.fromEntries(items.map((t) => [t.id, !!t.f09_text])));
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [scanning, setScanning] = useState(false);
  const choose = async (given) => {
    const ps = Array.isArray(given) ? given : await pickScans(`Scans for ${title} - one PDF with all pages, or several files`);
    if (!ps.length) return;
    setErr(''); setBusy('Reading the scan…');
    try {
      const m = await mergeToPdf(ps);
      setScan(m);
      const th = await thumbnails(m.bytes, 230, (n, N) => setBusy(`Reading page ${n} of ${N}…`));
      setThumbs(th);
      // Share the pages out in order: the same number of pages per item, extra pages to the last one
      const k = items.length, n = m.pages, per = Math.max(1, Math.floor(n / k));
      setAssign(Array.from({ length: n }, (_, i) => (i < per * k ? items[Math.floor(i / per)].id : items[k - 1].id)));
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const pagesOf = (id) => assign.map((a, i) => (a === id ? i : -1)).filter((i) => i >= 0);
  const file = async () => {
    setErr('');
    const todo = items.filter((t) => pagesOf(t.id).length);
    if (!todo.length) return setErr('No pages are given to any item');
    for (const t of todo) if (t.status === 'open' && dates[t.id] > monthEndIso()) return setErr(`${t.title}: the date done cannot be after the end of this month`);
    let n = 0;
    try {
      for (const t of todo) {
        setBusy(`Filing ${t.title}…`);
        const bytes = await extractPages(scan.bytes, pagesOf(t.id));
        const path = await tempFile(bytes, `${t.title} (scan).pdf`);
        const open = t.status === 'open';
        await call('task_attach_scan', { id: t.id, path, date: open ? dates[t.id] : undefined, f09: open && lines[t.id] && t.f09_text ? { work: t.f09_text, done_by: user.short_name, comments: 'Satisfied', date: dates[t.id] } : undefined });
        n++;
      }
      toast(`${n} scan${n === 1 ? '' : 's'} filed from one upload`);
      onDone(); onClose();
    } catch (e) { setErr(`${n ? `${n} filed, then: ` : ''}${e.message}`); onDone(); }
    setBusy('');
  };
  const color = (id) => COLORS[items.findIndex((t) => t.id === id) % COLORS.length];
  return (
    <Modal wide title={`Upload the month's scans - ${title}`} sub="Scan all the month's sheets into one PDF (or choose several files). FRS shows every page; check which item each page belongs to, then file them all at once." onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={!!busy || !scan} onClick={file}>{busy || `File ${items.filter((t) => pagesOf(t.id).length).length} item(s)`}</button>]}>
      <Err msg={err} />
      <div class="row" style={{ marginBottom: 10 }}>
        <button class="btn" disabled={!!busy} onClick={() => choose()}>{scan ? 'Choose other scan…' : 'Choose scan(s)…'}</button>
        <button class="btn" disabled={!!busy} onClick={() => setScanning(true)}>Scan from scanner…</button>
        {scanning && <ScanPages title={title} onClose={() => setScanning(false)} onDone={(ps) => choose(ps)} />}
        <span class="small muted">{busy || (scan ? `${scan.pages} page(s) from ${scan.sources.map((x) => x.name.split(/[\\/]/).pop()).join(', ')}` : 'No scan chosen')}</span>
      </div>
      <table class="log"><thead><tr><th>Item</th><th>Pages</th><th>Date done</th><th>F09 line</th></tr></thead><tbody>
        {items.map((t) => (
          <tr>
            <td><span class="swatch" style={{ background: color(t.id) }} /> <b>{t.title}</b>{t.status === 'done' && <div class="small muted">Ticked {dmy(t.done_on)} · scan missing</div>}</td>
            <td class="small">{scan ? rangesText(pagesOf(t.id)) || <span class="muted">none</span> : ''}</td>
            <td>{t.status === 'open' ? <input class="i" type="date" value={dates[t.id]} max={monthEndIso()} onChange={(e) => setDates({ ...dates, [t.id]: e.currentTarget.value })} style={{ width: 150 }} /> : <span class="small">{dmy(t.done_on)}</span>}</td>
            <td>{t.status === 'open' && t.f09_text ? <input type="checkbox" checked={lines[t.id]} onChange={(e) => setLines({ ...lines, [t.id]: e.currentTarget.checked })} aria-label="Add F09 line" /> : ''}</td>
          </tr>
        ))}
      </tbody></table>
      {thumbs.length > 0 && (
        <div class="thumbs">
          {thumbs.map((src, i) => (
            <figure class="thumb" style={{ borderColor: assign[i] ? color(assign[i]) : 'var(--line)' }}>
              <img src={src} alt={`Page ${i + 1}`} />
              <figcaption>
                <span>p. {i + 1}</span>
                <select class="i sm" value={assign[i] || ''} onChange={(e) => { const a = [...assign]; a[i] = e.currentTarget.value ? Number(e.currentTarget.value) : ''; setAssign(a); }}>
                  {items.map((t) => <option value={t.id}>{t.title.replace(/^.*\((week of [^)]+)\).*$/, '$1')}</option>)}
                  <option value="">Not filed</option>
                </select>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </Modal>
  );
}

/** Safety reports kept with the safety briefings: any number of PDFs per month. */
function SafetyReports({ sim, month }) {
  const { toast, today } = useApp();
  const { data, reload } = useData('records_list', { sim, rtype: 'SAFETY', period: month });
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const rows = (data || []).filter((r) => r.status !== 'void');
  const save = async () => {
    setBusy(true);
    try {
      const path = await oneFile(f.paths, `${f.title || 'Safety report'}.pdf`);
      await call('record_import', { sim, rtype: 'SAFETY', path, date: f.date, period: month, title: f.title || 'Safety report', notes: f.notes || undefined });
      toast(`Safety report filed for ${monthName(month)}`);
      setF(null); reload();
    } catch (e) { toast(e.message, true); }
    setBusy(false);
  };
  return (
    <div style={{ marginTop: 22 }}>
      <div class="tabhead"><h3 style={{ margin: 0 }}>Safety reports - {monthName(month)}</h3>
        <button class="btn" onClick={async () => { const ps = await pickScans('Safety report (PDF or photos)'); if (ps.length) setF({ paths: ps, title: 'Safety report', date: month < today.slice(0, 7) ? new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).toISOString().slice(0, 10) : today, notes: '' }); }}>Upload safety report…</button>
      </div>
      <div class="tablewrap"><table class="log"><thead><tr><th>Report</th><th>Date</th><th>File</th><th>Notes</th></tr></thead><tbody>
        {rows.length === 0 && <tr><td colSpan={4} class="empty">No safety report filed for {monthName(month)}. Reports are kept with the simulator records and in the audit pack.</td></tr>}
        {rows.map((r) => <tr><td>{r.title}</td><td class="small nowrap">{dmy(r.activity_date)}</td><td><button class="btn ghost sm" onClick={() => openRecord(r.id, toast)}>{rid(r.id)}</button></td><td class="small">{r.notes}</td></tr>)}
      </tbody></table></div>
      {f && (
        <Modal title="File a safety report" sub={`${sim} · ${f.paths.length} file(s) ${f.paths.length > 1 ? 'joined into one PDF' : ''}`} onClose={() => setF(null)}
          footer={[<button class="btn" onClick={() => setF(null)}>Cancel</button>, <button class="btn primary" disabled={busy || !f.title.trim()} onClick={save}>{busy ? 'Filing…' : 'File report'}</button>]}>
          <div class="form">
            <Field label="Title" full><input class="i" value={f.title} onInput={(e) => setF({ ...f, title: e.currentTarget.value })} placeholder="e.g. Safety Report - simulator fire drill" /></Field>
            <Field label="Report date"><input class="i" type="date" value={f.date} max={monthEndIso()} onChange={(e) => setF({ ...f, date: e.currentTarget.value })} /></Field>
            <Field label="Notes" full><input class="i" value={f.notes} onInput={(e) => setF({ ...f, notes: e.currentTarget.value })} /></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ChecklistTab({ sim, codes, form, title, year, month, setMonth, yd, reload, session }) {
  const { today } = useApp();
  const [bulk, setBulk] = useState(false);
  const tasks = yd.tasks.filter((t) => codes.includes(t.code));
  const mt = tasks.filter((t) => t.month === month);
  const noSess = yd.no_sessions.map((f) => f.month);
  const scanItems = mt.filter((t) => t.status !== 'na' && !t.record_id && t.window_start <= monthEndIso());
  return (
    <div>
      <div class="tabhead">
        <div><h2 style={{ margin: 0 }}>{title}</h2><p class="small muted" style={{ margin: '2px 0 0' }}>{form} · filled in by hand. Tick it when done; upload the signed scan now or later. It turns green when done.</p></div>
        {mt.length > 0 && <button class="btn primary" disabled={!scanItems.length} title={scanItems.length ? '' : 'Every item this month already has its scan (use Replace scan on an item to change one)'} onClick={() => setBulk(true)}>Upload the month's scans (one PDF)…</button>}
      </div>
      {bulk && <BulkScan items={scanItems} title={`${title}, ${monthName(month)}`} onClose={() => setBulk(false)} onDone={reload} />}
      <YearStrip tasks={tasks} year={year} month={month} onMonth={setMonth} today={today} start={yd.programme_start} noSess={session ? noSess : []} />
      {session && <NoSessions sim={sim} month={month} flag={noSess.includes(month)} onChange={reload} />}
      <h3>{monthName(month)}</h3>
      {month < (yd.programme_start || '') && <p class="muted">Before the checklist start ({monthName(yd.programme_start)}). Change it in Settings to track earlier months.</p>}
      {month >= (yd.programme_start || '') && mt.length === 0 && <p class="muted">Nothing due for this form in {monthName(month)}.</p>}
      <div class="ticks">{mt.map((t) => <TickRow key={`${t.id}-${t.status}-${t.record_id}`} t={t} today={today} onDone={reload} />)}</div>
      {codes.includes('F06') && <SafetyReports sim={sim} month={month} />}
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
