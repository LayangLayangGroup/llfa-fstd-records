// FRS QTG checker: checks one quarterly block of a NyaPlane QTG run against the approved MQTG.
//
// This is the QRT (QTG Review Tool, LLFA-SIM-TN-02) checking logic moved into FRS so FRS works
// on its own. The tolerance engine (p2engine.js) is the QRT file, unchanged; the record checks
// below follow QRT 0.3.2 analyse(), rowResult() and blockState() line for line, with two
// differences: only the chosen quarter is checked, and the reference data and MQTG plots come
// from the approved MQTG filed in FRS (falling back to the run folder when none is filed).
// Nothing here touches the window: the caller passes pdf.js and a file reader, so the same code
// runs in the app and in the Node tests.

import './p2engine.js';

export const P2 = globalThis.P2;
export const ENGINE = 'FRS QTG checker 2.1 (QRT 0.3.2 logic + FRS 2.1 report-only check and phugoid pulse-end; tolerance engine p2engine.js sha256 f724181d)';
export const PDF_RE = /^(MQTG|QTG)_([0-9]\.[a-z]\.[0-9&]+(?:\.[0-9]+)?) (.+)_conf_(\d+)_dir_(\d+)\.pdf$/i;
export const LIMITS = { flap: 0.5, massPct: 0.5, cg: 0.02 }; // configuration match limits vs MQTG
export const MAX_GAP_H = 24; // report / data must belong to the same session
export const DEF_FILES = ['QtG_data.csv', 'MassIni.csv', 'WeatherIni.csv'];
export const RES_KIND = { PASS: 'OK', FAIL: 'FLAG', REVIEW: 'CHECK', INVALID: 'FLAG', 'N/A': 'NA' };

const pad = (n) => String(n).padStart(2, '0');
export const fmt = (d) => (d ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '—');
const fname = (p) => p.split('/').pop();

/** Configuration of one AQTG data file: first-row mass and CG, mean flap. */
export function parseDataText(txt) {
  const lines = txt.split(/\r?\n/).filter((l) => l.trim());
  const first = lines[0].trim().split(/\s+/).map(Number);
  let flapSum = 0;
  let n = 0;
  for (const l of lines) {
    const v = l.trim().split(/\s+/);
    if (v.length > 34) { flapSum += parseFloat(v[34]); n++; }
  }
  return { cols: first.length, rows: lines.length, mass: first[32], cg: first[33], flap: n ? flapSum / n : NaN };
}

/** Reads the facts FRS needs from a NyaPlane QTG/MQTG report PDF. */
export async function pdfInfo(pdfjs, bytes, full = false) {
  const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
  let t = '';
  for (let p = 1; p <= (full ? doc.numPages : Math.min(6, doc.numPages)); p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    const pt = tc.items.map((i) => i.str).join(' ');
    t += ` ${pt}`;
    if (!full && /Aircraft Mass:/.test(pt)) break;
    if (full && /Result\s+Analysis/.test(pt)) break;
  }
  const r = { pages: doc.numPages };
  doc.destroy();
  t = t.replace(/\s+/g, ' ');
  let m;
  if ((m = t.match(/(M?QTG) Version No\.\s*(\d+)/))) { r.kind = m[1]; r.version = m[2]; }
  if ((m = t.match(/Date:\s*(\d{2})\/(\d{2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2})/))) r.date = new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]);
  else if ((m = t.match(/Date:\s*(\d{1,2})-([A-Za-z]{3})-(\d{2}) (\d{1,2}):(\d{2}):(\d{2}) ([AP]M)/))) {
    const mo = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase()) / 3;
    let h = +m[4] % 12;
    if (m[7] === 'PM') h += 12;
    r.date = new Date(2000 + +m[3], mo, +m[1], h, +m[5], +m[6]);
  }
  r.success = /The test is successful/i.test(t);
  r.failed = /The test is not successful/i.test(t);
  if ((m = t.match(/Remarks:\s*(.{0,160}?)(?=\s+(?:Location:|PROPRIETARY|FSTD S\/N|Page\s+\d)|$)/))) r.remark = m[1].trim();
  if ((m = t.match(/Flaps:\s*(-?[\d.]+)\s*deg/))) r.flap = +m[1];
  if ((m = t.match(/Gear:\s*(UP|DOWN)/i))) r.gear = m[1].toUpperCase();
  if ((m = t.match(/Aircraft Mass:\s*([\d.]+)\s*kg/))) r.mass = +m[1];
  if ((m = t.match(/Longitudinal CG:\s*([\d.]+)\s*m/))) r.cg = +m[1];
  if ((m = t.match(/FSTD S\/N:\s*(\S+)/))) r.serial = m[1];
  if ((m = t.match(/IAS:\s*(-?[\d.]+)\s*kt/))) r.ias = +m[1];
  if ((m = t.match(/Altitude:\s*(-?[\d.]+)\s*ft/))) r.alt = +m[1];
  if ((m = t.match(/Run Mode:\s*(\w+)/))) r.runMode = m[1];
  if (full) r.ra = P2.parseRA(t);
  return r;
}

/** The AQTG set(s) in a scanned folder: folders holding "QTG Data/AQTG Results Cur" (or Ref). */
export function findBase(files, dev, want = 'Cur') {
  const bases = new Set();
  for (const f of files) {
    const i = f.rel.indexOf(`QTG Data/AQTG Results ${want}/`);
    if (i >= 0) bases.add(f.rel.slice(0, i));
  }
  if (!bases.size) return { base: null, bases: [] };
  const list = [...bases];
  let b = list[0];
  if (list.length > 1) {
    const pref = dev?.reader?.preferSet ? `/${dev.reader.preferSet}/` : dev?.reader?.aircraftSelection === '1' ? '/SEP/' : '/MEP/';
    b = list.find((x) => `/${x}`.includes(pref)) || b;
  }
  return { base: b, bases: list };
}

/** What an MQTG folder holds, matched against the approved fingerprints in the device profile. */
export function mqtgPlan(files, dev) {
  // Reference data sits in "<copy>/QTG Data/AQTG Results Ref/" (NyaPlane layout) or directly in
  // "<copy>/AQTG Results Ref/" (an MQTG copy kept without the QTG Data level, e.g. "Official MQTG Data").
  const dirs = new Set();
  for (const f of files) {
    const i = f.rel.lastIndexOf('AQTG Results Ref/');
    if (i >= 0 && (i === 0 || f.rel[i - 1] === '/') && !f.rel.slice(i + 17).includes('/')) dirs.add(f.rel.slice(0, i));
  }
  if (!dirs.size) return { ok: false, why: 'No "AQTG Results Ref" folder (MQTG reference data) found in this folder.' };
  const list = [...dirs].sort((a, b) => a.length - b.length);
  let dataDir = list[0];
  if (list.length > 1) {
    const pref = dev?.reader?.preferSet ? `/${dev.reader.preferSet}/` : dev?.reader?.aircraftSelection === '1' ? '/SEP/' : '/MEP/';
    dataDir = list.find((x) => `/${x}`.includes(pref)) || dataDir;
  }
  const base = dataDir.endsWith('QTG Data/') ? dataDir.slice(0, -9) : dataDir;
  const byRel = new Map(files.map((f) => [f.rel, f]));
  const refs = [];
  const missing = [];
  for (const k of Object.keys(dev.mqtg.refs)) {
    const f = byRel.get(`${dataDir}AQTG Results Ref/AQTG_ManNr_${k}.txt`);
    if (f) refs.push({ k, f }); else missing.push(k);
  }
  const pdfs = files.filter((f) => f.rel.startsWith(`${base}QTG Plots/`) && /^MQTG_/i.test(fname(f.rel)) && PDF_RE.test(fname(f.rel)));
  const defs = DEF_FILES.map((n) => byRel.get(`${dataDir}${n}`) || byRel.get(`${base}QTG Data/${n}`)).filter(Boolean);
  // MQTG plots may sit beside the data in another folder of the same copy
  const morePdfs = pdfs.length ? [] : files.filter((f) => /^MQTG_/i.test(fname(f.rel)) && PDF_RE.test(fname(f.rel)));
  return { ok: true, base, refs, missing, pdfs: pdfs.length ? pdfs : morePdfs, defs };
}

/** Index of the files of an approved MQTG filed in FRS (paths relative to its record folder). */
export function mqtgIndex(cur) {
  if (!cur) return null;
  const refs = {};
  const pdfs = new Map();
  const defs = {};
  for (const f of cur.files) {
    let m;
    if ((m = f.rel.match(/^AQTG Results Ref\/AQTG_ManNr_(.+)\.txt$/))) refs[m[1]] = f;
    else if ((m = fname(f.rel).match(PDF_RE)) && m[1].toUpperCase() === 'MQTG') pdfs.set(`MQTG|${m[2]}|${m[4]}|${m[5]}`, f);
    else if (DEF_FILES.includes(fname(f.rel))) defs[fname(f.rel)] = f;
  }
  let info = {};
  try { info = JSON.parse(cur.record.notes || '{}'); } catch {}
  return { refs, pdfs, defs, label: info.label || cur.record.linked_id, record: cur.record, folder: cur.folder };
}

// ---- report-only check (FRS 2.1) -------------------------------------------------------------
// Quarter folders are often kept as the NyaPlane report PDFs only: the raw AQTG data on the simulator
// PC is overwritten by the next run. Then FRS judges each test from its report: the "test is
// successful" statement, the configuration printed in the report against the approved MQTG, and the
// Result Analysis values against the CS-FSTD(A) tolerances. A test can only PASS this way when the
// Result Analysis table holds every toleranced parameter of that test; all other tests go to the
// reviewer (REVIEW) to compare the QTG and MQTG plots and record a decision.
const RA_GROUP = {
  '2c(9)': [{ re: /^Period/i, label: 'Phugoid period (s)', tol: { pct: 10, txt: '±10% period' }, need: true }],
  '2d(7)': [
    { re: /^Period/i, label: 'Dutch roll period (s)', tol: { abs: 0.5, pct: 10, txt: '±0.5 s or ±10% period' }, need: true },
    { re: /^Damping ratio/i, label: 'Dutch roll damping ratio', tol: { abs: 0.02, txt: '±0.02 damping ratio (±10% T½ not in the report)' }, need: true, soft: true },
  ],
};
const RA_FULL = { '1f': ['Ti (s)', 'Tt (s)'], '2c(9)': ['Phugoid period (s)'], '2d(7)': ['Dutch roll period (s)', 'Dutch roll damping ratio'] };
const RA_GENERIC = ['1c', '1f', '2c(8)'];
const bandOf = (tol, ref) => Math.max(tol.abs ?? 0, tol.pct ? (tol.pct / 100) * Math.abs(ref) : 0);
const sgnTxt = (v, dp) => `${v > 0 ? '+' : ''}${v.toFixed(dp)}`;

export function reportEval(csRef, qi) {
  const g = P2.groupOf(csRef);
  const sp = g && P2.RULESETS['CS-FSTD(A) Issue 2'].spec(g);
  const out = { basis: 'report', checks: [], notes: [], title: sp?.title || '', tolTxt: sp?.tolTxt || '' };
  const gk = g && g.startsWith('1c') ? '1c' : g;
  const rows = qi?.ra?.rows || [];
  let hard = false; let soft = false;
  for (const row of rows) {
    let tl = null;
    if (RA_GROUP[gk]) tl = RA_GROUP[gk].find((x) => x.re.test(row.label));
    else if (RA_GENERIC.includes(gk)) { const t = P2.raTol(row.label); if (t) tl = { label: t.label, tol: t.tol }; }
    const m = +row.m; const q = +row.q;
    if (!tl) { out.checks.push({ kind: 'info', label: row.label, m: row.m, q: row.q, dev: '', pass: true, ratio: 0, detail: 'NyaPlane Result Analysis value (not toleranced for FNPT II)' }); continue; }
    const ratio = Math.abs(q - m) / Math.max(bandOf(tl.tol, m), 1e-9);
    const pass = ratio <= 1;
    const dp = (row.q.split('.')[1] || '').length;
    if (!pass) { if (tl.soft) soft = true; else hard = true; }
    let dev = sgnTxt(q - m, dp);
    if (!pass && tl.tol.pct && m) dev += ` (${sgnTxt(((q - m) / m) * 100, 0)}%)`;
    out.checks.push({ kind: 'ra', label: tl.label, tolTxt: tl.tol.txt, m: row.m, q: row.q, dev, pass, ratio, detail: 'value from the NyaPlane Result Analysis (report only, no raw data)' });
  }
  const have = new Set(out.checks.filter((c) => c.kind === 'ra').map((c) => c.label));
  const full = RA_FULL[gk] && RA_FULL[gk].every((l) => have.has(l));
  if (hard) { out.verdict = 'FAIL'; out.notes.push('Outside CS-FSTD(A) tolerance on the NyaPlane Result Analysis values.'); }
  else if (!qi?.success) { out.verdict = 'REVIEW'; out.notes.push('NyaPlane does not report the test as successful. Compare the plots and decide.'); }
  else if (full && !soft) out.verdict = 'PASS';
  else {
    out.verdict = 'REVIEW';
    if (soft) out.notes.push('Damping ratio outside ±0.02; the alternative tolerance (±10% time to half amplitude) cannot be read from the report. Compare the plots and decide.');
    else out.notes.push(`Checked from the report only${have.size ? ' (Result Analysis values within tolerance)' : ''}. Compare the QTG plot with the MQTG plot and record your decision.`);
  }
  return out;
}

/**
 * Checks one quarterly block.
 * o: { pdfjs, dev, devId, q, scan: {name, root, files[]}, mqtg: mqtgIndex() or null, io: {text(path), bytes(path), sha(paths)}, progress(msg) }
 */
export async function checkBlock(o) {
  const { pdfjs, dev, q, scan, io } = o;
  const progress = o.progress || (() => {});
  const files = scan.files;
  const fb = findBase(files, dev, 'Cur');
  const anyReport = files.some((f) => { const m = fname(f.rel).match(PDF_RE); return m && m[1].toUpperCase() === 'QTG'; });
  const reportOnly = fb.base === null;
  if (reportOnly && !anyReport) throw new Error('No NyaPlane QTG reports (QTG_*.pdf) and no "QTG Data\\AQTG Results Cur" data found in this folder. Choose the folder that holds the quarter\'s NyaPlane reports, or the NyaPlane run folder copied from the simulator PC.');
  const base = reportOnly ? '' : fb.base;
  const bases = fb.bases;
  const byRel = new Map(files.map((f) => [f.rel, f]));
  const dataDir = `${base}QTG Data/`;
  const cur = (k) => byRel.get(`${dataDir}AQTG Results Cur/AQTG_ManNr_${k}.txt`);
  const runRef = (k) => byRel.get(`${dataDir}AQTG Results Ref/AQTG_ManNr_${k}.txt`);
  const M = o.mqtg;
  const ref = (k) => (M ? M.refs[k] : runRef(k));
  const flags = [];
  if (bases.length > 1) flags.push(['CHECK', `Several AQTG sets in this folder (${bases.join(', ')}). Checked: ${base || '(top folder)'}.`]);
  if (!M) flags.push(['CHECK', 'No approved MQTG is filed in FRS for this simulator yet: the reference data and MQTG plots were taken from the run folder. File the approved MQTG (QTG → Approved MQTG) so every check uses the sealed copy.']);
  if (reportOnly) flags.push(['CHECK', 'Reports only: this folder holds the NyaPlane reports but not the raw AQTG data (QTG Data\\AQTG Results Cur). FRS checked each report (result statement, S/N, date, flaps, mass and CG against the approved MQTG, Result Analysis values against CS-FSTD(A) tolerances). The reference data NyaPlane used and the time histories cannot be verified from the reports: tests without a full Result Analysis need your plot review and decision.']);
  // aircraft selection
  const selF = files.find((f) => /SelectAircraft\.txt$/i.test(f.rel));
  let mode = null;
  if (selF) { const lines = (await io.text(selF.path)).split(/\r?\n/).map((s) => s.trim()).filter(Boolean); mode = lines[lines.length - 1] || null; }
  if (dev.reader.aircraftSelection && !reportOnly) {
    if (!mode) flags.push(['CHECK', `NyaPlane aircraft selection file (SelectAircraft.txt) is not in this folder. Confirm that selection ${dev.reader.aircraftSelection} was used for the run.`]);
    else if (mode !== dev.reader.aircraftSelection) flags.push(['FLAG', `NyaPlane aircraft selection is ${mode}. ${dev.serial} is qualified with selection ${dev.reader.aircraftSelection}.`]);
  }
  // data format must be this simulator's
  const anyCur = reportOnly ? null : files.find((f) => f.rel.startsWith(`${dataDir}AQTG Results Cur/`));
  if (anyCur) {
    const ncol = (await io.text(anyCur.path)).split(/\r?\n/)[0].trim().split(/\s+/).length;
    if (dev.reader.columns && ncol !== dev.reader.columns) flags.push(['FLAG', `The run data has ${ncol} columns; ${dev.serial} data has ${dev.reader.columns}. This is not a run of this simulator.`]);
  }
  // reference data in the run folder against the approved fingerprints
  progress('Checking MQTG reference data (SHA-256) …');
  const B = dev.mqtg.refs;
  const keys = Object.keys(B);
  const present = keys.filter((k) => runRef(k));
  const shas = present.length ? await io.sha(present.map((k) => runRef(k).path)) : [];
  let refOk = 0;
  const refBad = [];
  const refMiss = keys.filter((k) => !runRef(k));
  present.forEach((k, i) => (shas[i] === B[k].sha256 ? refOk++ : refBad.push(k)));
  if (refBad.length) flags.push(['FLAG', `MQTG reference data in the NyaPlane folder differs from the approved MQTG (${dev.mqtg.label}) for: ${refBad.join(', ')}. Do not use these results until resolved.`]);
  if (refMiss.length && refMiss.length < keys.length) flags.push(['CHECK', `MQTG reference files not present in the run folder: ${refMiss.join(', ')} (integrity not verifiable for these).`]);
  if (refMiss.length === keys.length && !reportOnly) flags.push(['CHECK', 'The run folder has no MQTG reference data (AQTG Results Ref), so it cannot be shown that NyaPlane compared against the approved MQTG. Copy the whole NyaPlane folder from the simulator PC.']);
  // test-definition files
  const defs = {};
  const defFiles = DEF_FILES.map((n) => [n, byRel.get(dataDir + n)]);
  const defSha = await io.sha(defFiles.filter(([, f]) => f).map(([, f]) => f.path));
  let di = 0;
  for (const [fn, f] of defFiles) {
    if (!f) { defs[fn] = { status: reportOnly ? 'not in folder (reports only)' : 'missing' }; if (!reportOnly) flags.push(['CHECK', `${fn} not found in the AQTG folder.`]); continue; }
    const h = defSha[di++];
    const ok = h === dev.mqtg.definitionFiles[fn];
    defs[fn] = { status: ok ? 'MQTG set' : 'DIFFERENT', modified: new Date(f.mtime), sha: h };
    if (!ok) flags.push(['FLAG', `${fn} is not the test-definition file used for the MQTG (modified ${fmt(new Date(f.mtime))}). Wrong test suite/loading likely.`]);
  }
  // reports
  const plots = new Map();
  for (const f of files) {
    if (!f.rel.startsWith(`${base}QTG Plots/`)) continue;
    const m = fname(f.rel).match(PDF_RE);
    if (m) plots.set(`${m[1].toUpperCase()}|${m[2]}|${m[4]}|${m[5]}`, f);
  }
  if (!plots.size) for (const f of files) { const m = fname(f.rel).match(PDF_RE); if (m) plots.set(`${m[1].toUpperCase()}|${m[2]}|${m[4]}|${m[5]}`, f); }
  const mPlot = (key, conf, dir) => (M ? M.pdfs.get(`MQTG|${key}|${conf}|${dir}`) : null) || plots.get(`MQTG|${key}|${conf}|${dir}`);
  const mats = new Map();
  const mat = async (f) => { if (!mats.has(f.path)) mats.set(f.path, P2.parseMatrix(await io.text(f.path))); return mats.get(f.path); };
  // the block
  const plan = dev.quarters[q] || [];
  const rows = [];
  for (const [i, t] of plan.entries()) {
    const [csRef, desc, key, conf, dir, man, mconf] = t;
    progress(`Checking ${q} test ${i + 1} of ${plan.length} (${csRef}) …`);
    const row = { no: i + 1, csRef, desc, key, conf, dir, notes: [], status: 'OK', files: {} };
    if (!key) { row.status = 'CHECK'; row.notes.push('Listed in the QTG Table but there is no NyaPlane automatic test or MQTG record for it.'); rows.push(row); continue; }
    const k = `${man}_Conf_${mconf}`;
    const cf = cur(k);
    const qf = plots.get(`QTG|${key}|${conf}|${dir}`);
    const mf = mPlot(key, conf, dir);
    const rf = ref(k);
    row.files = { cur: cf, qPdf: qf, mPdf: mf, ref: rf };
    if (cf) {
      row.dataTime = new Date(cf.mtime);
      const d = parseDataText(await io.text(cf.path));
      row.data = d;
      const b = B[k];
      if (b) {
        if (Math.abs(d.flap - b.flap) > LIMITS.flap) { row.status = 'FLAG'; row.notes.push(`Flap ${d.flap.toFixed(1)}° vs MQTG ${b.flap.toFixed(1)}° (wrong aircraft model or loading).`); }
        if ((Math.abs(d.mass - b.mass) / b.mass) * 100 > LIMITS.massPct) { row.status = 'FLAG'; row.notes.push(`Mass ${d.mass.toFixed(1)} kg vs MQTG ${b.mass.toFixed(1)} kg (wrong loading / test suite).`); }
        if (Math.abs(d.cg - b.cg) > LIMITS.cg) { row.status = 'FLAG'; row.notes.push(`CG ${d.cg.toFixed(2)} m vs MQTG ${b.cg.toFixed(2)} m.`); }
        row.cfg = `Flap ${d.flap.toFixed(1)}/${b.flap.toFixed(1)}°; mass ${d.mass.toFixed(0)}/${b.mass.toFixed(0)} kg`;
      }
    } else if (!reportOnly) { row.status = 'FLAG'; row.notes.push('No AQTG result data for this test.'); }
    if (qf) {
      let qi;
      try { qi = await pdfInfo(pdfjs, await io.bytes(qf.path), true); } catch (e) { qi = { success: false, err: e.message }; row.notes.push(`Report could not be read: ${e.message}`); }
      row.q = qi;
      if (qi.failed) {
        if (row.status === 'OK') row.status = 'CHECK';
        row.notes.push(`NyaPlane: the test is NOT successful${qi.remark && !/^none$/i.test(qi.remark) ? ` (${qi.remark})` : ''}.`);
      } else if (!qi.success) { row.status = 'FLAG'; row.notes.push('NyaPlane report does not state "The test is successful".'); }
      if (qi.serial && qi.serial !== dev.serial) { row.status = 'FLAG'; row.notes.push(`Report FSTD S/N is ${qi.serial}.`); }
      if (mf) {
        let mi = {};
        try { mi = await pdfInfo(pdfjs, await io.bytes(mf.path)); } catch (e) { row.notes.push(`MQTG report could not be read: ${e.message}`); }
        row.m = mi;
        if (qi.gear && mi.gear && qi.gear !== mi.gear) { row.status = 'FLAG'; row.notes.push(`Gear ${qi.gear} vs MQTG ${mi.gear}.`); }
        if (qi.flap != null && mi.flap != null && Math.abs(qi.flap - mi.flap) > LIMITS.flap) { row.status = 'FLAG'; if (!row.notes.some((n) => n.startsWith('Flap'))) row.notes.push(`Report flaps ${qi.flap}° vs MQTG ${mi.flap}°.`); }
      }
      if (reportOnly) {
        const b = B[k];
        if (qi.date) row.reportTime = qi.date;
        // the filed MQTG report states the same quantities as the run report (initial condition), so it is
        // the like-for-like reference; the data fingerprint (mean flap over the run) is used only without it
        const mi = row.m && row.m.mass != null ? row.m : null;
        const ref0 = mi ? { flap: mi.flap, mass: mi.mass, cg: mi.cg, src: 'MQTG report' } : b ? { flap: P2.groupOf(csRef) === '2c(2)' ? null : b.flap, mass: b.mass, cg: b.cg, src: 'MQTG' } : null;
        if (ref0) {
          if (!mi && ref0.flap != null && qi.flap != null && Math.abs(qi.flap - ref0.flap) > LIMITS.flap) { row.status = 'FLAG'; row.notes.push(`Report flaps ${qi.flap}° vs MQTG ${ref0.flap.toFixed(1)}° (wrong aircraft model or loading).`); }
          if (qi.mass != null && ref0.mass != null && (Math.abs(qi.mass - ref0.mass) / ref0.mass) * 100 > LIMITS.massPct) { row.status = 'FLAG'; row.notes.push(`Report mass ${qi.mass.toFixed(1)} kg vs ${ref0.src} ${ref0.mass.toFixed(1)} kg (wrong loading / test suite).`); }
          if (qi.cg != null && ref0.cg != null && Math.abs(qi.cg - ref0.cg) > LIMITS.cg) { row.status = 'FLAG'; row.notes.push(`Report CG ${qi.cg.toFixed(2)} m vs ${ref0.src} ${ref0.cg.toFixed(2)} m.`); }
          if (qi.mass == null) { if (row.status === 'OK') row.status = 'CHECK'; row.notes.push('Aircraft mass not found in the report: configuration not verified.'); }
          const f1 = (v) => (v == null ? '?' : (+v).toFixed(1));
          row.cfg = `Flap ${f1(qi.flap)}/${f1(ref0.flap)}°; mass ${qi.mass != null ? qi.mass.toFixed(0) : '?'}/${ref0.mass != null ? ref0.mass.toFixed(0) : '?'} kg`;
        }
      }
      if (row.dataTime && qi.date) {
        const gap = (qi.date - row.dataTime) / 3.6e6;
        if (gap < -0.1 || gap > MAX_GAP_H) { if (row.status === 'OK') row.status = 'CHECK'; row.notes.push(`Report printed ${fmt(qi.date)} but data recorded ${fmt(row.dataTime)}: report and data are not from the same run.`); }
      }
    } else { row.status = 'FLAG'; row.notes.push('No NyaPlane QTG report (PDF) for this test in the folder.'); }
    // Phase 2: CS-FSTD(A) tolerance check and independent recompute
    if (dev.ruleSet && reportOnly && qf && row.q) row.p2 = reportEval(csRef, row.q);
    if (dev.ruleSet && cf && rf) {
      try {
        row.p2 = P2.evaluate(csRef, await mat(rf), await mat(cf), dir, row.q?.ra || null, !!row.q?.success, { ruleSet: dev.ruleSet, engines: dev.engines, level: dev.level });
      } catch (e) { row.p2 = { verdict: 'REVIEW', checks: [], notes: [`Tolerance check could not run: ${e.message}`] }; }
    }
    rows.push(row);
  }
  // session consistency inside the block
  const tOf = (r) => r.dataTime || r.reportTime;
  const times = rows.filter(tOf).map((r) => tOf(r).getTime()).sort((a, b) => a - b);
  if (times.length) {
    const med = times[Math.floor(times.length / 2)];
    for (const r of rows) if (tOf(r) && Math.abs(tOf(r) - med) / 3.6e6 > MAX_GAP_H) { if (r.status === 'OK') r.status = 'CHECK'; r.notes.push(`${r.dataTime ? 'Data recorded' : 'Report printed'} on a different day from the rest of this block (not re-run in this session).`); }
  }
  let qtgVersion = null;
  for (const r of rows) if (r.q?.version) { qtgVersion = r.q.version; break; }
  return {
    device: o.devId, serial: dev.serial, q, base, mode, flags, reportOnly, refOk, refTotal: keys.length, refBad, refMiss, defs, rows, p2: !!dev.ruleSet,
    from: times.length ? new Date(times[0]) : null, to: times.length ? new Date(times[times.length - 1]) : null,
    qtgVersion, source: scan.root, sourceName: scan.name, mqtgLabel: M ? M.label : dev.mqtg.label, mqtgFiled: !!M, engine: ENGINE,
  };
}

/** CS-FSTD result of one test, with the reviewer's decision where one is needed. */
export function rowResult(run, r, decisions = {}) {
  if (!run.p2) return null;
  if (!r.key) return { res: 'N/A', why: 'No NyaPlane automatic test' };
  if (r.status === 'FLAG') return { res: 'INVALID', why: 'Configuration / record check failed. Re-run the test.' };
  let res = r.p2 ? r.p2.verdict : 'REVIEW';
  if (res === 'PASS' && r.status === 'CHECK') res = 'REVIEW';
  const d = decisions[r.no];
  if (res === 'REVIEW' && d && d.res && d.note) return { res: d.res, decided: d };
  return { res };
}

export function needsDecision(r) {
  return !!(r.key && r.p2 && (r.p2.verdict === 'REVIEW' || (r.p2.verdict === 'PASS' && r.status === 'CHECK')) && r.status !== 'FLAG');
}

/** Counts and the reasons (if any) the block cannot be filed yet. */
export function blockState(run, decisions = {}, ackRun = false) {
  const out = { pass: 0, fail: 0, review: 0, invalid: 0, tests: 0, blockers: [] };
  for (const r of run.rows) {
    const x = rowResult(run, r, decisions);
    if (!x || x.res === 'N/A') continue;
    out.tests++;
    if (x.res === 'PASS') out.pass++;
    else if (x.res === 'FAIL') out.fail++;
    else if (x.res === 'INVALID') out.invalid++;
    else out.review++;
  }
  if (!run.p2) out.blockers.push(`The tolerance check is not available for ${run.serial} (no rule set in the device profile).`);
  if (run.flags.some((f) => f[0] === 'FLAG')) out.blockers.push('Run-level FLAG items (see the findings). This run cannot be filed.');
  if (out.invalid) out.blockers.push(`${out.invalid} test(s) INVALID (configuration, record or run data). Re-run them.`);
  if (out.review) out.blockers.push(`${out.review} test(s) need a reviewer decision (REVIEW). Record a decision and reason for each.`);
  if (run.flags.some((f) => f[0] === 'CHECK') && !ackRun) out.blockers.push('Tick "Run-level CHECK items reviewed" after checking them.');
  return out;
}

/** Short configuration text for the results summary. */
export function cfgText(run, dev, r) {
  const q = r.q || {};
  const a = [];
  if (q.flap != null) a.push(`flaps ${(Math.round(q.flap * 10) / 10).toString().replace(/\.0$/, '')}°`);
  if (q.gear === 'DOWN' && dev.landingGear !== 'fixed') a.push('gear down');
  if (q.ias > 1) { a.push(`${Math.round(q.ias)} KIAS`); if (q.alt != null) a.push(`${Math.round(q.alt).toLocaleString('en-US')} ft`); } else if (q.ias != null) a.push('ground');
  return a.length ? ` (${a.join(', ')})` : '';
}

/** Summary stored with the filed record (also read by the Quarters view and the reports). */
export function summary(run, decisions, extra = {}) {
  const counts = { OK: 0, CHECK: 0, FLAG: 0 };
  run.rows.forEach((r) => counts[r.status]++);
  const bs = blockState(run, decisions, true);
  const results = run.rows.map((r) => {
    const x = rowResult(run, r, decisions);
    return { ref: r.csRef, test: r.desc, status: r.status, result: x ? x.res : null, decided: x?.decided ? { res: x.decided.res, note: x.decided.note } : null, nyaplane: r.q ? (r.q.success ? 'successful' : r.q.failed ? 'not successful' : 'not stated') : null, reportDate: r.q?.date || null, dataTime: r.dataTime || null, notes: r.notes.concat(r.p2?.notes || []) };
  });
  return {
    engine: run.engine, device: run.device, purpose: extra.purpose || 'Recurrent QTG (quarterly block)', comments: extra.comments || '',
    mqtg: { label: run.mqtgLabel, filed: run.mqtgFiled, identical: run.refOk, total: run.refTotal, different: run.refBad, missing: run.refMiss },
    findings: run.flags, source: run.sourceName,
    blocks: [{ block: run.q, tests: bs.tests, counts, pass: bs.pass, fail: bs.fail, from: run.from, to: run.to, results, attention: results.filter((x) => x.result !== 'PASS' && x.result !== 'N/A') }],
  };
}
