// Reads a FlightLogger "Aircraft report" PDF (one simulator, one month) and
// returns the sessions: date, type, block time, instructor, student, flight ID.
// Works on pdf.js text positions, so it follows the report's columns.

const DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const TIME_RE = /^(\d{1,3}):(\d{2})$/;

export function hmToHours(s) {
  const m = TIME_RE.exec(String(s || '').trim());
  return m ? Number(m[1]) + Number(m[2]) / 60 : null;
}

export function hoursToHm(h) {
  const mins = Math.round((Number(h) || 0) * 60);
  return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
}

async function pageItems(pdf) {
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const items = tc.items
      .filter((it) => it.str && it.str.trim())
      .map((it) => ({ s: it.str.trim(), x: it.transform[4], y: it.transform[5], w: it.width }));
    pages.push(items);
  }
  return pages;
}

function colX(items, label) {
  const it = items.find((i) => i.s === label || i.s.startsWith(label));
  return it ? it.x : null;
}

export async function parseFlightLogger(pdfjs, bytes) {
  const pdf = await pdfjs.getDocument({ data: bytes }).promise;
  const pages = await pageItems(pdf);
  const all = pages.flat();
  const text = all.map((i) => i.s).join(' ');
  const out = { aircraft: null, from: null, to: null, sessions: [], reportTotal: null, warnings: [] };

  const per = /Aircraft report from (\d{2}\/\d{2}\/\d{4})\s*-\s*(\d{2}\/\d{2}\/\d{4})/.exec(text);
  if (per) {
    out.from = toIso(per[1]);
    out.to = toIso(per[2]);
  }
  const ac = all.find((i) => /^TRC[- ]?\d{4}/i.test(i.s));
  if (ac) out.aircraft = ac.s;
  if (!per) out.warnings.push('This does not look like a FlightLogger aircraft report (no "Aircraft report from" line).');

  for (const items of pages) {
    const xDate = colX(items, 'Date');
    const xType = colX(items, 'Type');
    const xPrim = colX(items, 'Primary');
    const xSec = colX(items, 'Secondary');
    const xIns = colX(items, 'Ins/Crew');
    const xStu = colX(items, 'Stu/Ren/Cus');
    const xId = colX(items, 'ID');
    const xFuel = colX(items, 'Fuel');
    if (xDate == null || xIns == null || xStu == null) continue;
    const headerY = items.find((i) => i.s === 'Date')?.y ?? 1e9;
    // Row starts: a date in the Date column, below the header.
    const starts = items
      .filter((i) => DATE_RE.test(i.s) && Math.abs(i.x - xDate) < 25 && i.y < headerY - 2)
      .sort((a, b) => b.y - a.y);
    const totalRow = items.find((i) => i.s === 'Total' && Math.abs(i.x - xDate) < 25);
    const footer = items.find((i) => /^Report generated/.test(i.s));
    for (let k = 0; k < starts.length; k++) {
      const top = starts[k].y + 3;
      const bottom = k + 1 < starts.length ? starts[k + 1].y + 3 : totalRow ? totalRow.y + 3 : footer ? footer.y + 3 : -1e9;
      const block = items.filter((i) => i.y <= top && i.y > bottom);
      const inCol = (x0, x1) => {
        const its = block.filter((i) => i.x >= x0 - 2 && i.x < x1 - 2).sort((a, b) => b.y - a.y || a.x - b.x);
        let txt = '';
        let prev = null;
        for (const i of its) {
          // Pieces on the same line that touch (e.g. a split "fl" ligature) are joined without a space.
          const touching = prev && Math.abs(prev.y - i.y) < 2 && i.x - (prev.x + prev.w) < 1;
          txt += (prev && !touching ? ' ' : '') + i.s;
          prev = i;
        }
        return txt.replace(/\s+/g, ' ').trim();
      };
      const timeItem = block.find((i) => TIME_RE.test(i.s) && i.x >= (xType ?? xDate) + 20 && (xSec == null || i.x < xSec + 30));
      const idItem = block.find((i) => /^\d{5,9}$/.test(i.s) && (xId == null || i.x >= xId - 30));
      out.sessions.push({
        date: toIso(starts[k].s),
        type: xType != null ? inCol(xType, xPrim ?? xType + 60).replace(/\s*\d{1,3}:\d{2}.*$/, '') : '',
        block: timeItem ? timeItem.s : '',
        hours: timeItem ? hmToHours(timeItem.s) : 0,
        instructor: tidyName(inCol(xIns, xStu)),
        student: tidyName(inCol(xStu, xId ?? xFuel ?? xStu + 80)),
        flight_id: idItem ? idItem.s : '',
      });
    }
    if (totalRow) {
      const t = items.find((i) => TIME_RE.test(i.s) && Math.abs(i.y - totalRow.y) < 3);
      if (t) out.reportTotal = t.s;
    }
  }
  const sum = out.sessions.reduce((a, s) => a + (s.hours || 0), 0);
  out.totalHours = sum;
  if (out.reportTotal && Math.abs(hmToHours(out.reportTotal) - sum) > 0.01) {
    out.warnings.push(`The report total (${out.reportTotal}) does not match the sessions read (${hoursToHm(sum)}). Check the sessions before using them.`);
  }
  if (!out.sessions.length) out.warnings.push('No sessions were found in this report.');
  return out;
}

function toIso(d) {
  const m = DATE_RE.exec(d);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : d;
}

// "LAY02 - Capt Norzi Azman - Norzi Azman" -> { code: LAY02, name: Capt Norzi Azman }
function titleCase(s) {
  if (s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());
}
function tidyName(s) {
  const parts = s.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) return { code: parts[0], name: titleCase(parts[1]), raw: s };
  return { code: '', name: titleCase(s), raw: s };
}

/** Builds the F07 remarks text from the sessions, like the November 2026 report. */
export function composeRemarks({ simId, monthName, sessions, defects = [], qtg = [], reportName }) {
  const n = sessions.length;
  const total = sessions.reduce((a, s) => a + (s.hours || 0), 0);
  const days = [...new Set(sessions.map((s) => Number(s.date.slice(8, 10))))].sort((a, b) => a - b);
  const sameBlock = sessions.every((s) => s.block === sessions[0]?.block);
  const types = [...new Set(sessions.map((s) => s.type).filter(Boolean))];
  const students = [...new Set(sessions.map((s) => `${s.student.name}${s.student.code ? ` (${s.student.code})` : ''}`))];
  const instr = {};
  for (const s of sessions) {
    const k = `${s.instructor.name}${s.instructor.code ? ` (${s.instructor.code}` : ''}`;
    instr[k] = (instr[k] || 0) + 1;
  }
  const parts = [];
  if (n) {
    const dayList = days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days.at(-1)}` : `${days[0]}`;
    parts.push(
      `${n} session${n === 1 ? '' : 's'}${sameBlock && sessions[0]?.block ? ` x ${sessions[0].block} hr` : ''} = ${hoursToHm(total)} hr flown on ${simId} this month (${dayList} ${monthName}).`,
    );
    if (types.length) parts.push(`${types.join(' / ')}${students.length ? ` for ${students.join(', ')}` : ''}.`);
    const il = Object.entries(instr).map(([k, c]) => `${k}${k.includes('(') ? ', ' : ' ('}${c} session${c === 1 ? '' : 's'})`);
    if (il.length) parts.push(`Instructors: ${il.join(' and ')}.`);
  } else {
    parts.push(`No training sessions recorded on ${simId} this month.`);
  }
  const dd = defects.filter((d) => d.downtime_h > 0 || d.id);
  if (dd.length) parts.push(`Defects: ${dd.map((d) => `${d.id} (${d.status === 'C' ? 'closed' : 'open'}, downtime ${hoursToHm(d.downtime_h || 0)} hr)`).join('; ')}.`);
  else parts.push('No defect, downtime or session lost recorded.');
  if (qtg.length) parts.push(`QTG: ${qtg.map((q) => q.title).join('; ')}.`);
  if (reportName) parts.push(`Ref: Flight Logger Report ${reportName}.`);
  return parts.join(' ');
}
