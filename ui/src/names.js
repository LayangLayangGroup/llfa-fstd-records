// Turns file and folder names into proper document titles and group names:
// "Regulatory_Library" -> "Regulatory Library", "BOP_FORMS" -> "BOP Forms",
// "11.-Civil-Aviation-Fees-and-Charges-Regulations-2016-1" -> "Civil Aviation (Fees and Charges) Regulations 2016".

const ACRONYMS = new Set(['AIRAC', 'BOP', 'CAAM', 'CAAR', 'CAD', 'FSTD', 'FNPT', 'FFS', 'QTG', 'MQTG', 'AQTG', 'TPM', 'TRC', 'SOP', 'PM', 'COQ', 'UAC', 'ICAO', 'EASA', 'LLFA', 'SEP', 'MEP', 'IOS', 'CCS', 'ATO', 'FTO', 'AMC', 'GM', 'CS', 'TN', 'GGM', 'CFI', 'HOT', 'QM', 'IT', 'PC', 'UPS', 'AIP', 'POH', 'CRM', 'MCC', 'IFR', 'VFR', 'ISS', 'REV', 'PDF', 'USB', 'R44', 'C172', 'PA34', 'DA42', 'CLS2', 'II', 'III', 'IV', 'ISO', 'QA', 'QMS', 'SMS', 'ERP', 'KPI', 'RF', 'ARST']);
const SPECIAL = { COQ: 'CoQ', HOT: 'HoT' };
const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with', 'per', 'vs']);

function caseWord(w, i) {
  const bare = w.replace(/[^A-Za-z0-9]/g, '');
  const up = bare.toUpperCase();
  if (SPECIAL[up]) return w.replace(bare, SPECIAL[up]);
  if (ACRONYMS.has(up) || /\d/.test(bare)) return w.replace(bare, up);
  if (i > 0 && SMALL.has(bare.toLowerCase())) return w.toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

/** Title case for names written all in capitals or all in small letters; mixed case is left as written. */
function tidyCase(s) {
  // Mixed case is how the author wrote it (keeps "IATAC", "CoQ"); only all-capitals or all-small names are recased
  if (s !== s.toUpperCase() && s !== s.toLowerCase()) return s.charAt(0).toUpperCase() + s.slice(1);
  return s.split(' ').map((w, i) => (w === w.toUpperCase() || w === w.toLowerCase() ? caseWord(w, i) : w)).join(' ');
}

/** "Regulatory_Library" -> "Regulatory Library"; "01_BOP_FORMS" -> "BOP Forms". */
export function prettyGroup(g) {
  if (!g) return g;
  let s = String(g).replace(/[_]+/g, ' ').replace(/^\s*\d{1,3}\s*[.\-)]?\s+/, '').replace(/\s+/g, ' ').trim();
  return tidyCase(s);
}

/** Issue / revision written in a file name: "ISS01REV02", "Issue 2", "Rev 3", "4TH (2015)". */
export function issueFromName(name) {
  const t = String(name || '');
  let m = /ISS(?:UE)?[\s._-]*0?(\d+)[\s._-]*REV(?:ISION)?[\s._-]*0?(\d+)/i.exec(t);
  if (m) return { issue: String(+m[1]), revision: String(+m[2]) };
  m = /\bIssue[\s._-]*(\d+)/i.exec(t);
  const r = /\bRev(?:ision)?[\s._-]*(\d+)/i.exec(t);
  if (m || r) return { issue: m ? m[1] : '', revision: r ? r[1] : '' };
  m = /\b(\d)(?:ST|ND|RD|TH)\b(?:\s*(?:ED(?:ITION)?|ED\.))?/i.exec(t);
  if (m) return { issue: m[1], revision: '' };
  return { issue: '', revision: '' };
}

// Documents the department works to, named the way their publishers name them.
const KNOWN = [
  { re: /CAD[\s_-]*1003/i, doc_no: 'CAD 1003', title: 'CAD 1003 - Flight Simulation Training Device (FSTD)' },
  { re: /CAD[\s_-]*1011/i, doc_no: 'CAD 1011', title: 'CAD 1011 - Authorised Training Organisation (ATO)' },
  { re: /CS[\s_-]*FSTD[\s_-]*\(?A\)?|Easy[\s_-]*Access[\s_-]*Rules.*Simulation/i, doc_no: 'CS-FSTD(A)', title: 'Easy Access Rules for Aeroplane Flight Simulation Training Devices (CS-FSTD(A))' },
  { re: /(ICAO[\s_-]*)?DOC[\s_-]*9625/i, doc_no: 'ICAO Doc 9625', title: 'ICAO Doc 9625 - Manual of Criteria for the Qualification of Flight Simulation Training Devices' },
  { re: /Fees[\s_-]*(and|&)[\s_-]*Charges/i, doc_no: 'CAAR 2016 (Fees and Charges)', title: 'Civil Aviation (Fees and Charges) Regulations 2016' },
  { re: /^(?!.*Fees).*Civil[\s_-]*Aviation[\s_-]*Regulations[\s_-]*2016/i, doc_no: 'CAAR 2016', title: 'Civil Aviation Regulations 2016' },
];

/** A proper title (and document number / issue / revision if they can be read) from a file name. */
export function tidyTitle(name) {
  let s = String(name || '').replace(/\.[a-z0-9]{2,4}$/i, '');
  const known = KNOWN.find((k) => k.re.test(s));
  const ir = issueFromName(s);
  if (known) return { title: known.title, doc_no: known.doc_no, ...ir };
  s = s
    .replace(/[_]+/g, ' ')
    .replace(/^\s*\d{1,3}\s*[.)]\s*-?\s*/, '') // "11.-" list numbers
    .replace(/\s*(?:-\s*Copy|\(\d\)|-\d)\s*$/i, '') // "-1", "(2)", "- Copy"
    .replace(/\bISS(?:UE)?\s*0?\d+\s*REV(?:ISION)?\s*0?\d+\b/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!/\s/.test(s) && /-/.test(s)) s = s.replace(/-/g, ' '); // "Civil-Aviation-Regulations"
  return { title: tidyCase(s), doc_no: '', ...ir };
}

/** The changes "Tidy up names" proposes for one library document (only fields that would change). */
export function proposeTidy(d) {
  const t = tidyTitle(d.title);
  const out = {};
  if (t.title && t.title !== d.title) out.title = t.title;
  if (d.grp && prettyGroup(d.grp) !== d.grp) out.grp = prettyGroup(d.grp);
  if (t.doc_no && !d.doc_no) out.doc_no = t.doc_no;
  if (t.issue && !d.issue) out.issue = t.issue;
  if (t.revision && !d.revision) out.revision = t.revision;
  return out;
}
