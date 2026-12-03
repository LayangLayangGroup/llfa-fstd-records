// mqtgPlan finds the MQTG reference data in both folder layouts.
// Usage: node tests/mqtg-plan.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { mqtgPlan } from '../src/qtg/engine.js';

const prof = JSON.parse(fs.readFileSync(new URL('../src/qtg/llfa_qtg_profile.json', import.meta.url), 'utf8'));
const devId = Object.keys(prof.devices).find((k) => k.includes('5000'));
const dev = prof.devices[devId];
const keys = Object.keys(dev.mqtg.refs);
const f = (rel) => ({ rel, path: `/x/${rel}`, size: 1, mtime: 0 });

// 1. Official MQTG copy: "AQTG Results Ref" and "QTG Plots" directly in the chosen folder
let files = [
  ...keys.map((k) => f(`AQTG Results Ref/AQTG_ManNr_${k}.txt`)),
  ...keys.map((k) => f(`AQTG Results Cur/AQTG_ManNr_${k}.txt`)),
  f('QTG Plots/MQTG_1.c.1 Normal Climb AEO_conf_1_dir_1.pdf'),
  f('QTG Plots/QTG_1.c.1 Normal Climb AEO_conf_1_dir_1.pdf'),
];
let p = mqtgPlan(files, dev);
assert.ok(p.ok, p.why);
assert.equal(p.refs.length, keys.length);
assert.equal(p.missing.length, 0);
assert.equal(p.pdfs.length, 1);

// 2. NyaPlane layout: "QTG Data/AQTG Results Ref", plots and definition files beside it; "Ref Orig" ignored
files = [
  ...keys.map((k) => f(`MEP/QTG Data/AQTG Results Ref/AQTG_ManNr_${k}.txt`)),
  f('MEP/QTG Data/AQTG Results Ref Orig/AQTG_ManNr_1_Conf_1.txt'),
  f('MEP/QTG Data/QtG_data.csv'),
  f('MEP/QTG Plots/MQTG_1.c.1 Normal Climb AEO_conf_1_dir_1.pdf'),
];
p = mqtgPlan(files, dev);
assert.ok(p.ok, p.why);
assert.equal(p.refs.length, keys.length);
assert.equal(p.pdfs.length, 1);
assert.equal(p.defs.length, 1);

// 3. Nothing there
p = mqtgPlan([f('readme.txt')], dev);
assert.ok(!p.ok);
console.log('mqtg-plan: all checks passed');
