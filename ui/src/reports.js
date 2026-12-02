// Annual FSTD report (A4 portrait) and CAAM evaluation dossier (A4 landscape),
// built from FRS records. The dossier follows the CAAM recurrent FNPT II
// qualification structure used at Ipoh (cover, contents, representatives,
// agenda, FNPT details, reliability, utilisation, deficiencies, failure
// tabulation, training interruption, PM & QTG, subjective test, software
// updates, findings).

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { safe, hm } from './forms.js';
import { QTG_PLAN } from './qtgplan.js';

const NAVY = rgb(0.075, 0.13, 0.235);
const BRONZE = rgb(0.6, 0.5, 0.31);
const BLUE = rgb(0.11, 0.25, 0.58);
const INK = rgb(0.1, 0.12, 0.18);
const GREY = rgb(0.42, 0.45, 0.5);
const LINE = rgb(0.82, 0.85, 0.89);
const GREEN = rgb(0.11, 0.54, 0.29);
const AMBER = rgb(0.79, 0.54, 0);
const RED = rgb(0.75, 0.2, 0.16);
const SOFT = rgb(0.95, 0.96, 0.975);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const FORM_ROWS = [
  ['Weekly check (F01)', ['WEEKLY']],
  ['Monthly check (F02)', ['MONTHLY']],
  ['3 / 6 month check (F03)', ['QTR', 'SEMI']],
  ['Subjective test', ['SUBJ']],
  ['Flight & discrepancy log (F04)', ['F04']],
  ['Safety briefing (F06)', ['F06']],
  ['Flight Logger report', ['FLOG']],
  ['Reliability report (F07)', ['F07']],
  ['Defect register (F08A)', ['F08A']],
  ['Monthly log summary (F09)', ['F09']],
  ['QTG (quarterly)', ['QTG']],
  ['AIRAC update', ['AIRAC']],
];

export const monthsBetween = (from, to) => {
  const out = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const ty = Number(to.slice(0, 4));
  const tm = Number(to.slice(5, 7));
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
};
const mlabel = (m) => `${MON[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
const dmy = (iso) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso || '');
const pct = (v) => (v == null || !isFinite(v) ? '-' : `${Math.abs(v - Math.round(v)) < 0.05 ? Math.round(v) : v.toFixed(1)}%`);

export function cellStatus(tasks, today, start) {
  if (!tasks.length) return '';
  if (tasks[0].month < (start || '')) return '';
  if (tasks.some((t) => t.status === 'open' && t.due_date < today)) return 'X';
  if (tasks.every((t) => t.status === 'na')) return 'NA';
  if (tasks.every((t) => t.status !== 'open')) return 'OK';
  return 'O';
}

export function simStats(s, months, today, start) {
  const rel = Object.fromEntries(s.reliability.map((r) => [r.month, r]));
  const rows = months.map((m) => {
    const r = rel[m] || {};
    const sched = Number(r.scheduled_h) || 0;
    const down = Number(r.downtime_h) || 0;
    const sess = Number(r.sessions) || 0;
    const lost = Number(r.sessions_lost) || 0;
    return { m, saved: !!rel[m], sched, actual: Number(r.actual_h) || 0, down, maint: Number(r.maint_h) || 0, sess, lost, ta: sched > 0 ? ((sched - down) / sched) * 100 : null, disp: sess > 0 ? ((sess - lost) / sess) * 100 : null };
  });
  const tot = rows.reduce((a, r) => ({ sched: a.sched + r.sched, actual: a.actual + r.actual, down: a.down + r.down, maint: a.maint + r.maint, sess: a.sess + r.sess, lost: a.lost + r.lost }), { sched: 0, actual: 0, down: 0, maint: 0, sess: 0, lost: 0 });
  tot.ta = tot.sched > 0 ? ((tot.sched - tot.down) / tot.sched) * 100 : null;
  tot.disp = tot.sess > 0 ? ((tot.sess - tot.lost) / tot.sess) * 100 : null;
  const tasks = s.tasks.filter((t) => t.month >= (start || ''));
  const pm = tasks.filter((t) => ['WEEKLY', 'MONTHLY', 'QTR', 'SEMI', 'SUBJ'].includes(t.code));
  const due = (t) => t.due_date <= today;
  const pmDue = pm.filter(due);
  const allDue = tasks.filter(due);
  return {
    rows, tot,
    pm: { total: pmDue.length, done: pmDue.filter((t) => t.status === 'done').length, na: pmDue.filter((t) => t.status === 'na').length, open: pmDue.filter((t) => t.status === 'open').length },
    all: { total: allDue.length, done: allDue.filter((t) => t.status !== 'open').length, missed: allDue.filter((t) => t.status === 'open').length },
    defects: { raised: s.defects.length, closed: s.defects.filter((d) => d.status === 'C').length, open: s.defects.filter((d) => d.status !== 'C').length, caam: s.defects.filter((d) => d.caam_required).length },
    bySystem: Object.entries(s.defects.reduce((a, d) => { const k = (d.system || 'Other').split(/[-/,(]/)[0].trim() || 'Other'; a[k] = (a[k] || 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]),
    qtg: s.records.filter((r) => r.rtype === 'QTG'),
    subj: s.records.filter((r) => r.rtype === 'SUBJ').concat(s.tasks.filter((t) => t.code === 'SUBJ' && t.status === 'done' && !t.record_id).map((t) => ({ activity_date: t.done_on, title: t.title, ticked: true }))),
    config: s.records.filter((r) => ['F05', 'TN'].includes(r.rtype)),
  };
}

// ---------------- PDF helpers ----------------
class Doc {
  static async create({ landscape, logoPng, corsivaBytes }) {
    const d = new Doc();
    d.pdf = await PDFDocument.create();
    d.f = await d.pdf.embedFont(StandardFonts.Helvetica);
    d.b = await d.pdf.embedFont(StandardFonts.HelveticaBold);
    d.wordFont = await d.pdf.embedFont(StandardFonts.TimesRomanBoldItalic);
    if (corsivaBytes) {
      try { d.pdf.registerFontkit(fontkit); d.wordFont = await d.pdf.embedFont(corsivaBytes); } catch {}
    }
    d.logo = null;
    try { if (logoPng) d.logo = await d.pdf.embedPng(logoPng); } catch {}
    d.W = landscape ? 842 : 595;
    d.H = landscape ? 595 : 842;
    d.M = landscape ? 40 : 46;
    d.pageNo = 0;
    return d;
  }
  page(header = true) {
    this.p = this.pdf.addPage([this.W, this.H]);
    this.pageNo++;
    this.y = this.M;
    if (header) {
      if (this.logo) {
        const h = 26;
        this.p.drawImage(this.logo, { x: this.M, y: this.H - this.M + 6 - h, width: (this.logo.width * h) / this.logo.height, height: h });
      }
      this.text('Layang Layang Flying Academy', this.M + 24, this.M - 4, 12, { font: this.wordFont, color: BLUE });
      this.text(this.headerRight || '', this.W - this.M, this.M - 4, 8, { color: GREY, align: 'right' });
      this.p.drawLine({ start: { x: this.M, y: this.H - this.M - 10 }, end: { x: this.W - this.M, y: this.H - this.M - 10 }, thickness: 1.2, color: BRONZE });
      this.text(`${this.footer || ''}`, this.M, this.H - this.M + 18, 7, { color: GREY });
      this.text(`Page ${this.pageNo}`, this.W - this.M, this.H - this.M + 18, 7, { color: GREY, align: 'right' });
      this.y = this.M + 26;
    }
    return this;
  }
  text(t, x, top, size = 9, o = {}) {
    t = safe(t);
    const font = o.font || this.f;
    let s = size;
    if (o.maxW) while (s > 5 && font.widthOfTextAtSize(t, s) > o.maxW) s -= 0.25;
    if (o.maxW) while (t.length > 3 && font.widthOfTextAtSize(t, s) > o.maxW) t = `${t.slice(0, -4)}...`;
    const w = font.widthOfTextAtSize(t, s);
    const xx = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    this.p.drawText(t, { x: xx, y: this.H - top - s * 0.8, size: s, font, color: o.color || INK });
    return w;
  }
  wrap(t, size, maxW, font = this.f) {
    const words = safe(t).split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const tt = cur ? `${cur} ${w}` : w;
      if (font.widthOfTextAtSize(tt, size) <= maxW) cur = tt;
      else { if (cur) lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines;
  }
  para(t, size = 9.5, o = {}) {
    const x = o.x ?? this.M;
    const lines = this.wrap(t, size, o.maxW ?? this.W - 2 * this.M - (x - this.M), o.font);
    for (const ln of lines) {
      this.need(size * 1.4);
      this.text(ln, x, this.y, size, { font: o.font, color: o.color });
      this.y += size * 1.4;
    }
    this.y += o.after ?? 4;
  }
  need(h) {
    if (this.y + h > this.H - this.M - 6) this.page();
  }
  title(t, sub) {
    this.need(46);
    this.text(t, this.M, this.y, 16, { font: this.b, color: NAVY });
    this.y += 22;
    if (sub) { this.text(sub, this.M, this.y, 9, { color: GREY }); this.y += 14; }
    this.y += 4;
  }
  h2(t) {
    this.need(36);
    this.y += 6;
    this.p.drawRectangle({ x: this.M, y: this.H - this.y - 12, width: 3, height: 12, color: BRONZE });
    this.text(t, this.M + 9, this.y, 11.5, { font: this.b, color: NAVY });
    this.y += 20;
  }
  rect(x, top, w, h, color) {
    this.p.drawRectangle({ x, y: this.H - top - h, width: w, height: h, color });
  }
  /** cols: [label, width, align]; rows: arrays; returns nothing. Handles page breaks. */
  table(cols, rows, o = {}) {
    const size = o.size || 8;
    const rh = o.rh || size * 2.1;
    const total = cols.reduce((a, c) => a + c[1], 0);
    const scale = (this.W - 2 * this.M) / total;
    const ws = cols.map((c) => c[1] * scale);
    const head = () => {
      this.need(rh * 2);
      this.rect(this.M, this.y, this.W - 2 * this.M, rh, NAVY);
      let x = this.M;
      cols.forEach((c, k) => {
        const al = c[2] || 'left';
        this.text(c[0], al === 'right' ? x + ws[k] - 4 : al === 'center' ? x + ws[k] / 2 : x + 4, this.y + (rh - size) / 2, size, { font: this.b, color: rgb(1, 1, 1), maxW: ws[k] - 6, align: al });
        x += ws[k];
      });
      this.y += rh;
    };
    head();
    rows.forEach((r, i) => {
      if (this.y + rh > this.H - this.M - 6) { this.page(); head(); }
      if (r.bold || i % 2 === 1) this.rect(this.M, this.y, this.W - 2 * this.M, rh, r.bold ? rgb(0.92, 0.9, 0.85) : SOFT);
      let x = this.M;
      (r.cells || r).forEach((v, k) => {
        const al = cols[k][2] || 'left';
        const col = typeof v === 'object' && v ? v.color : undefined;
        const txt = typeof v === 'object' && v ? v.t : v;
        this.text(String(txt ?? ''), al === 'right' ? x + ws[k] - 4 : al === 'center' ? x + ws[k] / 2 : x + 4, this.y + (rh - size) / 2, size, { font: r.bold ? this.b : this.f, color: col, maxW: ws[k] - 6, align: al });
        x += ws[k];
      });
      this.p.drawLine({ start: { x: this.M, y: this.H - this.y - rh }, end: { x: this.W - this.M, y: this.H - this.y - rh }, thickness: 0.4, color: LINE });
      this.y += rh;
    });
    this.y += o.after ?? 10;
  }
  bars(labels, values, o = {}) {
    const h = o.h || 150;
    this.need(h + 30);
    const x0 = this.M + 34;
    const w = this.W - 2 * this.M - 40;
    const max = Math.max(1, ...values) * 1.15;
    const top = this.y;
    for (let k = 0; k <= 4; k++) {
      const v = (max / 4) * k;
      const yy = top + h - (h * k) / 4;
      this.p.drawLine({ start: { x: x0, y: this.H - yy }, end: { x: x0 + w, y: this.H - yy }, thickness: 0.3, color: LINE });
      this.text(o.fmt ? o.fmt(v) : v.toFixed(0), x0 - 4, yy - 4, 7, { color: GREY, align: 'right' });
    }
    const bw = w / values.length;
    values.forEach((v, k) => {
      const bh = (h * v) / max;
      this.rect(x0 + k * bw + bw * 0.18, top + h - bh, bw * 0.64, bh, o.color || NAVY);
      if (v > 0) this.text(o.fmt ? o.fmt(v) : String(v), x0 + k * bw + bw / 2, top + h - bh - 11, 7, { align: 'center', color: INK });
      this.text(labels[k], x0 + k * bw + bw / 2, top + h + 4, 7, { align: 'center', color: GREY });
    });
    this.y += h + 22;
  }
  async save() {
    return this.pdf.save();
  }
}

const statusColor = { OK: GREEN, X: RED, O: AMBER, NA: GREY };

function matrix(d, s, months, today, start) {
  const cols = [['Form', 150], ...months.map((m) => [mlabel(m), 34, 'center']), ['Done', 40, 'right']];
  const rows = FORM_ROWS.map(([label, codes]) => {
    const cells = months.map((m) => {
      const st = cellStatus(s.tasks.filter((t) => t.month === m && codes.includes(t.code)), today, start);
      return { t: { OK: 'Y', X: 'MISSED', O: 'open', NA: 'n/a', '': '' }[st], color: statusColor[st] };
    });
    const due = s.tasks.filter((t) => codes.includes(t.code) && t.month >= (start || '') && t.due_date <= today);
    const done = due.filter((t) => t.status !== 'open').length;
    return [label, ...cells, due.length ? pct((done / due.length) * 100) : '-'];
  });
  d.table(cols, rows, { size: months.length > 12 ? 6 : 7 });
  d.para('Y = done and on file · n/a = not applicable (for example no simulator sessions that month) · MISSED = not done by the due date · open = due date not reached yet.', 7.5, { color: GREY });
}

function relTable(d, st) {
  d.table(
    [['Month', 60], ['Scheduled', 55, 'right'], ['Actual', 55, 'right'], ['Downtime', 55, 'right'], ['Maintenance', 60, 'right'], ['Sessions', 50, 'right'], ['Lost', 40, 'right'], ['Tech. availability', 75, 'right'], ['Dispatch rel.', 65, 'right']],
    [
      ...st.rows.map((r) => [mlabel(r.m), r.saved ? hm(r.sched) : '-', r.saved ? hm(r.actual) : '-', r.saved ? hm(r.down) : '-', r.saved ? hm(r.maint) : '-', r.saved ? r.sess : '-', r.saved ? r.lost : '-', pct(r.ta), pct(r.disp)]),
      { bold: true, cells: ['Total', hm(st.tot.sched), hm(st.tot.actual), hm(st.tot.down), hm(st.tot.maint), st.tot.sess, st.tot.lost, pct(st.tot.ta), pct(st.tot.disp)] },
    ],
  );
}

function defectTable(d, s) {
  if (!s.defects.length) return d.para('No defects were raised in the period.', 9.5);
  d.table(
    [['Defect ID', 62], ['Raised', 55], ['Description', 210], ['Sev.', 30, 'center'], ['Impact', 38, 'center'], ['CAAM', 36, 'center'], ['Downtime', 50, 'right'], ['Status', 40, 'center'], ['Closed', 55]],
    s.defects.map((x) => [x.id, dmy(x.raised_at), x.description, x.severity, x.impact, x.caam_required ? (x.caam_ref || 'pending') : 'N', x.downtime_h != null ? hm(x.downtime_h) : '', x.status, dmy(x.closed_date)]),
  );
}

// ================= ANNUAL REPORT =================
export async function genAnnualReport(o) {
  const d = await Doc.create({ landscape: false, logoPng: o.logoPng, corsivaBytes: o.corsiva });
  const D = o.data;
  const months = monthsBetween(D.from, D.to);
  const start = D.settings.programme_start;
  const period = `${mlabel(D.from)} - ${mlabel(D.to)}`;
  d.headerRight = `FSTD Annual Report · ${period}`;
  d.footer = `${D.settings.org_name || 'Layang Layang Flying Academy Sdn. Bhd.'} · Simulator Department · generated by FRS v${o.version} on ${o.generatedAt}`;
  // cover
  d.page(false);
  d.rect(0, 0, d.W, 300, NAVY);
  if (d.logo) { const h = 150; d.p.drawImage(d.logo, { x: d.M, y: d.H - 60 - h, width: (d.logo.width * h) / d.logo.height, height: h }); }
  d.text('Layang Layang Flying Academy', d.M + 110, 120, 30, { font: d.wordFont, color: rgb(1, 1, 1) });
  d.text('Simulator Department', d.M + 112, 160, 12, { color: rgb(0.82, 0.76, 0.62) });
  d.rect(d.M, 330, 60, 4, BRONZE);
  d.text('FSTD Annual Report', d.M, 350, 30, { font: d.b, color: NAVY });
  d.text(period, d.M, 392, 16, { color: INK });
  let y = 440;
  for (const s of D.sims) {
    d.text(`${s.sim.id}`, d.M, y, 13, { font: d.b, color: NAVY });
    d.text(`${s.sim.short} ${s.sim.qualification} · CAAM ${s.sim.caam_id} · CoQ/UAC valid to ${dmy(s.sim.valid_until)}`, d.M, y + 17, 10, { color: GREY });
    y += 44;
  }
  d.text(`Prepared by ${o.by} on ${dmy(D.today)}`, d.M, d.H - 110, 10);
  d.text('Reviewed by: ______________________________   (CFI / Head of Training)', d.M, d.H - 86, 10);
  d.text(`Ref: CAD 1003 ISS01/REV02 §2.2, §2.3, §2.8 · CS-FSTD(A) Issue 2`, d.M, d.H - 60, 8, { color: GREY });
  // summary
  d.page();
  d.title('Summary', `${D.sims.length} simulator${D.sims.length > 1 ? 's' : ''} · ${months.length} months · records as on ${dmy(D.today)}`);
  const sum = D.sims.map((s) => [s, simStats(s, months, D.today, start)]);
  d.table(
    [['Simulator', 120], ['Records due', 60, 'right'], ['Done / N/A', 60, 'right'], ['Missed', 50, 'right'], ['Training hrs', 60, 'right'], ['Sessions', 50, 'right'], ['Tech. avail.', 60, 'right'], ['Defects', 50, 'right'], ['QTG runs', 50, 'right']],
    sum.map(([s, st]) => [s.sim.id, st.all.total, st.all.done, { t: st.all.missed, color: st.all.missed ? RED : GREEN }, hm(st.tot.actual), st.tot.sess, pct(st.tot.ta), st.defects.raised, st.qtg.length]),
  );
  d.para(`Integrity: ${D.last_integrity ? `last integrity check ${dmy(D.last_integrity.ts)} - ${D.last_integrity.ok ? 'every record intact' : 'problems found'}` : 'not run'}. Audit trail: ${D.events} entries in the period; seal #${D.seal.seq} ${String(D.seal.hash).slice(0, 24)}. Last backup: ${D.last_backup ? dmy(D.last_backup.ts) : 'none'}.`, 9);
  for (const [s, st] of sum) {
    d.page();
    d.title(s.sim.id, `${s.sim.short} ${s.sim.qualification} · CAAM ${s.sim.caam_id} · ${s.sim.kind || ''}`);
    d.table([['Item', 140], ['Detail', 360]], [
      ['Certificate of Qualification', `${s.sim.coq_no || 'TBC'}${s.sim.coq_issued ? `, issued ${dmy(s.sim.coq_issued)}` : ''}`],
      ['User Approval Certificate', `${s.sim.uac_no || 'TBC'}${s.sim.uac_issued ? `, issued ${dmy(s.sim.uac_issued)}` : ''}`],
      ['Valid until', dmy(s.sim.valid_until)],
      ['Months without sim sessions', s.no_sessions.map((x) => mlabel(x.month)).join(', ') || 'None'],
    ]);
    d.h2('Records and checks by month');
    matrix(d, s, months, D.today, start);
    d.h2('Utilisation and reliability (F07)');
    relTable(d, st);
    d.bars(st.rows.map((r) => mlabel(r.m)), st.rows.map((r) => Math.round(r.actual * 10) / 10), { h: 110, fmt: (v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1)) });
    d.h2('Defects (F08 / F08A)');
    d.para(`${st.defects.raised} raised or open in the period · ${st.defects.closed} closed · ${st.defects.open} open at the end · ${st.defects.caam} needed CAAM notification.`, 9);
    defectTable(d, s);
    d.h2('QTG');
    if (!st.qtg.length) d.para('No QTG run filed in the period.', 9.5);
    else d.table([['Date', 60], ['Quarter', 50], ['Run', 260], ['Result', 130]], st.qtg.map((r) => { let n = {}; try { n = JSON.parse(r.notes || '{}'); } catch {} const b = (n.blocks || []).find((x) => x.block === r.linked_id); return [dmy(r.activity_date), r.linked_id, r.title, b ? Object.entries(b.counts).map(([k, v]) => `${v} ${k}`).join(', ') : 'see run folder']; }));
    d.h2('AIRAC and configuration');
    d.para(`AIRAC cycles loaded: ${s.airac.map((a) => `${a.cycle} (${dmy(a.installed_on)})`).join(', ') || 'none recorded'}.`, 9);
    d.para(`Configuration control records (F05 / technical notes): ${st.config.map((r) => `${r.title} (${dmy(r.activity_date)})`).join('; ') || 'none filed in the period'}.`, 9);
  }
  d.page();
  d.title('Statement');
  d.para('The records summarised in this report are kept in the LLFA FSTD Records System. Each record was sealed with its SHA-256 fingerprint when it was filed, records are voided or superseded but never deleted, and every action is written to a hash-chained audit trail. The record numbers, fingerprints and the audit trail are available for inspection on request.', 9.5, { after: 30 });
  d.table([['Role', 160], ['Name', 170], ['Signature', 120], ['Date', 80]], [
    ['Prepared by (Simulator Manager)', o.by, '', ''],
    ['Reviewed by (CFI / Head of Training)', D.settings.ack_name || '', '', ''],
  ], { rh: 34, size: 9 });
  return d.save();
}

// ================= CAAM DOSSIER =================
export async function genDossier(o) {
  const d = await Doc.create({ landscape: true, logoPng: o.logoPng, corsivaBytes: o.corsiva });
  const D = o.data;
  const months = monthsBetween(D.from, D.to);
  const start = D.settings.programme_start;
  const period = `${mlabel(D.from)} - ${mlabel(D.to)}`;
  const org = D.settings.org_name || 'Layang Layang Flying Academy Sdn. Bhd.';
  d.headerRight = `CAAM recurrent FSTD (FNPT II) qualification · ${dmy(o.evalDate)}`;
  d.footer = `${org} · Simulator Department · dossier generated by FRS v${o.version} on ${o.generatedAt}`;
  const sum = D.sims.map((s) => [s, simStats(s, months, D.today, start)]);
  const section = (n, t) => { d.page(); d.text(String(n).padStart(2, '0'), d.M, d.y, 30, { font: d.b, color: rgb(0.85, 0.8, 0.7) }); d.text(t, d.M + 52, d.y + 6, 22, { font: d.b, color: NAVY }); d.y += 48; };
  // cover
  d.page(false);
  d.rect(0, 0, d.W * 0.46, d.H, NAVY);
  if (d.logo) { const h = 230; d.p.drawImage(d.logo, { x: 70, y: d.H - 110 - h, width: (d.logo.width * h) / d.logo.height, height: h }); }
  d.text('Layang Layang', 70, 380, 30, { font: d.wordFont, color: rgb(1, 1, 1) });
  d.text('Flying Academy', 70, 414, 30, { font: d.wordFont, color: rgb(1, 1, 1) });
  d.text('Simulator Department', 72, 456, 11, { color: rgb(0.82, 0.76, 0.62) });
  const cx = d.W * 0.46 + 44;
  d.rect(cx, 150, 60, 4, BRONZE);
  d.text('CAAM', cx, 172, 34, { font: d.b, color: NAVY });
  d.text('Recurrent FSTD', cx, 212, 34, { font: d.b, color: NAVY });
  d.text('(FNPT II) Qualification', cx, 252, 26, { font: d.b, color: NAVY });
  d.text(dmy(o.evalDate), cx, 300, 16, { color: INK });
  let yy = 345;
  for (const s of D.sims) { d.text(`${s.sim.id} · ${s.sim.short} · CAAM ${s.sim.caam_id}`, cx, yy, 11, { color: GREY }); yy += 18; }
  d.text(`Records period ${period}`, cx, yy + 8, 10, { color: GREY });
  // documentation checklist
  d.page();
  d.title('Documentation checklist for CAAM FSTD evaluation', `Date of evaluation: ${dmy(o.evalDate)}`);
  for (const [s, st] of sum) {
    const mqtg = s.documents.some((x) => x.category === 'MQTG');
    const has = (codes) => s.tasks.some((t) => codes.includes(t.code) && t.status === 'done');
    d.text(`Device: ${s.sim.id}`, d.M, d.y, 11, { font: d.b }); d.y += 18;
    d.table([['Documentation requirement', 420], ['Yes', 60, 'center'], ['No', 60, 'center'], ['Where in FRS', 220]], [
      ['Defect log / snag log (F08, F08A register)', has(['F08A']) || s.defects.length ? 'Y' : '', has(['F08A']) || s.defects.length ? '' : 'N', 'Defects tab · 03_Defects'],
      ['Technical operation details (F09 monthly log summary)', has(['F09']) ? 'Y' : '', has(['F09']) ? '' : 'N', '02_Monthly_Records'],
      ['Utilisation hours (F07, Flight Logger)', st.rows.some((r) => r.saved) ? 'Y' : '', st.rows.some((r) => r.saved) ? '' : 'N', 'Flight Logger & F07 tab'],
      ['Simulator MEL', '', o.mel ? '' : 'N', o.mel || 'Not used for FNPT II at LLFA'],
      ['MQTG first page and simulator specifications', mqtg ? 'Y' : '', mqtg ? '' : 'N', mqtg ? '07_Manuals_TPM' : 'Add the MQTG in Certificates & manuals'],
    ]);
  }
  // contents
  const SECTIONS = ['Representatives', 'Contact & details', 'Qualification agenda', 'FNPT details', 'Reliability report', 'Utilisation report', 'Training interruption / lost time', 'Deficiency report', 'Failure tabulation', 'PM & QTG', 'Subjective test (STG)', 'Hardware & software update status', 'Findings'];
  d.page();
  d.title('Contents');
  SECTIONS.forEach((t, k) => { const col = k < 7 ? 0 : 1; const row = k < 7 ? k : k - 7; d.text(`${k + 1}.  ${t}`, d.M + 20 + col * 360, d.y + row * 30, 14, { color: NAVY }); });
  // 1 representatives
  section(1, 'Representatives');
  const people = (D.settings.dossier_people || '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((p) => p[0]);
  const reps = people.length ? people : D.users.map((u) => [u.full_name, u.position || (u.role === 'manager' ? 'Simulator Manager' : 'Simulator Department'), '']);
  d.table([['Name', 260], ['Role', 260], ['Email / contact', 240]], [...(o.auditors || []).filter((a) => a[0]).map((a) => [a[0], a[1] || 'CAAM Auditor', a[2] || '']), ...reps]);
  // 2 contact
  section(2, 'Contact & details');
  d.para(org, 13, { font: d.b });
  d.para(D.settings.org_address || 'Level 4 Oxpoint Office Tower, Jalan Raja Ashman Shah, Taman Fair Park, 31400 Ipoh, Perak, Malaysia', 12);
  if (D.settings.org_phone) d.para(`Tel: ${D.settings.org_phone}`, 12);
  if (D.settings.org_email) d.para(`Email: ${D.settings.org_email}`, 12);
  // 3 agenda
  section(3, 'Qualification agenda');
  const agenda = (D.settings.dossier_agenda || '0900 - 0930 | Audit opening\n0930 - 1030 | Documentation review\n1030 - 1045 | Tea break\n1045 - 1230 | Documentation review\n1230 - 1400 | Lunch\n1400 - 1600 | FNPT tests (SEP / MEP)\n1600 - 1630 | Post-audit briefing').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0]);
  d.table([['Time', 160], ['Event', 600]], agenda, { size: 11, rh: 26 });
  // 4 FNPT details
  section(4, 'FNPT details');
  d.table([['', 180], ...D.sims.map((s) => [s.sim.id, 290])], [
    ['Class', ...D.sims.map((s) => `${s.sim.short} - ${s.sim.kind || ''}`)],
    ['Qualification', ...D.sims.map((s) => `${s.sim.qualification} · CAAM ID ${s.sim.caam_id}`)],
    ['Manufacturer', ...D.sims.map(() => 'TRC Simulators B.V., Netherlands')],
    ['Certificate of Qualification', ...D.sims.map((s) => s.sim.coq_no || 'TBC')],
    ['User Approval Certificate', ...D.sims.map((s) => s.sim.uac_no || 'TBC')],
    ['Valid until', ...D.sims.map((s) => dmy(s.sim.valid_until))],
    ['Flight Logger name', ...D.sims.map((s) => s.sim.flight_logger_name || '')],
    ['Rule set', ...D.sims.map(() => 'CS-FSTD(A) Issue 2 / CAD 1003 ISS01/REV02')],
  ], { size: 9, rh: 22 });
  // 5 reliability
  section(5, 'Reliability report');
  for (const [s, st] of sum) {
    d.text(s.sim.id, d.M, d.y, 11, { font: d.b }); d.y += 16;
    d.table([['Month', 70], ['Utilisation hrs', 80, 'right'], ['Scheduled hrs', 80, 'right'], ['Reliability', 70, 'right'], ['Downtime', 70, 'right'], ['Interruptions', 70, 'right']],
      [...st.rows.map((r) => [mlabel(r.m), r.saved ? hm(r.actual) : '-', r.saved ? hm(r.sched) : '-', pct(r.ta), r.saved ? hm(r.down) : '-', r.saved ? r.lost : '-']), { bold: true, cells: ['Total', hm(st.tot.actual), hm(st.tot.sched), pct(st.tot.ta), hm(st.tot.down), st.tot.lost] }], { size: 7, rh: 12.5, after: 6 });
  }
  // 6 utilisation
  section(6, 'Utilisation');
  for (const [s, st] of sum) {
    d.text(`${s.sim.id} · training hours per month`, d.M, d.y, 10, { font: d.b }); d.y += 14;
    d.bars(st.rows.map((r) => mlabel(r.m)), st.rows.map((r) => Math.round(r.actual * 10) / 10), { h: sum.length > 1 ? 150 : 300, color: rgb(0.6, 0.18, 0.2), fmt: (v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1)) });
  }
  // 7 training interruption
  section(7, 'Training interruption / lost time');
  d.table([['', 220], ...D.sims.map((s) => [s.sim.id, 240, 'right'])], [
    ['Period', ...D.sims.map(() => period)],
    ['Training hours', ...sum.map(([, st]) => hm(st.tot.actual))],
    ['Interruptions (sessions lost)', ...sum.map(([, st]) => st.tot.lost)],
    ['Lost time (technical downtime)', ...sum.map(([, st]) => hm(st.tot.down))],
    ['Reliability (technical availability)', ...sum.map(([, st]) => pct(st.tot.ta))],
  ], { size: 12, rh: 30 });
  // 8 deficiency report
  section(8, 'Deficiency report');
  d.table([['Defect status', 220], ...D.sims.map((s) => [s.sim.id, 240, 'right'])], [
    ['Total raised / open in period', ...sum.map(([, st]) => st.defects.raised)],
    ['Total closed', ...sum.map(([, st]) => st.defects.closed)],
    ['In work (open at end)', ...sum.map(([, st]) => st.defects.open)],
    ['CAAM notification required', ...sum.map(([, st]) => st.defects.caam)],
  ], { size: 12, rh: 30 });
  for (const s of D.sims) if (s.defects.length) { d.text(s.sim.id, d.M, d.y, 10, { font: d.b }); d.y += 14; defectTable(d, s); }
  // 9 failure tabulation
  section(9, 'Failure tabulation');
  for (const [s, st] of sum) {
    d.text(s.sim.id, d.M, d.y, 11, { font: d.b }); d.y += 16;
    if (!st.bySystem.length) d.para('No failures recorded in the period.', 10);
    else d.table([['System / area', 400], ['Count', 100, 'right']], [...st.bySystem, { bold: true, cells: ['Total', st.defects.raised] }], { size: 9, rh: 18 });
  }
  // 10 PM & QTG
  section(10, 'PM & QTG');
  d.table([['Preventive maintenance', 220], ...D.sims.map((s) => [s.sim.id, 240, 'right'])], [
    ['PM items due (weekly, monthly, 3/6 month, STG)', ...sum.map(([, st]) => st.pm.total)],
    ['Completed', ...sum.map(([, st]) => st.pm.done)],
    ['Not applicable', ...sum.map(([, st]) => st.pm.na)],
    ['Not done', ...sum.map(([, st]) => ({ t: st.pm.open, color: st.pm.open ? RED : GREEN }))],
    ['Status', ...sum.map(([, st]) => (st.pm.open ? 'Items outstanding' : 'All completed'))],
  ], { size: 11, rh: 24 });
  for (const s of D.sims) {
    const plan = QTG_PLAN[s.sim.id] || {};
    const runs = s.records.filter((r) => r.rtype === 'QTG');
    d.text(`QTG status - ${s.sim.id}`, d.M, d.y, 11, { font: d.b }); d.y += 16;
    d.table([['Quarter', 70], ['Tests planned', 90, 'right'], ['Run filed', 110], ['Result', 300]], ['Q1', 'Q2', 'Q3', 'Q4'].map((q) => {
      const r = runs.filter((x) => x.linked_id === q).pop();
      let n = {}; try { n = JSON.parse(r?.notes || '{}'); } catch {}
      const b = (n.blocks || []).find((x) => x.block === q);
      return [q, (plan[q] || []).length || '-', r ? dmy(r.activity_date) : 'not in period', b ? Object.entries(b.counts).map(([k, v]) => `${v} ${k}`).join(', ') : r ? 'Completed' : ''];
    }), { size: 9, rh: 18 });
  }
  // 11 subjective test
  section(11, 'Subjective test (STG)');
  for (const [s, st] of sum) {
    d.text(s.sim.id, d.M, d.y, 11, { font: d.b }); d.y += 16;
    if (!st.subj.length) d.para('No subjective test recorded in the period.', 10);
    else d.table([['Date', 100], ['Test', 400], ['Status', 140]], st.subj.map((r) => [dmy(r.activity_date), r.title, r.ticked ? 'Completed (scan to file)' : 'Completed, on file']), { size: 9, rh: 18 });
  }
  // 12 hardware / software
  section(12, 'Hardware & software update status');
  for (const [s, st] of sum) {
    d.text(s.sim.id, d.M, d.y, 11, { font: d.b }); d.y += 16;
    d.table([['Update', 200], ['Detail', 560]], [
      ['Configuration changes (F05 CCS / TN)', st.config.length ? st.config.map((r) => `${r.title} (${dmy(r.activity_date)})`).join('; ') : 'No hardware or software change since the last evaluation'],
      ['Navigation data (AIRAC)', s.airac.length ? s.airac.map((a) => `${a.cycle} loaded ${dmy(a.installed_on)}`).join('; ') : 'None recorded'],
    ], { size: 9, rh: 22 });
  }
  // 13 findings
  section(13, 'Findings from the last evaluation');
  d.para(D.settings.dossier_findings || 'NIL', 14);
  // thank you
  d.page(false);
  d.rect(0, 0, d.W, d.H, NAVY);
  if (d.logo) { const h = 160; d.p.drawImage(d.logo, { x: d.W / 2 - (d.logo.width * h) / d.logo.height / 2, y: d.H - 120 - h, width: (d.logo.width * h) / d.logo.height, height: h }); }
  d.text('Thank you', d.W / 2, 330, 40, { font: d.b, color: rgb(1, 1, 1), align: 'center' });
  d.text('Terima kasih', d.W / 2, 385, 22, { font: d.wordFont, color: rgb(0.85, 0.78, 0.6), align: 'center' });
  d.text(`Prepared by ${o.by}, Simulator Department`, d.W / 2, 440, 11, { color: rgb(0.8, 0.84, 0.92), align: 'center' });
  return d.save();
}
