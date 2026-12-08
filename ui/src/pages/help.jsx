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
        <li>Open the simulator → <b>Weekly check</b> → <b>Tick done</b>. Upload the signed scan now or later with <b>Upload scan</b> (you can choose several files; they are joined into one PDF). The month turns green when every week is done.</li>
        <li>Easier: scan the whole month's F01 sheets into <b>one PDF</b>, then <b>Upload the month's scans (one PDF)…</b>. FRS shows every page, shares them out across the weeks, and files them all at once.</li>
        <li>Ticked by mistake? Press <b>Undo</b> on that item. It goes back to open and its F09 line is removed; the audit trail keeps both steps.</li>
        <li>Any fault: <b>Defects F08 / F08A</b> → <b>Raise defect</b> straight away.</li>
      </ol>

      <h2>At month end</h2>
      <ol>
        <li>Tick the Monthly check, and in quarter months the 3/6 month check and the subjective test.</li>
        <li><b>Flight Logger & F07</b>: read the FlightLogger aircraft report PDF, check the sessions, <b>Save and generate F07</b> → <b>Issue on signed form</b>.</li>
        <li>No simulator sessions that month? Press <b>Mark "no sim sessions this month"</b>. Flight Logger, F04 and F06 close as N/A and the F07 shows zero hours.</li>
        <li><b>Monthly log summary F09</b> → <b>Generate F09</b> and issue it on the signed form. The <b>Master Defect Register (F08A)</b> is not monthly: there is one per simulator per qualification year (1 June to 31 May), and FRS updates it each time a defect is raised, changed or closed.</li>
        <li>F04 and F06: scan all the month's sheets into one PDF (or choose several files at once) and <b>Upload scan</b>. Safety reports go in <b>Safety briefing</b> → <b>Upload safety report…</b>.</li>
        <li>AIRAC: <b>AIRAC</b> → <b>Record update</b> for each cycle loaded. Some months have two cycles (Oct 2026, Sep 2027, Aug 2028): record both; the F09 prints them as "2610 / 2611".</li>
        <li>Back up to the USB drive.</li>
      </ol>

      <h2>Each quarter</h2>
      <p>The <b>QTG</b> tab lists the tests planned for Q1–Q4 of the qualification year (Q1 Jun–Aug, Q2 Sep–Nov, Q3 Dec–Feb, Q4 Mar–May).</p>
      <ol>
        <li><b>Once:</b> QTG → <b>Approved MQTG</b> → <b>File the approved MQTG…</b> and choose the qualified MQTG folder (reference data and MQTG plots). FRS only accepts it if every reference file matches the approved fingerprints.</li>
        <li>Run the quarter's tests in NyaPlane. Straight after the run, copy the NyaPlane aircraft folder (QTG Data and QTG Plots) from the simulator PC to the laptop: the next run overwrites the raw data. With the raw data FRS recomputes every tolerance itself.</li>
        <li>If you only have the quarter's QTG report PDFs (for example an older quarter), FRS can still check them: it reads each report (result, S/N, date, flaps, mass, CG, Result Analysis values). Tests without a full Result Analysis show REVIEW: compare the QTG plot with the MQTG plot and record your decision.</li>
        <li>QTG → <b>Check & file Qn…</b> (or <b>Check a QTG run…</b>) → choose that folder → choose the quarter → <b>Check</b>.</li>
        <li>Each test shows PASS / FAIL / REVIEW / INVALID. Give a decision and reason for any REVIEW; re-run any INVALID test; raise an F08 for any FAIL.</li>
        <li><b>Preview report</b>, then <b>Generate report and file</b>. FRS files the LLFA-SIM-F03A results summary and check record (PDF), the results, and the data and NyaPlane report of each test, and ticks the quarter's checklist item. Print the PDF for signature and file the signed scan on the item.</li>
      </ol>

      <h2>Once a year</h2>
      <p><b>Annual report & dossier</b> builds the year's FSTD report and the CAAM evaluation dossier from the records.</p>

      <h2>Where the records are kept</h2>
      <p>TRC5000 records are in a folder in the TRC5000 Gmail's Google Drive, TRC4000 records in the TRC4000 Gmail's Google Drive. The document library, reports and a copy of the database are in the <b>Department</b> folder of both. The live database stays on this computer; FRS writes its copy to both Drives after every change and when it closes. Keep Google Drive for desktop running and signed in to both accounts. Settings → <b>Records folders & system</b> shows the folders.</p>

      <h2>Handing over to a new person</h2>
      <ol>
        <li>Outgoing person: Settings → <b>Person & handover</b> → enter the new person → <b>Hand over</b>. Everything done before keeps the outgoing person's name.</li>
        <li>New person on another computer: install Google Drive for desktop and sign in to both simulator Gmail accounts, install FRS, choose <b>Connect existing records</b> and pick the two folders. Everything is there; carry on.</li>
        <li>Do not run FRS on two computers at the same time: the newer database copy wins when connecting.</li>
      </ol>

      <h2>When a signatory or form changes</h2>
      <p>Settings → <b>Forms & signatures</b> → <b>Replace…</b>. The old signed form stays on file as superseded; forms issued before keep their original signatures. To load the whole form set at once, put the PDFs in one folder (names like <i>LLFA-SIM-F01 (Daily_Weekly).pdf</i>; "Signed" in the file or folder name marks the signed copy) and use <b>Load forms from a folder…</b>.</p>
      <h2>Scanning, dates and folders</h2>
      <p>Every checklist item has <b>Scan…</b> next to <b>Upload scan</b>: put the sheet on the scanner, press <b>Scan page</b> (your scanner's own window opens), scan the next page if there is one, then <b>Use the pages</b>. The month's page has <b>Upload the month's scans (one PDF)</b> with <b>Scan from scanner…</b> too.</p>
      <p>Dates can be chosen up to the end of the current month. The audit trail keeps the day and time you actually entered it.</p>
      <p>In each simulator's records folder, every month has two folders: <i>Hand_Filled_Forms</i> (the scans) and <i>Monthly_Reports</i> (F07, F09, FlightLogger). Defects are under <i>03_Defects</i>: one folder per F08, and <i>Master_Defect_Register</i> with one folder per qualification year (e.g. 2026-27). FRS also keeps its own folder on this computer: Documents › LLFA FSTD Records System (scans, imports, exports, backups). Settings › Records folders & system shows where everything is and how much space the records use.</p>
      <h2>Document library and hours</h2>
      <p>Put the documents in one folder with a sub-folder for each group (Regulations, FSTD Manual, Certificates, TRC5000 TPM…), then Library → <b>Import a folder…</b>. Each sub-folder becomes a group; files already in the library are skipped, so import again after adding files. <b>Tidy up names…</b> turns file names into proper titles (no underscores, standard document numbers, issue and revision from the name); <b>Rename group</b> changes a group's name.</p>
      <p><b>Simulator hours</b> (left menu) shows each year month by month: hours, sessions and technical availability for each simulator, a chart, and every year since first use. Click a month to see its sessions. <b>Print / save as PDF</b> gives a page for the GGM, Head of Training or an audit.</p>
      <p>Simulator hours on the home page come from the monthly F07. For months before FRS, use <b>Add FlightLogger hours…</b> and choose the FlightLogger aircraft reports: a report from first use until now is split by month.</p>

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
      <p>Validate FRS (including the QTG checker) against the department's own procedure and record it in a technical note (for example LLFA-SIM-TN-06), add FRS to the FSTD Manual / Quality Manual as the records system, and keep the wet-signed forms as the official copies until CAAM has accepted it.</p>

      <h2>Regulatory basis</h2>
      <p class="small">CAD 1003 ISS01/REV02 (FSTD) - 2.2 configuration control, 2.3 defects and changes, 2.8 records · CAD 1011 · CAAR 2016 (5-year retention) · CS-FSTD(A) Issue 2 · ICAO Doc 9625.</p>
      <p class="small faint">LLFA FSTD Records System v{version} · makes no network connections itself; Google Drive for desktop uploads the folders.</p>
    </div>
  );
}
