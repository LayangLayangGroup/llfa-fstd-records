import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { call, pick, openPath } from '../api.js';
import { useApp, useData, Err, Field, dmyhm, bytes } from '../ui.jsx';

export default function Backup() {
  const { toast, refreshAlerts } = useApp();
  const hist = useData('backups_list', {});
  const settings = useData('settings_get', {});
  const [dest, setDest] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (settings.data && !dest) {
      if (settings.data.settings.backup_dest) setDest(settings.data.settings.backup_dest);
      else call('home_info').then((h) => setDest(h.folders.find((f) => f.name === '04_Backups')?.path || '')).catch(() => {});
    }
  }, [settings.data]);
  const run = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await call('backup_run', { dest });
      toast(`Backup complete: ${r.files} files, ${bytes(r.bytes)}`);
      hist.reload();
      refreshAlerts();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div class="page">
      <div class="head"><div><h1>Backup</h1><p>Copies the whole records folder, including the database, to a USB drive or OneDrive. Every copied file is checked against the original.</p></div></div>
      <div class="sheet pad">
        <Err msg={err} />
        <Field label="Back up to" hint="A USB drive or a OneDrive folder - not the same drive as the records if you can avoid it">
          <div class="row"><input class="i grow" value={dest} onInput={(e) => setDest(e.currentTarget.value)} /><button class="btn" onClick={async () => { const p = await pick({ directory: true, title: 'Backup location' }); if (p) setDest(p); }}>Browse…</button></div>
        </Field>
        <div class="row" style={{ marginTop: 14 }}><button class="btn primary" disabled={busy || !dest} onClick={run}>{busy ? 'Backing up and checking…' : 'Back up now'}</button><span class="small muted">Each backup goes into its own dated folder; older backups are never overwritten.</span></div>
      </div>
      <h2>To restore</h2>
      <div class="sheet pad small">
        <p style={{ marginTop: 0 }}>Copy the backup folder (LLFA_FRS_Backup_…) to the laptop, then on the sign-in screen choose <b>Use a different records folder</b> → <b>Open existing</b> and pick that folder. Run the integrity check straight after.</p>
      </div>
      <h2>Backup history</h2>
      <div class="tablewrap"><table class="log"><thead><tr><th>When</th><th>By</th><th>Files</th><th>Size</th><th>Location</th></tr></thead><tbody>
        {hist.data?.length === 0 && <tr><td colSpan={5} class="empty">No backups yet.</td></tr>}
        {hist.data?.map((b) => <tr><td class="nowrap">{dmyhm(b.ts)}</td><td>{b.by_user}</td><td class="num">{b.files}</td><td class="num">{bytes(b.bytes)}</td><td class="small"><button class="btn ghost sm" onClick={() => openPath(b.dest).catch((e) => toast(`Not reachable now: ${e.message || e}`, true))}>{b.dest}</button></td></tr>)}
      </tbody></table></div>
    </div>
  );
}
