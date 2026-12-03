// Unit checks for the FRS 2.1 additions to the QTG checker (no simulator data needed).
// Usage: node tests/qtg-unit.test.mjs
import assert from 'node:assert';
import { P2, reportEval } from '../src/qtg/engine.js';

const ra = (rows) => ({ rows: rows.map(([label, m, q]) => ({ label, m: String(m), q: String(q), err: '0' })) });
const ok = { success: true };

// engine acceleration: Ti/Tt fully in the Result Analysis -> can PASS from the report
let r = reportEval('1f(1)', { ...ok, ra: ra([['Time Ti [s]', 0.56, 0.48], ['Time Tt [s]', 2.32, 2.24]]) });
assert.equal(r.verdict, 'PASS');
// Tt has no time alternative: -33% fails even though NyaPlane says successful
r = reportEval('1f(1)', { ...ok, ra: ra([['Time Ti [s]', 0.12, 0.10], ['Time Tt [s]', 0.72, 0.48]]) });
assert.equal(r.verdict, 'FAIL');
assert.match(r.checks.find((c) => c.label === 'Tt (s)').dev, /%\)/);
// phugoid: period in the report -> PASS; damping only information
r = reportEval('2c(9)', { ...ok, ra: ra([['Period [s]', 28.12, 28.12], ['Damping ratio [-]', 0.05508, 0.09]]) });
assert.equal(r.verdict, 'PASS');
r = reportEval('2c(9)', { ...ok, ra: ra([['Period [s]', 28.12, 32]]) });
assert.equal(r.verdict, 'FAIL');
// dutch roll: damping outside ±0.02 cannot be failed from the report alone (T½ alternative not printed)
r = reportEval('2d(7c)', { ...ok, ra: ra([['Period [s]', 2.32, 2.32], ['Damping ratio [-]', 0.15, 0.20]]) });
assert.equal(r.verdict, 'REVIEW');
// climb: ROC in the report, airspeed only on the plot -> reviewer decides
r = reportEval('1c(1)', { ...ok, ra: ra([['ROC [ft/min] (full time series)', 583.6, 583.6]]) });
assert.equal(r.verdict, 'REVIEW');
// plot-only test -> REVIEW, with the CS-FSTD title for the F03A
r = reportEval('2c(5a)', { ...ok, ra: null });
assert.equal(r.verdict, 'REVIEW');
assert.ok(r.title);
// NyaPlane not successful -> never PASS from the report
r = reportEval('1f(1)', { success: false, failed: true, ra: ra([['Time Ti [s]', 0.56, 0.56], ['Time Tt [s]', 2.32, 2.32]]) });
assert.equal(r.verdict, 'REVIEW');

// pulseEnd: elevator pulse then small trim movements (TRC4000 pitch loop) -> end of the pulse, not end of record
const n = 6000; const t = new Float64Array(n); const el = new Float64Array(n);
for (let i = 0; i < n; i++) { t[i] = (i + 1) * 0.02; el[i] = t[i] < 5 ? 1.14 : t[i] < 11 ? -0.43 : 1.14 + 0.15 * Math.sin(t[i] / 3); }
const S = { t, elev: el, n };
assert.ok(P2.inputEnd(S, 'elev') > 100, 'inputEnd lands near the end of the record');
const pe = P2.pulseEnd(S, 'elev');
assert.ok(pe > 10.9 && pe < 11.2, `pulseEnd ${pe}`);
console.log('qtg-unit: all checks passed');
