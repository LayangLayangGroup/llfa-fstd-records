// Runs the FRS QTG checker over a real NyaPlane run folder for every quarter and prints the results.
// Usage: node tests/qtg-realrun.mjs <run folder> <MQTG folder> <device> <quarters, e.g. Q1,Q2> [mtimes.json] [out.json]
// mtimes.json: { "<path relative to run folder or MQTG folder>": epoch ms } to restore recording times lost when copying.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pdfjsMod from 'pdfjs-dist/legacy/build/pdf.js';
import { checkBlock, mqtgIndex, rowResult, blockState } from '../src/qtg/engine.js';
import PROFILE from '../src/qtg/llfa_qtg_profile.json' with { type: 'json' };
const pdfjs = pdfjsMod.getDocument ? pdfjsMod : pdfjsMod.default;
const [runDir, mqtgDir, devId, qs, mtPath, outPath] = process.argv.slice(2);
const dev = PROFILE.devices[devId];
const mt = mtPath ? JSON.parse(fs.readFileSync(mtPath, 'utf8')) : {};
const walk = (dir, root = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name);
  if (d.isDirectory()) return walk(p, root);
  const rel = path.relative(root, p).split(path.sep).join('/');
  return [{ rel, path: p, size: fs.statSync(p).size, mtime: mt[path.relative(path.dirname(root), p).split(path.sep).join('/')] ?? mt[rel] ?? fs.statSync(p).mtimeMs }];
});
const files = walk(runDir);
let M = null;
if (mqtgDir && mqtgDir !== '-') {
  const mfiles = walk(mqtgDir).map((f) => ({ ...f, rel: f.rel.replace(/^.*?(AQTG Results Ref\/)/, '$1').replace(/^.*\/(M?QTG_[^/]+\.pdf)$/i, 'QTG Plots/$1') }));
  M = mqtgIndex({ record: { notes: JSON.stringify({ label: dev.mqtg.label }) }, folder: mqtgDir, files: mfiles });
}
const io = {
  text: async (p) => fs.readFileSync(p, 'latin1'),
  bytes: async (p) => new Uint8Array(fs.readFileSync(p)),
  sha: async (ps) => ps.map((p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')),
};
const out = {};
for (const q of qs.split(',')) {
  let run;
  try { run = await checkBlock({ pdfjs, dev, devId, q, scan: { name: path.basename(runDir), root: runDir, files }, mqtg: M, io }); }
  catch (e) { console.log(`${devId} ${q}: ERROR ${e.stack}`); out[q] = { error: e.message }; continue; }
  const bs = blockState(run, {}, true);
  console.log(`\n=== ${devId} ${q}  ${run.rows.length} tests  pass ${bs.pass} fail ${bs.fail} review ${bs.review} invalid ${bs.invalid}  MQTG ref ${run.refOk}/${run.refTotal}`);
  for (const f of run.flags) console.log(`  run ${f[0]}: ${f[1]}`);
  for (const r of run.rows) {
    const x = rowResult(run, r, {});
    console.log(`  ${String(r.no).padStart(2)} ${r.csRef.padEnd(8)} ${r.status.padEnd(5)} ${String(x?.res).padEnd(7)} p2=${r.p2?.verdict ?? '-'}  nya=${r.q ? (r.q.success ? 'ok' : r.q.failed ? 'NOT' : '?') : '-'}  ${r.notes.join(' | ')}`);
    for (const c of r.p2?.checks || []) if (!c.pass && c.kind !== 'info') console.log(`        x ${c.label} [${c.tolTxt}] m=${c.m ?? ''} q=${c.q ?? ''} dev=${c.dev ?? ''} ${c.detail ?? ''}`);
    for (const n of r.p2?.notes || []) console.log(`        - ${n}`);
  }
  out[q] = { bs, flags: run.flags, rows: run.rows.map((r) => ({ no: r.no, ref: r.csRef, status: r.status, res: rowResult(run, r, {})?.res, p2: r.p2?.verdict, checks: (r.p2?.checks || []).map((c) => [c.label, c.m, c.q, c.dev, c.pass]), notes: r.notes })) };
}
if (outPath) fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
