# LLFA FSTD Records System (FRS)

Desktop records system for the Simulator Department of Layang Layang Flying Academy
(TRC5000-P2834-014 MEP and TRC4000-C172G-31 SEP, FNPT II). Exclusively for LLFA.

## What's new in 1.1
- One workspace per simulator, with a tab per form and a year view (green done, amber open, red overdue).
- Hand-filled forms (F01-F04, F06, subjective test) are ticked done; the scan can be uploaded now or later.
- "No sim sessions this month" closes Flight Logger, F04 and F06 as N/A and records a zero-hour F07.
- F07, F08, F08A and F09 are issued on the approved signed form masters (replaceable in Settings -> Forms & signatures).
- QTG laid out by quarter with the test plan from the QRT profile and each test's result.
- Annual FSTD report and CAAM recurrent evaluation dossier, filed in 09_Reports_and_Dossiers.
- Real LLFA logo and Corsiva wordmark.

## What it does
- Creates one records folder with a sub-folder per simulator (certificates, monthly records,
  defects, QTG, configuration control, AIRAC, manuals, dossier) and a department library.
- Monthly checklist built from the maintenance programme (weekly, monthly, 3/6-month,
  subjective test, quarterly QTG, AIRAC, Flight Logger, F04, F06, F07, F08A, F09), with
  overdue / due reminders and a Windows notification at start-up.
- Files the hand-completed forms (F01-F06, TRC subjective test) as sealed records.
- Generates F07 (from the FlightLogger aircraft report), F08, F08A and F09 on LLFA's own
  Issue 3 Rev 0 master forms; electronic sign-off for routing, then the wet-signed scan is
  attached as the official record.
- Files QRT run folders (QTG Review Tool v0.3.2, bundled unchanged) against the quarter.
- Document library with issue / revision / review dates (CAD 1003, CS-FSTD(A), FSTD Manual, TPM...).
- Integrity check, audit packs (index, SHA256SUMS, audit trail, integrity report) and backups.

## How records are protected
Files are copied in, verified against the source, fingerprinted (SHA-256) and set read-only.
Nothing is deleted or overwritten: records are voided with a reason or superseded.
Every action goes to an append-only, hash-chained audit trail; database triggers refuse
deletes and edits of sealed values, and the integrity check recomputes every fingerprint and
the whole chain. Users sign in (Argon2 passwords, lock-out, idle lock); staff cannot change
settings, the programme or users.

## Layout
```
core/        records core (Rust): database, vault, audit trail, checklist, operations, tests
ui/          the window (Preact): pages, form generators (pdf-lib), FlightLogger parser
src-tauri/   Windows desktop shell (Tauri 2, WebView2)
vendor/qrt/  QRT page built from qtg-review-tool/qrt (unchanged, see SOURCE.txt)
```

## Build
GitHub Actions -> **Build Windows** produces the MSI, setup EXE, portable EXE and SHA256SUMS.txt.
Locally: `cargo test --manifest-path core/Cargo.toml`, `cd ui && npm ci && node build.mjs`,
`npm ci && npx tauri build`.

## Status
v1.1.0. Validate against the department's procedure (technical note, e.g. LLFA-SIM-TN-06)
and add FRS to the FSTD Manual / Quality Manual before relying on it for credited records.
The wet-signed scans remain the official copies.
