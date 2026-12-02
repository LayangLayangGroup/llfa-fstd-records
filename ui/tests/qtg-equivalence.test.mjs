// Checks that the FRS QTG checker gives the same results as QRT did for a real run.
// Usage: node tests/qtg-equivalence.test.mjs <run folder> <MQTG folder> <profile.json> <device> <quarter>
// The run folder must hold QRT_run_record.json (written by QRT when the run was archived).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert';
import pdfjsMod from 'pdfjs-dist/legacy/build/pdf.js';
import { checkBlock, mqtgIndex, rowResult } from '../src/qtg/engine.js';
const pdfjs = pdfjsMod.getDocument ? pdfjsMod : pdfjsMod.default;
const [runDir, mqtgDir, profPath, devId, q] = process.argv.slice(2);
const prof = JSON.parse(fs.readFileSync(profPath, 'utf8'));
const dev = prof.devices[devId];
const rec = JSON.parse(fs.readFileSync(path.join(runDir, 'QRT_run_record.json'), 'utf8'));
const walk = (dir, root = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name);
  return d.isDirectory() ? walk(p, root) : [{ rel: path.relative(root, p).split(path.sep).join('/'), path: p, size: fs.statSync(p).size, mtime: fs.statSync(p).mtimeMs }];
});
const files = walk(runDir);
// the archive copy has new file times: put back the recording times QRT saw
const plan = dev.quarters[q];
for (const t of rec.quarters[q].tests) {
  const p = plan[t.no - 1];
  const f = files.find((x) => x.rel === `QTG Data/AQTG Results Cur/AQTG_ManNr_${p[5]}_Conf_${p[6]}.txt`);
  if (f && t.dataTime) f.mtime = new Date(t.dataTime).getTime();
}
const mfiles = walk(mqtgDir).map((f) => ({ ...f, rel: f.rel.replace(/^.*?(AQTG Results Ref\/|QTG Plots\/)/, '$1') }));
const M = mqtgIndex({ record: { notes: JSON.stringify({ label: dev.mqtg.label }) }, folder: mqtgDir, files: mfiles });
const io = {
  text: async (p) => fs.readFileSync(p, 'latin1'),
  bytes: async (p) => new Uint8Array(fs.readFileSync(p)),
  sha: async (ps) => ps.map((p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')),
};
const run = await checkBlock({ pdfjs, dev, devId, q, scan: { name: path.basename(runDir), root: runDir, files }, mqtg: M, io });
let same = 0;
const diffs = [];
for (const t of rec.quarters[q].tests) {
  const r = run.rows[t.no - 1];
  const x = rowResult(run, r, {});
  const a = { status: r.status, res: x.res, verdict: r.p2?.verdict, checks: (r.p2?.checks || []).map((c) => [c.label, c.m, c.q, c.dev, c.pass]) };
  const b = { status: t.status, res: t.csfstdResult, verdict: t.phase2?.verdict, checks: (t.phase2?.checks || []).map((c) => [c.label, c.m, c.q, c.dev, c.pass]) };
  const eq = JSON.stringify(a) === JSON.stringify(b);
  console.log(`${t.no} ${t.ref.padEnd(7)} QRT ${b.status}/${b.res}  FRS ${a.status}/${a.res}  checks ${a.checks.length}/${b.checks.length} ${eq ? 'same' : 'DIFFERENT'}`);
  if (eq) same++; else diffs.push({ no: t.no, frs: a, qrt: b, notes: r.notes });
}
console.log('run findings:', run.flags.map((f) => f.join(': ')).join(' | '));
if (diffs.length) console.log(JSON.stringify(diffs, null, 1).slice(0, 4000));
assert.equal(same, rec.quarters[q].tests.length, 'every test gives the same result as QRT');
console.log(`OK: ${same} of ${same} tests identical to QRT (status, CS-FSTD result, every tolerance check value)`);
