// End-to-end run of the real core + UI in headless Chrome (dev server on :8765).
import { chromium } from '/home/claude/qrt/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const IN = '/tmp/frs_e2e/inbox';
const SHOT = '/tmp/frs_e2e/shots';
fs.mkdirSync(SHOT, { recursive: true });
const forms = '/home/claude/frs/ui/assets/forms';
for (const [n, f] of [['F01_week1.pdf', 'LLFA-SIM-F01'], ['F01_week2.pdf', 'LLFA-SIM-F01'], ['F02.pdf', 'LLFA-SIM-F02'], ['F03.pdf', 'LLFA-SIM-F03'], ['SUBJ.pdf', 'TRC-SUBJ'], ['F09_signed.pdf', 'LLFA-SIM-F09']]) fs.copyFileSync(`${forms}/${f}.pdf`, `${IN}/${n}`);
fs.copyFileSync('/mnt/user-data/uploads/LLFA works/TRC 5000-P2834-014/TRC 5000 Flight Logger Report/aircraft_report-2026_11.pdf', `${IN}/aircraft_report-2026_11.pdf`);
const run = `${IN}/TRC5000_2026-11-20_1221_Run`;
fs.mkdirSync(`${run}/QTG Plots`, { recursive: true });
for (const f of ['QRT_run_record.json', 'QRT_manifest.csv', 'craft.txt']) fs.copyFileSync(`/mnt/user-data/uploads/LLFA works/QTG Review Tool/TRC5000_2026-11-20_1221_Run/${f}`, `${run}/${f}`);
fs.writeFileSync(`${run}/QRT_F03A_draft_Q2.html`, '<html>F03A draft</html>');
fs.copyFileSync(`${forms}/LLFA-SIM-F05.pdf`, `${run}/QTG Plots/QTG_2.c.1 sample.pdf`);

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
let nextPrompt = [];
page.on('dialog', (d) => d.accept(nextPrompt.shift() ?? ''));
const shot = (n) => page.screenshot({ path: `${SHOT}/${n}.png`, fullPage: true });
const click = (sel) => page.locator(sel).first().click();
const wait = (ms = 300) => page.waitForTimeout(ms);
const toast = async () => (await page.locator('.toast').allInnerTexts()).join(' | ');

await page.goto('http://127.0.0.1:8765/');
await wait(500);
await shot('01_setup');
await page.locator('input.i').first().fill('/tmp/frs_e2e/records');
await page.locator('input[type=month]').fill('2026-11');
await click('text=Create records folder');
await wait(500);
const inputs = page.locator('.card input.i');
const vals = ['Mohamad Shakirin b Abdullah', 'Shakirin', 'IPH081', 'Simulator Manager', 'shakirin', 'Layang2026!', 'Layang2026!'];
for (let i = 0; i < vals.length; i++) await inputs.nth(i).fill(vals[i]);
await shot('02_admin');
await click('text=Create account and start');
await wait(1500);
await shot('03_dashboard');

// Monthly records - file a weekly check
await click('button.nav:has-text("Monthly records")');
await wait(600);
await page.locator('.stepper input[type=month]').fill('2026-11');
await wait(600);
await shot('04_month_empty');
await page.locator('tr:has-text("week of 02 Nov") button:has-text("File record")').click();
await wait(500);
await page.locator('.modal input[type=date]').fill('2026-11-02');
await wait(400);
nextPrompt.push(`${IN}/F01_week1.pdf`);
await click('.modal button:has-text("Choose files")');
await wait(300);
await shot('05_file_modal');
await click('.modal button:has-text("File record")');
await wait(800);
console.log('file weekly:', await toast());
// Monthly + 3/6 month on 30/11
await page.locator('tr:has-text("Monthly (50 Hours) Check") button:has-text("File record")').click();
await wait(400);
await page.locator('.modal input[type=date]').fill('2026-11-30');
await wait(400);
nextPrompt.push(`${IN}/F02.pdf`);
await click('.modal button:has-text("Choose files")');
await click('.modal button:has-text("File record")');
await wait(800);
await page.locator('tr:has-text("3 Month Check") button:has-text("File record")').click();
await wait(400);
await page.locator('.modal input[type=date]').fill('2026-11-30');
await wait(500);
const sixMonth = page.locator('.modal label:has-text("6 Month Check") input');
if (await sixMonth.count()) await sixMonth.check();
nextPrompt.push(`${IN}/F03.pdf`);
await click('.modal button:has-text("Choose files")');
await click('.modal button:has-text("File record")');
await wait(800);
console.log('3/6 month:', await toast());

// AIRAC
await page.locator('tr:has-text("AIRAC") button:has-text("Record update")').click();
await wait(500);
await page.locator('.modal input[type=date]').fill('2026-11-26');
await click('.modal button:has-text("Record update")');
await wait(800);
console.log('airac:', await toast());
await shot('06_month_progress');

// Reliability with the real FlightLogger report
await click('button.nav:has-text("Reliability")');
await wait(600);
await page.locator('.stepper input[type=month]').fill('2026-11');
await wait(600);
nextPrompt.push(`${IN}/aircraft_report-2026_11.pdf`);
await click('button:has-text("Read report PDF")');
await wait(2500);
await shot('07_flightlogger');
await click('button:has-text("File report and use these figures")');
await wait(1000);
await click('button:has-text("Save and generate F07")');
await wait(800);
await click('.modal button:has-text("Save draft")');
await wait(1500);
console.log('F07:', await toast());
await shot('08_reliability');

// Defect
await click('button.nav:has-text("Defects")');
await wait(500);
await click('button:has-text("Raise defect")');
await wait(400);
const dm = page.locator('.modal');
await dm.locator('input.i').nth(1).fill('Capt. Norzi Azman / CFI');
await dm.locator('textarea').fill('Left PFD went blank after engine start. Reset did not recover.');
await dm.locator('input.i').nth(2).fill('Avionics - PFD');
await click('.modal button:has-text("Raise defect")');
await wait(1000);
await shot('09_defect');
console.log('defect:', await toast());
await page.keyboard.press('Escape');
await wait(300);

// QTG
await click('button.nav:has-text("QTG")');
await wait(500);
nextPrompt.push(run);
await click('button:has-text("Choose run folder")');
await wait(800);
await page.locator('.sheet select').first().selectOption('Q2');
await page.locator('.sheet input[type=date]').fill('2026-11-19');
await wait(500);
await shot('10_qtg');
await click('button:has-text("File QTG run")');
await wait(1000);
console.log('qtg:', await toast());

// F09
await click('button.nav:has-text("Monthly records")');
await wait(500);
await page.locator('.stepper input[type=month]').fill('2026-11');
await wait(700);
await click('button:has-text("Generate F09")');
await wait(800);
await shot('11_f09_modal');
await click('.modal button:has-text("Sign electronically and save")');
await wait(400);
await page.locator('.modal input[type=password]').fill('Layang2026!');
await click('.modal button:has-text("Sign as")');
await wait(2000);
console.log('F09:', await toast());
await shot('12_month_done');
// attach signed copy
nextPrompt.push(`${IN}/F09_signed.pdf`);
const att = page.locator('tr:has-text("Monthly Log Summary") button:has-text("Attach signed copy")');
if (await att.count()) { await att.first().click(); await wait(1200); console.log('attach:', await toast()); }

// Audit
await click('button.nav:has-text("Audit")');
await wait(500);
await click('button:has-text("Run integrity check")');
await wait(1500);
await click('button:has-text("Create audit pack")');
await wait(3000);
await shot('13_audit');
console.log('pack:', await toast());
for (const n of ['Dashboard', 'Document library', 'Records explorer', 'Settings', 'AIRAC', 'Backup', 'How to use FRS']) {
  await click(`button.nav:has-text("${n}")`);
  await wait(800);
  await shot(`20_${n.replace(/\W+/g, '_')}`);
}
console.log('page errors:', errors);
await browser.close();
