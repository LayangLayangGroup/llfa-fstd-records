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

Not yet covered: TRC4000 (82-column data) and blocks with FAIL / REVIEW results. Record the
validation of the FRS checker in a technical note before its reports are used as credited records,
and enter that reference in Settings → Organisation & dossier → "QTG checker validated under".
