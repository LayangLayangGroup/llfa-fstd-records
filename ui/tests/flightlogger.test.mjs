// Parses the real November 2026 FlightLogger report (path given as argument).
import fs from 'node:fs';
import assert from 'node:assert';
import pdfjsMod from 'pdfjs-dist/legacy/build/pdf.js'; const pdfjs = pdfjsMod.getDocument ? pdfjsMod : pdfjsMod.default;
import { parseFlightLogger, composeRemarks } from '../src/flightlogger.js';
const f = process.argv[2];
const r = await parseFlightLogger(pdfjs, new Uint8Array(fs.readFileSync(f)));
console.log(JSON.stringify({ ...r, sessions: r.sessions.map(s => `${s.date} ${s.type} ${s.block} ${s.instructor.code}/${s.instructor.name} ${s.student.code}/${s.student.name} ${s.flight_id}`) }, null, 1));
console.log(composeRemarks({ simId: 'TRC5000-P2834-014', monthName: 'Nov 2026', sessions: r.sessions, reportName: 'aircraft_report-2026_11' }));
assert.equal(r.sessions.length, 10);
assert.equal(r.reportTotal, '20:00');
assert.equal(r.totalHours, 20);
assert.equal(r.aircraft, 'TRC-5000G');
assert.equal(r.warnings.length, 0);
console.log('OK');
