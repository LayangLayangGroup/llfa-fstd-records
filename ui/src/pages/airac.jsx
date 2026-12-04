import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call, pick } from '../api.js';
import { useApp, useData, Err, Modal, Field, Input, Area, Select, dmy, rid, baseName, todayIso } from '../ui.jsx';
import { openRecord } from '../formsui.jsx';

export function AiracModal({ sim, task, onClose, onDone }) {
  const { toast, user } = useApp();
  const [cycle, setCycle] = useState(task?.period_key || '');
  const [date, setDate] = useState(todayIso());
  const pickCycle = (c) => { setCycle(c); const e = info?.cycles?.find((x) => x.cycle === c)?.effective; if (e && c !== info.current.cycle && e < todayIso()) setDate(e); else setDate(todayIso()); };
  const [notes, setNotes] = useState('Navigraph navigation data updated on the IOS / visual PCs');
  const [path, setPath] = useState('');
  const [addLine, setAddLine] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(null);
  useEffect(() => {
    call('airac_info').then((i) => {
      setInfo(i);
      let c = cycle;
      if (!c) {
        // Default to the oldest cycle not yet recorded for this simulator since the checklist start
        const have = new Set(i.history.filter((a) => a.sim_id === sim).map((a) => a.cycle));
        const last = i.by_sim.find((b) => b.sim_id === sim)?.last_cycle;
        const missing = (i.cycles || []).filter((x) => !have.has(x.cycle) && (!last || x.cycle > last) && x.effective <= todayIso() && x.effective.slice(0, 7) >= (i.programme_start || ''));
        c = missing.length ? missing[missing.length - 1].cycle : i.current.cycle;
        setCycle(c);
      }
      // A cycle recorded late defaults to its effective date; change it to the day it was really loaded
      const eff = (i.cycles || []).find((x) => x.cycle === c)?.effective;
      if (eff && c !== i.current.cycle && eff < todayIso()) setDate(eff);
    });
  }, []);
  const submit = async () => {
    setBusy(true);
    setErr('');
    try {
      const cands = await call('task_candidates', { sim, rtype: 'AIRAC', date });
      const t = (task?.id && task) || cands.find((c) => c.period_key === cycle); // none found: the core closes this cycle's item itself
      const r = await call('airac_record', { sim, cycle, installed_on: date, notes, path: path || undefined, task_ids: t ? [t.id] : [], f09: addLine ? { work: `AIRAC Update (Cycle ${cycle})`, done_by: user.short_name, comments: 'Satisfied' } : undefined });
      toast(`AIRAC ${cycle} recorded for ${sim}${r.tasks_done.length ? ' · checklist item closed' : ''}`);
      onDone?.();
      onClose();
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };
  const loaded = new Set((info?.history || []).filter((a) => a.sim_id === sim).map((a) => a.cycle));
  const options = info ? (info.cycles || [info.current, ...info.upcoming.slice(0, 1)]).map((c) => [c.cycle, `${c.cycle} - effective ${dmy(c.effective)}${c.cycle === info.current.cycle ? ' (in force)' : c.effective > todayIso() ? ' (next)' : ''}${loaded.has(c.cycle) ? ' - already recorded' : ''}`]) : [];
  if (cycle && !options.find((o) => o[0] === cycle)) options.unshift([cycle, cycle]);
  return (
    <Modal title="Record AIRAC update" sub={`${sim} · the navigation data cycle loaded on the simulator`} onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={busy || !cycle} onClick={submit}>Record update</button>]}>
      <Err msg={err} />
      <div class="form">
        <Field label="AIRAC cycle" hint="Any cycle from 2026 can be recorded. Months with two cycles (e.g. Oct 2026) need two records.">
          <Select value={cycle} onChange={pickCycle} options={options} />
        </Field>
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
          <h3>Cycles</h3>
          <div class="tablewrap"><table class="log"><thead><tr><th>Cycle</th><th>Effective</th>{bySim.map((s) => <th>{sims.find((x) => x.id === s.sim_id)?.short || s.sim_id}</th>)}</tr></thead><tbody>
            {[...data.upcoming.slice(1, 4).reverse(), ...(data.cycles || [])].filter((c, i, a) => a.findIndex((x) => x.cycle === c.cycle) === i).map((c) => {
              const twoInMonth = (data.cycles || []).concat(data.upcoming).filter((x) => x.effective.slice(0, 7) === c.effective.slice(0, 7)).map((x) => x.cycle).filter((v, i, a) => a.indexOf(v) === i).length > 1;
              return <tr class={c.cycle === data.current.cycle ? 'sel' : ''}><td><b>{c.cycle}</b>{c.cycle === data.current.cycle && <span class="small muted"> in force</span>}{c.effective > todayIso() && <span class="small muted"> coming</span>}</td><td>{dmy(c.effective)}{twoInMonth &&  <span class="pill caution" title="Two cycles take effect in this month">2 this month</span>}</td>
                {bySim.map((s) => { const h = (data.history || []).find((a) => a.sim_id === s.sim_id && a.cycle === c.cycle); return <td class="small">{h ? `✓ ${dmy(h.installed_on)}` : c.effective > todayIso() ? '' : <>{'not recorded '}{c.effective.slice(0, 7) >= (data.programme_start || '') && <button class="btn ghost sm" onClick={() => setModal({ sim: s.sim_id, cycle: c.cycle })}>Record</button>}</>}</td>; })}</tr>;
            })}
          </tbody></table></div>
          <h3>Update history</h3>
          <div class="tablewrap"><table class="log"><thead><tr>{!simProp && <th>Simulator</th>}<th>Cycle</th><th>Effective</th><th>Loaded</th><th>By</th><th>Notes</th><th>Evidence</th></tr></thead><tbody>
            {hist.length === 0 && <tr><td colSpan={7} class="empty">No AIRAC updates recorded yet.</td></tr>}
            {hist.map((a) => <tr>{!simProp && <td>{a.sim_id}</td>}<td>{a.cycle}</td><td>{dmy(a.effective)}</td><td>{dmy(a.installed_on)}</td><td>{a.created_by}</td><td class="small">{a.notes}</td><td>{a.record_id ? <button class="btn ghost sm" onClick={() => openRecord(a.record_id, toast)}>{rid(a.record_id)}</button> : <span class="muted small">-</span>}</td></tr>)}
          </tbody></table></div>
        </>
      )}
      {modal && <AiracModal sim={modal.sim || modal} task={modal.cycle ? { period_key: modal.cycle } : undefined} onClose={() => setModal(null)} onDone={done} />}
    </div>
  );
}
