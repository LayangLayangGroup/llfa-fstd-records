// QTG by quarter: the tests planned for each quarter of the qualification year,
// the run filed for it, and each test's result.
import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call, pick, reveal } from '../api.js';
import { useApp, useData, Err, Modal, Field, Input, Select, Pill, dmy, rid, bytes, todayIso, MONTHS } from '../ui.jsx';
import { ensureQrtProfile, qtgPlan } from '../qrtprofile.js';

const RES = { OK: 'go', PASS: 'go', CHECK: 'caution', FAIL: 'warn', FLAG: 'warn' };

function FileRunModal({ sim, block, onClose, onDone }) {
  const { user, toast } = useApp();
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ date: todayIso(), block, comments: '' });
  const [cands, setCands] = useState([]);
  const [sel, setSel] = useState([]);
  const choose = async () => {
    setErr('');
    const p = await pick({ directory: true, title: 'QRT run folder (contains QRT_run_record.json)' });
    if (!p) return;
    try {
      const i = await call('qtg_inspect', { folder: p });
      setInfo(i);
      const m = /(\d{4}-\d{2}-\d{2})/.exec(i.name || '');
      const b = i.blocks.find((x) => x.block === block);
      const ok = b ? !b.attention.length : false;
      setF({ date: m && m[1] <= todayIso() ? m[1] : todayIso(), block, comments: ok ? 'Satisfied' : 'Completed - see QTG report' });
    } catch (e) { setErr(e.message); setInfo(null); }
  };
  useEffect(() => {
    if (!info) return;
    call('task_candidates', { sim, rtype: 'QTG', date: f.date }).then((c) => { setCands(c); setSel(c.filter((x) => x.title.includes(` ${block} `)).slice(0, 1).map((x) => x.id)); }).catch(() => {});
  }, [info, f.date]);
  const b = info?.blocks.find((x) => x.block === f.block);
  const mismatch = info?.device && info.device !== sim;
  const submit = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await call('qtg_file', { sim, folder: info.folder, date: f.date, block: f.block, comments: f.comments, task_ids: sel, f09: { work: `QTG Run (${f.block})`, comments: f.comments, done_by: user.short_name } });
      toast(`QTG ${f.block} run filed as ${rid(r.record_id)} · ${r.files} files sealed`);
      onDone();
      onClose();
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal wide title={`File the ${block} QTG run`} sub={`${sim} · choose the run folder that QRT archived; every file is copied and fingerprinted`} onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, info && <button class="btn primary" disabled={busy || mismatch || !b} onClick={submit}>File {f.block} run</button>]}>
      <Err msg={err} />
      <button class="btn" onClick={choose}>{info ? 'Choose a different folder…' : 'Choose run folder…'}</button>
      {!info && <p class="small muted" style={{ marginTop: 8 }}>Choose the folder QRT made when you pressed Archive, for example <b>QTG Review Tool\TRC5000_2026-11-20_1221_Run</b>. Picking a folder inside it, or the folder that holds it, also works.</p>}
      {info && (
        <div style={{ marginTop: 12 }}>
          {mismatch && <div class="errbox">This run is for {info.device}, not {sim}.</div>}
          {!b && <div class="errbox">This run has no {block} block. Run the {block} tests in QRT first.</div>}
          <dl class="kv">
            <dt>Folder</dt><dd>{info.name}</dd>
            <dt>Tool</dt><dd>{info.tool}</dd>
            <dt>MQTG reference</dt><dd>{info.mqtg ? `${info.mqtg.identical} of ${info.mqtg.total} reference files identical` : 'Not stated'}</dd>
            <dt>Files</dt><dd>{info.files} files, {bytes(info.bytes)}{info.has_f03a ? ' · F03A draft included' : ''}</dd>
            {b && <><dt>{block} result</dt><dd>{Object.entries(b.counts).map(([k, v]) => <Pill kind={RES[k] || 'off'}>{v} {k}</Pill>)} {b.attention.length ? <span class="small">needs attention: {b.attention.map((a) => a.test).join(', ')}</span> : ''}</dd></>}
          </dl>
          <div class="form3" style={{ marginTop: 12 }}>
            <Field label="Date of the run"><input class="i" type="date" value={f.date} max={todayIso()} onChange={(e) => setF({ ...f, date: e.currentTarget.value })} /></Field>
            <Field label="F09 comment" full><Input value={f.comments} onInput={(v) => setF({ ...f, comments: v })} /></Field>
          </div>
          {cands.map((c) => <label class="f check"><input type="checkbox" checked={sel.includes(c.id)} onChange={() => setSel(sel.includes(c.id) ? sel.filter((x) => x !== c.id) : [...sel, c.id])} /><span>Closes: {c.title}</span></label>)}
        </div>
      )}
    </Modal>
  );
}

export default function Qtg({ params = {}, embedded, sim: simProp, onChanged }) {
  const { sims, sim: ctxSim, toast, today } = useApp();
  const sim = simProp || ctxSim;
  const simRow = sims.find((s) => s.id === sim) || sims[0];
  const startMonth = Number((simRow.qyear_start || '06-01').slice(0, 2));
  const curY = Number(today.slice(0, 4));
  const curM = Number(today.slice(5, 7));
  const [qy, setQy] = useState(curM >= startMonth ? curY : curY - 1);
  const [tab, setTab] = useState('quarters');
  const [qrtKey, setQrtKey] = useState(0);
  const [fileFor, setFileFor] = useState(null);
  const runs = useData('qtg_list', { sim });
  const t1 = useData('tasks_year', { sim, year: qy });
  const t2 = useData('tasks_year', { sim, year: qy + 1 });
  const [profReady, setProfReady] = useState(false);
  const [profErr, setProfErr] = useState('');
  useEffect(() => { ensureQrtProfile().then(() => setProfReady(true)).catch((e) => { setProfErr(e.message); setProfReady(true); }); }, []);
  const plan = profReady ? qtgPlan(sim) : {};
  const reload = () => { runs.reload(); t1.reload(); t2.reload(); onChanged?.(); };
  const tasks = [...(t1.data?.tasks || []), ...(t2.data?.tasks || [])].filter((t) => t.code === 'QTG');
  const qStart = `${qy}-${String(startMonth).padStart(2, '0')}-01`;
  const qEnd = `${qy + 1}-${String(startMonth).padStart(2, '0')}-01`;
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
        <div>{embedded ? <h2 style={{ margin: 0 }}>QTG by quarter</h2> : <h1>QTG</h1>}<p class="small muted" style={{ margin: '2px 0 0' }}>Each quarter runs its own block of tests from the MQTG (plan from the QRT profile). Credited runs use TRC's original models and profiles only.</p></div>
        <div class="row">
          <div class="stepper"><button class="btn sm" onClick={() => setQy(qy - 1)} aria-label="Previous qualification year">‹</button><b>{qy}/{String((qy + 1) % 100).padStart(2, '0')}</b><button class="btn sm" onClick={() => setQy(qy + 1)} aria-label="Next qualification year">›</button></div>
          <div class="seg"><button class={tab === 'quarters' ? 'on' : ''} onClick={() => setTab('quarters')}>Quarters</button><button class={tab === 'qrt' ? 'on' : ''} onClick={() => setTab('qrt')}>QTG Review Tool</button></div>
        </div>
      </div>
      {tab === 'qrt' && (
        <>
          <div class="row small" style={{ marginBottom: 8 }}>
            <span class="grow muted">QRT, unchanged, running inside FRS with the LLFA profile (quarter allocation for both simulators). Archive the run in QRT, then come back to Quarters and file it.</span>
            <button class="btn sm" onClick={async () => { if (!confirm('Load the LLFA profile into QRT again? Changes made to the profile inside FRS are replaced. Export them from QRT first if you want to keep them.')) return; try { await ensureQrtProfile(true); setQrtKey((k) => k + 1); toast('LLFA profile loaded into QRT'); } catch (e) { toast(e.message, true); } }}>Reload LLFA profile</button>
          </div>
          {profErr && <Err msg={profErr} />}
          {profReady && <iframe key={qrtKey} class="qrtframe" src="qrt/QRT.html" title="QTG Review Tool" />}
        </>
      )}
      {tab === 'quarters' && (
        <div class="quarters">
          {quarters.map((Q) => (
            <section class={`quarter st-${Q.st}`}>
              <header>
                <div><b>{Q.q}</b> <span class="muted small">{Q.label}</span></div>
                <span class={`qst st-${Q.st}`}>{{ done: 'Run filed', over: 'Overdue', open: 'Due this quarter', na: 'N/A', future: 'Not yet due', none: 'Before checklist start' }[Q.st]}</span>
              </header>
              {Q.task && <div class="small muted">Due {dmy(Q.task.due_date)}</div>}
              {Q.last ? (
                <div class="small qrun">
                  Filed {dmy(Q.last.activity_date)} · {rid(Q.last.id)}
                  <button class="btn ghost sm" onClick={async () => { const p = await call('record_path', { id: Q.last.id }); reveal(p.path); }}>Open folder</button>
                  {Q.block && <div>{Object.entries(Q.block.counts).map(([k, v]) => <Pill kind={RES[k] || 'off'}>{v} {k}</Pill>)}</div>}
                </div>
              ) : (
                <button class="btn primary sm" style={{ margin: '8px 0' }} onClick={() => setFileFor(Q.q)}>File {Q.q} run…</button>
              )}
              <table class="qtests">
                <tbody>
                  {(plan[Q.q] || []).map((t) => {
                    const r = Q.block?.results?.find((x) => x.test === t.test || (x.ref === t.ref && Q.block.results.filter((y) => y.ref === t.ref).length === 1));
                    const res = r ? (r.result && r.result !== 'PASS' ? r.result : r.status) : null;
                    return (
                      <tr>
                        <td class="mono">{t.ref}</td>
                        <td>{t.test}</td>
                        <td class="right">{res ? <Pill kind={RES[res] || 'off'}>{res}</Pill> : Q.last ? <span class="tiny muted">see run</span> : <span class="tiny muted">not run</span>}</td>
                      </tr>
                    );
                  })}
                  {!(plan[Q.q] || []).length && <tr><td class="muted small">No test plan for this simulator.</td></tr>}
                </tbody>
              </table>
              {Q.last && <button class="btn ghost sm" onClick={() => setFileFor(Q.q)}>File another {Q.q} run</button>}
            </section>
          ))}
        </div>
      )}
      <Err msg={runs.error || t1.error} />
      {fileFor && <FileRunModal sim={sim} block={fileFor} onClose={() => setFileFor(null)} onDone={reload} />}
    </div>
  );
}
