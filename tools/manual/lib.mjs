// Shared helpers for the user manual (tools/manual/build.mjs and tools/manual/content/*.mjs).
// Layout and rules follow the other customer documents: A4, dark cover, white body pages, Barlow only, one orange
// accent used for rules and the wordmark, no coloured text on light pages, numbered sections.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../..');
export const outDir = path.join(root, 'docs', 'manual');
export const imgDir = path.join(outDir, 'img');
export const meta = existsSync(path.join(imgDir, 'meta.json')) ? JSON.parse(readFileSync(path.join(imgDir, 'meta.json'), 'utf8')) : {};
const FONTDIR = 'C:/Users/user/Documents/other/assets/fonts';

export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ------------------------------------------------------------------ figures
let figN = 0;
export const resetFigures = () => { figN = 0; };
export const has = name => existsSync(path.join(imgDir, name + '.jpg'));
export const fig = (name, caption, cls = '') => {
  if (!has(name)) return `<div class="note"><b>Picture missing:</b> ${esc(name)}. Run tools/manual/capture.mjs.</div>`;
  figN++;
  return `<figure class="${cls}"><img src="img/${name}.jpg" alt=""><figcaption><span class="fn">Figure ${figN}</span>${caption}</figcaption></figure>`;
};
export const pair = (a, ca, b, cb) => `<div class="g2">${fig(a, ca, 'half')}${fig(b, cb, 'half')}</div>`;
export const callout = (img, marks, caption) => { figN++; return `<figure><div class="callout"><img src="img/${img}.jpg" alt="">${marks}</div><figcaption><span class="fn">Figure ${figN}</span>${caption}</figcaption></figure>`; };

// ------------------------------------------------------------------ text blocks
export const tbl = (head, rows, cls = '') => `<table class="${cls}"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c ?? ''}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
/** keys: "Ctrl+S" or "Ctrl+S / F2" (alternatives) */
export const k = s => String(s).split(' / ').map(x => `<span class="kbd">${esc(x)}</span>`).join(' or ');
export const note = (title, body) => `<div class="note"><b>${title}</b> ${body}</div>`;
export const steps = items => `<ol class="steps">${items.map(i => `<li>${i}</li>`).join('')}</ol>`;
export const bullets = items => `<ul class="bul">${items.map(i => `<li>${i}</li>`).join('')}</ul>`;
export const code = s => `<pre class="code">${esc(String(s).replace(/^\n+|\s+$/g, ''))}</pre>`;
/** A worked example: a title, the steps, and what you should see. */
export const example = (title, stepsList, result) => `<div class="ex"><div class="exhead">Example</div><div class="extitle">${title}</div>${steps(stepsList)}${result ? `<p class="exres"><b>What you see.</b> ${result}</p>` : ''}</div>`;
/** Parameter table: rows of [label, key, unit, default, range, source, meaning] (any may be empty). */
export const params = rows => tbl(['Parameter', 'Key', 'Unit', 'Default', 'Range', 'Value comes from', 'What it does'],
  rows.map(([l, key, u, d, r, src, m]) => [`<b>${l}</b>`, key ? `<code>${esc(key)}</code>` : '', u ?? '', d ?? '', r ?? '', src ?? '', m ?? '']), 'params');
/** Field table for a dialog: rows of [field, type or choices, default, what it does]. */
export const fields = rows => tbl(['Field', 'Values', 'Default', 'What it does'], rows.map(([f, v, d, m]) => [`<b>${f}</b>`, v ?? '', d ?? '', m ?? '']), 'fields');
/** A cross-reference to another chapter by its key: resolved to "section NN" with a link at build time. */
export const ref = (key, label) => `{{ref:${key}${label ? '|' + label : ''}}}`;
/** A term for the index: shows as plain text, listed in the index with a link here. */
export const term = (t, shown = t) => `{{term:${t}|${shown}}}`;

// ------------------------------------------------------------------ brand
const font = (w, n) => {
  const f = path.join(FONTDIR, `Barlow-${n}.woff2`);
  if (!existsSync(f)) return '';
  return `@font-face{font-family:Barlow;font-style:normal;font-weight:${w};src:url(data:font/woff2;base64,${readFileSync(f).toString('base64')}) format('woff2')}`;
};
export const FONTS = [[400, 'Regular'], [500, 'Medium'], [600, 'SemiBold'], [700, 'Bold'], [800, 'ExtraBold']].map(([w, n]) => font(w, n)).join('');
// the app's own mark (ui Menu bar): a pulse on one line, square caps, accent stroke
export const MARK = (px, stroke = '#FF6B00') => `<svg viewBox="0 0 26 26" width="${px}" height="${px}" fill="none" role="img" aria-label="BetterSPICE"><path d="M2 13 L7 13 L9 7 L13 19 L17 7 L19 13 L24 13" stroke="${stroke}" stroke-width="2.4" stroke-linecap="square"/></svg>`;

export const CSS = `
${FONTS}
@page { size: A4; margin: 24mm 16mm 18mm 16mm; }
* { box-sizing: border-box; }
html, body { margin:0; padding:0; }
body { font-family: Barlow, sans-serif; font-size: 9.6pt; line-height: 1.5; color:#141414; background:#FFFFFF; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
a { color: inherit; text-decoration: none; }
a.xref { font-weight: 600; border-bottom: .6pt solid #FF6B00; }
h1.part { font-size: 30pt; font-weight: 800; margin: 0; letter-spacing: -.01em; color:#0D0D0D; }
h2, h1.h2 { font-size: 15pt; font-weight: 800; margin:0; letter-spacing:-.01em; color:#0D0D0D; }
h3 { font-size: 10.4pt; font-weight: 700; margin: 17px 0 7px; color:#0D0D0D; page-break-after: avoid; }
h4 { font-size: 9.6pt; font-weight: 700; margin: 12px 0 5px; color:#0D0D0D; page-break-after: avoid; }
h3 .hn { font-size: 8pt; font-weight: 600; color:#5A5A5A; margin-right: 3px; letter-spacing: .06em; }
p { margin: 0 0 9px; max-width: 84ch; }
b, strong { font-weight: 700; color:#0D0D0D; }
code { font-weight: 600; font-size: .95em; }
pre.code { font-family: Consolas, 'Cascadia Mono', monospace; font-size: 7.9pt; line-height: 1.42; background:#F5F5F5; border-left: 2.5pt solid #0D0D0D; padding: 8px 11px; margin: 6px 0 11px; white-space: pre-wrap; word-break: break-word; page-break-inside: avoid; }
.dim { color:#5A5A5A; } .small { font-size: 8.4pt; }
.lead { font-size: 11.5pt; font-weight: 600; color:#0D0D0D; line-height:1.36; margin:0 0 11px; }
.n { font-weight:600; font-variant-numeric: tabular-nums; white-space:nowrap; }
.kbd { display:inline-block; font-weight:600; font-size:8.2pt; line-height:1.25; padding:0 4px; border:.6pt solid #9A9A9A; border-radius:2px; background:#F5F5F5; color:#0D0D0D; white-space:nowrap; font-variant-numeric: tabular-nums; }
section { margin-bottom: 22px; }
section.brk { page-break-before: always; }
.shead { display:flex; align-items:baseline; gap:10px; border-bottom:1.6pt solid #0D0D0D; padding-bottom:4.5px; margin-bottom:11px; page-break-after:avoid; page-break-inside:avoid; }
.shead .top { margin-left:auto; font-size:7pt; font-weight:600; letter-spacing:.11em; text-transform:uppercase; color:#8A8A8A; }
.snum { font-size:8pt; font-weight:600; color:#5A5A5A; letter-spacing:.1em; }
.minitoc { font-size: 8.6pt; columns: 2; column-gap: 18px; margin: 0 0 13px; padding: 7px 0 8px; border-bottom: .5pt solid #DCDCDC; }
.minitoc a { display:block; padding: 1px 0; break-inside: avoid; } .minitoc .hn { color:#5A5A5A; font-weight:600; margin-right:6px; }
table { border-collapse:collapse; width:100%; font-size:8.9pt; margin:0 0 11px; }
tr { page-break-inside: avoid; }
thead { display: table-header-group; }
th, td { text-align:left; padding:5px 11px 5px 0; border-bottom:.5pt solid #DCDCDC; vertical-align:top; line-height:1.42; }
th { font-size:7pt; letter-spacing:.11em; text-transform:uppercase; color:#5A5A5A; font-weight:600; border-bottom:.8pt solid #9A9A9A; }
table.params, table.fields { font-size: 8.2pt; } table.params td, table.fields td { padding: 3.5px 8px 3.5px 0; }
table.params th, table.fields th { font-size: 6.5pt; }
table.params { table-layout: fixed; } table.params td { overflow-wrap: anywhere; }
table.params th:nth-child(1) { width: 15%; } table.params th:nth-child(2) { width: 12%; } table.params th:nth-child(3) { width: 7%; }
table.params th:nth-child(4) { width: 11%; } table.params th:nth-child(5) { width: 12%; } table.params th:nth-child(6) { width: 15%; } table.params th:nth-child(7) { width: 28%; }
table.params td:nth-child(2) code { font-size: .92em; }
table.blocks { font-size: 8.2pt; } table.blocks td { padding: 3.5px 8px 3.5px 0; } table.blocks td:first-child { width: 15%; } table.blocks td:nth-child(2) { width: 12%; }
table.facts { font-size: 8.2pt; margin-bottom: 7px; } table.facts td { padding: 3px 8px 3px 0; } table.facts td:first-child { width: 16%; } table.facts td:nth-child(2) { width: 8%; }
table.facts4 { font-size: 8.2pt; margin-bottom: 7px; } table.facts4 td { padding: 3px 8px 3px 0; } table.facts4 td:first-child { width: 17%; } table.facts4 td:nth-child(2) { width: 38%; } table.facts4 td:nth-child(4) { width: 15%; }
table.fields td:first-child { width: 19%; } table.fields td:nth-child(2) { width: 25%; } table.fields td:nth-child(3) { width: 11%; }
table.tpl { font-size: 7.9pt; } table.tpl th { font-size: 6.4pt; } table.tpl td { padding: 3px 7px 3px 0; }
table.tpl td:first-child { width: 21%; } table.tpl td:nth-child(2) { width: 11%; } table.tpl td:nth-child(3) { width: 6%; } table.tpl td:nth-child(4) { width: 11%; } table.tpl td:nth-child(5) { width: 9%; }
table.ex2 td:first-child { width: 34%; }
table.legend td:first-child { width:22px; font-weight:800; color:#0D0D0D; }
table.cmds td:first-child { width:38%; } table.cmds td:nth-child(2) { width:20%; white-space:nowrap; }
table.keys td, table.diag td, table.cli td { padding-top:3.5px; padding-bottom:3.5px; font-size:8.4pt; }
table.cli td:first-child { width:46%; } table.diag td:first-child { width:28%; }
table.ex td:nth-child(2) { width:40px; } table.ex td:first-child { width:150px; text-transform:capitalize; }
table.src td { border:none; padding:3px 12px 3px 0; } table.src td:first-child { width:210px; font-weight:600; }
.toc .tpart { font-size: 7.5pt; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color:#5A5A5A; margin: 14px 0 3px; padding-bottom: 3px; border-bottom: .8pt solid #9A9A9A; }
.toc a { display:flex; align-items:baseline; gap: 6px; }
.toc .t2 { font-size: 10pt; font-weight: 700; padding: 4px 0 1px; } .toc .t3 { font-size: 8.4pt; padding: 0 0 0 30px; color:#3A3A3A; }
.toc .tn { width: 24px; font-weight: 600; color:#5A5A5A; flex: none; } .toc .t3 .tn { width: 34px; font-weight: 500; }
.toc .dots { flex: 1; border-bottom: .6pt dotted #B0B0B0; transform: translateY(-3px); } .toc .pg { font-variant-numeric: tabular-nums; font-weight: 600; min-width: 18px; text-align: right; }
.toc .t2, .toc .t3 { break-inside: avoid; }
.idx { columns: 3; column-gap: 16px; font-size: 8.2pt; } .idx div { break-inside: avoid; padding: 1px 0; } .idx .il { font-weight:800; font-size: 10pt; margin-top: 8px; break-after: avoid; }
.idx a { display:flex; gap:5px; } .idx .dots { flex:1; border-bottom: .5pt dotted #C0C0C0; transform: translateY(-3px); } .idx .pg { font-weight:600; font-variant-numeric: tabular-nums; }
.note { border-left:2.5pt solid #FF6B00; background:#F5F5F5; padding:9px 12px; margin:11px 0; font-size:8.9pt; line-height:1.47; page-break-inside:avoid; }
.ex { border: .6pt solid #C8C8C8; border-left: 2.5pt solid #0D0D0D; padding: 8px 12px 4px; margin: 11px 0 13px; page-break-inside: avoid; }
.exhead { font-size: 6.8pt; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color:#5A5A5A; }
.extitle { font-weight: 700; color:#0D0D0D; margin: 1px 0 5px; }
.exres { font-size: 8.9pt; }
ol.steps { margin:0 0 10px; padding-left:18px; max-width:84ch; } ol.steps li { margin-bottom:5px; padding-left:2px; }
ul.bul { margin:0 0 10px; padding-left:16px; max-width:84ch; } ul.bul li { margin-bottom:3px; }
figure { margin: 6px 0 14px; page-break-inside: avoid; }
figure img { display:block; width:100%; border:.5pt solid #C8C8C8; border-radius:2px; }
figure.narrow { max-width: 62%; } figure.menu img { width:auto; max-width:100%; max-height:118mm; }
figcaption { font-size:8.2pt; color:#3A3A3A; margin-top:5px; line-height:1.4; }
.fn { font-weight:700; color:#0D0D0D; margin-right:6px; letter-spacing:.02em; }
.g2 { display:grid; grid-template-columns:1fr 1fr; gap:11px; page-break-inside: avoid; }
.g2 figure { margin-bottom:8px; }
.menurow { display:grid; grid-template-columns: minmax(0, 36%) 1fr; gap:12px; align-items:start; }
.menurow .mtable table { margin-top:6px; }
.callout { position:relative; }
.pin { position:absolute; transform:translate(-50%,-50%); width:17px; height:17px; border-radius:50%; background:#FF6B00; color:#0D0D0D; font-weight:800; font-size:8.6pt; line-height:17px; text-align:center; box-shadow:0 0 0 2px #0D0D0D; }
.partpage { page-break-before: always; padding-top: 70mm; }
.partpage .pnum { font-size: 9pt; font-weight: 700; letter-spacing: .2em; text-transform: uppercase; color:#5A5A5A; border-bottom: 2px solid #FF6B00; padding-bottom: 5px; margin-bottom: 10px; display: inline-block; }
.partpage p { font-size: 10.5pt; max-width: 70ch; margin-top: 12px; }
.partpage .plist { margin-top: 16px; font-size: 10pt; } .partpage .plist a { display:block; padding: 3px 0; border-bottom: .5pt solid #EBEBEB; } .partpage .plist .tn { display:inline-block; width: 30px; color:#5A5A5A; font-weight:600; }
.cover { background:#0D0D0D; color:#FFFFFF; height:297mm; width:210mm; padding:26mm 20mm; display:flex; flex-direction:column; }
.covmark { margin-bottom:16mm; }
.covtext { flex:1; }
.covname { font-size:58pt; font-weight:800; letter-spacing:.005em; line-height:1; color:#FFFFFF; }
.covname b { color:#FF6B00; font-weight:800; }
.covtag { font-size:13pt; font-weight:500; letter-spacing:.2em; text-transform:uppercase; color:#888888; margin-top:7mm; }
.covshot { margin-top:14mm; border:.5pt solid #2A2A2A; }
.covshot img { width:100%; display:block; }
.covfoot { font-size:9.5pt; color:#888888; border-top:2px solid #FF6B00; padding-top:5mm; line-height:1.9; }
.covfoot div:first-child { color:#FFFFFF; font-weight:600; }
.back { page-break-before:always; }
.backfoot { margin-top:16px; padding-top:7px; border-top:2px solid #FF6B00; font-size:8.2pt; color:#5A5A5A; }
`;

/** Text from data files (example descriptions, datasheet hints) in the document voice: no semicolons, no em dashes. */
export const prose = s => esc(String(s ?? '')).replace(/\s*;\s+(\S)/g, (_, c) => '. ' + c.toUpperCase()).replace(/\s*—\s*/g, ', ');
