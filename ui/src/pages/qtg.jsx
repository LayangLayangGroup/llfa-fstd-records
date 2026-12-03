// QTG for one simulator, all inside FRS:
//  - Quarters: the tests of each quarter of the qualification year, the check filed for it and each result;
//  - Check a run: choose the NyaPlane run folder, choose the quarter, FRS checks every test of that quarter
//    against the approved MQTG, you record any reviewer decisions, and FRS generates the report
//    (LLFA-SIM-F03A results summary + check record) and files it with the run files;
//  - Approved MQTG: the qualified MQTG (reference data, MQTG plots, test definitions) filed once.
import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import * as pdfjs from 'pdfjs-dist/build/pdf.js';
import { call, pick, reveal, asset, b64ToBytes, bytesToB64, isDesktop } from '../api.js';
import { useApp, useData, Err, Modal, Field, Input, Area, Select, Pill, dmy, rid, bytes, todayIso, nowStamp, MONTHS } from '../ui.jsx';
import { openRecord } from '../formsui.jsx';
import { devFor, qtgPlan, PROFILE_SHA } from '../qtg/profile.js';
import { checkBlock, mqtgIndex, mqtgPlan, rowResult, blockState, needsDecision, summary, fmt, ENGINE } from '../qtg/engine.js';
import { genQtgReport } from '../qtg/report.js';

pdfjs.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';
const RES = { OK: 'go', PASS: 'go', CHECK: 'caution', REVIEW: 'caution', FAIL: 'warn', FLAG: 'warn', INVALID: 'warn' };
const name = (p) => p.split('/').pop();

const io = {
  text: (path) => call('file_text', { path }),
  bytes: async (path) => b64ToBytes((await call('file_b64', { path })).b64),
  sha: async (paths) => (paths.length ? (await call('files_sha', { paths })).map((x) => x.sha256 || null) : []),
};

async function corsiva() {
  if (!isDesktop) return null;
  for (const p of ['C:\\Windows\\Fonts\\MTCORSVA.TTF', 'C:\\Windows\\Fonts\\mtcorsva.ttf']) {
    try { const f = await call('file_b64', { path: p }); return b64ToBytes(f.b64); } catch {}
  }
  return null;
}

/** Quarter of the qualification year a date falls in (Q1 starts at the qualification month). */
function quarterOf(iso, startMonth) {
  const m = Number(iso.slice(5, 7));
  return `Q${Math.floor(((m - startMonth + 12) % 12) / 3) + 1}`;
}

// ------------------------------------------------------------ approved MQTG
function MqtgImport({ sim, dev, onClose, onDone }) {
  const { toast } = useApp();
  const [st, setSt] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [label, setLabel] = useState(dev.mqtg.label || '');
  const [date, setDate] = useState(dev.mqtg.recorded || todayIso());
  const choose = async () => {
    const p = await pick({ directory: true, title: `Approved MQTG folder for ${sim} (holds AQTG Results Ref and QTG Plots)` });
    if (!p) return;
    setErr(''); setSt(null); setBusy('Reading the folder…');
    try {
      const scan = await call('qtg_scan', { folder: p });
      const plan = mqtgPlan(scan.files, dev);
      if (!plan.ok) throw new Error(plan.why);
      setBusy('Checking every reference file against the approved fingerprints…');
      const shas = await io.sha(plan.refs.map((r) => r.f.path));
      const different = plan.refs.filter((r, i) => shas[i] !== dev.mqtg.refs[r.k].sha256).map((r) => r.k);
      const dsha = await io.sha(plan.defs.map((f) => f.path));
      const defs = plan.defs.map((f, i) => ({ name: name(f.rel), ok: dsha[i] === dev.mqtg.definitionFiles[name(f.rel)] }));
      setSt({ scan, plan, different, defs });
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const ok = st && !st.different.length && !st.plan.missing.length && st.plan.pdfs.length > 0 && st.defs.every((d) => d.ok);
  const file = async () => {
    setBusy('Filing the approved MQTG…'); setErr('');
    try {
      const items = [
        ...st.plan.refs.map((r) => ({ src: r.f.path, as: `AQTG Results Ref/${name(r.f.rel)}` })),
        ...st.plan.pdfs.map((f) => ({ src: f.path, as: `QTG Plots/${name(f.rel)}` })),
        ...st.plan.defs.map((f) => ({ src: f.path, as: name(f.rel) })),
      ];
      const total = Object.keys(dev.mqtg.refs).length;
      const info = { label, recorded: date, verified: { match: st.plan.refs.length - st.different.length, total }, plots: st.plan.pdfs.length, definitionFiles: st.defs, profileSha256: PROFILE_SHA, source: st.scan.root };
      const r = await call('mqtg_import', { sim, label, date, items, info, source: st.scan.root });
      toast(`Approved MQTG ${label} filed as ${rid(r.record_id)} · ${r.files} files sealed`);
      onDone(); onClose();
    } catch (e) { setErr(e.message); setBusy(''); }
  };
  return (
    <Modal wide title={`File the approved MQTG for ${sim}`} sub="Done once (and again only if CAAM approves a new MQTG). Every reference file must match the approved fingerprints." onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, st && <button class="btn primary" disabled={!ok || !!busy || !label} onClick={file}>File approved MQTG</button>]}>
      <Err msg={err} />
      <p class="small muted">Choose the folder of the qualified MQTG, for example <b>TRC5000 MQTG and Data\Official MQTG Data (Version.1) June 2026</b> or the NyaPlane aircraft folder. FRS takes the reference data (AQTG Results Ref), the MQTG plots and the test-definition files.</p>
      <button class="btn" disabled={!!busy} onClick={choose}>{st ? 'Choose a different folder…' : 'Choose MQTG folder…'}</button>
      {busy && <p class="muted">{busy}</p>}
      {st && (
        <div style={{ marginTop: 12 }}>
          <dl class="kv">
            <dt>Folder</dt><dd>{st.scan.root}</dd>
            <dt>Reference data</dt><dd>{st.different.length || st.plan.missing.length
              ? <span class="warntext">{st.plan.refs.length - st.different.length} of {Object.keys(dev.mqtg.refs).length} match the approved fingerprints{st.different.length ? `; different: ${st.different.join(', ')}` : ''}{st.plan.missing.length ? `; missing: ${st.plan.missing.join(', ')}` : ''}</span>
              : <Pill kind="go">{st.plan.refs.length} of {Object.keys(dev.mqtg.refs).length} identical to the approved MQTG</Pill>}</dd>
            <dt>MQTG plots</dt><dd>{st.plan.pdfs.length ? `${st.plan.pdfs.length} MQTG reports` : <span class="warntext">No MQTG_*.pdf reports found</span>}</dd>
            <dt>Test definitions</dt><dd>{st.defs.length ? st.defs.map((d) => <Pill kind={d.ok ? 'go' : 'warn'}>{d.name}{d.ok ? '' : ' differs'}</Pill>) : <span class="muted">Not in this folder (the run's own files are checked against the approved fingerprints)</span>}</dd>
          </dl>
          {!ok && <div class="errbox" style={{ marginTop: 8 }}>This folder is not the approved MQTG for {sim}, or it is incomplete. Nothing can be filed from it.</div>}
          <div class="form3" style={{ marginTop: 12 }}>
            <Field label="MQTG version / label"><Input value={label} onInput={setLabel} /></Field>
            <Field label="Date the MQTG was recorded"><input class="i" type="date" value={date} onChange={(e) => setDate(e.currentTarget.value)} /></Field>
          </div>
        </div>
      )}
    </Modal>
  );
}

function MqtgPanel({ sim, dev, cur, reload }) {
  const { toast } = useApp();
  const [imp, setImp] = useState(false);
  let info = {};
  try { info = JSON.parse(cur?.record?.notes || '{}'); } catch {}
  return (
    <div class="sheet pad">
      <h3 style={{ marginTop: 0 }}>Approved MQTG</h3>
      {cur ? (
        <dl class="kv">
          <dt>Version</dt><dd><b>{cur.record.linked_id}</b> · recorded {dmy(info.recorded)}</dd>
          <dt>Filed</dt><dd>{dmy(cur.record.created_at?.slice(0, 10))} by {cur.record.created_by} · {rid(cur.record.id)} <button class="btn ghost sm" onClick={() => reveal(cur.folder)}>Open folder</button></dd>
          <dt>Reference data</dt><dd>{info.verified ? <Pill kind="go">{info.verified.match} of {info.verified.total} identical to the approved fingerprints</Pill> : '-'}</dd>
          <dt>MQTG plots</dt><dd>{info.plots} reports</dd>
          <dt>Source</dt><dd class="small">{info.source}</dd>
        </dl>
      ) : (
        <p>No approved MQTG is filed for {sim} yet. File it once: every quarterly check then compares against this sealed copy, not against whatever is on the simulator PC.</p>
      )}
      <p class="small muted">Approved fingerprints: MQTG {dev.mqtg.label}, {Object.keys(dev.mqtg.refs).length} reference files, recorded {dmy(dev.mqtg.recorded)} (LLFA QTG configuration, SHA-256 {PROFILE_SHA.slice(0, 12)}…).</p>
      <button class="btn primary" onClick={() => setImp(true)}>{cur ? 'File a new approved MQTG…' : 'File the approved MQTG…'}</button>
      {imp && <MqtgImport sim={sim} dev={dev} onClose={() => setImp(false)} onDone={() => { reload(); toast('Approved MQTG filed'); }} />}
    </div>
  );
}

// ------------------------------------------------------------ check a run
function CheckRun({ sim, dev, cur, startMonth, quarter, onClose, onDone }) {
  const { toast, user } = useApp();
  const sget = useData('settings_get', {});
  const settings = sget.data?.settings;
  const plan = qtgPlan(sim);
  const [scan, setScan] = useState(null);
  const [q, setQ] = useState(quarter || '');
  const [run, setRun] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [dec, setDec] = useState({});
  const [ack, setAck] = useState(false);
  const [preview, setPreview] = useState(null);
  const [d, setD] = useState({ label: '', purpose: 'Recurrent QTG (quarterly block)', note: '', testMode: dev.testMode || 'Automatic', coq: dev.coqValidTo || '', subjRef: '', f08Ref: '', attNote: '', date: todayIso(), comments: '' });
  const [cands, setCands] = useState([]);
  const [sel, setSel] = useState([]);
  const setF = (k) => (v) => setD({ ...d, [k]: v });
  const choose = async () => {
    const p = await pick({ directory: true, title: `QTG run folder for ${sim}: the NyaPlane folder copied from the simulator PC, or the quarter folder with the QTG reports` });
    if (!p) return;
    setErr(''); setRun(null); setScan(null); setBusy('Reading the folder…');
    try {
      const s = await call('qtg_scan', { folder: p });
      const cur = s.files.filter((f) => f.rel.includes('QTG Data/AQTG Results Cur/'));
      const reps = s.files.filter((f) => /(^|\/)QTG_[^/]+_conf_\d+_dir_\d+\.pdf$/i.test(f.rel));
      if (!cur.length && !reps.length) throw new Error('No NyaPlane QTG reports (QTG_*.pdf) and no "QTG Data\\AQTG Results Cur" data found here. Choose the quarter folder with the QTG reports, or the NyaPlane folder copied from the simulator PC.');
      const times = (cur.length ? cur : reps).map((f) => f.mtime).sort((a, b) => a - b);
      s.summary = { data: cur.length, plots: reps.length, reportOnly: !cur.length, from: new Date(times[0]), to: new Date(times[times.length - 1]) };
      setScan(s);
      const last = new Date(times[times.length - 1]);
      const iso = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`;
      setD((x) => ({ ...x, date: iso <= todayIso() ? iso : todayIso() }));
      if (!quarter) setQ(quarterOf(iso, startMonth));
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const check = async () => {
    setErr(''); setRun(null); setDec({}); setAck(false); setPreview(null);
    try {
      const r = await checkBlock({ pdfjs, dev, devId: sim, q, scan, mqtg: mqtgIndex(cur), io, progress: setBusy });
      setRun(r);
      const c = await call('task_candidates', { sim, rtype: 'QTG', date: d.date });
      setCands(c);
      setSel(c.filter((x) => x.title.includes(` ${q} `)).slice(0, 1).map((x) => x.id));
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const bs = run ? blockState(run, dec, ack) : null;
  const makeReport = async () => {
    let logo = null;
    try { logo = await asset('img/llfa_bird.png'); } catch {}
    const s = settings || {};
    return genQtgReport({
      run, dev, decisions: dec, ackRun: ack, details: d,
      sims: [{ id: 'TRC5000-P2834-014', cls: 'Generic MEP' }, { id: 'TRC4000-C172G-31', cls: 'Generic SEP' }],
      unit: 'SIMULATOR DEPARTMENT', basis: 'CAD 1003 ISS01/REV02', logoPng: logo, corsiva: await corsiva(), engine: ENGINE.split(' (')[0],
      validation: s.qtg_checker_validation ? `Checker validation: ${s.qtg_checker_validation}` : 'Checker validation record: see Settings',
      checked: { name: user.full_name, title: s.checked_title || 'I.T. / Simulator Manager' }, ack: { name: s.ack_name || '', title: s.ack_title || '' },
      by: user.short_name, generatedAt: nowStamp(),
    });
  };
  const doPreview = async () => {
    setBusy('Making the report…');
    try { const b = await makeReport(); setPreview(URL.createObjectURL(new Blob([b], { type: 'application/pdf' }))); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const file = async () => {
    setBusy('Generating the report and filing the run…'); setErr('');
    try {
      const pdf = await makeReport();
      const items = [];
      const seen = new Set();
      const add = (f, as) => { if (f && !seen.has(as)) { seen.add(as); items.push({ src: f.path, as }); } };
      for (const r of run.rows) {
        add(r.files?.cur, `QTG Data/AQTG Results Cur/${name(r.files.cur?.rel || '')}`);
        add(r.files?.qPdf, `QTG Plots/${name(r.files.qPdf?.rel || '')}`);
        if (!run.mqtgFiled) { add(r.files?.ref, `QTG Data/AQTG Results Ref/${name(r.files.ref?.rel || '')}`); add(r.files?.mPdf, `QTG Plots/${name(r.files.mPdf?.rel || '')}`); }
      }
      for (const f of scan.files) if (/(^|\/)QTG Data\/(QtG_data|MassIni|WeatherIni)\.csv$/i.test(f.rel) || /SelectAircraft\.txt$/i.test(f.rel)) add(f, `QTG Data/${name(f.rel)}`);
      const last = run.to || new Date();
      const tag = `${MONTHS[last.getMonth()].slice(0, 3)}${last.getFullYear()}`;
      const sm = summary(run, dec, { purpose: d.purpose, comments: d.comments });
      sm.details = d;
      const results = { ...sm, rows: run.rows.map((r) => ({ no: r.no, ref: r.csRef, test: r.desc, status: r.status, result: rowResult(run, r, dec), notes: r.notes, cfg: r.cfg, nyaplane: r.q ? { success: r.q.success, failed: r.q.failed, date: r.q.date, remark: r.q.remark } : null, checks: r.p2?.checks || [] })), checkedBy: user.full_name, generated: nowStamp() };
      const r = await call('qtg_file_check', {
        sim, date: d.date, block: q, title: `QTG ${q} check - ${d.purpose}`, source: scan.root, summary: sm, task_ids: sel,
        items,
        generated: [
          { as: `LLFA-SIM-F03A_QTG_${q}_${sim.split('-')[0]}_${tag}.pdf`, b64: bytesToB64(pdf) },
          { as: `QTG_check_results_${q}.json`, text: JSON.stringify(results, null, 1) },
        ],
        f09: { work: `QTG Run (${q})`, comments: d.comments || (bs.fail ? 'Completed - see QTG report' : 'Satisfied'), done_by: user.short_name },
      });
      toast(`QTG ${q} check filed as ${rid(r.record_id)} · ${r.files} files sealed`);
      onDone(); onClose();
      openRecord(r.record_id, toast);
    } catch (e) { setErr(e.message); setBusy(''); }
  };
  const ready = run && !bs.blockers.length;
  return (
    <Modal wide title={`Check a QTG run · ${sim}`} sub="NyaPlane run folder → quarter → check against the approved MQTG → report filed with the run files" onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Close</button>, run && <button class="btn" disabled={!!busy} onClick={doPreview}>Preview report</button>, run && <button class="btn primary" disabled={!ready || !!busy} onClick={file}>Generate report and file {q}</button>]}>
      <Err msg={err} />
      <div class="checkrun">
        <section>
          <h4>1 · Run folder</h4>
          <button class="btn" disabled={!!busy} onClick={choose}>{scan ? 'Choose a different folder…' : 'Choose QTG run folder…'}</button>
          {scan && <p class="small">{scan.name}: {scan.summary.reportOnly ? <>{scan.summary.plots} QTG reports, no raw data (FRS checks the reports; tests without a full Result Analysis need your plot review)</> : <>{scan.summary.data} data files, {scan.summary.plots} QTG reports</>}, files dated {fmt(scan.summary.from)} – {fmt(scan.summary.to)}</p>}
          {!cur && <p class="small warntext">No approved MQTG is filed for {sim} yet: the check will use the MQTG data in the run folder. File it under "Approved MQTG" first if you can.</p>}
        </section>
        {scan && (
          <section>
            <h4>2 · Quarter</h4>
            <div class="seg">{['Q1', 'Q2', 'Q3', 'Q4'].map((x) => <button class={q === x ? 'on' : ''} onClick={() => { setQ(x); setRun(null); }}>{x} <span class="tiny">({(plan[x] || []).length})</span></button>)}</div>
            <p class="small muted">{q ? `${(plan[q] || []).map((t) => t.ref).join(', ')}` : 'Choose the quarter this run is for.'}</p>
            <button class="btn primary" disabled={!q || !!busy} onClick={check}>{run ? `Check ${q} again` : `Check ${q || 'the quarter'}`}</button>
          </section>
        )}
        {busy && <p class="muted">{busy}</p>}
        {run && (
          <section>
            <h4>3 · Results · {q}</h4>
            {run.flags.length > 0 && (
              <div class="findings">{run.flags.map(([s, t]) => <div><Pill kind={s === 'FLAG' ? 'warn' : 'caution'}>{s}</Pill> {t}</div>)}
                {run.flags.some((f) => f[0] === 'CHECK') && <label class="f check" style={{ marginTop: 6 }}><input type="checkbox" checked={ack} onChange={(e) => setAck(e.currentTarget.checked)} /><span>Run-level CHECK items reviewed</span></label>}
              </div>
            )}
            <div class="tablewrap"><table class="log">
              <thead><tr><th>No.</th><th>QTG ref.</th><th>Test</th><th>NyaPlane</th><th>Record check</th><th>CS-FSTD result</th><th>Notes</th></tr></thead>
              <tbody>{run.rows.map((r) => {
                const x = rowResult(run, r, dec);
                return (
                  <tr>
                    <td>{r.no}</td><td class="mono">{r.csRef}</td><td>{r.desc}<div class="tiny muted">{r.cfg}</div></td>
                    <td>{r.q ? <Pill kind={r.q.success ? 'go' : 'warn'}>{r.q.success ? 'Successful' : r.q.failed ? 'NOT successful' : 'Not stated'}</Pill> : '-'}</td>
                    <td><Pill kind={RES[r.status]}>{r.status}</Pill></td>
                    <td>{x ? <Pill kind={RES[x.res] || 'off'}>{x.res}{x.decided ? '*' : ''}</Pill> : '-'}</td>
                    <td class="small">{r.notes.concat(r.p2?.notes || []).join(' ')}
                      {needsDecision(r) && (
                        <div class="row" style={{ marginTop: 4 }}>
                          <select class="i" style={{ width: 120 }} value={dec[r.no]?.res || ''} onChange={(e) => setDec({ ...dec, [r.no]: { ...dec[r.no], res: e.currentTarget.value } })}><option value="">Decision…</option><option>PASS</option><option>FAIL</option></select>
                          <input class="i grow" placeholder="Reason: what you compared and why" value={dec[r.no]?.note || ''} onInput={(e) => setDec({ ...dec, [r.no]: { ...dec[r.no], note: e.currentTarget.value } })} />
                        </div>
                      )}
                      {(r.p2?.checks || []).length > 0 && <details><summary class="tiny">{r.p2.checks.length} tolerance check(s)</summary>
                        <table class="mini"><tbody>{r.p2.checks.map((c) => <tr><td>{c.label}</td><td>{c.tolTxt}</td><td>{c.m}</td><td>{c.q}</td><td>{c.dev}</td><td>{c.kind === 'info' ? 'info' : c.pass ? 'within' : <b class="warntext">OUTSIDE</b>}</td></tr>)}</tbody></table>
                      </details>}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table></div>
            <p class="small"><b>{bs.tests} tests: {bs.pass} pass, {bs.fail} fail, {bs.review} review, {bs.invalid} invalid.</b> {bs.fail ? 'Raise a defect (F08) for each failed test and enter its number below.' : ''}</p>
            {bs.blockers.length > 0 && <div class="errbox">{bs.blockers.map((b) => <div>{b}</div>)}</div>}
          </section>
        )}
        {run && (
          <section>
            <h4>4 · Details for the report</h4>
            <div class="form3">
              <Field label="Date of the run"><input class="i" type="date" value={d.date} max={todayIso()} onChange={(e) => setF('date')(e.currentTarget.value)} /></Field>
              <Field label="Purpose"><Select value={d.purpose} onChange={setF('purpose')} options={['Recurrent QTG (quarterly block)', 'Repeat after failed test', 'Investigation / after a change', 'Other'].map((x) => [x, x])} /></Field>
              <Field label="Run label"><Input value={d.label} onInput={setF('label')} placeholder="e.g. Run 1" /></Field>
              <Field label="Test mode"><Input value={d.testMode} onInput={setF('testMode')} /></Field>
              <Field label="CoQ / UAC valid to"><Input value={d.coq} onInput={setF('coq')} /></Field>
              <Field label={`Subjective tests (${q}) ref.`}><Input value={d.subjRef} onInput={setF('subjRef')} placeholder="form and date" /></Field>
              {bs.fail > 0 && <Field label="Defect ref. (F08)"><Input value={d.f08Ref} onInput={setF('f08Ref')} /></Field>}
              <Field label="Note on the run" full><Input value={d.note} onInput={setF('note')} placeholder={d.purpose === 'Recurrent QTG (quarterly block)' ? 'optional' : 'reason for this run'} /></Field>
              <Field label="F09 comment" full><Input value={d.comments} onInput={setF('comments')} placeholder={bs.fail ? 'Completed - see QTG report' : 'Satisfied'} /></Field>
            </div>
            {cands.map((c) => <label class="f check"><input type="checkbox" checked={sel.includes(c.id)} onChange={() => setSel(sel.includes(c.id) ? sel.filter((x) => x !== c.id) : [...sel, c.id])} /><span>Closes: {c.title}</span></label>)}
            <p class="small muted">Filed: the generated report (LLFA-SIM-F03A and check record), the results file, and from the run folder the data and NyaPlane report of each {q} test and the test-definition files. Each file is fingerprinted and set read-only.</p>
          </section>
        )}
        {preview && <iframe class="pdfprev" src={preview} title="Report preview" />}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------ page
export default function Qtg({ embedded, sim: simProp, onChanged }) {
  const { sims, sim: ctxSim, today } = useApp();
  const sim = simProp || ctxSim;
  const simRow = sims.find((s) => s.id === sim) || sims[0];
  const { dev } = devFor(sim);
  const startMonth = Number((simRow.qyear_start || '06-01').slice(0, 2));
  const curY = Number(today.slice(0, 4));
  const curM = Number(today.slice(5, 7));
  const [qy, setQy] = useState(curM >= startMonth ? curY : curY - 1);
  const [tab, setTab] = useState('quarters');
  const [checkFor, setCheckFor] = useState(null);
  const runs = useData('qtg_list', { sim });
  const mq = useData('mqtg_current', { sim });
  const t1 = useData('tasks_year', { sim, year: qy });
  const t2 = useData('tasks_year', { sim, year: qy + 1 });
  const plan = qtgPlan(sim);
  const reload = () => { runs.reload(); mq.reload(); t1.reload(); t2.reload(); onChanged?.(); };
  const tasks = [...(t1.data?.tasks || []), ...(t2.data?.tasks || [])].filter((t) => t.code === 'QTG');
  const qStart = `${qy}-${String(startMonth).padStart(2, '0')}-01`;
  const qEnd = `${qy + 1}-${String(startMonth).padStart(2, '0')}-01`;
  if (!dev) return <div class="page"><Err msg={`No QTG configuration for ${sim}.`} /></div>;
  const quarters = ['Q1', 'Q2', 'Q3', 'Q4'].map((q, k) => {
    const months = [0, 1, 2].map((j) => (startMonth - 1 + k * 3 + j) % 12);
    const label = `${MONTHS[months[0]].slice(0, 3)} – ${MONTHS[months[2]].slice(0, 3)}`;
    const task = tasks.find((t) => t.title.includes(` ${q} `) && t.month >= qStart.slice(0, 7) && t.month < qEnd.slice(0, 7));
    const filed = (runs.data || []).filter((r) => r.linked_id === q && r.activity_date >= qStart && r.activity_date < qEnd);
    const last = filed[0];
    let notes = {};
    try { notes = JSON.parse(last?.notes || '{}'); } catch {}
    const block = (notes.blocks || []).find((b) => b.block === q);
    const endMonth = `${startMonth - 1 + k * 3 + 2 >= 12 ? qy + 1 : qy}-${String(((startMonth - 1 + k * 3 + 2) % 12) + 1).padStart(2, '0')}`;
    const beforeStart = !task && endMonth < (t1.data?.programme_start || '');
    const st = last || task?.status === 'done' ? 'done' : beforeStart ? 'none' : task?.status === 'na' ? 'na' : task && task.due_date < today ? 'over' : task && task.window_start <= today ? 'open' : 'future';
    return { q, label, task, filed, last, block, st };
  });
  return (
    <div class={embedded ? '' : 'page'}>
      <div class={embedded ? 'tabhead' : 'head'}>
        <div>{embedded ? <h2 style={{ margin: 0 }}>QTG by quarter</h2> : <h1>QTG</h1>}<p class="small muted" style={{ margin: '2px 0 0' }}>Each quarter runs its own block of MQTG tests. Choose the quarter's QTG folder (the NyaPlane reports, with the raw data if you have it), choose the quarter, and FRS checks it against the approved MQTG, makes the report and files it.</p></div>
        <div class="row">
          <div class="stepper"><button class="btn sm" onClick={() => setQy(qy - 1)} aria-label="Previous qualification year">‹</button><b>{qy}/{String((qy + 1) % 100).padStart(2, '0')}</b><button class="btn sm" onClick={() => setQy(qy + 1)} aria-label="Next qualification year">›</button></div>
          <div class="seg"><button class={tab === 'quarters' ? 'on' : ''} onClick={() => setTab('quarters')}>Quarters</button><button class={tab === 'mqtg' ? 'on' : ''} onClick={() => setTab('mqtg')}>Approved MQTG {mq.data ? '' : '·  not filed'}</button></div>
          <button class="btn primary" onClick={() => setCheckFor({ q: '' })}>Check a QTG run…</button>
        </div>
      </div>
      {tab === 'mqtg' && <MqtgPanel sim={sim} dev={dev} cur={mq.data} reload={reload} />}
      {tab === 'quarters' && (
        <div class="quarters">
          {quarters.map((Q) => (
            <section class={`quarter st-${Q.st}`}>
              <header>
                <div><b>{Q.q}</b> <span class="muted small">{Q.label}</span></div>
                <span class={`qst st-${Q.st}`}>{{ done: 'Check filed', over: 'Overdue', open: 'Due this quarter', na: 'N/A', future: 'Not yet due', none: 'Before checklist start' }[Q.st]}</span>
              </header>
              {Q.task && <div class="small muted">Due {dmy(Q.task.due_date)}</div>}
              {Q.last ? (
                <div class="small qrun">
                  Filed {dmy(Q.last.activity_date)} · {rid(Q.last.id)}
                  <button class="btn ghost sm" onClick={async () => { const p = await call('record_path', { id: Q.last.id }); reveal(p.path); }}>Open folder</button>
                  {Q.block && <div>{Q.block.pass != null ? <><Pill kind="go">{Q.block.pass} PASS</Pill>{Q.block.fail ? <Pill kind="warn">{Q.block.fail} FAIL</Pill> : ''}</> : Object.entries(Q.block.counts).map(([k, v]) => <Pill kind={RES[k] || 'off'}>{v} {k}</Pill>)}</div>}
                </div>
              ) : (
                <button class="btn primary sm" style={{ margin: '8px 0' }} onClick={() => setCheckFor({ q: Q.q })}>Check & file {Q.q}…</button>
              )}
              <table class="qtests">
                <tbody>
                  {(plan[Q.q] || []).map((t) => {
                    const r = Q.block?.results?.find((x) => x.test === t.test || (x.ref === t.ref && Q.block.results.filter((y) => y.ref === t.ref).length === 1));
                    const res = r ? (r.result || r.status) : null;
                    return (
                      <tr>
                        <td class="mono">{t.ref}</td>
                        <td>{t.test}</td>
                        <td class="right">{res ? <Pill kind={RES[res] || 'off'}>{res}</Pill> : Q.last ? <span class="tiny muted">see report</span> : <span class="tiny muted">not run</span>}</td>
                      </tr>
                    );
                  })}
                  {!(plan[Q.q] || []).length && <tr><td class="muted small">No test plan for this simulator.</td></tr>}
                </tbody>
              </table>
              {Q.last && <button class="btn ghost sm" onClick={() => setCheckFor({ q: Q.q })}>File another {Q.q} check</button>}
            </section>
          ))}
        </div>
      )}
      <Err msg={runs.error || t1.error || mq.error} />
      {checkFor && <CheckRun sim={sim} dev={dev} cur={mq.data} startMonth={startMonth} quarter={checkFor.q} onClose={() => setCheckFor(null)} onDone={reload} />}
    </div>
  );
}
