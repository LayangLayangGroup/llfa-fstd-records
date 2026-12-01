import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call, pick, reveal } from '../api.js';
import { useApp, useData, Err, Field, Input, Select, SimSwitch, Pill, dmy, rid, bytes, todayIso } from '../ui.jsx';

function FileRun({ taskId, onDone }) {
  const { sim, user, toast, sims } = useApp();
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ date: todayIso(), block: '', comments: '' });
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
      const blocks = i.blocks.filter((b) => b.tests > 0);
      const allOk = blocks.every((b) => !b.attention.length);
      setF({ date: m && m[1] <= todayIso() ? m[1] : todayIso(), block: blocks.length === 1 ? blocks[0].block : '', comments: allOk ? 'Satisfied' : 'Completed - see QTG report' });
    } catch (e) { setErr(e.message); setInfo(null); }
  };
  useEffect(() => {
    if (!info) return;
    call('task_candidates', { sim, rtype: 'QTG', date: f.date }).then((c) => { setCands(c); setSel(taskId ? [taskId] : c[0] ? [c[0].id] : []); }).catch(() => {});
  }, [info, f.date, sim]);
  const mismatch = info?.device && info.device !== sim;
  const submit = async () => {
    setBusy(true);
    setErr('');
    try {
      if (!f.block) throw new Error('Choose which quarterly block this run is filed for');
      const r = await call('qtg_file', { sim, folder: info.folder, date: f.date, block: f.block, comments: f.comments, task_ids: sel, f09: { work: `QTG Run (${f.block})`, comments: f.comments, done_by: user.short_name } });
      toast(`QTG run filed as ${rid(r.record_id)} · ${r.files} files sealed`);
      setInfo(null);
      onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div class="sheet pad">
      <div class="row"><div class="grow"><h3 style={{ margin: 0 }}>File a QRT run</h3><p class="small muted" style={{ margin: '2px 0 0' }}>Choose the run folder that QRT archived. The whole folder is copied, every file fingerprinted, and the F03A draft, plots and data kept together.</p></div><button class="btn primary" onClick={choose}>Choose run folder…</button></div>
      <Err msg={err} />
      {info && (
        <div style={{ marginTop: 12 }}>
          {mismatch && <div class="errbox">This run is for {info.device}. Switch to that simulator before filing.</div>}
          <dl class="kv">
            <dt>Folder</dt><dd>{info.name}</dd>
            <dt>Device</dt><dd>{info.device}</dd>
            <dt>Tool</dt><dd>{info.tool} · {info.purpose}</dd>
            <dt>MQTG reference</dt><dd>{info.mqtg ? `${info.mqtg.identical} of ${info.mqtg.total} reference files identical${info.mqtg.different ? `, ${info.mqtg.different} different` : ''}${info.mqtg.missing ? `, ${info.mqtg.missing} missing` : ''}` : 'Not stated'}</dd>
            <dt>Files</dt><dd>{info.files} files, {bytes(info.bytes)}{info.has_f03a ? ' · F03A draft included' : ' · no F03A draft found'}</dd>
          </dl>
          <div class="tablewrap" style={{ marginTop: 10 }}><table class="log"><thead><tr><th>Block</th><th>Tests</th><th>Result</th><th>Needs attention</th></tr></thead><tbody>
            {info.blocks.map((b) => <tr><td><b>{b.block}</b></td><td class="num">{b.tests}</td><td>{Object.entries(b.counts).map(([k, v]) => <Pill kind={k === 'OK' ? 'go' : k === 'CHECK' ? 'caution' : 'warn'}>{v} {k}</Pill>)}</td><td class="small">{b.attention.map((a) => `${a.ref} ${a.test} (${a.status}/${a.result})`).join('; ') || '-'}</td></tr>)}
          </tbody></table></div>
          <div class="form3" style={{ marginTop: 12 }}>
            <Field label="Date of the run"><input class="i" type="date" value={f.date} max={todayIso()} onChange={(e) => setF({ ...f, date: e.currentTarget.value })} /></Field>
            <Field label="Filed for block" hint="The quarterly block this run covers"><Select value={f.block} onChange={(v) => setF({ ...f, block: v })} options={[['', 'Choose…'], ...info.blocks.map((b) => [b.block, `${b.block} (${b.tests} tests)`])]} /></Field>
            <Field label="F09 comment"><Input value={f.comments} onInput={(v) => setF({ ...f, comments: v })} /></Field>
          </div>
          <h3>Checklist item</h3>
          {cands.length === 0 && <p class="small muted">No open QTG checklist item matches this date.</p>}
          {cands.map((c) => <label class="f check"><input type="checkbox" checked={sel.includes(c.id)} onChange={() => setSel(sel.includes(c.id) ? sel.filter((x) => x !== c.id) : [...sel, c.id])} /><span>{c.title}</span></label>)}
          <div class="row" style={{ marginTop: 12 }}><button class="btn primary" disabled={busy || mismatch} onClick={submit}>File QTG run</button><span class="small muted">Credited QTG runs must use TRC's original models and profiles.</span></div>
        </div>
      )}
    </div>
  );
}

export default function Qtg({ params }) {
  const { sims, sim, setSim, toast } = useApp();
  const [tab, setTab] = useState('file');
  const { data, reload } = useData('qtg_list', { sim });
  return (
    <div class="page">
      <div class="head">
        <div><h1>QTG</h1><p>Run the QTG Review Tool, then file the archived run folder against the quarterly checklist item.</p></div>
        <div class="tools">
          <SimSwitch sims={sims} value={sim} onChange={setSim} />
          <div class="seg"><button class={tab === 'file' ? 'on' : ''} onClick={() => setTab('file')}>File runs</button><button class={tab === 'qrt' ? 'on' : ''} onClick={() => setTab('qrt')}>QTG Review Tool</button></div>
        </div>
      </div>
      {tab === 'qrt' && (
        <>
          <p class="small muted">This is QRT, unchanged, running inside FRS. Archive the run in QRT as usual, then use File runs to put the archived folder on record.</p>
          <iframe class="qrtframe" src="qrt/QRT.html" title="QTG Review Tool" />
        </>
      )}
      {tab === 'file' && (
        <>
          <FileRun taskId={params.task} onDone={reload} />
          <h2>QTG runs on file <span class="sub">{sim}</span></h2>
          <div class="tablewrap"><table class="log"><thead><tr><th>Record</th><th>Date</th><th>Block</th><th>Run folder</th><th>Result</th><th /></tr></thead><tbody>
            {data?.length === 0 && <tr><td colSpan={6} class="empty">No QTG runs filed for this simulator yet.</td></tr>}
            {data?.map((r) => {
              let n = {};
              try { n = JSON.parse(r.notes || '{}'); } catch {}
              const b = (n.blocks || []).find((x) => x.block === r.linked_id);
              return (
                <tr>
                  <td>{rid(r.id)}</td><td class="nowrap">{dmy(r.activity_date)}</td><td><b>{r.linked_id}</b></td><td class="small">{r.orig_name}</td>
                  <td>{b ? Object.entries(b.counts).map(([k, v]) => <Pill kind={k === 'OK' ? 'go' : 'caution'}>{v} {k}</Pill>) : ''}</td>
                  <td class="right"><button class="btn sm" onClick={async () => { const p = await call('record_path', { id: r.id }); reveal(p.path); }}>Open folder</button></td>
                </tr>
              );
            })}
          </tbody></table></div>
        </>
      )}
    </div>
  );
}
