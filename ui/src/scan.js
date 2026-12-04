// Scans in bulk: several files (PDF pages or photos) become one PDF, its pages are
// shown as thumbnails, and page ranges are cut out and filed against checklist items.
import * as pdfjs from 'pdfjs-dist/build/pdf.js';
import { PDFDocument } from 'pdf-lib';
import { call, pick, b64ToBytes, bytesToB64 } from './api.js';

pdfjs.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';

export const SCAN_FILTERS = [{ name: 'PDF or image', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'tif', 'tiff'] }];

const isPdf = (name) => /\.pdf$/i.test(name);
const isPng = (name) => /\.png$/i.test(name);

/** Opens the file picker for one or more scans. Returns an array of paths (may be empty). */
export async function pickScans(title) {
  const p = await pick({ title, multiple: true, filters: SCAN_FILTERS });
  if (!p) return [];
  return (Array.isArray(p) ? p : [p]).filter(Boolean);
}

/** Reads the chosen files and joins them, in the order given, into one PDF. */
export async function mergeToPdf(paths) {
  const out = await PDFDocument.create();
  const sources = [];
  for (const path of paths) {
    const f = await call('file_b64', { path });
    const bytes = b64ToBytes(f.b64);
    const name = f.name || path;
    if (isPdf(name)) {
      const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach((p) => out.addPage(p));
      sources.push({ name, pages: pages.length });
    } else if (/\.(jpe?g|png)$/i.test(name)) {
      const img = isPng(name) ? await out.embedPng(bytes) : await out.embedJpg(bytes);
      // Fit the photo on an A4 / Letter-sized page, keeping its shape
      const portrait = img.height >= img.width;
      const [W, H] = portrait ? [595, 842] : [842, 595];
      const k = Math.min(W / img.width, H / img.height);
      const page = out.addPage([W, H]);
      page.drawImage(img, { x: (W - img.width * k) / 2, y: (H - img.height * k) / 2, width: img.width * k, height: img.height * k });
      sources.push({ name, pages: 1 });
    } else {
      throw new Error(`${name}: TIFF scans cannot be joined. Save the scan as PDF or JPG.`);
    }
  }
  return { bytes: await out.save(), pages: out.getPageCount(), sources };
}

/** Small page pictures (data URLs) for choosing which pages go where. */
export async function thumbnails(bytes, width = 150, onPage) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise;
  const out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp0 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: width / vp0.width });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    out.push(c.toDataURL('image/jpeg', 0.7));
    onPage?.(n, doc.numPages);
  }
  return out;
}

/** A new PDF holding the given pages (0-based) of the joined scan. */
export async function extractPages(bytes, idxs) {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, idxs);
  pages.forEach((p) => out.addPage(p));
  return out.save();
}

/** Saves bytes made here to a temporary file so they can be filed like any upload. */
export async function tempFile(bytes, name) {
  const r = await call('temp_write', { b64: bytesToB64(bytes), name });
  return r.path;
}

/** Joins one or more picked files into a single PDF file on disk (one file stays as it is). */
export async function oneFile(paths, name) {
  if (paths.length === 1) return paths[0];
  const m = await mergeToPdf(paths);
  return tempFile(m.bytes, name);
}

/** "1-3, 5" -> [0,1,2,4] (pages are numbered from 1 for people). */
export function parseRanges(txt, max) {
  const out = [];
  for (const part of String(txt || '').split(/[,; ]+/).filter(Boolean)) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!m) throw new Error(`"${part}" is not a page or a page range`);
    const a = +m[1], b = m[2] ? +m[2] : a;
    if (a < 1 || b > max || a > b) throw new Error(`Pages ${part} are outside 1-${max}`);
    for (let k = a; k <= b; k++) out.push(k - 1);
  }
  return out;
}

export function rangesText(idxs) {
  const s = [...idxs].sort((a, b) => a - b).map((x) => x + 1);
  const out = [];
  for (let k = 0; k < s.length; k++) {
    let j = k;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j > k ? `${s[k]}-${s[j]}` : `${s[k]}`);
    k = j;
  }
  return out.join(', ');
}

/** Text of the first pages of a PDF (empty for a scanned image). */
export async function pdfText(bytes, maxPages = 1) {
  try {
    const doc = await pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise;
    let out = '';
    for (let n = 1; n <= Math.min(maxPages, doc.numPages); n++) {
      const tc = await (await doc.getPage(n)).getTextContent();
      out += tc.items.map((i) => i.str).join(' ') + '\n';
    }
    return out;
  } catch {
    return '';
  }
}

/** Issue / revision printed on a controlled document ("ISSUE 3 REVISION 0", "ISS01/REV02", "Issue 2"). */
export function issueRev(txt) {
  const t = String(txt || '');
  let m = /ISSUE\s*(\d+)\s*(?:\/|,|-)?\s*REV(?:ISION)?\.?\s*(\d+)/i.exec(t) || /ISS\.?\s*0?(\d+)\s*\/?\s*REV\.?\s*0?(\d+)/i.exec(t);
  if (m) return { issue: String(+m[1]), revision: String(+m[2]) };
  m = /Issue\s*(\d+)/i.exec(t);
  return m ? { issue: m[1], revision: '' } : { issue: '', revision: '' };
}
