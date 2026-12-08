// Fills LLFA's controlled master forms (Issue 3 Rev 0) with pdf-lib.
// The master PDF is never altered: values are written on top of it, so the
// printed form looks exactly like the hand-filled one.
// Coordinates are in PDF points measured from the top of the page.

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const INK = rgb(0.04, 0.07, 0.2);
const GREY = rgb(0.38, 0.4, 0.45);
const WINANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

// Masters whose layout was checked against the fill positions below (SHA-256 of the PDF).
export const KNOWN_MASTERS = {"LLFA-SIM-F07-SIGNED": "fa0546b760cfcbc2467bd767cb7289f0ce01dd9e1643831bb70557620430d7e3", "LLFA-SIM-F07": "3fdfb1bced86fd25c6d402c17f149d12a067105825f24deefb41afdfbc9594ca", "LLFA-SIM-F08-SIGNED": "42449dd57d6d0477901bfe527196bd339a0284e7256f4191514acff6c637dbe9", "LLFA-SIM-F08": "24d51fe484df2e8d040bbcde71913d3e1490b127e2e9259481d540a64b53dfb9", "LLFA-SIM-F08A-SIGNED": "0fcd3ce6fb01ad2da7784c63f8989c4e79e297c0eb3cedd8ec7541a8a169d750", "LLFA-SIM-F08A": "8b301e04997a6efd82f66c74636e7fbced606555be472d089daa66aab609282a", "LLFA-SIM-F09-SIGNED": "5f148a9919799347ce959fd76de08ef2bf4b6a69d67c7470d311794de326b100", "LLFA-SIM-F09": "90fb496497ebafa440062d42824b5dde4ee66614d7ed3a1c8cd2a6dd4172fd54"};

export function safe(t) {
  return String(t ?? '')
    .replace(/[−]/g, '-')
    .replace(/[≤]/g, '<=')
    .replace(/[≥]/g, '>=')
    .replace(/[÷]/g, '/')
    .replace(/\r?\n/g, ' ')
    .split('')
    .map((c) => (c.charCodeAt(0) < 256 || WINANSI_EXTRA.includes(c) ? c : '?'))
    .join('');
}

const dmy = (iso) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso || '');
const dmyhm = (iso) => (iso && iso.length >= 16 ? `${dmy(iso)} ${iso.slice(11, 16)}` : dmy(iso));
const mmyyyy = (m) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
export const hm = (h) => {
  const mins = Math.round((Number(h) || 0) * 60);
  return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
};
/** 0.25 -> "15 min", 1.5 -> "1 h 30 min" */
const dur = (h) => {
  if (h == null || h === '') return '';
  const mins = Math.round((Number(h) || 0) * 60);
  if (mins === 0) return '0 min';
  const hh = Math.floor(mins / 60), mm = mins % 60;
  return [hh ? `${hh} h` : '', mm ? `${mm} min` : ''].filter(Boolean).join(' ');
};
const pct = (v) => (v == null || !isFinite(v) ? '-' : Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));

class Writer {
  constructor(page, font, bold) {
    this.p = page;
    this.f = font;
    this.b = bold;
    this.H = page.getHeight();
  }
  fit(text, size, maxW, font = this.f, min = 5.5) {
    while (size > min && font.widthOfTextAtSize(text, size) > maxW) size -= 0.25;
    return size;
  }
  center(text, x0, x1, top, bot, size = 11, font = this.f) {
    text = safe(text);
    if (!text) return;
    const s = this.fit(text, size, x1 - x0 - 4, font);
    const w = font.widthOfTextAtSize(text, s);
    this.p.drawText(text, { x: (x0 + x1) / 2 - w / 2, y: this.H - (top + bot) / 2 - s * 0.35, size: s, font, color: INK });
  }
  left(text, x, top, bot, size = 9, maxW = 400, font = this.f) {
    text = safe(text);
    if (!text) return;
    const s = this.fit(text, size, maxW, font);
    while (text.length > 4 && font.widthOfTextAtSize(text, s) > maxW) text = text.slice(0, -4) + '...';
    this.p.drawText(text, { x, y: this.H - (top + bot) / 2 - s * 0.35, size: s, font, color: INK });
  }
  /** Writes text on a baseline given from the top. */
  at(text, x, baselineTop, size = 9, opts = {}) {
    text = safe(text);
    if (!text) return;
    const font = opts.font || this.f;
    const s = opts.maxW ? this.fit(text, size, opts.maxW, font) : size;
    let xx = x;
    if (opts.center) xx = x - font.widthOfTextAtSize(text, s) / 2;
    this.p.drawText(text, { x: xx, y: this.H - baselineTop, size: s, font, color: opts.color || INK });
  }
  wrap(text, size, maxW, font = this.f) {
    const words = safe(text).split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? `${cur} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) <= maxW) cur = t;
      else {
        if (cur) lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
    return lines;
  }
  /** Writes wrapped text into a box; shrinks the font until it fits. */
  box(text, x0, x1, top, bot, size = 9, min = 6) {
    if (!safe(text).trim()) return;
    let s = size;
    let lines = this.wrap(text, s, x1 - x0);
    while (s > min && lines.length * s * 1.22 > bot - top) {
      s -= 0.25;
      lines = this.wrap(text, s, x1 - x0);
    }
    const maxLines = Math.floor((bot - top) / (s * 1.22));
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,3}$/, '...');
    }
    lines.forEach((ln, k) => this.p.drawText(ln, { x: x0, y: this.H - top - s - k * s * 1.22, size: s, font: this.f, color: INK }));
  }
  tick(x, top, scale = 1) {
    const yb = this.H - (top + 2 * scale);
    const pts = [
      [x + 1.2 * scale, yb + 2.8 * scale],
      [x + 2.6 * scale, yb + 1.0 * scale],
      [x + 5.4 * scale, yb + 5.6 * scale],
    ];
    for (let k = 0; k < 2; k++) {
      this.p.drawLine({ start: { x: pts[k][0], y: pts[k][1] }, end: { x: pts[k + 1][0], y: pts[k + 1][1] }, thickness: 0.95 * scale, color: INK });
    }
  }
  blank(x0, top, x1, bot) {
    this.p.drawRectangle({ x: x0, y: this.H - bot, width: x1 - x0, height: bot - top, color: rgb(1, 1, 1) });
  }
  async image(doc, pngBytes, x0, x1, top, bot) {
    try {
      const img = await doc.embedPng(pngBytes);
      const sc = Math.min((x1 - x0) / img.width, (bot - top) / img.height);
      const w = img.width * sc;
      const h = img.height * sc;
      this.p.drawImage(img, { x: x0, y: this.H - bot + ((bot - top) - h) / 2, width: w, height: h });
      return true;
    } catch {
      return false;
    }
  }
  footer(lines, top, x = 36) {
    lines.filter(Boolean).forEach((ln, k) => this.at(ln, x, top + k * 8.5, 6.5, { color: GREY, maxW: this.p.getWidth() - 2 * x }));
  }
}

function sealLines(o) {
  const out = [];
  if (o.esign) {
    out.push(
      `Electronically signed (${o.esign.role || 'checked by'}): ${o.esign.name}${o.esign.staff_id ? `, ${o.esign.staff_id}` : ''}, ${o.esign.ts} - FRS audit event #${o.esign.event}. The official record is the wet-signed copy filed in FRS.`,
    );
  }
  // The FRS issue line is optional (Settings): by default the form looks exactly like the approved master.
  if (!o.footer) return out;
  if (o.signed) out.push(`Issued on the approved signed form master (${o.masterRef || 'LLFA-SIM'}). Signatures are those approved on the master.`);
  out.push(`Generated by LLFA FSTD Records System v${o.version || '1.1'} on ${o.generatedAt || ''} | audit trail seal #${o.seal?.seq ?? '-'} ${String(o.seal?.hash || '').slice(0, 16)}`);
  return out;
}

async function open(master) {
  const doc = await PDFDocument.load(master);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, font, bold };
}

function decodeB64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export { decodeB64 };

// ---------------- F09 Monthly Log Summary ----------------
const F09_ROWS = [191.9, 208.4, 225.0, 241.6, 258.1, 274.7, 291.1, 307.7, 324.2, 340.8, 357.4, 373.9, 390.5, 407.0, 423.6, 440.2];

export async function genF09(o) {
  const { doc, font, bold } = await open(o.master);
  const lines = [...o.lines].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.id || 0) - (b.id || 0)));
  const pagesNeeded = Math.max(1, Math.ceil(lines.length / 15));
  for (let pn = 1; pn < pagesNeeded; pn++) {
    const [cp] = await doc.copyPages(await PDFDocument.load(o.master), [0]);
    doc.addPage(cp);
  }
  const pages = doc.getPages();
  for (let pn = 0; pn < pagesNeeded; pn++) {
    const w = new Writer(pages[pn], font, bold);
    w.tick(150.0, o.simShort === 'SEP' ? 126.9 : 117.6);
    w.center(mmyyyy(o.month) + (pagesNeeded > 1 ? `  (page ${pn + 1}/${pagesNeeded})` : ''), 436, 577, 107, 134.2, 13);
    const chunk = lines.slice(pn * 15, pn * 15 + 15);
    chunk.forEach((ln, i) => {
      const top = F09_ROWS[i];
      const bot = F09_ROWS[i + 1];
      if (pn > 0) {
        w.blank(34, top + 1, 62, bot - 1);
        w.center(String(pn * 15 + i + 1), 33, 50, top, bot, 7);
      }
      w.center(dmy(ln.date), 63, 124, top, bot, 11);
      w.center(ln.work, 124, 361, top, bot, 11);
      w.center(ln.done_by, 361, 436, top, bot, 11);
      w.center(ln.comments, 436, 577, top, bot, 11);
    });
    // Status block on every page
    w.tick({ serviceable: 59.1, limitation: 245.2, unserviceable: 448.5 }[o.service] ?? 59.1, 470.2);
    const lim = (o.limitations || '').trim();
    w.tick(lim ? 187.2 : 159.9, 488.1);
    if (lim) w.box(lim, 41, 570, 497, 533, 8.5);
    w.tick(o.caam?.required ? 143.0 : 166.9, 541.5);
    if (o.caam?.required) {
      w.blank(128, 550.5, 206.5, 560);
      w.blank(258.5, 550.5, 321.5, 560);
      w.at(o.caam.ref || '', 130, 557.5, 8.5, { maxW: 76 });
      w.at(dmy(o.caam.date), 260, 557.5, 8.5, { maxW: 60 });
    }
    const ast = o.airac?.status || 'notdue';
    w.tick({ completed: 139.1, notdue: 185.2, deferred: 251.5 }[ast], 595.0);
    const cyc = o.airac?.cycles || (o.airac?.cycle ? [{ cycle: o.airac.cycle, effective: o.airac.effective }] : []);
    if (ast === 'completed' && cyc.length) {
      // Two cycles in one month are written the way the department writes them by hand: "2610 / 2611", "01/10/2026 / 29/10/2026"
      w.at(cyc.map((c) => c.cycle).join(' / '), 139.1, 609.5, 9, { center: true, maxW: 50 });
      if (cyc.length === 1) w.at(dmy(cyc[0].effective || ''), 221.2, 609.5, 9, { center: true, maxW: 46 });
      else w.at(cyc.map((c) => dmy(c.effective || '')).join(' / '), 199, 609.5, 9, { maxW: 330 });
    }
    if (!o.signed) {
      w.left(o.checkedName, 62, 636.0, 652.6, 9, 84);
      w.left(o.ackName, 330, 636.0, 652.6, 9, 84);
    }
    if (o.signed) {}
    else if (o.esign?.sigPng && pn === 0) await w.image(doc, o.esign.sigPng, 182, 298, 628, 660);
    else if (o.esign && pn === 0) w.left('e-signed', 186, 636, 652.6, 8, 100, bold);
    w.footer(sealLines(o), 700);
  }
  return doc.save();
}

// ---------------- F07 Reliability ----------------
export function reliabilityFigures(r) {
  const sched = Number(r.scheduled_h) || 0;
  const actual = Number(r.actual_h) || 0;
  const down = Number(r.downtime_h) || 0;
  const maint = Number(r.maint_h) || 0;
  const sess = Number(r.sessions) || 0;
  const lost = Number(r.sessions_lost) || 0;
  return {
    ta: sched > 0 ? ((sched - down) / sched) * 100 : null,
    dispatch: sess > 0 ? ((sess - lost) / sess) * 100 : null,
    util: sched > 0 ? (actual / sched) * 100 : null,
    burden: sched > 0 ? (maint / sched) * 100 : null,
    uptime: Math.max(0, sched - down),
  };
}

export async function genF07(o) {
  const { doc, font, bold } = await open(o.master);
  const w = new Writer(doc.getPages()[0], font, bold);
  const r = o.data;
  const fg = reliabilityFigures(r);
  w.tick(o.simShort === 'SEP' ? 565.9 : 449.3, 124.3, 8 / 7);
  w.at(mmyyyy(o.month), 505, 146.5, 11, { center: true });
  const rows = [167.8, 181.2, 195.2, 209.8, 223.8, 237.8, 251.8, 266.2];
  const vals = [hm(r.scheduled_h), hm(r.actual_h), hm(r.downtime_h), hm(r.maint_h), String(r.sessions ?? 0), String(r.sessions_lost ?? 0), hm(fg.uptime)];
  vals.forEach((v, i) => w.center(v, 457.8, 751.8, rows[i], rows[i + 1], 11));
  w.at(pct(fg.ta), 210.5, 312, 11, { center: true });
  w.at(pct(fg.dispatch), 569.9, 312, 11, { center: true });
  w.at(pct(fg.util), 210.5, 347.2, 11, { center: true });
  w.at(pct(fg.burden), 569.9, 347.2, 11, { center: true });
  w.at(pct(fg.ta), 449, 361.4, 11, { center: true, font: bold });
  w.box(r.remarks || '', 40, 745, 382, 472, 9.5);
  if (!o.signed) {
    w.left(o.compiledName, 62, 507.2, 521.2, 9, 145);
    w.left(o.ackName, 419, 507.2, 521.2, 9, 155);
  }
  if (o.signed) {}
  else if (o.esign?.sigPng) await w.image(doc, o.esign.sigPng, 249, 388, 499, 529);
  else if (o.esign) w.left('e-signed', 252, 507.2, 521.2, 8, 100, bold);
  w.footer(sealLines(o), 562);
  return doc.save();
}

// ---------------- F08 Defect Log ----------------
export async function genF08(o) {
  const { doc, font, bold } = await open(o.master);
  const w = new Writer(doc.getPages()[0], font, bold);
  const d = o.defect;
  w.tick(o.simShort === 'SEP' ? 329.3 : 223.3, 180);
  // The whole Defect ID cell is cleared: the printed hint ("Format: D-[Year]-...") is the old format.
  w.blank(221.6, 188.4, 578.2, 198.5);
  w.at(d.id, 224, 196.2, 9.5, { font: bold });
  if (d.former_id) w.at(`(earlier ID ${d.former_id}, renumbered per simulator)`, 224 + bold.widthOfTextAtSize(d.id, 9.5) + 8, 196.2, 8, { color: GREY });
  w.left(d.reported_by, 224, 213.2, 225.2, 9, 350);
  w.left(dmyhm(d.raised_at), 224, 225.2, 238.2, 9, 350);
  const src = (d.source || '').toLowerCase();
  if (src.startsWith('daily') || src.startsWith('weekly')) w.tick(82.6, 246);
  else if (src.startsWith('monthly')) w.tick(109.2, 246);
  else if (src.startsWith('3-6') || src.startsWith('3/6') || src.includes('month check')) w.tick(145.9, 246);
  else if (src.startsWith('flight')) w.tick(82.6, 257);
  else if (src) {
    w.tick(140.3, 257);
    w.at(d.source, 176, 260.5, 8.5, { maxW: 120 });
  }
  w.tick({ S: 67.4, M: 113.5, m: 168.8 }[d.severity] ?? 113.5, 271);
  w.box(d.description, 40, 570, 293, 351, 9.5);
  w.box(d.system, 40, 570, 365, 424, 9.5);
  w.tick({ G: 121.8, L: 231.0, N: 320.6 }[d.impact] ?? 320.6, 431);
  if (d.caam_required) {
    w.tick(36.0, 453);
    w.blank(229.5, 449, 287.8, 458.5);
    w.blank(312.5, 449, 361, 458.5);
    w.at(d.caam_ref, 231, 456.3, 8, { maxW: 56 });
    w.at(dmy(d.caam_date), 314, 456.3, 8, { maxW: 47 });
  } else w.tick(140.8, 453);
  const two = (text, top, bot) => {
    const t = safe(text);
    if (font.widthOfTextAtSize(t, 6.5) <= 415) w.left(t, 160, top, bot, 9, 415);
    else w.box(t, 160, 575, top + 0.5, bot, 6.2, 4.8);
  };
  two(d.corrective, 475.8, 488.2);
  two(d.parts, 488.2, 500.8);
  two(d.performed_by, 500.8, 513.8);
  two(dmyhm(d.action_at), 513.8, 526.2);
  if (d.ccs_required) w.at(`Configuration change - LLFA-SIM-F05 CCS ref: ${d.ccs_ref || 'TBC'}`, 120, 556, 8.5, { font: bold, maxW: 450 });
  if (d.status === 'C' || d.downtime_h != null) w.left(d.downtime_h != null ? dur(d.downtime_h) : '', 168, 606.2, 619.2, 9, 300);
  w.tick({ O: 166.6, C: 201.2, D: 240.8 }[d.status] ?? 166.6, 627);
  if (d.status === 'D') {
    w.at(d.deferral_reason, 311, 630.5, 7, { maxW: 50 });
    w.at(d.deferral_caam_ref, 434, 630.5, 7, { maxW: 60 });
  }
  w.left(dmyhm(d.back_in_service), 168, 633.2, 646.2, 9, 300);
  if (d.status === 'C') {
    w.tick(d.released ? 166.6 : 196.2, 654);
    if (!d.released) w.at(d.release_reason, 249, 657.5, 7.5, { maxW: 110 });
  }
  if (!o.signed) w.left(d.released_by, 168, 660.2, 673.2, 9, 300);
  if (o.signed) {}
  else if (o.esign?.sigPng) await w.image(doc, o.esign.sigPng, 170, 330, 676, 727);
  else if (o.esign) w.left('e-signed', 172, 690, 710, 8, 100, bold);
  w.footer(sealLines(o), 760);
  return doc.save();
}

// ---------------- F08A Master Defect Register ----------------
const F08A_COLS = [31, 56, 121, 191, 256, 301, 481, 526, 591, 651, 696, 761];

export async function genF08A(o) {
  const { doc, font, bold } = await open(o.master);
  const rows = o.defects;
  const pagesNeeded = Math.max(1, Math.ceil(rows.length / 10));
  for (let pn = 1; pn < pagesNeeded; pn++) {
    const [cp] = await doc.copyPages(await PDFDocument.load(o.master), [0]);
    doc.addPage(cp);
  }
  const pages = doc.getPages();
  for (let pn = 0; pn < pagesNeeded; pn++) {
    const w = new Writer(pages[pn], font, bold);
    rows.slice(pn * 10, pn * 10 + 10).forEach((d, i) => {
      const top = 280 + 14 * i;
      const bot = top + 14;
      const c = F08A_COLS;
      const closedInPeriod = d.status === 'C';
      const vals = [
        String(pn * 10 + i + 1),
        d.id,
        d.sim_id?.startsWith('TRC5000') ? 'TRC5000 (MEP)' : d.sim_id?.startsWith('TRC4000') ? 'TRC4000 (SEP)' : d.sim_id,
        dmy(d.raised_at),
        d.severity,
        d.description,
        d.impact,
        d.caam_required ? 'Y' : 'N',
        d.downtime_h != null ? dur(d.downtime_h) : '',
        d.status,
        closedInPeriod ? dmy(d.closed_date) : '',
      ];
      vals.forEach((v, k) => {
        if (k === 5) w.left(v, c[k] + 3, top, bot, 7.5, c[k + 1] - c[k] - 6);
        else w.center(v, c[k], c[k + 1], top, bot, 8);
      });
    });
    const s = o.summary;
    const sc = [31, 141, 261, 381, 501, 631, 761];
    if (o.signed) w.blank(32, 455, 140, 468);
    const period = o.periodLabel || (o.month ? mmyyyy(o.month) : '');
    [period, s.opened, s.closed, s.carried, dur(s.downtime_h || 0), s.caam].forEach((v, k) => w.center(String(v), sc[k], sc[k + 1], 454.1, 468.5, k === 0 && period.length > 12 ? 7.5 : 9));
    if (o.periodNote) w.at(o.periodNote, 32, 477, 7, { color: GREY });
    const former = rows.filter((d) => d.former_id).map((d) => `${d.id} = ${d.former_id}`);
    if (former.length) w.at(`Renumbered per simulator (FRS 2.4.3); F08 filed under the earlier ID: ${former.join(', ')}`, 32, 486, 7, { color: GREY });
    if (!o.signed) {
      w.left(o.compiledName, 185, 508, 533.5, 8.5, 148);
      w.left(o.reviewedName, 185, 533.5, 559, 8.5, 148);
      if (o.esign) w.left(dmy(o.esign.ts?.slice(0, 10)), 455, 508, 533.5, 8.5, 100);
    }
    if (o.signed) {}
    else if (o.esign?.sigPng && pn === 0) await w.image(doc, o.esign.sigPng, 340, 447, 509, 532);
    else if (o.esign && pn === 0) w.left('e-signed', 342, 508, 533.5, 8, 100, bold);
    if (pagesNeeded > 1) w.at(`Page ${pn + 1} of ${pagesNeeded}`, 700, 40, 7, { color: GREY });
    w.footer(sealLines(o), 585);
  }
  return doc.save();
}

// ---------------- Audit pack index ----------------
export async function genAuditIndex(o) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let logo = null;
  try {
    if (o.logoPng) logo = await doc.embedPng(o.logoPng);
  } catch {}
  const W = 842;
  const Hh = 595; // A4 landscape
  let page;
  let y;
  let pageNo = 0;
  const cols = [
    ['Record', 30, 52],
    ['Date', 82, 52],
    ['Simulator', 134, 70],
    ['Form', 204, 70],
    ['Title', 274, 250],
    ['Status', 524, 60],
    ['SHA-256 (first 24)', 584, 150],
    ['Filed by', 734, 78],
  ];
  const newPage = () => {
    page = doc.addPage([W, Hh]);
    pageNo++;
    const w = new Writer(page, font, bold);
    if (logo) {
      const s = 34 / logo.height;
      page.drawImage(logo, { x: 30, y: Hh - 50, width: logo.width * s, height: 34 });
    }
    w.at(o.org || 'Layang Layang Flying Academy Sdn. Bhd.', 72, 30, 11, { font: bold });
    w.at(`Simulator Department - FSTD audit pack index`, 72, 44, 9.5);
    w.at(`${o.sims.join(', ')} | ${dmy(o.from)} to ${dmy(o.to)} | created ${o.generatedAt} by ${o.by}`, 72, 56, 8, { color: GREY });
    w.at(`Page ${pageNo}`, W - 30, 30, 8, { color: GREY, center: true });
    y = 76;
    cols.forEach(([t, x]) => w.at(t, x, y, 7.5, { font: bold }));
    page.drawLine({ start: { x: 30, y: Hh - y - 4 }, end: { x: W - 30, y: Hh - y - 4 }, thickness: 0.6, color: INK });
    y += 14;
    return w;
  };
  let w = newPage();
  const intro = [
    `This pack holds ${o.records.length} record${o.records.length === 1 ? '' : 's'}${o.documents.length ? ` and ${o.documents.length} controlled document${o.documents.length === 1 ? '' : 's'}` : ''}. Every file was sealed with its SHA-256 fingerprint when it was filed.`,
    `Audit trail at the time of export: ${o.events} event(s) in the period; chain head #${o.seal.seq} ${o.seal.hash}. Integrity check: ${o.integrity}.`,
    `Check any file with:  certutil -hashfile "<file>" SHA256  and compare with SHA256SUMS.txt in this folder.`,
  ];
  intro.forEach((t) => {
    w.at(t, 30, y, 8, { maxW: W - 60 });
    y += 11;
  });
  y += 6;
  const row = (vals, b = false) => {
    if (y > Hh - 40) w = newPage();
    vals.forEach((v, k) => w.at(v, cols[k][1], y, 7.2, { maxW: cols[k][2] - 4, font: b ? bold : font }));
    y += 10.5;
  };
  let lastGroup = '';
  for (const r of o.records) {
    const g = `${r.sim_id} - ${r.period}`;
    if (g !== lastGroup) {
      y += 3;
      row([g], true);
      lastGroup = g;
    }
    const status = r.kind === 'generated' ? (r.signed_copy ? `gen. (signed R${String(r.signed_copy).padStart(6, '0')})` : r.status) : r.signed_of ? `signed copy` : r.status;
    row([`R${String(r.id).padStart(6, '0')}`, dmy(r.activity_date), String(r.sim_id || '').split('-')[0], r.form_ref || r.rtype, r.title, status, String(r.sha256).slice(0, 24), r.created_by]);
  }
  if (o.documents.length) {
    y += 6;
    row(['Controlled documents in force'], true);
    for (const d of o.documents) row([`R${String(d.record_id).padStart(6, '0')}`, dmy(d.effective), d.applies_to, d.doc_no, `${d.title} (Iss ${d.issue || '-'} Rev ${d.revision || '-'})`, d.status, String(d.sha256).slice(0, 24), d.created_by]);
  }
  if (o.defects.length) {
    y += 6;
    row(['Defects in the period'], true);
    for (const d of o.defects) row([d.id, dmy(d.raised_at), String(d.sim_id || '').split('-')[0], `Sev ${d.severity} / ${d.impact}`, d.description, `Status ${d.status}`, d.closed_date ? `closed ${dmy(d.closed_date)}` : '', d.created_by]);
  }
  return doc.save();
}
