// QTG quarterly report (A4 landscape PDF): the results summary LLFA-SIM-F03A (part 1 results,
// part 2 block summary, declaration, sign-off) followed by the QTG run check record (run details,
// every record check, every tolerance check with how it was obtained, findings, scope).
// Layout follows the QRT F03A and check record so the records read the same as before.

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { safe } from '../forms.js';
import { rowResult, blockState, cfgText, fmt, needsDecision } from './engine.js';

const INK = rgb(0.08, 0.1, 0.15);
const GREY = rgb(0.4, 0.43, 0.48);
const LINE = rgb(0.45, 0.48, 0.53);
const HEAD = rgb(0.86, 0.89, 0.94);
const BLUE = rgb(0.11, 0.25, 0.58);
const BRONZE = rgb(0.6, 0.5, 0.31);
const OKC = rgb(0.84, 0.94, 0.86);
const BADC = rgb(0.98, 0.84, 0.82);
const CHKC = rgb(1, 0.94, 0.78);
const RED = rgb(0.72, 0.12, 0.1);
const FILL = { PASS: OKC, OK: OKC, FAIL: BADC, INVALID: BADC, FLAG: BADC, REVIEW: CHKC, CHECK: CHKC };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const W = 842;
const H = 595;
const M = 26;

class Pdf {
  static async create(o) {
    const p = new Pdf();
    p.doc = await PDFDocument.create();
    p.f = await p.doc.embedFont(StandardFonts.Helvetica);
    p.b = await p.doc.embedFont(StandardFonts.HelveticaBold);
    p.i = await p.doc.embedFont(StandardFonts.HelveticaOblique);
    p.word = await p.doc.embedFont(StandardFonts.TimesRomanBoldItalic);
    if (o.corsiva) { try { p.doc.registerFontkit(fontkit); p.word = await p.doc.embedFont(o.corsiva); } catch {} }
    p.logo = null;
    if (o.logoPng) { try { p.logo = await p.doc.embedPng(o.logoPng); } catch {} }
    p.footer = o.footer || '';
    p.pages = [];
    return p;
  }
  page() {
    this.p = this.doc.addPage([W, H]);
    this.pages.push(this.p);
    this.y = M;
    return this;
  }
  text(t, x, top, size, o = {}) {
    t = safe(t);
    const font = o.font || this.f;
    const w = font.widthOfTextAtSize(t, size);
    const xx = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    this.p.drawText(t, { x: xx, y: H - top - size * 0.82, size, font, color: o.color || INK });
    return w;
  }
  wrap(t, size, maxW, font = this.f) {
    const out = [];
    for (const para of String(t ?? '').split('\n').map(safe)) {
      let cur = '';
      for (const w of para.split(/\s+/).filter(Boolean)) {
        const tt = cur ? `${cur} ${w}` : w;
        if (font.widthOfTextAtSize(tt, size) <= maxW) cur = tt;
        else {
          if (cur) out.push(cur);
          cur = w;
          while (font.widthOfTextAtSize(cur, size) > maxW && cur.length > 4) { let k = cur.length - 1; while (k > 1 && font.widthOfTextAtSize(cur.slice(0, k), size) > maxW) k--; out.push(cur.slice(0, k)); cur = cur.slice(k); }
        }
      }
      out.push(cur);
    }
    return out.length ? out : [''];
  }
  box(x, top, w, h, fill) {
    this.p.drawRectangle({ x, y: H - top - h, width: w, height: h, color: fill || undefined, borderColor: LINE, borderWidth: 0.5 });
  }
  /** Height a cell needs. */
  cellH(c, w) {
    const size = c.size || 7;
    return this.wrap(c.t, size, w - 5, c.bold ? this.b : c.it ? this.i : this.f).length * size * 1.22 + 4;
  }
  cell(c, x, top, w, h) {
    const size = c.size || 7;
    this.box(x, top, w, h, c.fill);
    const font = c.bold ? this.b : c.it ? this.i : this.f;
    const lines = this.wrap(c.t, size, w - 5, font);
    const th = lines.length * size * 1.22;
    let yy = top + (c.top ? 2.5 : Math.max(2, (h - th) / 2));
    for (const ln of lines) {
      const xx = c.align === 'center' ? x + w / 2 : c.align === 'right' ? x + w - 2.5 : x + 2.5;
      this.text(ln, xx, yy, size, { font, color: c.color, align: c.align });
      yy += size * 1.22;
    }
  }
  /**
   * One table row (block). widths: column widths. left: cells spanning the block at the start,
   * subs: rows of middle cells, right: cells spanning the block at the end. Breaks the page first
   * if the block does not fit; head() redraws the column heading.
   */
  block(widths, left, subs, right, head) {
    const nL = left.length;
    const nR = right.length;
    const mid = widths.slice(nL, widths.length - nR);
    const subH = subs.map((r) => Math.max(10, ...r.map((c, k) => this.cellH(c, sumSpan(mid, k, c)))));
    const total = Math.max(subH.reduce((a, b) => a + b, 0), ...left.map((c, k) => this.cellH(c, widths[k])), ...right.map((c, k) => this.cellH(c, widths[nL + mid.length + k])));
    if (this.y + total > H - M - 16) { this.page(); if (head) head(); }
    const extra = total - subH.reduce((a, b) => a + b, 0);
    if (subH.length) subH[subH.length - 1] += extra;
    let x = M;
    left.forEach((c, k) => { this.cell(c, x, this.y, widths[k], total); x += widths[k]; });
    const xm = x;
    let yy = this.y;
    subs.forEach((r, i) => {
      let xx = xm;
      let k = 0;
      for (const c of r) { const w = sumSpan(mid, k, c); this.cell(c, xx, yy, w, subH[i]); xx += w; k += c.span || 1; }
      yy += subH[i];
    });
    x = xm + mid.reduce((a, b) => a + b, 0);
    right.forEach((c, k) => { const w = widths[nL + mid.length + k]; this.cell(c, x, this.y, w, total); x += w; });
    this.y += total;
  }
  row(widths, cells, head) { this.block(widths, [], [cells], [], head); }
  finish() {
    const n = this.pages.length;
    this.pages.forEach((pg, i) => {
      this.p = pg;
      this.text(this.footer, M, H - M + 6, 6, { color: GREY });
      this.text(`Page ${i + 1} of ${n}`, W - M, H - M + 6, 6, { color: GREY, align: 'right' });
    });
    return this.doc.save();
  }
}
const sumSpan = (ws, k, c) => ws.slice(k, k + (c.span || 1)).reduce((a, b) => a + b, 0);
const scale = (fr) => { const t = fr.reduce((a, b) => a + b, 0); return fr.map((v) => (v * (W - 2 * M)) / t); };
const C = (t, o = {}) => ({ t: t ?? '', ...o });

function header(P, o, title, ref, issue) {
  const ws = scale([22.9, 47.9, 13.2, 16]);
  const x0 = M;
  const top = P.y;
  // organisation block with the LLFA bird and wordmark
  P.box(x0, top, ws[0], 52);
  if (P.logo) { const h = 40; P.p.drawImage(P.logo, { x: x0 + 5, y: H - top - 46, width: (P.logo.width * h) / P.logo.height, height: h }); }
  P.text('Layang Layang', x0 + 36, top + 7, 13, { font: P.word, color: BLUE });
  P.text('Flying Academy', x0 + 36, top + 21, 13, { font: P.word, color: BLUE });
  P.text(o.unit, x0 + 36, top + 38, 6.5, { font: P.b });
  const xr = x0 + ws[0];
  const hh = [11, 22, 19];
  const cells = [
    [C('FORM TITLE', { bold: true, size: 6.5, fill: HEAD }), C('FORM REF.', { bold: true, size: 6.5, fill: HEAD }), C('ISSUE / REVISION', { bold: true, size: 6.5, fill: HEAD })],
    [C(title, { bold: true, size: 8 }), C(ref, { size: 8, align: 'center' }), C(issue, { size: 7.5, align: 'center' })],
  ];
  let yy = top;
  cells.forEach((r, i) => { let xx = xr; r.forEach((c, k) => { P.cell(c, xx, yy, ws[k + 1], hh[i]); xx += ws[k + 1]; }); yy += hh[i]; });
  P.cell(C(`CLASSIFICATION: UNCONTROLLED WHEN PRINTED - Ref: ${o.basis}; ${o.ruleSet}, AMC1 FSTD(A).300`, { it: true, size: 6.5 }), xr, yy, ws[1] + ws[2] + ws[3], hh[2]);
  P.y = top + 52 + 4;
}

export async function genQtgReport(o) {
  const { run, dev, decisions = {}, ackRun } = o;
  const d = o.details || {};
  const q = run.q;
  const P = await Pdf.create({ logoPng: o.logoPng, corsiva: o.corsiva, footer: `${o.basis} | ${dev.ruleSet}, AMC1 FSTD(A).300(a)(9), Appendix 6 | LLFA-SIM-F03A | ${o.engine} | ${o.validation} | Generated in FRS by ${o.by}, ${o.generatedAt}` });
  const org = { unit: o.unit, basis: o.basis, ruleSet: dev.ruleSet };
  const rows = run.rows.filter((r) => r.key);
  const dates = rows.map((r) => r.q?.date).filter(Boolean).sort((a, b) => a - b);
  const d0 = dates[0];
  const d1 = dates[dates.length - 1];
  const dTxt = !d0 ? '-' : d0.toDateString() === d1.toDateString() ? `${d0.getDate()} ${MONTHS[d0.getMonth()]} ${d0.getFullYear()}` : `${d0.getDate()} ${MONTHS[d0.getMonth()]} - ${d1.getDate()} ${MONTHS[d1.getMonth()]} ${d1.getFullYear()}`;
  const bs = blockState(run, decisions, ackRun);

  // ---------------- F03A ----------------
  P.page();
  header(P, org, 'QTG QUARTERLY RESULTS SUMMARY (ATTACHMENT TO LLFA-SIM-F03, PART 1 ITEM 5)', 'LLFA-SIM-F03A', o.f03aIssue || 'ISSUE 1 REVISION 0');
  const wi = scale([11, 33, 11, 18, 10, 17]);
  const L = (t) => C(t, { bold: true, size: 6.8, fill: HEAD });
  P.row(wi, [L('FSTD ID'), C(o.sims.map((s) => `${s.id === run.device ? '[X]' : '[ ]'} ${s.id}${s.cls ? ` (${s.cls})` : ''}`).join('    ')), L('Qualification'), C(`${dev.level}${dev.class ? `, ${dev.class}` : ''}`), L('Quarter / Block'), C(`${q} - ${d1 ? `${MONTHS[d1.getMonth()]} ${d1.getFullYear()}` : ''}`, { bold: true })]);
  P.row(wi, [L('QTG software / version'), C(`NyaPlane VS23, QTG Version No. ${run.qtgVersion || '?'}`), L('Date tests performed'), C(dTxt), L('Test mode'), C(d.testMode || dev.testMode || 'Automatic')]);
  P.row(wi, [L('Reference data'), C(`Approved MQTG ${run.mqtgLabel} (Appendix 6 to AMC1 FSTD(A).300)`), L('Tolerances'), C('AMC1 FSTD(A).300(b)(3), recurrent'), L('CoQ / UAC valid to'), C(d.coq || dev.coqValidTo || '')]);
  P.y += 5;
  P.text('PART 1: QTG VALIDATION TEST RESULTS', M, P.y, 8.5, { font: P.b }); P.y += 12;
  const wr = scale([3, 6.5, 27, 17.5, 15, 6.5, 6.5, 10.5, 7.5]);
  const th = () => P.row(wr, ['NO.', 'QTG REF.', 'TEST TITLE / CONFIGURATION', 'PARAMETER ASSESSED', 'TOLERANCE', 'MQTG', 'QTG', 'DEVIATION', 'RESULT'].map((t) => C(t, { bold: true, size: 6.5, fill: HEAD, align: 'center' })));
  th();
  const decNotes = [];
  rows.forEach((r, i) => {
    const no = i + 1;
    const x = rowResult(run, r, decisions);
    const ra = (r.p2?.checks || []).filter((c) => c.kind === 'ra');
    let sub = [];
    if (ra.length) {
      sub = ra.map((c) => [c.label, c.tolTxt, c.m, c.q, c.dev, !c.pass]);
      const climbTh = (r.p2.checks || []).find((c) => c.kind === 'th' && /^Airspeed vs/.test(c.label));
      if (climbTh) sub.push(['Airspeed vs. time', climbTh.tolTxt, 'Time history', 'Time history', climbTh.pass ? 'Within band throughout' : x.decided ? 'Checker flag - see note *' : 'Outside band', !climbTh.pass]);
    } else if (r.p2?.basis === 'report') {
      sub = [[r.p2.title || r.desc, r.p2.tolTxt || '', 'See plot', 'See plot', x?.decided ? `Plot review: ${x.decided.res} *` : 'Plot review needed', x?.res !== 'PASS']];
    } else if (r.p2) {
      const ok = (r.p2.checks || []).filter((c) => c.kind !== 'info').every((c) => c.pass);
      const vals = (r.p2.checks || []).filter((c) => c.kind === 'val');
      if (vals.length) sub = vals.map((c) => [c.label, c.tolTxt, c.m, c.q, c.dev, !c.pass]);
      else sub = [[r.p2.title || '', r.p2.tolTxt || '', 'Time history', 'Time history', ok ? 'Within band throughout' : x.decided ? 'Checker flag - see note *' : 'Outside band', !ok && !x.decided]];
    } else sub = [['-', '-', '-', '-', '-', false]];
    if (x?.decided) decNotes.push(`* No. ${no}, ${r.csRef}: ${r.p2?.basis === 'report' ? 'checked from the report only, plots compared by the reviewer' : (r.p2?.checks || []).some((c) => c.kind !== 'info' && !c.pass) ? 'checker data check outside tolerance' : 'not confirmed by both NyaPlane and the checker'}; reviewer decision ${x.decided.res}: ${x.decided.note}`);
    const res = x ? x.res : r.status;
    P.block(wr,
      [C(no, { align: 'center' }), C(r.csRef, { align: 'center' }), C(`${r.desc}${cfgText(run, dev, r)}`)],
      sub.map((s) => [C(s[0]), C(s[1]), C(s[2], { align: 'center' }), C(s[3], { align: 'center' }), C(s[4], { align: 'center', color: s[5] ? RED : undefined })]),
      [C(`${res}${x?.decided ? '*' : ''}`, { bold: true, align: 'center', fill: FILL[res] })], th);
  });
  const anyStall = rows.some((r) => r.p2?.title === 'Stall warning');
  const notes = ['Deviation = QTG - MQTG, in absolute units. For parameters near zero (e.g. bank), absolute deviation is used instead of the NyaPlane % error (AMC1 FSTD(A).300(b), tolerance notes). Where two tolerances are given, the less restrictive applies. Time-history parameters checked against the MQTG tolerance band.']
    .concat(rows.some((r) => r.p2?.checks?.some((c) => c.label === 'Tt (s)')) ? ['1f: AMC1 FSTD(A).300(b)(3) allows +/-0.25 s as an alternative for Ti only; Tt is assessed at +/-10%.'] : [])
    .concat(anyStall ? ['Approach-to-stall values taken at the stall warning.'] : []).concat(decNotes);
  P.y += 3;
  for (const n of notes) for (const ln of P.wrap(n, 6.5, W - 2 * M)) { if (P.y > H - M - 26) P.page(); P.text(ln, M, P.y, 6.5, { color: GREY }); P.y += 8; }
  P.y += 4;
  if (P.y > H - M - 150) P.page();
  P.text('PART 2: BLOCK SUMMARY', M, P.y, 8.5, { font: P.b }); P.y += 12;
  const ws2 = scale([16.7, 8.3, 16.7, 8.3, 16.7, 33.3]);
  const failed = bs.fail;
  const overall = failed ? `${failed} test(s) outside the recurrent tolerances of the approved MQTG (see Part 1). Defect(s) raised on LLFA-SIM-F08${d.f08Ref ? ` (${d.f08Ref})` : ''}; corrective action and re-test required.`
    : 'All tests within the recurrent tolerances of the approved MQTG. FSTD performance maintained at its initially qualified standard. No corrective action required.';
  P.row(ws2, [L('Tests in this block'), C(bs.tests, { bold: true, align: 'center' }), L('Passed / Failed'), C(`${bs.pass} / ${failed}`, { bold: true, align: 'center' }), L('Defects raised (LLFA-SIM-F08)'), C(failed ? (d.f08Ref || 'Required - ref: ____________') : 'Nil', { bold: true })]);
  P.block(ws2, [L(`Subjective tests (${q})`)], [[C(d.subjRef ? `[X] Completed   Ref: ${d.subjRef}` : '[ ] Completed   Ref: ____________________ dated ____________', { span: 3 }), L('Attachments'), C(`NyaPlane QTG reports (${rows.filter((r) => r.files?.qPdf).length}); QTG run check record (this document, part 2).${d.attNote ? ` ${d.attNote}` : ''}`)]], [], null);
  P.block(ws2, [L('Overall result')], [[C(overall, { bold: true, span: 5 })]], [], null);
  P.y += 5;
  P.text('I confirm that the tests above were performed in accordance with the approved MQTG procedures and that the results recorded are a true record of the attached NyaPlane reports.', M, P.y, 7, { font: P.i }); P.y += 12;
  sigBlock(P, o);

  // ---------------- check record ----------------
  P.page();
  header(P, org, `QTG RUN CHECK RECORD - ${q} BLOCK`, `${run.device.split('-')[0]}-${q}`, 'FRS record');
  const wk = scale([14, 36, 14, 36]);
  const counts = { OK: 0, CHECK: 0, FLAG: 0 };
  run.rows.forEach((r) => counts[r.status]++);
  P.row(wk, [L('FSTD'), C(dev.title), L('QTG / MQTG'), C(`NyaPlane VS23, QTG Version No. ${run.qtgVersion || '?'} (MQTG ${run.mqtgLabel}${run.mqtgFiled ? ', filed in FRS' : ', taken from the run folder'})`)]);
  P.row(wk, [L('Run'), C(`${d.label || '-'} - ${d.purpose || 'Recurrent QTG (quarterly block)'}${d.note ? `\n${d.note}` : ''}`), L(run.reportOnly ? `${q} reports printed` : `${q} data recorded`), C(`${fmt(run.from)} - ${fmt(run.to)}`)]);
  P.row(wk, [L('MQTG reference in run folder'), run.reportOnly ? C('Not verifiable: reports only (no raw AQTG data in the folder). Configuration in each report checked against the approved MQTG.', { fill: CHKC }) : C(`${run.refOk} of ${run.refTotal} files identical to the approved MQTG (SHA-256)${run.refMiss.length ? `; ${run.refMiss.length} not in the folder` : ''}${run.refBad.length ? `; DIFFERENT: ${run.refBad.join(', ')}` : ''}`, { fill: run.refBad.length ? BADC : run.refMiss.length ? CHKC : OKC }), L('NyaPlane selection'), C(dev.reader.aircraftSelection ? (run.mode === dev.reader.aircraftSelection ? `Selection ${run.mode} (as qualified)` : run.mode || 'not found') : 'n/a (single aircraft)')]);
  P.row(wk, [L('Test-definition files'), C(Object.entries(run.defs).map(([k, v]) => `${k}: ${v.status}${v.modified ? ` (${fmt(v.modified)})` : ''}`).join('   '), { span: 3 })]);
  P.row(wk.slice(0, 1).concat([wk[1] + wk[2] + wk[3]]), [L('Source folder'), C(run.source, { it: true })]);
  P.y += 5;
  const wt = scale([3, 6, 15, 9, 9, 7, 15, 5, 6, 25]);
  const th2 = () => P.row(wt, ['No.', 'QTG ref.', 'Test', 'Report printed', 'Data recorded', 'NyaPlane', 'Configuration (run / MQTG)', 'Record check', 'CS-FSTD result', 'Notes'].map((t) => C(t, { bold: true, size: 6.3, fill: HEAD, align: 'center' })));
  th2();
  for (const r of run.rows) {
    const x = rowResult(run, r, decisions);
    const nya = r.q ? (r.q.success ? 'Successful' : r.q.failed ? 'NOT successful' : 'Not stated') : '-';
    const notesTxt = r.notes.concat(r.p2?.notes || []).concat(x?.why && x.res !== 'N/A' ? [x.why] : []).join(' ');
    P.row(wt, [C(r.no, { align: 'center' }), C(r.csRef), C(r.desc), C(r.q?.date ? fmt(r.q.date) : '-'), C(r.dataTime ? fmt(r.dataTime) : '-'), C(nya, { fill: r.q ? (r.q.success ? OKC : BADC) : undefined }), C(`${r.cfg || '-'}${r.q?.gear ? `; gear ${r.q.gear}` : ''}`), C(r.status, { align: 'center', fill: FILL[r.status] }), C(x ? `${x.res}${x.decided ? '*' : ''}` : '-', { align: 'center', bold: true, fill: x ? FILL[x.res] : undefined }), C(notesTxt, { size: 6.3 })], th2);
  }
  if (run.p2) {
    P.y += 6;
    if (P.y > H - M - 60) P.page();
    P.text('Tolerance checks (CS-FSTD(A) Issue 2, AMC1 FSTD(A).300(b)(3), FNPT II recurrent)', M, P.y, 8, { font: P.b }); P.y += 11;
    const wc = scale([3, 19, 14, 7, 7, 8, 6, 36]);
    const th3 = () => P.row(wc, ['No.', 'Check', 'CS-FSTD(A) tolerance', 'MQTG', 'QTG', 'Deviation', 'Result', 'How it was obtained'].map((t) => C(t, { bold: true, size: 6.3, fill: HEAD, align: 'center' })));
    th3();
    for (const r of run.rows.filter((rr) => rr.key)) {
      const x = rowResult(run, r, decisions);
      const dd = decisions[r.no] || {};
      P.row(wc, [C(r.no, { bold: true, align: 'center', fill: HEAD }), C(`${r.csRef} ${r.desc}`, { bold: true, span: 5, fill: HEAD }), C(x ? `${x.res}${x.decided ? '*' : ''}` : '-', { bold: true, align: 'center', fill: x ? FILL[x.res] : HEAD }), C('', { fill: HEAD })], th3);
      for (const c of r.p2?.checks || []) {
        P.row(wc, [C(''), C(c.label), C(c.tolTxt || ''), C(c.m ?? '', { align: 'center' }), C(c.q ?? '', { align: 'center' }), C(c.dev ?? '', { align: 'center' }), C(c.kind === 'info' ? 'info' : c.pass ? 'within' : 'OUTSIDE', { align: 'center', fill: c.kind === 'info' ? undefined : c.pass ? OKC : BADC }), C(`${c.detail || ''}${c.kind !== 'info' && c.kind !== 'ra' && c.ratio != null ? ` [${Math.round(c.ratio * 100)}% of tolerance]` : ''}`, { size: 6.3, color: GREY })], th3);
      }
      if (needsDecision(r)) P.row(wc, [C(''), C(`Reviewer decision: ${dd.res && dd.note ? `${dd.res} - ${dd.note}` : 'NOT DECIDED'}`, { span: 7, bold: true, fill: dd.res ? undefined : CHKC })], th3);
    }
    P.y += 3;
    const basisTxt = run.reportOnly
      ? 'Checked from the NyaPlane reports only (the raw AQTG data of this run was not available). Result Analysis values are copied from the NyaPlane report and judged against CS-FSTD(A) Issue 2, AMC1 FSTD(A).300(b)(3) (FNPT II; where two tolerances are given the less restrictive is used, except Tt which is +/-10% only). Tests without a complete Result Analysis were judged by the reviewer comparing the QTG and MQTG plots (marked *). Configuration (flaps, mass, CG) in each report was compared with the approved MQTG report.'
      : null;
    for (const ln of P.wrap(basisTxt || 'Result Analysis values are copied from the NyaPlane report and judged against CS-FSTD(A) Issue 2, AMC1 FSTD(A).300(b)(3) (FNPT II; where two tolerances are given the less restrictive is used, except Tt which is +/-10% only). Time-history, snapshot and dynamic checks are computed from the approved MQTG reference data and the run data; the data column mapping is provisional until confirmed by the QTG software maker. A checker finding that disagrees with NyaPlane is never resolved automatically: it is shown as REVIEW and needs a reviewer decision with a reason (marked *).', 6.3, W - 2 * M)) { if (P.y > H - M - 20) P.page(); P.text(ln, M, P.y, 6.3, { color: GREY }); P.y += 7.6; }
  }
  P.y += 6;
  if (P.y > H - M - 110) P.page();
  const wf = scale([16, 84]);
  const overallRec = counts.FLAG || run.flags.some((f) => f[0] === 'FLAG') ? 'FLAG' : counts.CHECK || run.flags.some((f) => f[0] === 'CHECK') ? 'CHECK' : 'OK';
  const ovTxt = { OK: 'Configuration, records and MQTG reference verified for all tests in this block.', CHECK: 'Items needed reviewer attention (see notes and findings).', FLAG: 'Flagged items: this block is not a valid quarterly record until resolved.' }[overallRec];
  P.row(wf, [L('Record checks'), C(`${overallRec}: ${ovTxt} (${counts.OK} OK, ${counts.CHECK} check, ${counts.FLAG} flag)`, { fill: FILL[overallRec] })]);
  if (run.p2) P.row(wf, [L('Tolerances'), C(`${bs.tests} tests: ${bs.pass} pass, ${bs.fail} fail, ${bs.review} review, ${bs.invalid} invalid.${bs.fail ? ' A defect entry (LLFA-SIM-F08) is required for each failed test.' : ''}`, { fill: bs.fail || bs.invalid ? BADC : bs.review ? CHKC : OKC })]);
  if (run.flags.length) P.row(wf, [L('Run-level findings'), C(run.flags.map(([s, t]) => `${s}: ${t}`).join('\n') + (ackRun ? '\nRun-level CHECK items reviewed by the checker.' : ''))]);
  P.row(wf, [L('Scope'), C('Record checks: MQTG reference integrity, test-definition files, aircraft configuration (flap, mass, CG, gear) against the MQTG, NyaPlane verdict, and that reports and data belong to the same run. Tolerance checks: every test against the CS-FSTD(A) FNPT II recurrent tolerances, independently of NyaPlane. The NyaPlane reports remain the primary evidence; any failed test goes to the defect log (LLFA-SIM-F08).', { size: 6.5 })]);
  P.y += 6;
  sigBlock(P, o);
  return P.finish();
}

function sigBlock(P, o) {
  if (P.y > H - M - 70) P.page();
  const ws = scale([25, 25, 25, 25]);
  P.row(ws, [C('CHECKED BY', { bold: true, align: 'center', fill: HEAD, span: 2 }), C('ACKNOWLEDGED BY', { bold: true, align: 'center', fill: HEAD, span: 2 })]);
  P.row(ws, [C(`Name: ${o.checked.name}\n \n `, { top: true }), C('Signature / Date:\n \n ', { top: true }), C(`Name: ${o.ack.name}\n \n `, { top: true }), C('Signature / Date:\n \n ', { top: true })]);
  P.row(ws, [C(o.checked.title, { bold: true, align: 'center', span: 2 }), C(o.ack.title, { bold: true, align: 'center', span: 2 })]);
}
