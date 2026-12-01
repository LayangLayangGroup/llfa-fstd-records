import { h } from 'preact';
import { useApp } from '../ui.jsx';

export default function Help() {
  const { version, nav } = useApp();
  return (
    <div class="page" style={{ maxWidth: 860 }}>
      <div class="head"><div><h1>How to use FRS</h1><p>The monthly routine for the Simulator Department, and what makes the records hold up at audit.</p></div></div>

      <h2>Every week</h2>
      <ol>
        <li>Do the weekly check on each simulator and complete the paper F01.</li>
        <li>Scan the signed F01 and open <a href="#" onClick={(e) => { e.preventDefault(); nav('month'); }}>Monthly records</a>. Press <b>File record</b> on that week's item. FRS closes the item and writes the F09 line.</li>
        <li>Any fault, however small: <b>Defects → Raise defect</b> straight away. The instructor completes Section 1.</li>
      </ol>

      <h2>When an AIRAC cycle comes in</h2>
      <p>Load the Navigraph data on each simulator, then <b>AIRAC → Record update</b> (a screenshot of the cycle page is good evidence). The checklist opens 7 days before the effective date.</p>

      <h2>At month end</h2>
      <ol>
        <li>File the F02 monthly check, and the F03 / subjective test / QTG in quarter months.</li>
        <li>Export the FlightLogger aircraft report for each simulator. In <b>Reliability (F07)</b> press <b>Read report PDF</b>, check the sessions, then <b>Save and generate F07</b>.</li>
        <li>In <b>Monthly records</b> generate the <b>F08A</b> register and the <b>F09</b>. Sign electronically, print, and take them to the CFI.</li>
        <li>Scan the wet-signed F07, F08A and F09 and press <b>Attach signed copy</b> on each. The month is complete when every checklist item shows Done.</li>
        <li>Back up to the USB drive.</li>
      </ol>

      <h2>Each quarter</h2>
      <p>Run the QTG in QRT (QTG tab), archive the run, then <b>File runs → Choose run folder</b>. Credited runs use TRC's original models and profiles only. Run the <b>Integrity check</b> at least monthly.</p>

      <h2>What an auditor can rely on</h2>
      <ul>
        <li><b>Nothing is deleted or overwritten.</b> A wrong record is voided with a reason; a new version supersedes the old one. Both stay on file.</li>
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
