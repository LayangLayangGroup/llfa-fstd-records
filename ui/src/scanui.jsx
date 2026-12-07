// Scanning straight from the scanner: page by page, with a preview, then used like chosen files.
import { h } from 'preact';
import { useState } from 'preact/hooks';
import { call } from './api.js';
import { Modal, Err } from './ui.jsx';

/** Scan one or more pages. onDone(paths) gets the scanned page images in order. */
export function ScanPages({ title, onClose, onDone }) {
  const [pages, setPages] = useState([]);
  const [colour, setColour] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const scan = async () => {
    setErr(''); setBusy(true);
    try {
      const r = await call('scan_acquire', { colour: colour ? '1' : '0' });
      if (!r.cancelled) {
        const f = await call('file_b64', { path: r.path });
        setPages((p) => [...p, { path: r.path, src: `data:image/jpeg;base64,${f.b64}`, kb: Math.round((r.bytes || 0) / 1024) }]);
      }
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const move = (i, d) => { const p = [...pages]; const [x] = p.splice(i, 1); p.splice(i + d, 0, x); setPages(p); };
  return (
    <Modal wide title={`Scan - ${title}`} sub="Put the sheet on the scanner and press Scan page. Your scanner's own window opens: choose flatbed or feeder and 200 dpi. Scan each page in order; they are joined into one PDF." onClose={onClose}
      footer={[<button class="btn" onClick={onClose}>Cancel</button>, <button class="btn primary" disabled={busy || !pages.length} onClick={() => { onDone(pages.map((p) => p.path)); onClose(); }}>{`Use ${pages.length} page${pages.length === 1 ? '' : 's'}`}</button>]}>
      <Err msg={err} />
      <div class="row" style={{ marginBottom: 10 }}>
        <button class="btn primary" disabled={busy} onClick={scan}>{busy ? 'Scanning… (finish in the scanner window)' : pages.length ? 'Scan next page' : 'Scan page'}</button>
        <label class="f check"><input type="checkbox" checked={colour} onChange={(e) => setColour(e.currentTarget.checked)} /><span>Colour (grey is smaller and fine for forms)</span></label>
      </div>
      {pages.length === 0 ? <p class="small muted">No pages yet. Scanned pages are also kept in Documents › LLFA FSTD Records System › 01_Scans.</p> : (
        <div class="thumbs">
          {pages.map((p, i) => (
            <figure class="thumb">
              <img src={p.src} alt={`Page ${i + 1}`} />
              <figcaption>
                <span>p. {i + 1} · {p.kb} KB</span>
                <button class="btn ghost sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                <button class="btn ghost sm" disabled={i === pages.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                <button class="btn ghost sm" onClick={() => setPages(pages.filter((_, j) => j !== i))}>Remove</button>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </Modal>
  );
}
