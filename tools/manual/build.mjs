#!/usr/bin/env node
// BetterSPICE user manual: tools/manual/content/*.mjs -> docs/manual/manual.html -> docs/manual/BetterSPICE-User-Manual.pdf.
// Layout: tools/manual/lib.mjs (other document rules with BetterSPICE branding). Screenshots: tools/manual/capture.mjs.
// Everything is clickable: the contents (with page numbers), the mini contents under every chapter head, every
// cross-reference, the index, and the PDF bookmarks. Page numbers come from a first render (named destinations).
//   node tools/manual/build.mjs
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { root, outDir, esc, has, CSS, FONTS, MARK, resetFigures } from './lib.mjs';
import { PARTS, VERSION, DATE } from './content/index.mjs';

const require = createRequire(path.join(root, 'ui', 'package.json'));
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const tmp = os.tmpdir();

// ------------------------------------------------------------------ assemble
function assemble(pages) {
  resetFigures();
  const pg = id => `<span class="pg">${pages?.[id] ?? ''}</span>`;
  const chapters = [];
  let n = 0;
  for (const part of PARTS) for (const ch of part.chapters) { n++; chapters.push({ ...ch, part, num: String(n).padStart(2, '0') }); }
  const byKey = Object.fromEntries(chapters.map(c => [c.key, c]));
  const index = [];
  let termN = 0;
  for (const c of chapters) {
    let body = typeof c.body === 'function' ? c.body() : c.body;
    // numbered, linkable subsections
    c.subs = [];
    body = body.replace(/<h3>([\s\S]*?)<\/h3>/g, (_, t) => {
      const id = `s${c.num}-${c.subs.length + 1}`;
      c.subs.push({ id, title: t, n: `${c.num}.${c.subs.length + 1}` });
      index.push({ term: t.replace(/<[^>]+>/g, ''), id, ctx: c.title });
      return `<h3 id="${id}"><span class="hn">${c.num}.${c.subs.length}</span> ${t}</h3>`;
    });
    body = body.replace(/\{\{term:([^|}]+)\|([^}]*)\}\}/g, (_, t, shown) => { const id = `t${++termN}`; index.push({ term: t, id, ctx: c.title }); return `<span id="${id}">${shown}</span>`; });
    c.html = body;
  }
  const resolveRefs = s => s.replace(/\{\{ref:([^|}]+)(?:\|([^}]*))?\}\}/g, (_, key, label) => {
    const [ck, sub] = key.split('#');
    const c = byKey[ck];
    if (!c) throw new Error(`unknown cross-reference ${key}`);
    let id = `s${c.num}`, text = label || `section ${c.num}`;
    if (sub) {
      const s = c.subs.find(x => x.title.replace(/<[^>]+>/g, '').toLowerCase() === sub.toLowerCase());
      if (!s) throw new Error(`unknown subsection ${key}`);
      id = s.id; text = label || `section ${s.n}`;
    }
    return `<a class="xref" href="#${id}">${text}</a>`;
  });
  const sections = [];
  for (const part of PARTS) {
    const pc = chapters.filter(c => c.part === part);
    sections.push(`<div class="partpage" id="${part.id}"><div class="pnum">Part ${part.roman}</div><h1 class="part">${part.title}</h1><p>${part.blurb}</p>`
      + `<div class="plist">${pc.map(c => `<a href="#s${c.num}"><span class="tn">${c.num}</span>${c.title}</a>`).join('')}</div></div>`);
    for (const c of pc) {
      const mini = c.subs.length > 2 ? `<nav class="minitoc">${c.subs.map(s => `<a href="#${s.id}"><span class="hn">${s.n}</span>${s.title}</a>`).join('')}</nav>` : '';
      sections.push(`<section class="brk" id="s${c.num}"><div class="shead"><span class="snum">${c.num}</span><h2>${c.title}</h2><a class="top" href="#toc">Contents</a></div>${mini}${c.html}</section>`);
    }
  }
  const toc = `<section id="toc"><div class="shead"><span class="snum">00</span><h1 class="h2">Contents</h1></div><div class="toc">${PARTS.map(part => `<div class="tpart"><a href="#${part.id}">Part ${part.roman} &nbsp; ${part.title}</a></div>`
    + chapters.filter(c => c.part === part).map(c => `<a class="t2" href="#s${c.num}"><span class="tn">${c.num}</span><span>${c.title}</span><span class="dots"></span>${pg('s' + c.num)}</a>`
      + c.subs.map(s => `<a class="t3" href="#${s.id}"><span class="tn">${s.n}</span><span>${s.title}</span><span class="dots"></span>${pg(s.id)}</a>`).join('')).join('')).join('')}`
    + `<div class="tpart"><a href="#index">Index</a></div><a class="t2" href="#index"><span class="tn">IX</span><span>Index</span><span class="dots"></span>${pg('index')}</a></div></section>`;
  // the index: subsections and marked terms, A to Z
  const sorted = index.sort((a, b) => a.term.localeCompare(b.term, 'en', { sensitivity: 'base' }));
  let letter = '';
  const idx = `<section class="brk" id="index"><div class="shead"><span class="snum">IX</span><h1 class="h2">Index</h1><a class="top" href="#toc">Contents</a></div><div class="idx">${sorted.map(e => {
    const L = e.term[0].toUpperCase();
    const head = /[A-Z]/.test(L) && L !== letter ? `<div class="il">${(letter = L)}</div>` : '';
    return `${head}<div><a href="#${e.id}"><span>${esc(e.term)}</span><span class="dots"></span>${pg(e.id)}</a></div>`;
  }).join('')}</div></section>`;
  const BACK = `<div class="back" id="back"><h1 class="h2">The source of truth</h1>
  <p>This manual is a rendering, not an original. Where it and the files disagree, the files win and this manual is out of date.</p>
  <table class="src">
    <tr><td><code>docs/USER_GUIDE.md</code></td><td>The short guide this manual expands</td></tr>
    <tr><td><code>docs/HOTKEYS.md</code></td><td>Every shortcut, generated from the app</td></tr>
    <tr><td><code>docs/AGENT_API.md</code></td><td>Every tool an AI agent can call</td></tr>
    <tr><td><code>docs/DEVICES.md</code></td><td>Every device, its parameters and its equations</td></tr>
    <tr><td><code>docs/MODELS.md</code></td><td>How the model catalogue is built and checked</td></tr>
    <tr><td><code>docs/VERIFICATION.md</code></td><td>How accuracy is measured, and the results</td></tr>
    <tr><td><code>tools/manual/capture.mjs</code></td><td>Takes every picture in this manual from the running app</td></tr>
    <tr><td><code>tools/manual/build.mjs</code></td><td>Builds this PDF from <code>tools/manual/content</code></td></tr>
  </table>
  <p class="small dim">Every picture was taken from the app by script, not mocked up. Rebuild the manual after a change with <code>node tools/manual/capture.mjs</code> and <code>node tools/manual/build.mjs</code>.</p>
  <div class="backfoot">BetterSPICE &nbsp;&middot;&nbsp; User manual &nbsp;&middot;&nbsp; Version ${VERSION} &nbsp;&middot;&nbsp; ${DATE}</div></div>`;
  const body = resolveRefs(toc + sections.join('\n') + idx + BACK);
  const ids = ['toc', 'index', ...chapters.flatMap(c => ['s' + c.num, ...c.subs.map(s => s.id)]), ...index.map(e => e.id)];
  return { html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>BetterSPICE User Manual</title><style>${CSS}</style></head><body>${body}</body></html>`, ids, chapters };
}

// ------------------------------------------------------------------ voice rules (other VOICE.md): no em dash, no exclamation mark, no semicolon in prose
function voice(html) {
  const prose = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<pre[\s\S]*?<\/pre>/g, '').replace(/<code>[\s\S]*?<\/code>/g, '').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, '');
  const bad = [['em dash', /\u2014/g], ['exclamation mark', /![^=]/g], ['semicolon', /;/g]].map(([n, re]) => [n, prose.match(re)?.length ?? 0, (prose.match(new RegExp('.{0,40}' + re.source + '.{0,20}')) ?? [''])[0]]).filter(x => x[1]);
  for (const [n, c, ctx] of bad) console.warn(`VOICE: ${c} x ${n}, e.g. "${ctx.trim()}"`);
}

// ------------------------------------------------------------------ render
const style = 'font-family:Barlow,sans-serif;-webkit-print-color-adjust:exact;width:100%;font-size:7pt;letter-spacing:.1em;text-transform:uppercase;font-weight:600;color:#8A8A8A;padding:0 16mm;box-sizing:border-box;';
const markData = 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26" fill="none"><path d="M2 13 L7 13 L9 7 L13 19 L17 7 L19 13 L24 13" stroke="#FF6B00" stroke-width="2.4" stroke-linecap="square"/></svg>`).toString('base64');
const header = `<div style="${style}"><style>${FONTS}</style><div style="display:flex;align-items:center;justify-content:space-between;border-bottom:0.5px solid #E0E0E0;padding-bottom:2mm;">`
  + `<div style="display:flex;align-items:center;gap:2.2mm;line-height:1;"><img src="${markData}" style="width:5.6mm;height:5.6mm;display:block;">`
  + `<span style="font-size:9pt;font-weight:800;letter-spacing:.04em;color:#0D0D0D;text-transform:none;line-height:1;">BETTER<span style="color:#FF6B00;">SPICE</span></span></div>`
  + `<div style="line-height:1;">User manual</div></div></div>`;
const footer = `<div style="${style}"><div style="display:flex;align-items:center;justify-content:space-between;border-top:1.5px solid #FF6B00;padding-top:2mm;">`
  + `<div>BetterSPICE &middot; Circuit simulator</div><div>Version ${VERSION} &middot; <span class="pageNumber"></span></div></div></div>`;

const py = (script, ...args) => execFileSync('python', ['-c', script, ...args], { encoding: 'utf8' });
const PAGES_PY = `
import pypdf, sys, json, warnings
warnings.filterwarnings("ignore")
r = pypdf.PdfReader(sys.argv[1])
out = {}
for name, d in r.named_destinations.items():
    try: out[name.lstrip('/')] = r.get_destination_page_number(d) + 1
    except Exception: pass
print(json.dumps({"pages": len(r.pages), "dests": out}))
`;

async function renderBody(browser, html, file) {
  writeFileSync(path.join(outDir, 'manual.html'), html);
  const page = await browser.newPage();
  await page.goto(pathToFileURL(path.join(outDir, 'manual.html')).href, { waitUntil: 'load', timeout: 120000 });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({ path: file, format: 'A4', printBackground: true, displayHeaderFooter: true, headerTemplate: header, footerTemplate: footer, outline: true, tagged: true,
    margin: { top: '24mm', bottom: '18mm', left: '16mm', right: '16mm' }, timeout: 600000 });
  await page.close();
  return JSON.parse(py(PAGES_PY, file));
}

const COVER = `
<div class="cover">
  <div class="covmark">${MARK(150)}</div>
  <div class="covtext">
    <div class="covname">BETTER<b>SPICE</b></div>
    <div class="covtag">Circuit simulator</div>
    ${has('window') ? `<div class="covshot"><img src="img/window.jpg" alt=""></div>` : ''}
  </div>
  <div class="covfoot">
    <div>User manual</div>
    <div>Version ${VERSION} &nbsp;&middot;&nbsp; ${DATE}</div>
    <div>Windows desktop app and browser &nbsp;&middot;&nbsp; every feature, with pictures taken from the app</div>
  </div>
</div>`;

const body1 = path.join(tmp, 'bs_body1.pdf'), body2 = path.join(tmp, 'bs_body.pdf'), coverPdf = path.join(tmp, 'bs_cover.pdf');
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 900000 });
let info;
try {
  const a = assemble(null);
  voice(a.html);
  const r1 = await renderBody(browser, a.html, body1);
  const missing = a.ids.filter(id => !(id in r1.dests));
  if (missing.length) console.warn(`no destination for ${missing.length} ids, e.g. ${missing.slice(0, 5).join(', ')}`);
  const b = assemble(r1.dests);
  info = await renderBody(browser, b.html, body2);
  if (info.pages !== r1.pages) console.warn(`page count moved between passes: ${r1.pages} -> ${info.pages}`);
  writeFileSync(path.join(outDir, 'cover.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>BetterSPICE</title><style>${CSS} @page { size: A4; margin: 0; }</style></head><body>${COVER}</body></html>`);
  const p2 = await browser.newPage();
  await p2.goto(pathToFileURL(path.join(outDir, 'cover.html')).href, { waitUntil: 'load' });
  await p2.evaluate(() => document.fonts.ready);
  await p2.pdf({ path: coverPdf, format: 'A4', printBackground: true, pageRanges: '1', margin: { top: '0', bottom: '0', left: '0', right: '0' } });
  console.log(`${b.chapters.length} chapters, ${b.chapters.reduce((s, c) => s + c.subs.length, 0)} subsections`);
} finally { await browser.close(); }

// merge cover + body, keep the bookmarks, links and named destinations; check every internal link lands on a page
const out = path.join(outDir, 'BetterSPICE-User-Manual.pdf');
console.log(py(`
import pypdf, sys, warnings
warnings.filterwarnings("ignore")
w = pypdf.PdfWriter()
w.append(sys.argv[1]); w.append(sys.argv[2], import_outline=True)
w.page_mode = "/UseOutlines"
w.add_metadata({"/Title": "BetterSPICE User Manual", "/Author": "BetterSPICE", "/Subject": "User manual, version ${VERSION}"})
w.write(sys.argv[3])
r = pypdf.PdfReader(sys.argv[3])
names = set(k.lstrip('/') for k in r.named_destinations)
links = bad = 0
for p in r.pages:
    for a in p.get("/Annots") or []:
        a = a.get_object()
        if a.get("/Subtype") != "/Link": continue
        d = a.get("/Dest")
        if d is None and a.get("/A") is not None and a["/A"].get("/S") == "/GoTo": d = a["/A"].get("/D")
        if d is None: continue
        links += 1
        if isinstance(d, (str, pypdf.generic.TextStringObject, pypdf.generic.NameObject)) and str(d).lstrip('/') not in names: bad += 1
print(len(r.pages), "pages,", links, "internal links,", bad, "broken,", len(r.outline), "top-level bookmarks")
`, coverPdf, body2, out).trim());
console.log('wrote', path.relative(root, out));
