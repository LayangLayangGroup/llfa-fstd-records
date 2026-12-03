/* QRT Phase 2 engine: CS-FSTD(A) FNPT II tolerance checks + independent recompute from AQTG data.
   Pure functions, no DOM. Used by the QRT page and by the node validation harness.
   Column map (0-based) of NyaPlane VS23 AQTG data files (82/87 columns, 50 Hz). Derived from the data;
   PROVISIONAL until the QTG software maker confirms the column definitions. */
(function (G) {
'use strict';
const COL5 = { t: 1, ias: 3, alt: 4, aoa: 6, beta: 7, vs: 8, bank: 9, pitch: 10, p: 12, q: 13, r: 14,
  thrL: 15, thrR: 16, rpmL: 19, rpmR: 20, nz: 31, flap: 34, elev: 35, ail: 36, rud: 37, gear: 47, sw: 48, afcs: 51,
  tqL: 65, tqR: 66 };

/* ---------- data ---------- */
function parseMatrix(text) {
  const lines = text.split(/\r?\n/); const rows = [];
  let ncol = 0, skipped = 0, bad = 0;
  for (const l of lines) {
    const s = l.trim(); if (!s) continue; const v = s.split(/\s+/); if (!ncol) ncol = v.length;
    if (v.length !== ncol) { skipped++; continue; }                 // wrong number of values on the line
    if (v.some(x => !isFinite(+x))) { bad++; continue; }            // non-numeric value on the line
    rows.push(v);
  }
  const n = rows.length; const M = new Float64Array(n * ncol);
  for (let i = 0; i < n; i++) { const v = rows[i]; for (let j = 0; j < ncol; j++) M[i * ncol + j] = +v[j]; }
  return { n, ncol, M, skipped, bad };
}
/* Data integrity of one direction of a run (QTG) against the approved MQTG: the run must be complete,
   cover the same time span and have no gaps or unreadable lines, otherwise the checks would only
   compare the part that exists and could pass a damaged file. */
const GAP_S = 0.25;   // largest allowed step between samples (NyaPlane records at 50 Hz = 0.02 s)
function integrity(R, C, dataC) {
  const p = [];
  if (!C || !C.n || C.n < 2) { p.push('no run data for this direction'); return p; }
  const r0 = R.t[0], r1 = R.t[R.n - 1], c0 = C.t[0], c1 = C.t[C.n - 1];
  const slack = Math.max(0.5, 0.02 * (r1 - r0));
  if (c1 < r1 - slack) p.push(`run data end at ${c1.toFixed(1)} s, MQTG data run to ${r1.toFixed(1)} s (incomplete)`);
  if (c0 > r0 + 0.5) p.push(`run data start at ${c0.toFixed(1)} s, MQTG data at ${r0.toFixed(1)} s`);
  let gap = 0, at = 0; for (let i = 1; i < C.n; i++) { const d = C.t[i] - C.t[i - 1]; if (d > gap) { gap = d; at = C.t[i - 1]; } }
  if (gap > GAP_S) p.push(`gap of ${gap.toFixed(2)} s in the run data at ${at.toFixed(1)} s`);
  if (dataC && (dataC.skipped || dataC.bad)) p.push(`${(dataC.skipped || 0) + (dataC.bad || 0)} unreadable line(s) in the run data file`);
  return p;
}
function col(D, c, a = 0, b = D.n) { const o = new Float64Array(b - a); for (let i = a; i < b; i++) o[i - a] = D.M[i * D.ncol + c]; return o; }
/* NyaPlane writes both directions of a test into one file; time restarts at each direction */
function segments(D, cols) {
  cols = cols || COL5; const t = col(D, cols.t); const br = [0];
  for (let i = 1; i < t.length; i++) if (t[i] < t[i - 1] - 0.5) br.push(i);
  br.push(t.length);
  const out = [];
  for (let k = 0; k < br.length - 1; k++) {
    const a = br[k], b = br[k + 1]; const S = {};
    for (const [name, c] of Object.entries(cols)) if (c < D.ncol) S[name] = col(D, c, a, b);
    S.n = b - a; out.push(S);
  }
  return out;
}
function interp(x, xs, ys) { // xs ascending
  if (x <= xs[0]) return ys[0]; const n = xs.length; if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const f = (x - xs[lo]) / (xs[hi] - xs[lo]); return ys[lo] + f * (ys[hi] - ys[lo]);
}
const mean = (a) => { let s = 0; for (const v of a) s += v; return s / a.length; };
const fx = (v, d = 2) => (v == null || !isFinite(v)) ? '—' : (Math.abs(v) < 0.5 * Math.pow(10, -d) ? 0 : v).toFixed(d);
const sgn = (v, d = 2) => (v == null || !isFinite(v)) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d);

/* ---------- events ---------- */
function changeEnd(S, name) { // time at which a control/config parameter reaches its final value
  const x = S[name]; if (!x) return null; const f = x[x.length - 1];
  let last = -1; for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - f) > 1e-3) last = i;
  return last < 0 ? null : S.t[Math.min(last + 1, S.n - 1)];
}
function changeStart(S, name, eps = 1e-3) { const x = S[name]; for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - x[0]) > eps) return i; return -1; }
function release(S) { const x = S.afcs; for (let i = 1; i < x.length; i++) if (x[i] !== x[0]) return S.t[i]; return null; }
function inputEnd(S, name, eps = 0.05) { // last time the control differs from its final (released) value
  const x = S[name]; const f = x[x.length - 1]; let last = -1;
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - f) > eps) last = i;
  return last < 0 ? S.t[0] : S.t[Math.min(last + 1, S.n - 1)];
}
// FRS 2.1: end of the main control pulse, for runs where the control keeps making small trim movements
// after the scripted input (TRC4000: elevator held by the pitch loop), so inputEnd() lands near the end
// of the record. The pulse ends when the control is back within 30% of its largest deviation from the
// pre-input value and stays there for 2 s. Used only when the inputEnd() timing finds no oscillation.
function pulseEnd(S, name) {
  const x = S[name]; const x0 = x[0]; let dmax = 0;
  for (let i = 0; i < x.length; i++) dmax = Math.max(dmax, Math.abs(x[i] - x0));
  if (dmax <= 0.05) return null;
  let i = 0; while (i < x.length && Math.abs(x[i] - x0) <= 0.5 * dmax) i++;
  for (; i < x.length; i++) {
    if (Math.abs(x[i] - x0) > 0.3 * dmax) continue;
    let j = i; while (j < x.length && Math.abs(x[j] - x0) <= 0.3 * dmax && S.t[j] - S.t[i] < 2) j++;
    if (j >= x.length || S.t[j] - S.t[i] >= 2) return S.t[i];
    i = j;
  }
  return null;
}

/* ---------- tolerance helpers ---------- */
// band = max(abs, pct% of |ref|)  (CS-FSTD: where two tolerances are given, the less restrictive applies)
function band(tol, ref, ref0, fs) {
  let b = tol.abs || 0;
  if (tol.pct) { const base = tol.pctOf === 'change' ? Math.abs(ref - ref0) : tol.pctOf === 'fullscale' ? fs : Math.abs(ref); b = Math.max(b, tol.pct / 100 * base); }
  return b;
}
function timeHistory(R, C, name, tol, t0 = -1e9, t1 = 1e9) {
  const yr = R[name], tr = R.t; let worst = { ratio: 0 };
  let fs = 0; if (tol.pctOf === 'fullscale') for (const v of yr) fs = Math.max(fs, Math.abs(v));
  const tEnd = Math.min(t1, C.t[C.n - 1], tr[R.n - 1]);
  let n = 0;
  for (let i = 0; i < R.n; i++) {
    const t = tr[i]; if (t < t0 || t > tEnd) continue; n++;
    const yc = interp(t, C.t, C[name]); const dev = yc - yr[i]; const b = band(tol, yr[i], yr[0], fs);
    const ratio = Math.abs(dev) / b;
    if (ratio > worst.ratio) worst = { ratio, dev, t, band: b, ref: yr[i], cur: yc };
  }
  worst.n = n; worst.from = Math.max(t0, tr[0]); worst.to = tEnd;
  return worst;
}
function peaks(t, y, t0) { // local extrema after t0 on a lightly smoothed signal
  const k = 5; const s = new Float64Array(y.length);
  for (let i = 0; i < y.length; i++) { let a = 0, c = 0; for (let j = Math.max(0, i - k); j <= Math.min(y.length - 1, i + k); j++) { a += y[j]; c++; } s[i] = a / c; }
  const out = [];
  for (let i = 1; i < s.length - 1; i++) {
    if (t[i] < t0) continue;
    if ((s[i] > s[i - 1] && s[i] >= s[i + 1]) || (s[i] < s[i - 1] && s[i] <= s[i + 1])) {
      const typ = s[i] > s[i - 1] ? 1 : -1;
      if (out.length && out[out.length - 1].typ === typ) { if (typ * s[i] > typ * out[out.length - 1].v) out[out.length - 1] = { t: t[i], v: s[i], typ }; }
      else out.push({ t: t[i], v: s[i], typ });
    }
  }
  return out;
}
function oscillation(t, y, t0, cycles = 3) {
  let pk = peaks(t, y, t0);
  if (pk.length < 3) return null;
  const a0 = Math.abs(pk[0].v - pk[1].v);
  pk = pk.filter((p, i) => i === 0 || Math.abs(p.v - pk[i - 1].v) > 0.03 * a0);
  const use = pk.slice(0, 2 * cycles + 1);
  if (use.length < 3) return null;
  // period: mean spacing of same-type extrema
  const per = []; for (let i = 2; i < use.length; i++) per.push(use[i].t - use[i - 2].t);
  const P = mean(per);
  // damping from successive half-cycle amplitudes (peak-to-peak), log decrement per full cycle
  const amp = []; for (let i = 1; i < use.length; i++) amp.push(Math.abs(use[i].v - use[i - 1].v));
  const dl = []; for (let i = 2; i < amp.length; i++) if (amp[i] > 0 && amp[i - 2] > 0) dl.push(Math.log(amp[i - 2] / amp[i]));
  const delta = dl.length ? mean(dl) : null;
  const zeta = delta == null ? null : delta / Math.sqrt(4 * Math.PI * Math.PI + delta * delta);
  const thalf = delta && delta > 0 ? P * Math.LN2 / delta : null;
  return { P, delta, zeta, thalf, n: use.length };
}

/* ---------- Result Analysis (NyaPlane report) ---------- */
function parseRA(text) {
  const i = text.indexOf('Result Analysis'); if (i < 0) return null;
  let s = text.slice(i + 15); const j = s.search(/Location:|Notes\b|References\b|FSTD S\/N/); if (j > 0) s = s.slice(0, j);
  s = s.replace(/\s+/g, ' ').replace(/MQTG\s+QTG\s+Error\s*\[%\]/, ' ');
  const rows = []; const re = /([A-Za-z][A-Za-z ]*?\[[^\]]+\](?:\s*\([^)]*\))?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g;
  let m; while ((m = re.exec(s))) rows.push({ label: m[1].replace(/^(Stall Warning|Parameters)\s+/, '').trim(), m: m[2], q: m[3], err: m[4] });
  const fr = s.match(/calculated from time\s*(-?[\d.]+)\s*s/);
  return { rows, from: fr ? +fr[1] : null, raw: s.trim() };
}

/* ---------- check definitions (keyed internally by NyaPlane manoeuvre number) ---------- */
const T = {
  ias3: { abs: 3, txt: '±3 kt' }, alt100: { abs: 100, txt: '±100 ft' },
  pitch15: { abs: 1.5, pct: 20, txt: '±1.5° or ±20%' }, pitch2g: { abs: 2, pct: 20, txt: '±2° or ±20%' },
  elevAlt: { abs: 1, pct: 10, pctOf: 'change', txt: '±1° or ±10% change of elevator' },
};
// RA label -> CS-FSTD tolerance (the less restrictive of two tolerances applies; Tt has no time alternative)
const RA_TOL = [
  { re: /^ROC/i, label: 'Average rate of climb (ft/min)', tol: { abs: 100, pct: 5, txt: '±5% or ±100 ft/min' }, dp: 1, agree: (a, b) => Math.abs(a - b) <= Math.max(2, 0.01 * Math.abs(a)) },
  { re: /^IAS/i, label: 'Stall warning IAS (kt)', tol: { abs: 3, txt: '±3 kt' }, dp: 2, agree: (a, b) => Math.abs(a - b) <= 0.15 },
  { re: /^Pitch/i, label: 'Pitch at stall warning (°)', tol: { abs: 2, txt: '±2.0°' }, dp: 2, agree: (a, b) => Math.abs(a - b) <= 0.15 },
  { re: /^Angle of attack/i, label: 'AoA at stall warning (°)', tol: { abs: 2, txt: '±2.0°' }, dp: 2, agree: (a, b) => Math.abs(a - b) <= 0.15 },
  { re: /^Bank/i, label: 'Bank at stall warning (°)', tol: { abs: 2, txt: '±2.0°' }, dp: 2, agree: (a, b) => Math.abs(a - b) <= 0.15 },
  { re: /Ti\b/, label: 'Ti (s)', tol: { abs: 0.25, pct: 10, txt: '±10% Ti or ±0.25 s' }, dp: 2, agree: (a, b) => Math.abs(a - b) <= 0.06 },
  { re: /Tt\b/, label: 'Tt (s)', tol: { pct: 10, txt: '±10% Tt' }, dp: 2, agree: (a, b) => Math.abs(a - b) <= 0.06 },
];
function raTol(label) { return RA_TOL.find(x => x.re.test(label)); }

// helpers returning check objects
function chkTH(label, R, C, name, tol, t0, t1, note) {
  const w = timeHistory(R, C, name, tol, t0, t1);
  return { kind: 'th', label, tolTxt: tol.txt, pass: w.ratio <= 1, ratio: w.ratio,
    detail: `max |Δ| ${fx(Math.abs(w.dev ?? 0))} at t=${fx(w.t ?? 0, 1)} s (limit there ${fx(w.band ?? 0)}), window ${fx(w.from, 1)}–${fx(w.to, 1)} s${note ? '; ' + note : ''}` };
}
function chkVal(label, m, q, tol, dp, how) { // snapshot / derived value compared against tolerance
  const dev = q - m; const b = band(tol, m, m, 0); const ratio = Math.abs(dev) / b;
  return { kind: 'val', label, tolTxt: tol.txt, m: fx(m, dp), q: fx(q, dp), dev: sgn(dev, dp), pass: ratio <= 1, ratio, detail: how };
}
function chkStall(R, i) { return i < 0 ? null : { ias: R.ias[i], pitch: R.pitch[i], aoa: R.aoa[i], bank: R.bank[i] }; }

const ENG = (o) => ['L', 'R'].slice(0, Math.max(1, Math.min(2, (o && o.engines) || 2)));
const SPEC5 = {
  1: { title: 'Elevator, pitch, power', tolTxt: '±2° elevator; ±2° pitch; ±5% power', run(R, C, o) {
    const pw = (S, s) => mean(S['rpm' + s].map((v, i) => v * S['tq' + s][i]));
    const out = [chkVal('Elevator, mean (°)', mean(R.elev), mean(C.elev), { abs: 2, txt: '±2° pitch control' }, 2, 'mean over record'),
      chkVal('Pitch, mean (°)', mean(R.pitch), mean(C.pitch), { abs: 2, txt: '±2° pitch' }, 2, 'mean over record')];
    for (const s of ENG(o)) out.push(chkVal('Power' + (ENG(o).length > 1 ? ' ' + s : '') + ' (RPM × torque)', pw(R, s), pw(C, s), { pct: 5, txt: '±5% power' }, 0, 'mean over record'));
    return out; } },
  2: { title: 'Rate of climb; airspeed', climb: true, run(R, C) { return [chkTH('Airspeed vs. time', R, C, 'ias', T.ias3)]; } },
  3: { title: 'Rate of climb; airspeed', climb: true, run(R, C) { return [chkTH('Airspeed vs. time', R, C, 'ias', T.ias3)]; } },
  4: { title: 'Airspeed, altitude, pitch', tolTxt: '±3 kt; ±100 ft; ±2° or ±20% pitch', run(R, C) {
    const t1 = (changeEnd(R, 'gear') ?? R.t[R.n - 1]) + 15;
    return [chkTH('Airspeed', R, C, 'ias', T.ias3, -1e9, t1), chkTH('Altitude', R, C, 'alt', T.alt100, -1e9, t1), chkTH('Pitch', R, C, 'pitch', T.pitch2g, -1e9, t1)]; } },
  5: { title: 'Airspeed, altitude, pitch', tolTxt: '±3 kt; ±100 ft; ±1.5° or ±20% pitch', run(R, C) {
    const t1 = (changeEnd(R, 'flap') ?? R.t[R.n - 1]) + 15;
    return [chkTH('Airspeed', R, C, 'ias', T.ias3, -1e9, t1), chkTH('Altitude', R, C, 'alt', T.alt100, -1e9, t1), chkTH('Pitch', R, C, 'pitch', T.pitch15, -1e9, t1)]; } },
  6: { title: 'Airspeed, altitude, pitch', tolTxt: '±3 kt; ±100 ft; ±1.5° or ±20% pitch', run(R, C) {
    const t1 = (changeEnd(R, 'thrL') ?? R.t[R.n - 1]) + 15;
    return [chkTH('Airspeed', R, C, 'ias', T.ias3, -1e9, t1), chkTH('Altitude', R, C, 'alt', T.alt100, -1e9, t1), chkTH('Pitch', R, C, 'pitch', T.pitch15, -1e9, t1)]; } },
  7: { title: 'Pitch / pitch rate; normal acceleration', tolTxt: '±1.5° pitch or ±2°/s pitch rate; ±0.1 g', run(R, C) {
    const a = chkTH('Pitch angle', R, C, 'pitch', { abs: 1.5, txt: '±1.5°' }), b = chkTH('Pitch rate', R, C, 'q', { abs: 2, txt: '±2°/s' });
    const either = { kind: 'th', label: 'Pitch angle OR pitch rate', tolTxt: '±1.5° or ±2°/s', pass: a.pass || b.pass, ratio: Math.min(a.ratio, b.ratio), detail: 'pitch: ' + a.detail + ' | pitch rate: ' + b.detail };
    return [either, chkTH('Normal acceleration', R, C, 'nz', { abs: 0.1, txt: '±0.1 g' })]; } },
  8: { title: 'Period', tolTxt: '±10% period (representative damping)', run(R, C) {
    let t0 = inputEnd(R, 'elev'); let a = oscillation(R.t, R.ias, t0, 3), b = oscillation(C.t, C.ias, t0, 3); // scripted input: MQTG timing used for both
    let how = 'from airspeed, first 3 cycles after the input';
    if (!a || !b) { // FRS 2.1: elevator not released after the input (see pulseEnd)
      const t1 = pulseEnd(R, 'elev');
      if (t1 != null && t1 < t0) { const a1 = oscillation(R.t, R.ias, t1, 3), b1 = oscillation(C.t, C.ias, t1, 3); if (a1 && b1) { a = a1; b = b1; t0 = t1; how += `; elevator keeps trimming after the input, input end taken at ${fx(t1, 1)} s (end of the main pulse)`; } }
    }
    if (!a || !b) return [{ kind: 'val', label: 'Phugoid period (s)', tolTxt: '±10%', pass: false, ratio: 9, detail: 'oscillation not identified in the data' }];
    const r = [chkVal('Phugoid period (s)', a.P, b.P, { pct: 10, txt: '±10% period' }, 1, how)];
    r.push({ kind: 'info', label: 'Damping ratio (info)', m: fx(a.zeta, 3), q: fx(b.zeta, 3), dev: sgn(b.zeta - a.zeta, 3), pass: true, ratio: 0, detail: 'representative damping (not toleranced for FNPT)' });
    return r; } },
  9: { title: 'Bank angle in 20 s', tolTxt: '±2° or ±10% bank angle in 20 s', run(R, C) {
    const rel = release(R); const t = (rel ?? R.t[0]) + 20;
    const m = interp(t, R.t, R.bank), q = interp(t, C.t, C.bank);
    return [chkVal('Bank 20 s after release (°)', m, q, { abs: 2, pct: 10, txt: '±2° or ±10%' }, 2, `at t=${fx(t, 1)} s (release at ${fx(rel ?? 0, 1)} s)`)]; } },
  10: { title: 'Period; time to ½ amplitude / damping', tolTxt: '±0.5 s or ±10% period; ±10% T½ or ±0.02 ζ', run(R, C) {
    const t0 = inputEnd(R, 'rud'); const a = oscillation(R.t, R.r, t0, 3), b = oscillation(C.t, C.r, t0, 3);
    if (!a || !b) return [{ kind: 'val', label: 'Dutch roll', tolTxt: '', pass: false, ratio: 9, detail: 'oscillation not identified in the data' }];
    const per = chkVal('Dutch roll period (s)', a.P, b.P, { abs: 0.5, pct: 10, txt: '±0.5 s or ±10%' }, 2, 'from yaw rate, first 3 cycles after the rudder input');
    const th = (a.thalf && b.thalf) ? Math.abs(b.thalf - a.thalf) / (0.1 * a.thalf) : 9; const zr = Math.abs(b.zeta - a.zeta) / 0.02;
    const dmp = { kind: 'val', label: 'T½ (s) / damping ratio', tolTxt: '±10% T½ or ±0.02 ζ', m: fx(a.thalf, 2) + ' / ' + fx(a.zeta, 3), q: fx(b.thalf, 2) + ' / ' + fx(b.zeta, 3),
      dev: sgn((b.thalf ?? 0) - (a.thalf ?? 0), 2) + ' / ' + sgn(b.zeta - a.zeta, 3), pass: Math.min(th, zr) <= 1, ratio: Math.min(th, zr), detail: 'log decrement of yaw-rate peaks' };
    return [per, dmp]; } },
  11: { title: 'Yaw rate', tolTxt: '±2°/s or ±10% yaw rate', run(R, C) { return [chkTH('Yaw rate', R, C, 'r', { abs: 2, pct: 10, txt: '±2°/s or ±10%' })]; } },
  12: { title: 'Stall warning', stall: true, run(R, C) {
    const iw = (S) => { for (let i = 0; i < S.n; i++) if (S.sw[i] > 0.5) return i; return -1; };
    const ir = iw(R), ic = iw(C); const tw = ir >= 0 ? R.t[ir] : 1e9;
    return [chkTH('Airspeed up to stall warning', R, C, 'ias', T.ias3, -1e9, tw), chkTH('Pitch up to stall warning', R, C, 'pitch', { abs: 2, txt: '±2.0°' }, -1e9, tw),
      chkTH('AoA up to stall warning', R, C, 'aoa', { abs: 2, txt: '±2.0°' }, -1e9, tw), chkTH('Bank up to stall warning', R, C, 'bank', { abs: 2, txt: '±2.0°' }, -1e9, tw)]; },
    recompute(R, C) { const iw = (S) => { for (let i = 0; i < S.n; i++) if (S.sw[i] > 0.5) return i; return -1; };
      const a = chkStall(R, iw(R)), b = chkStall(C, iw(C)); if (!a || !b) return null;
      return [[/^IAS/i, a.ias, b.ias], [/^Pitch/i, a.pitch, b.pitch], [/^Angle of attack/i, a.aoa, b.aoa], [/^Bank/i, a.bank, b.bank]]; } },
  13: { title: 'Roll rate', tolTxt: '±2°/s or ±10% roll rate', run(R, C) { return [chkTH('Roll rate', R, C, 'p', { abs: 2, pct: 10, txt: '±2°/s or ±10%' })]; } },
  15: { title: 'Bank, sideslip, roll controller', tolTxt: '±2° bank; ±1° sideslip; ±10% or ±5° roll controller', run(R, C) {
    return [chkTH('Bank', R, C, 'bank', { abs: 2, txt: '±2°' }), chkTH('Sideslip', R, C, 'beta', { abs: 1, txt: '±1°' }), chkTH('Aileron', R, C, 'ail', { abs: 5, pct: 10, txt: '±10% or ±5°' })]; } },
  16: { title: 'Elevator angle (alternative method)', tolTxt: T.elevAlt.txt, run(R, C) { return [chkTH('Elevator vs. time', R, C, 'elev', T.elevAlt)]; } },
  17: { title: 'Elevator angle (alternative method)', tolTxt: T.elevAlt.txt, run(R, C) { return [chkTH('Elevator vs. time', R, C, 'elev', T.elevAlt)]; } },
  19: { title: 'Engine torque vs. throttle', tolTxt: '±3% torque (or equivalent)', run(R, C, o) {
    return ENG(o).map(e => chkTH('Torque' + (ENG(o).length > 1 ? ' ' + e : ''), R, C, 'tq' + e, { pct: 3, pctOf: 'fullscale', txt: '±3% torque' })); } },
  20: { title: 'Ti, Tt', engine: true, run() { return []; },
    recompute(R, C) {
      const tt = (S) => { const i0 = changeStart(S, 'thrL', 0.01); if (i0 < 0) return null; const x = S.rpmL, x0 = x[i0], xf = x[S.n - 1], d = Math.sign(xf - x0);
        const tc = (f) => { const tg = x0 + f * (xf - x0); for (let i = i0; i < S.n; i++) if ((x[i] - tg) * d >= 0) return S.t[i] - S.t[i0]; return null; };
        return { ti: tc(0.1), tt: tc(0.9) }; };
      const a = tt(R), b = tt(C); if (!a || !b) return null;
      return [[/Ti\b/, a.ti, b.ti], [/Tt\b/, a.tt, b.tt]]; } },
  22: { title: 'Minimum control speed', tolTxt: '±3 kt airspeed', run(R, C) {
    let mr = 1e9, mc = 1e9; for (const v of R.ias) mr = Math.min(mr, v); for (const v of C.ias) mc = Math.min(mc, v);
    return [chkVal('Minimum airspeed reached (kt)', mr, mc, { abs: 3, txt: '±3 kt' }, 2, 'minimum IAS in the record')]; } },
  23: { title: 'Rudder, sideslip', tolTxt: '±1° rudder; ±2° sideslip', run(R, C) {
    return [chkVal('Rudder, mean (°)', mean(R.rud), mean(C.rud), { abs: 1, txt: '±1° rudder' }, 2, 'mean over record'),
      chkVal('Sideslip, mean (°)', mean(R.beta), mean(C.beta), { abs: 2, txt: '±2° sideslip' }, 2, 'mean over record')]; } },
  24: { title: 'Bank angle', tolTxt: '±2° or ±10% bank angle', run(R, C) { return [chkTH('Bank vs. time', R, C, 'bank', { abs: 2, pct: 10, txt: '±2° or ±10%' })]; } },
};

/* climb: ROC recomputed as the mean vertical speed over the window NyaPlane states */
function climbRecompute(R, C, from) {
  const avg = (S) => { const v = []; for (let i = 0; i < S.n; i++) if (S.t[i] >= (from ?? 0)) v.push(S.vs[i]); return v.length ? mean(v) : null; };
  return [[/^ROC/i, avg(R), avg(C)]];
}

/* ---------- CS-FSTD(A) Issue 2 test groups (FNPT II recurrent) -> check definitions ----------
   The QTG ref of a test (e.g. 2c(8b1), 2d(2a), 1f(1)) is reduced to its group (2c(8), 2d(2), 1f). */
const GROUP_SPEC = { '2c(5)': 1, '1c(1)': 2, '1c(2)': 3, '2c(4)': 4, '2c(2)': 5, '2c(1)': 6, '2c(10)': 7, '2c(9)': 8, '2d(4)': 9, '2d(7)': 10,
  '2d(6)': 11, '2c(8)': 12, '2d(2)': 13, '2d(8)': 15, '2c(6)': 16, '2c(7)': 17, '2a(8)': 19, '1f': 20, '2d(1)': 22, '2d(5)': 23, '2d(3)': 24 };
function groupOf(ref) {
  const m = String(ref || '').match(/^(\d[a-z])\((\d+)[a-z0-9]*\)/i); if (!m) return null;
  return m[1] === '1f' ? '1f' : `${m[1]}(${m[2]})`;
}
const RULESETS = { 'CS-FSTD(A) Issue 2': { levels: ['FNPT II'], groups: Object.keys(GROUP_SPEC), spec: (g) => SPEC5[GROUP_SPEC[g]] } };

/* ---------- evaluate one test ----------
   dataR/dataC: parsed matrices; dir: NyaPlane direction (1 or 2); ra: parseRA() of the QTG report; nyaOk: report says successful */
function evaluate(ref, dataR, dataC, dir, ra, nyaOk, opt = {}) {
  const rs = RULESETS[opt.ruleSet || 'CS-FSTD(A) Issue 2']; const g = groupOf(ref); const sp = rs && g ? rs.spec(g) : null;
  const COLS = opt.channels || COL5; const out = { checks: [], notes: [], title: sp ? sp.title : '', tolTxt: sp ? sp.tolTxt : '' };
  if (!sp) { out.verdict = 'REVIEW'; out.notes.push('No Phase 2 rule for this test.'); return out; }
  const SR = segments(dataR, COLS), SC = segments(dataC, COLS);
  const k = Math.min(dir, SR.length) - 1, kc = Math.min(dir, SC.length) - 1;
  const R = SR[k], C = SC[kc];
  // 0) data integrity: a damaged or incomplete run file must never be judged (it would only compare the part that exists)
  const bad = integrity(R, C, dataC);
  if (dir > SR.length || dir > SC.length) bad.unshift(`direction ${dir} not found as a separate segment (MQTG ${SR.length}, run ${SC.length})`);
  if (bad.length) { out.verdict = 'INVALID'; out.integrity = bad; out.notes.push('Run data incomplete or damaged: ' + bad.join('; ') + '. The test was not assessed. Re-run it.'); return out; }
  // 1) Result Analysis values from the NyaPlane report, judged against CS-FSTD tolerances
  let raFail = false, raMiss = false, disagree = false;
  const rec = sp.stall || sp.engine ? sp.recompute(R, C) : sp.climb ? climbRecompute(R, C, ra?.from) : null;
  if (sp.stall || sp.engine || sp.climb) {
    if (!ra || !ra.rows.length) { raMiss = true; out.notes.push('Result Analysis table not found in the NyaPlane report.'); }
    else for (const row of ra.rows) {
      const tl = raTol(row.label);
      if (!tl) { raMiss = true; out.checks.push({ kind: 'ra', label: row.label, tolTxt: 'not mapped', m: row.m, q: row.q, dev: '', pass: false, ratio: 9, detail: 'tolerance not mapped in QRT' }); continue; }
      const m = +row.m, q = +row.q; const b = band(tl.tol, m, m, 0); const ratio = Math.abs(q - m) / b; const pass = ratio <= 1;
      if (!pass) raFail = true;
      const dp = (row.q.split('.')[1] || '').length; let dev = sgn(q - m, dp);
      if (!pass && tl.tol.pct) dev += ` (${sgn((q - m) / m * 100, 0)}%)`;
      const c = { kind: 'ra', label: tl.label, tolTxt: tl.tol.txt, m: row.m, q: row.q, dev, pass, ratio, detail: 'values from NyaPlane Result Analysis' };
      const rr = rec && rec.find(x => x[0].test(row.label));
      if (rr && rr[1] != null && rr[2] != null) {
        const okM = tl.agree(m, rr[1]), okQ = tl.agree(q, rr[2]);
        c.detail += `; QRT recompute MQTG ${fx(rr[1], tl.dp)}, QTG ${fx(rr[2], tl.dp)}` + (okM && okQ ? ' (agrees)' : ' (DIFFERS)');
        if (!(okM && okQ)) disagree = true;
      } else c.detail += '; no QRT recompute';
      out.checks.push(c);
    }
  }
  // 2) independent checks from the data
  let thFail = false;
  for (const c of sp.run(R, C, opt)) { out.checks.push(c); if (c.kind !== 'info' && !c.pass) thFail = true; }
  // 3) verdict
  if (raFail) { out.verdict = 'FAIL'; out.notes.push('Outside CS-FSTD(A) tolerance on the NyaPlane Result Analysis values.' + (nyaOk ? ' NyaPlane reported the test as successful.' : '')); }
  else if (thFail && !nyaOk) out.verdict = 'FAIL';
  else if (thFail) { out.verdict = 'REVIEW'; out.notes.push('QRT data check outside tolerance but NyaPlane reports the test successful. Reviewer to compare the plots and decide.'); }
  else if (!nyaOk) { out.verdict = 'REVIEW'; out.notes.push('QRT checks within tolerance but NyaPlane does not report the test as successful.'); }
  else if (raMiss) out.verdict = 'REVIEW';
  else out.verdict = 'PASS';
  if (disagree) { if (out.verdict === 'PASS') out.verdict = 'REVIEW'; out.notes.push('QRT recomputation from the data differs from the NyaPlane Result Analysis values (column mapping is provisional).'); }
  return out;
}

G.P2 = { COL5, parseMatrix, segments, integrity, parseRA, evaluate, SPEC5, oscillation, timeHistory, groupOf, RULESETS, GROUP_SPEC, GAP_S, inputEnd, pulseEnd, raTol };
})(typeof window !== 'undefined' ? window : globalThis);
