import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call, asset, bytesToB64, b64ToBytes, isDesktop } from '../api.js';
import { genAnnualReport, genDossier } from '../reports.js';
import { useApp, useData, Err, Field, Input, Area, Select, Pill, dmy, rid, todayIso, nowStamp } from '../ui.jsx';
import { openRecord } from '../formsui.jsx';

async function corsiva() {
  if (!isDesktop) return null;
  for (const p of ['C:\\Windows\\Fonts\\MTCORSVA.TTF', 'C:\\Windows\\Fonts\\mtcorsva.ttf']) {
    try { const f = await call('file_b64', { path: p }); return b64ToBytes(f.b64); } catch {}
  }
  return null;
}

export default function Reports() {
  const { sims, user, toast, today, isManager, version } = useApp();
  const startMonth = Number((sims[0]?.qyear_start || '06-01').slice(0, 2));
  const y = Number(today.slice(0, 4));
  const qy = Number(today.slice(5, 7)) >= startMonth ? y : y - 1;
  const [sel, setSel] = useState(sims.map((s) => s.id));
  const [preset, setPreset] = useState(`q${qy}`);
  const [from, setFrom] = useState(`${qy}-${String(startMonth).padStart(2, '0')}`);
  const [to, setTo] = useState(`${qy + 1}-${String((startMonth + 10) % 12 + 1).padStart(2, '0')}`);
  const [evalDate, setEvalDate] = useState(todayIso());
  const [auditors, setAuditors] = useState([['', 'CAAM Auditor', ''], ['', 'CAAM Auditor', '']]);
  const [mel, setMel] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const settings = useData('settings_get', {});
  const [ds, setDs] = useState(null);
  const list = useData('reports_list', {});
  useEffect(() => {
    if (settings.data && !ds) {
      const s = settings.data.settings;
      setDs({ dossier_people: s.dossier_people || '', dossier_agenda: s.dossier_agenda || '', dossier_findings: s.dossier_findings || 'NIL' });
    }
  }, [settings.data]);
  const presets = [];
  for (let k = qy + 1; k >= qy - 2; k--) presets.push([`q${k}`, `Qualification year ${k}/${String((k + 1) % 100).padStart(2, '0')} (${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][startMonth - 1]} ${k} - ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][(startMonth + 10) % 12]} ${k + 1})`]);
  for (let k = y; k >= y - 2; k--) presets.push([`c${k}`, `Calendar year ${k}`]);
  presets.push(['custom', 'Custom months']);
  const choosePreset = (v) => {
    setPreset(v);
    if (v.startsWith('q')) { const k = Number(v.slice(1)); setFrom(`${k}-${String(startMonth).padStart(2, '0')}`); setTo(`${k + 1}-${String((startMonth + 10) % 12 + 1).padStart(2, '0')}`); }
    if (v.startsWith('c')) { const k = Number(v.slice(1)); setFrom(`${k}-01`); setTo(`${k}-12`); }
  };
  const make = async (kind) => {
    setErr('');
    setBusy(kind);
    try {
      if (!sel.length) throw new Error('Choose at least one simulator');
      if (kind === 'dossier' && isManager && ds) await call('settings_set', { values: ds });
      const data = await call('report_data', { sims: sel, from, to });
      let logo = null;
      try { logo = await asset('img/llfa_logo.png'); } catch {}
      const common = { data, logoPng: logo, corsiva: await corsiva(), by: user.full_name, version, generatedAt: nowStamp() };
      const bytes = kind === 'annual' ? await genAnnualReport(common) : await genDossier({ ...common, evalDate, auditors, mel });
      const label = preset.startsWith('q') ? `${preset.slice(1)}-${String((Number(preset.slice(1)) + 1) % 100).padStart(2, '0')}` : `${from} to ${to}`;
      const title = kind === 'annual' ? `FSTD Annual Report ${label}` : `CAAM FSTD evaluation dossier ${dmy(evalDate)}`;
      const r = await call('report_save', { kind, title, sims: sel, from, to, b64: bytesToB64(bytes) });
      toast(`${title} saved as ${rid(r.record_id)}`);
      list.reload();
      openRecord(r.record_id, toast);
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  return (
    <div class="page">
      <div class="head"><div><h1>Annual report & dossier</h1><p>Build the year's FSTD report, or the dossier for the CAAM recurrent evaluation, straight from the records. Both are filed in 09_Reports_and_Dossiers.</p></div></div>
      <Err msg={err} />
      <div class="sheet pad">
        <div class="form3">
          <Field label="Simulators">{sims.map((s) => <label class="f check"><input type="checkbox" checked={sel.includes(s.id)} onChange={() => setSel(sel.includes(s.id) ? sel.filter((x) => x !== s.id) : [...sel, s.id])} /><span>{s.label}</span></label>)}</Field>
          <Field label="Period"><Select value={preset} onChange={choosePreset} options={presets} /></Field>
          <div class="row">
            <Field label="From"><input class="i" type="month" value={from} onChange={(e) => { setFrom(e.currentTarget.value); setPreset('custom'); }} /></Field>
            <Field label="To"><input class="i" type="month" value={to} onChange={(e) => { setTo(e.currentTarget.value); setPreset('custom'); }} /></Field>
          </div>
        </div>
      </div>

      <div class="split" style={{ marginTop: 18 }}>
        <div class="sheet pad">
          <h3 style={{ marginTop: 0 }}>FSTD annual report</h3>
          <p class="small muted">A4 report: summary, records done and missed by month, hours and reliability, defects, QTG, AIRAC and configuration changes, with a sign-off page for the CFI.</p>
          <button class="btn primary" disabled={!!busy} onClick={() => make('annual')}>{busy === 'annual' ? 'Building the report…' : 'Generate annual report'}</button>
        </div>
        <div class="sheet pad">
          <h3 style={{ marginTop: 0 }}>CAAM evaluation dossier</h3>
          <p class="small muted">Landscape dossier for the recurrent FNPT II qualification: documentation checklist, representatives, agenda, FNPT details, reliability, utilisation, interruptions, deficiencies, failure tabulation, PM & QTG, subjective test, updates and findings.</p>
          <div class="form">
            <Field label="Date of evaluation"><input class="i" type="date" value={evalDate} onChange={(e) => setEvalDate(e.currentTarget.value)} /></Field>
            <Field label="Simulator MEL" hint="Leave empty if not used"><Input value={mel} onInput={setMel} /></Field>
          </div>
          <button class="btn bronze" style={{ marginTop: 12 }} disabled={!!busy} onClick={() => make('dossier')}>{busy === 'dossier' ? 'Building the dossier…' : 'Generate dossier'}</button>
        </div>
      </div>

      <h2>Dossier details</h2>
      <div class="sheet pad">
        <h3 style={{ marginTop: 0 }}>CAAM auditors for this evaluation</h3>
        {auditors.map((a, k) => (
          <div class="form3" style={{ marginBottom: 8 }}>
            <Input value={a[0]} onInput={(v) => setAuditors(auditors.map((x, j) => (j === k ? [v, x[1], x[2]] : x)))} placeholder="Name" aria-label="Auditor name" />
            <Input value={a[1]} onInput={(v) => setAuditors(auditors.map((x, j) => (j === k ? [x[0], v, x[2]] : x)))} aria-label="Role" />
            <Input value={a[2]} onInput={(v) => setAuditors(auditors.map((x, j) => (j === k ? [x[0], x[1], v] : x)))} placeholder="Email" aria-label="Email" />
          </div>
        ))}
        <button class="btn ghost sm" onClick={() => setAuditors([...auditors, ['', 'CAAM Auditor', '']])}>Add auditor</button>
        {ds && (
          <div class="form" style={{ marginTop: 14 }}>
            <Field label="LLFA representatives" hint="One per line: Name | Role | Email. Empty = FRS users." full><Area value={ds.dossier_people} onInput={(v) => setDs({ ...ds, dossier_people: v })} rows={5} disabled={!isManager} placeholder={'Capt. Shahdon Poong | Accountable Manager | \nCapt. Norzi Azman bin Mat | Chief Flight Instructor | \nMohamad Shakirin b Abdullah | Simulator Manager | '} /></Field>
            <Field label="Agenda" hint="One per line: Time | Event. Empty = standard agenda." full><Area value={ds.dossier_agenda} onInput={(v) => setDs({ ...ds, dossier_agenda: v })} rows={5} disabled={!isManager} placeholder={'0900 - 0930 | Audit opening\n0930 - 1230 | Documentation review'} /></Field>
            <Field label="Findings from the last evaluation" full><Area value={ds.dossier_findings} onInput={(v) => setDs({ ...ds, dossier_findings: v })} rows={2} disabled={!isManager} /></Field>
          </div>
        )}
        <p class="small muted">Address and phone come from Settings → Organisation & dossier. These details are saved when you generate the dossier.</p>
      </div>

      <h2>Reports on file</h2>
      <div class="tablewrap"><table class="log"><thead><tr><th>Record</th><th>Title</th><th>Created</th><th /></tr></thead><tbody>
        {list.data?.length === 0 && <tr><td colSpan={4} class="empty">No annual reports or dossiers yet.</td></tr>}
        {list.data?.map((r) => <tr><td>{rid(r.id)}</td><td>{r.title}</td><td class="small">{dmy(r.created_at)} · {r.created_by}</td><td class="right"><button class="btn sm" onClick={() => openRecord(r.id, toast)}>Open</button></td></tr>)}
      </tbody></table></div>
    </div>
  );
}
