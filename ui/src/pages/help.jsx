import { h } from 'preact';
import { useApp } from '../ui.jsx';

export default function Help() {
  const { version, nav } = useApp();
  return (
    <div class="page" style={{ maxWidth: 860 }}>
      <div class="head"><div><h1>How to use FRS</h1><p>The monthly routine for the Simulator Department, and what makes the records hold up at audit.</p></div></div>

      <h2>Where things are</h2>
      <p>Each simulator has its own workspace (left menu: TRC5000 MEP, TRC4000 SEP). Inside, every form has its own tab with a dot: green complete, amber open, red overdue. The Overview tab shows every form for every month of the year in one grid.</p>

      <h2>Every week</h2>
      <ol>
        <li>Do the weekly check and fill in the paper F01 as usual.</li>
        <li>Open the simulator → <b>Weekly check</b> → <b>Tick done</b>. Upload the signed scan now or later with <b>Upload scan</b>. The month turns green when every week is done.</li>
        <li>Any fault: <b>Defects F08 / F08A</b> → <b>Raise defect</b> straight away.</li>
      </ol>

      <h2>At month end</h2>
      <ol>
        <li>Tick the Monthly check, and in quarter months the 3/6 month check and the subjective test.</li>
        <li><b>Flight Logger & F07</b>: read the FlightLogger aircraft report PDF, check the sessions, <b>Save and generate F07</b> → <b>Issue on signed form</b>.</li>
        <li>No simulator sessions that month? Press <b>Mark "no sim sessions this month"</b>. Flight Logger, F04 and F06 close as N/A and the F07 shows zero hours.</li>
        <li><b>Defects</b> → <b>Generate F08A</b>, and <b>Monthly log summary F09</b> → <b>Generate F09</b>. Issue both on the signed form.</li>
        <li>Back up to the USB drive.</li>
      </ol>

      <h2>Each quarter</h2>
      <p>The <b>QTG</b> tab lists the tests planned for Q1–Q4 of the qualification year (Q1 Jun–Aug, Q2 Sep–Nov, Q3 Dec–Feb, Q4 Mar–May). Run the quarter's tests in QRT, archive the run, then press <b>File Qn run</b>. Each test shows its result.</p>

      <h2>Once a year</h2>
      <p><b>Annual report & dossier</b> builds the year's FSTD report and the CAAM evaluation dossier from the records.</p>

      <h2>When a signatory or form changes</h2>
      <p>Settings → <b>Forms & signatures</b> → <b>Replace…</b>. The old signed form stays on file as superseded; forms issued before keep their original signatures.</p>

      <h2>What an auditor can rely on</h2>
      <ul>
        <li><b>Nothing is deleted or overwritten.</b> A wrong record is voided with a reason; a new version supersedes the old one. Both stay on file.</li>
        <li><b>Filed the wrong file?</b> Documents: <i>Correct / remove</i> next to the document (fix the details, replace the file, or remove a duplicate). Checklist scans: <i>Replace scan</i> on the ticked item. Other records: void them in the Records explorer. The wrong file stays on file, marked void, with your reason.</li>
        <li><b>Every file is sealed.</b> Its SHA-256 fingerprint, who filed it and when are recorded the moment it is filed, and the file is set read-only.</li>
        <li><b>Every action is in the audit trail</b>, and each entry is chained to the one before. Editing or removing any entry breaks the chain, and the integrity check reports it.</li>
        <li><b>The wet-signed scan is the official record.</b> Electronic signatures are for internal routing. Generated forms carry the audit-trail seal in the footer, so the signed paper fixes the state of the records on that day.</li>
        <li><b>Audit packs</b> contain an index, SHA256SUMS.txt, the audit trail and an integrity report. Any file can be checked on any Windows PC with <span class="mono">certutil -hashfile "file" SHA256</span>.</li>
      </ul>

      <h2>Before using FRS for credited records</h2>
      <p>Treat this like QRT: validate FRS against the department's own procedure and record it in a technical note (for example LLFA-SIM-TN-06), add FRS to the FSTD Manual / Quality Manual as the records system, and keep the wet-signed forms as the official copies until CAAM has accepted it.</p>

      <h2>Regulatory basis</h2>
      <p class="small">CAD 1003 ISS01/REV02 (FSTD) - 2.2 configuration control, 2.3 defects and changes, 2.8 records · CAD 1011 · CAAR 2016 (5-year retention) · CS-FSTD(A) Issue 2 · ICAO Doc 9625.</p>
      <p class="small faint">LLFA FSTD Records System v{version} · runs only on this PC; makes no network connections.</p>
    </div>
  );
}
