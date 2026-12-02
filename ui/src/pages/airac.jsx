import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call, pick } from '../api.js';
import { useApp, useData, Err, Modal, Field, Input, Area, Select, dmy, rid, baseName, todayIso } from '../ui.jsx';
import { openRecord } from '../formsui.jsx';

export function AiracModal({ sim, task, onClose, onDone }) {
  const { toast, user } = useApp();
  const [cycle, setCycle] = useState(task?.period_key || '');
  const [date, setDate] = useState(todayIso());
  const [notes, setNotes] = useState('Navigraph navigation data updated on the IOS / visual PCs');
  const [path, setPath] = useState('');
  const [addLine, setAddLine] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(null);
  useEffect(() => {
    call('airac_info').then((i) => {
      setInfo(i);
      if (!cycle) setCycle(i.current.cycle);
    });
  }, []);
  const submit = async () => {
    setBusy(true);
    setErr('');
    try {
      const cands = await call('task_candidates', { sim, rtype: 'AIRAC', date });
      const t = task || cands.find((c) => c.period_key === cycle);
      const r = await call('airac_record', { sim, cycle, installed_on: date, notes, path: path || undefined, task_ids: t ? [t.id] : [], f09: addLine ? { work: `AIRAC Update (Cycle ${cycle})`, done_by: user.short_name, comments: 'Satisfied' } : undefined });
      toast(`AIRAC ${cycle} recorded for ${sim}${r.tasks_done.length ? ' · checklist item closed' : ''}`);
      onDone?.();
      onClose();
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };
  const options = info ? [info.current, ...info.upcoming.slice(0, 1)].map((c) => [c.cycle, `${c.cycle} - effective ${dmy(c.effective)}`]) : [];
  if (cycle && !options.find((o) => o[0] === cycle)) options.unshift([cycle, cycle]);
  return (
    <Modal title="Record AIRAC update" sub={`${sim} · the navigation data cycle loaded on the simulator`} onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={busy || !cycle} onClick={submit}>Record update</button>]}>
      <Err msg={err} />
      <div class="form">
        <Field label="AIRAC cycle"><Select value={cycle} onChange={setCycle} options={options} /></Field>
        <Field label="Date loaded"><input class="i" type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.currentTarget.value)} /></Field>
        <Field label="Evidence (optional)" full hint="Screenshot of the Navigraph / X-Plane cycle page">
          <div class="row"><button class="btn" onClick={async () => { const p = await pick({ title: 'AIRAC evidence', filters: [{ name: 'Image or PDF', extensions: ['png', 'jpg', 'jpeg', 'pdf'] }] }); if (p) setPath(Array.isArray(p) ? p[0] : p); }}>Choose file…</button><span class="small muted">{path ? baseName(path) : 'None'}</span></div>
        </Field>
        <Field label="Notes" full><Area value={notes} onInput={setNotes} rows={2} /></Field>
      </div>
      <label class="f check" style={{ marginTop: 10 }}><input type="checkbox" checked={addLine} onChange={(e) => setAddLine(e.currentTarget.checked)} /><span>Add "AIRAC Update (Cycle {cycle})" to the F09</span></label>
    </Modal>
  );
}

export default function Airac({ embedded, sim: simProp, onChanged }) {
  const { sims, toast } = useApp();
  const { data, reload, error } = useData('airac_info', {});
  const [modal, setModal] = useState(null);
  const done = () => { reload(); onChanged?.(); };
  const bySim = (data?.by_sim || []).filter((s) => !simProp || s.sim_id === simProp);
  const hist = (data?.history || []).filter((a) => !simProp || a.sim_id === simProp);
  return (
    <div class={embedded ? '' : 'page'}>
      <div class={embedded ? 'tabhead' : 'head'}>
        <div>{embedded ? <h2 style={{ margin: 0 }}>AIRAC navigation data</h2> : <h1>AIRAC navigation data</h1>}<p class="small muted" style={{ margin: '2px 0 0' }}>Cycles change every 28 days. Record each Navigraph update; the item opens 7 days before the effective date.</p></div>
        {simProp && <button class="btn primary" onClick={() => setModal(simProp)}>Record update</button>}
      </div>
      <Err msg={error} />
      {data && (
        <>
          <div class={simProp ? '' : 'split'}>
            {bySim.map((s) => {
              const ok = s.last_cycle === data.current.cycle;
              return (
                <section class="annun">
                  <div class="title"><b>{s.sim_id}</b><span>{sims.find((x) => x.id === s.sim_id)?.short}</span>{!simProp && <button class="go-link" onClick={() => setModal(s.sim_id)}>Record update</button>}</div>
                  <div class="cells">
                    <div class={`cell big ${ok ? 'go' : 'caution'}`}>AIRAC {data.current.cycle}<small>{ok ? `Loaded ${dmy(s.last_installed)}` : 'Not recorded as loaded'}</small></div>
                    <div class="cell info">Last loaded<small>{s.last_cycle || 'None'}</small></div>
                    <div class="cell info">Next {data.upcoming[0]?.cycle}<small>{dmy(data.upcoming[0]?.effective)}</small></div>
                  </div>
                </section>
              );
            })}
          </div>
          <h3>Coming cycles</h3>
          <div class="tablewrap"><table class="log"><thead><tr><th>Cycle</th><th>Effective</th></tr></thead><tbody>
            <tr><td><b>{data.current.cycle}</b> <span class="small muted">in force</span></td><td>{dmy(data.current.effective)}</td></tr>
            {data.upcoming.slice(0, 4).map((c) => <tr><td>{c.cycle}</td><td>{dmy(c.effective)}</td></tr>)}
          </tbody></table></div>
          <h3>Update history</h3>
          <div class="tablewrap"><table class="log"><thead><tr>{!simProp && <th>Simulator</th>}<th>Cycle</th><th>Effective</th><th>Loaded</th><th>By</th><th>Notes</th><th>Evidence</th></tr></thead><tbody>
            {hist.length === 0 && <tr><td colSpan={7} class="empty">No AIRAC updates recorded yet.</td></tr>}
            {hist.map((a) => <tr>{!simProp && <td>{a.sim_id}</td>}<td>{a.cycle}</td><td>{dmy(a.effective)}</td><td>{dmy(a.installed_on)}</td><td>{a.created_by}</td><td class="small">{a.notes}</td><td>{a.record_id ? <button class="btn ghost sm" onClick={() => openRecord(a.record_id, toast)}>{rid(a.record_id)}</button> : <span class="muted small">-</span>}</td></tr>)}
          </tbody></table></div>
        </>
      )}
      {modal && <AiracModal sim={modal} onClose={() => setModal(null)} onDone={done} />}
    </div>
  );
}
