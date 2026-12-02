// Builds the FRS window into dist/ (loaded by the desktop shell).
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
const dist = 'dist';
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(`${dist}/fonts`, { recursive: true });
await esbuild.build({
  entryPoints: ['src/main.jsx'], bundle: true, minify: true, sourcemap: false, format: 'iife', target: ['chrome110'],
  outfile: `${dist}/app.js`, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.woff2': 'file' }, external: ['fonts/*'],
  define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning',
});
const cp = (a, b) => fs.copyFileSync(a, b);
const fp = 'node_modules/@fontsource';
cp(`${fp}/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2`, `${dist}/fonts/plex-400.woff2`);
cp(`${fp}/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2`, `${dist}/fonts/plex-500.woff2`);
cp(`${fp}/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2`, `${dist}/fonts/plex-600.woff2`);
cp(`${fp}/ibm-plex-sans/files/ibm-plex-sans-latin-700-normal.woff2`, `${dist}/fonts/plex-700.woff2`);
cp(`${fp}/ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-500-normal.woff2`, `${dist}/fonts/plexc-500.woff2`);
cp(`${fp}/ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-600-normal.woff2`, `${dist}/fonts/plexc-600.woff2`);
cp('node_modules/pdfjs-dist/build/pdf.worker.min.js', `${dist}/pdf.worker.min.js`);
fs.cpSync('assets/forms', `${dist}/forms`, { recursive: true });
fs.cpSync('assets/img', `${dist}/img`, { recursive: true });
// QRT, unchanged, built from its own repository (see ../scripts/fetch_qrt).
const qrt = process.env.QRT_HTML || '../vendor/qrt/QRT.html';
fs.mkdirSync(`${dist}/qrt`, { recursive: true });
if (fs.existsSync(qrt)) cp(qrt, `${dist}/qrt/QRT.html`);
const qprof = path.join(path.dirname(qrt), 'LLFA_profile.json');
if (fs.existsSync(qprof)) cp(qprof, `${dist}/qrt/LLFA_profile.json`);
else fs.writeFileSync(`${dist}/qrt/QRT.html`, '<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:40px">QRT is not bundled in this build. Use the QRT desktop app, then file the archived run folder in FRS.</body>');
fs.writeFileSync(`${dist}/index.html`, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>LLFA FSTD Records System</title><link rel="icon" href="img/llfa_logo.png"><link rel="stylesheet" href="app.css"></head>
<body><div id="app"></div><script src="app.js"></script></body></html>`);
const size = (f) => fs.statSync(path.join(dist, f)).size;
console.log(`dist/app.js ${size('app.js')} bytes, app.css ${size('app.css')} bytes, QRT ${fs.existsSync(qrt) ? 'bundled' : 'not bundled'}`);
