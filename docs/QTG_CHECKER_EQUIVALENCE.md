# FRS QTG checker – equivalence with QRT

FRS 2.0 checks QTG runs itself. The checking logic is QRT 0.3.2 (LLFA-SIM-TN-02), moved into
`ui/src/qtg/engine.js`; the tolerance engine `ui/src/qtg/p2engine.js` is the QRT file unchanged
(SHA-256 506acf050dac301a427cfa2bc822f7b2d9b77ed92d328148290bca2a8ab0e9aa).
The LLFA QTG configuration `ui/src/qtg/llfa_qtg_profile.json` is the QRT LLFA profile export
(SHA-256 68495a2634741fcb8049f3ad3d723b899aae3dcd3e37a00a89b7e68b63070d77).

## Test (2 Dec 2026)

`node ui/tests/qtg-equivalence.test.mjs <run> <MQTG> <profile> TRC5000 Q2`

* Run: TRC5000-P2834-014, NyaPlane run of 20 Nov 2026 (QRT archive `TRC5000_2026-11-20_1221_Run`,
  QRT_run_record.json by LLFA QRT v0.2).
* MQTG: Official MQTG Data (Version.1) June 2026.

| No. | Ref | QRT status / result | FRS status / result | Tolerance checks (label, MQTG, QTG, deviation, pass) |
|---|---|---|---|---|
| 1 | 2c(5a) | OK / PASS | OK / PASS | 4 of 4 identical |
| 2 | 2c(5a) | OK / PASS | OK / PASS | 4 of 4 identical |
| 3 | 2c(6) | OK / PASS | OK / PASS | 1 of 1 identical |
| 4 | 2c(6) | OK / PASS | OK / PASS | 1 of 1 identical |
| 5 | 2c(6) | OK / PASS | OK / PASS | 1 of 1 identical |
| 6 | 2c(6) | OK / PASS | OK / PASS | 1 of 1 identical |
| 7 | 2c(7) | OK / PASS | OK / PASS | 1 of 1 identical |
| 8 | 2c(8b1) | OK / PASS | OK / PASS | 8 of 8 identical |
| 9 | 2c(8b2) | OK / PASS | OK / PASS | 8 of 8 identical |
| 10 | 2c(8b3) | OK / PASS | OK / PASS | 8 of 8 identical |

Result: 10 of 10 tests identical (record-check status, CS-FSTD result and every tolerance value).

Record the
validation of the FRS checker in a technical note before its reports are used as credited records,
and enter that reference in Settings → Organisation & dossier → "QTG checker validated under".

## FRS 2.1 changes and real-run tests (3 Dec 2026)

Changes to the checker (engine `FRS QTG checker 2.1`, `p2engine.js` SHA-256
f724181d9f58723edc2d8f975b50a2e7d1e826ef4bcf30655859a83f65cdb8fa):

1. **Phugoid input end (p2engine.js).** On TRC4000 the elevator keeps making small trim movements after
   the scripted input, so the QRT input-end rule (last time the elevator differs from its final value by
   more than 0.05°) landed at 106.8 s of a 120 s record and no oscillation was found (REVIEW).
   New `pulseEnd()`: the input ends when the elevator is back within 30% of its largest deviation from the
   pre-input value and stays there for 2 s. It is used **only when the QRT rule finds no oscillation**, so
   every result QRT could already produce is unchanged (the TRC5000 Q2 equivalence test still gives
   10 of 10 identical). TRC4000 phugoid period 28.1 s = NyaPlane Result Analysis 28.12 s.
2. **Report-only check (engine.js `reportEval`).** Quarter folders are kept as the NyaPlane report PDFs;
   the raw AQTG data on the simulator PC is overwritten by the next run. FRS 2.0 refused such a folder.
   FRS 2.1 checks it from the reports: result statement, S/N, report date (same session), flaps, mass and
   CG against the filed MQTG report, and the Result Analysis values against CS-FSTD(A) Issue 2 tolerances.
   A test can PASS this way only when the Result Analysis holds every toleranced parameter of the test
   (1f engine Ti/Tt, 2c(9) phugoid period, 2d(7) Dutch roll period and damping); a Result Analysis value
   outside tolerance gives FAIL; every other test is REVIEW and needs the reviewer's plot comparison and a
   recorded decision. The run is flagged CHECK ("Reports only") and the F03A and check record say so.
   Tolerances from CS-FSTD(A) Issue 2 table (b)(3): 1.f(1)/(2) ±10% Ti or ±0.25 s, ±10% Tt (no time
   alternative); 2.c(9) ±10% period; 2.d(7) ±0.5 s or ±10% period, ±10% T½ or ±0.02 damping ratio.
3. **Approved MQTG folder layouts.** An MQTG copy that holds `AQTG Results Ref` directly (no `QTG Data`
   level), as in "Official MQTG Data (Version.1) June 2026", can be filed (FRS 2.0.2).

Real runs checked (`node ui/tests/qtg-realrun.mjs <folder> <MQTG> <device> Q1,Q2,Q3,Q4`):

| Simulator | Run / folder | Basis | Q1 | Q2 | Q3 | Q4 |
|---|---|---|---|---|---|---|
| TRC4000 | NyaPlane VS23 copy, 20 Nov 2026 (24 data files, 33 reports) | data | 9/9 PASS | 8/8 PASS | 10/10 PASS | 6/6 PASS |
| TRC4000 | TRC4000 QTG Q1 (5 Aug 2026) | reports only | 2 PASS, 7 REVIEW | – | – | – |
| TRC4000 | TRC4000 QTG Q2 (12 Nov 2026) | reports only | – | 8 REVIEW | – | – |
| TRC5000 | QRT archive data + VS23 reports, 20 Nov 2026 | data | 9 PASS, 1 FAIL¹, 1 N/A² | 10/10 PASS | 11/11 PASS | 8/8 PASS |
| TRC5000 | TRC5000 QTG Q1 (4 Aug 2026) | reports only | 1 PASS, 1 FAIL¹, 8 REVIEW, 1 N/A² | – | – | – |
| TRC5000 | TRC5000 QTG Q2 (19 Nov 2026) | reports only | – | 10 REVIEW | – | – |

¹ 1f(1) engine acceleration Tt 0.48 s vs MQTG 0.72 s (−33%, tolerance ±10% Tt). NyaPlane reports the test
successful. Same result as QRT v0.2 (24 Nov 2026 acceptance run) and the hand-made Q1 F03A.
² 1b(4) has no NyaPlane automatic test and is not part of the TRC5000 quarterly plan (removed in FRS 2.3).

TRC4000 data mode uses the same column map as TRC5000 (columns 0–80 identical in meaning; TRC4000 has the
engine-2 columns at zero and one extra column 81). Checked against the NyaPlane Result Analysis values of
the 20 Nov run: climb ROC, Ti/Tt, stall warning IAS/pitch/AoA/bank, phugoid and Dutch roll periods agree.
The column map stays provisional until NyaPlane/TRC confirm the column definitions.
