// QA of "My models" in the hosted web build (npm run build:web): serve ui/dist-web (npx vite preview --outDir dist-web --port 4331
// --strictPort) and
//   node tools/qa/web-models.mjs --url http://localhost:4331/ [--out <folder for screenshots>]
// Checks, in a real headless Chrome through the real controls (file chooser, drop event, clicks):
//  - a diode .model file is imported, its card is listed, placed and RUNS (forward voltage near the datasheet's, live view and Simulate);
//  - a subcircuit file is imported, the part says it cannot run in the web app yet;
//  - an encrypted file is imported, the encrypted message shows;
//  - files over the limits (21 MB, 2100 models, a 5 MB hostile line, a binary file, no model) are refused with a message and the page stays alive;
//  - search finds the models, drag and drop adds a file, the share dialog notes parts from own files;
//  - a reload keeps everything; Remove and Remove all work; a folder (an OPFS folder stands in for the picker) is indexed in place and kept after a reload.
import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launch, sleep, opt, OUT } from './lib.mjs';

const url = opt('--url', 'http://localhost:4331/');
const shots = opt('--out', path.join(OUT, 'web-models'));
const tmp = opt('--tmp', path.join(OUT, 'web-models', 'files'));
mkdirSync(shots, { recursive: true });
mkdirSync(tmp, { recursive: true });
const { browser, page, boot, ev, takeErrors } = await launch({ width: 1600, height: 1000 });
const shot = async name => { const p = path.join(shots, name + '.png'); await page.screenshot({ path: p }); console.log('shot', p); return p; };
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };
const bad = [];
page.on('requestfailed', r => bad.push(`failed ${r.url()}`));
page.on('response', r => { if (r.status() >= 400 && r.url().startsWith(url) && !r.url().endsWith('/api/s')) bad.push(`${r.status()} ${r.url().slice(url.length)}`); });

// ---- the files
const files = {
  diode: path.join(tmp, 'diodes.lib'), sub: path.join(tmp, 'amp.sub'), enc: path.join(tmp, 'vendor-enc.lib'),
  big: path.join(tmp, 'too-big.lib'), many: path.join(tmp, 'too-many.lib'), hostile: path.join(tmp, 'hostile.mod'), bin: path.join(tmp, 'binary.lib'), none: path.join(tmp, 'notes.txt'),
  dropped: path.join(tmp, 'dropped.inc'), csv: path.join(tmp, 'data.csv'),
};
writeFileSync(files.diode, ['* my diodes', '.MODEL DTEST D (IS=2.52n RS=.568 N=1.752 CJO=4p M=.4 TT=20n BV=100 IBV=100u MFG=Acme)', '.MODEL QTEST NPN (IS=6.7f BF=416 VAF=74)', '.MODEL MBSIM NMOS (LEVEL=14 VTO=0.5)', ''].join('\n'));
writeFileSync(files.sub, ['* sample amplifier', '.SUBCKT AMP1 IN OUT VCC GND', 'R1 IN OUT 1k', '.ENDS AMP1', ''].join('\n'));
writeFileSync(files.enc, ['* vendor model', '.SUBCKT AMP2 IN OUT VCC GND', '$CDNENCSTART', 'abcdef0123456789abcdef', '$CDNENCFINISH', '.ENDS', ''].join('\n'));
writeFileSync(files.big, '* x\n.model a d(is=1f)\n' + '* padding padding padding padding padding\n'.repeat(Math.ceil(21 * 1024 * 1024 / 41)));
writeFileSync(files.many, Array.from({ length: 2100 }, (_, i) => `.model d${i} d(is=1f)`).join('\n') + '\n');
writeFileSync(files.hostile, '.model HOSTILE D(' + 'is=1e-14 '.repeat(Math.ceil(5 * 1024 * 1024 / 9)) + ')\n.model AFTER D(is=1f)\n');
writeFileSync(files.bin, Buffer.concat([Buffer.from('.model x d\n'), Buffer.alloc(64, 0), Buffer.from('\n')]));
writeFileSync(files.none, 'Just some notes about models.\nNo cards here.\n');
writeFileSync(files.dropped, '.MODEL DDROP D(IS=1e-12 N=1.2)\n');
writeFileSync(files.csv, 'a,b\n1,2\n');

const FAMILY = '[data-my-models-family] > button.cat';
const note = () => ev(() => document.querySelector('[data-import-note]')?.textContent ?? '');
const openFamily = async () => { if (!(await ev(() => !!document.querySelector('[data-my-models]')))) { await ev(() => { document.querySelector('[data-my-models-family] > button.cat')?.click(); }); await sleep(600); } };
const chooser = async (sel, list) => { const [c] = await Promise.all([page.waitForFileChooser(), page.click(sel)]); await c.accept(list); };

await boot('', url);
check(await ev(() => !!document.querySelector('[data-my-models-family]')), 'the library has a My models family in the web app');
await ev(() => { document.querySelector('[data-my-models-family] > button.cat')?.click(); });
await sleep(500);
check(await ev(() => !!document.querySelector('[data-models-empty]')), 'My models starts empty and says where files go');
await shot('01-my-models-empty');

// ---- import the three good files
await chooser('[data-import-models]', [files.diode, files.sub, files.enc]);
await sleep(1500);
await shot('02-after-import');
const rows = await ev(() => [...document.querySelectorAll('[data-user-model]')].map(r => ({ name: r.getAttribute('data-user-model'), text: r.textContent })));
console.log(JSON.stringify(rows));
check(['DTEST', 'QTEST', 'MBSIM', 'AMP1', 'AMP2'].every(n => rows.some(r => r.name === n)), 'every model card and subcircuit of the three files is listed');
check(rows.find(r => r.name === 'DTEST')?.text.includes('runs in the live view and Simulate'), 'the diode card says it runs');
check(rows.find(r => r.name === 'MBSIM')?.text.includes('level 14'), 'a BSIM (level 14) card says why it cannot run');
check(rows.find(r => r.name === 'AMP1')?.text.includes('in the browser it does not run yet'), 'the subcircuit says it does not run in the browser yet');
check(rows.find(r => r.name === 'AMP2')?.text.includes('encrypted PSpice model, desktop app only'), 'the encrypted subcircuit gets the encrypted message');
const size1 = await ev(() => document.querySelector('[data-models-size]')?.textContent ?? '');
console.log('size readout:', size1);
check(/3 files/.test(size1) && /of 200 MB/.test(size1), 'the size readout counts the files against 200 MB');
const files3 = await ev(() => [...document.querySelectorAll('[data-model-file]')].map(r => r.getAttribute('data-model-file')));
check(files3.length === 3, `three files are listed (${files3.join(', ')})`);

// ---- refusals: every one has a message, the page stays alive and quick
const t0 = Date.now();
await chooser('[data-import-models]', [files.big, files.many, files.hostile, files.bin, files.none, files.csv]);
await sleep(2500);
const msg = await ev(() => [...document.querySelectorAll('.toast, [role=status], [data-import-note]')].map(e => e.textContent).join(' | '));
console.log('refusal text:', msg.slice(0, 900));
console.log('import of the six bad files took', Date.now() - t0, 'ms');
check(/too-big\.lib is 2\d MB. Files over 20 MB are not read/.test(msg), 'a 21 MB file is refused with its size and the limit');
check(/too-many\.lib holds more than 2,000 models/.test(msg), 'a file of 2,100 models is refused with the limit');
await shot('03-refusals');
// the page still answers
check(await ev(() => 1 + 1) === 2, 'the page is alive after the hostile files');
const files4 = await ev(() => [...document.querySelectorAll('[data-model-file]')].map(r => r.getAttribute('data-model-file')));
console.log('files after the bad ones:', files4.join(', '));
check(files4.includes('hostile.mod'), 'the 5 MB single-line file is read (cut) and listed, not hung on');
check(!files4.some(f => /too-big|too-many|binary|notes|data\.csv/.test(f)), 'none of the refused files was kept');
check(await ev(() => [...document.querySelectorAll('[data-user-model]')].some(r => r.getAttribute('data-user-model') === 'AFTER')), 'the card after the 5 MB line is still found');
const bigStore = await ev(() => document.querySelector('[data-models-size]')?.textContent ?? '');
console.log('size readout:', bigStore);

// ---- a diode that runs
await ev(() => { window.__bsState.S.pause(); window.__bsState.C.newDoc(); });
const addP = (id, type, at, p) => ev((id, type, at, p) => window.__bsState.C.applyOps([{ op: 'add', part: { id, type, at, p } }], 'user'), id, type, at, p);
await addP('VD', 'vdc', [10, 10], { v: 5 });
await addP('R1', 'res', [30, 10], { r: 430 });
const placeFromRow = async (name, dx, dy) => {
  const hit = await ev(name => { const b = document.querySelector(`[data-user-model="${name}"] button.mrow`); b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return top && b.contains(top) ? 'ok' : 'covered by ' + (top?.className || top?.tagName); }, name);
  console.log('row', name, hit);
  await page.click(`[data-user-model="${name}"] button.mrow`);
  await sleep(300);
  const r = await ev(() => { const b = window.__bsEditor.canvas.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
  const x = r[0] + dx, y = r[1] + dy;
  await page.mouse.move(x - 30, y - 30, { steps: 4 });
  await page.mouse.move(x, y, { steps: 4 });
  await sleep(150);
  console.log('tool before drop:', await ev(() => window.__bsState.C.tool.peek().kind));
  await page.mouse.down(); await page.mouse.up();
  await sleep(500);
  console.log('parts now:', await ev(() => window.__bsState.C.doc.peek().parts.map(p => p.id + ':' + p.type).join(' ')));
};
await placeFromRow('DTEST', 0, 100);
const dpart = await ev(() => window.__bsState.C.doc.peek().parts.find(p => p.p?.model === 'DTEST') ?? null);
console.log('placed', JSON.stringify(dpart && { id: dpart.id, type: dpart.type, variant: dpart.variant, is: dpart.p.is, n: dpart.p.n, rs: dpart.p.rs, bv: dpart.p.bv, mfg: dpart.p.mfg, userModel: dpart.p.userModel }));
check(!!dpart && dpart.type === 'diode' && Math.abs(dpart.p.is - 2.52e-9) < 1e-12 && dpart.p.n === 1.752 && dpart.p.rs === 0.568, 'the card is placed as a diode with the card parameters (IS, N, RS)');
check(dpart && dpart.p.mfg === undefined, 'a parameter the engine does not read (MFG) is not put on the part');
check(dpart && /^card\|diodes\.lib\|DTEST$/.test(dpart.p.userModel), 'the part remembers its file and card name, not the text');
await shot('04-diode-placed');
await ev(() => {
  const { C } = window.__bsState; const d = C.doc.peek(); const P = id => d.parts.find(p => p.id === id).pins;
  const D = d.parts.find(p => p.p?.model === 'DTEST');
  const lab = (name, pt) => C.applyOps([{ op: 'label', name, at: pt }], 'user');
  lab('VDD', P('VD')[0]); lab('VDD', P('R1')[0]); lab('X', P('R1')[1]); lab('X', D.pins[0]);
  for (const pt of [P('VD')[1], D.pins[1]]) C.applyOps([{ op: 'add', part: { type: 'gnd', at: pt } }], 'user');
});
await ev(() => window.__bsState.S.resume && window.__bsState.S.resume());
await sleep(2500);
const live = await ev(() => { const S = window.__bsState.S; return { codes: S.diags.peek().map(d => d.code + ':' + d.message.slice(0, 90)), halted: S.halted?.peek?.() }; });
console.log('live view', JSON.stringify(live));
check(!live.codes.some(c => /^E_/.test(c) && !/E_UNCONNECTED/.test(c)), 'the live view runs the placed diode without an engine error');
await shot('05-diode-live');
const fin = await ev(async () => (await window.__bs.probedFinals([], 0.01, 1e-4)).final);
const names = Object.keys(fin).filter(k => /^V\(/i.test(k));
console.log('series', names.slice(0, 12).join(', '), 'X =', fin['V(X)'] ?? fin['X'] ?? null);
const vx = fin['V(X)'] ?? fin['X'] ?? fin['v(x)'];
// 10 mA through IS=2.52n N=1.752 RS=.568: Vt N ln(I/IS) + I RS = 0.694 V; the 430 ohm resistor sets I = (5 - V) / 430 = 10.0 mA
check(typeof vx === 'number' && vx > 0.66 && vx < 0.72, `forward voltage of the imported diode in a full transient: ${vx} V (expected about 0.694 V)`);
await ev(async () => { await window.__bs.runAnalysis('tran'); });
await sleep(2500);
const an = await ev(() => window.__bs.analysis());
check(an.error == null && an.kind === 'tran', 'Simulate (transient) finishes without an error');
await shot('06-diode-simulate');
const drop = await ev(() => { const r = window.__bsState; return null; });

// ---- a card the engine cannot run is not placed
await ev(() => window.__bsState.S.pause());
await page.click('[data-user-model="MBSIM"] button.mrow');
await sleep(600);
const toastB = await ev(() => document.body.innerText.includes('MOSFET level 14') );
check(toastB, 'clicking the level 14 card says why it cannot be placed');
await shot('07-bsim-refused');
await page.keyboard.press('Escape');

// ---- a subcircuit and an encrypted one: placed with their notice
await page.evaluate(() => { [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Schematic')?.click(); });
await sleep(600);
await placeFromRow('AMP1', -200, 100);
await placeFromRow('AMP2', 200, 100);
await sleep(1200);
const diags = await ev(() => window.__bsState.S.diags.peek().filter(d => /^W_WEB_/.test(d.code)).map(d => `${d.code} ${d.parts.join(',')}: ${d.message}`));
console.log(JSON.stringify(diags, null, 1));
check(diags.some(d => d.startsWith('W_WEB_USERSUB') && d.includes('subcircuit from your own file') && d.includes('does not run until a later version')), 'the subcircuit part has the web-app notice in Diagnostics');
check(diags.some(d => d.startsWith('W_WEB_ENCRYPTED') && d.includes('This is an encrypted PSpice model. It only runs in the desktop app.')), 'the encrypted part has the encrypted message in Diagnostics');
check(!(await ev(() => window.__bsState.S.diags.peek().some(d => d.code === 'E_MODEL' || d.code === 'W_NO_MODEL'))), 'no contradicting engine "Simulate runs it in ngspice" notice');
await page.evaluate(() => { const b = [...document.querySelectorAll('button,[role=tab]')].find(x => x.textContent?.trim().startsWith('Diagnostics')); b?.click(); });
await sleep(700);
await shot('08-subckt-and-encrypted-notices');

// ---- the share dialog says what travels
await ev(() => window.__bs.run('file.share'));
await sleep(2500);
const shareNote = await ev(() => document.querySelector('[data-share-user-models]')?.textContent ?? '');
console.log('share note:', shareNote);
check(/3 parts came from your own model files/.test(shareNote) && /model files themselves are not in the link/.test(shareNote), 'sharing a circuit with parts from own files shows the one-line notice');
await shot('09-share-notice');
await page.keyboard.press('Escape');
await sleep(300);

// ---- search and drag and drop
await ev(q => { window.__bsLib.query.value = q; }, 'dtest');
await sleep(600);
check(await ev(() => [...document.querySelectorAll('[data-user-model]')].some(r => r.getAttribute('data-user-model') === 'DTEST') && /my models ·/i.test(document.body.innerText)), 'library search finds the imported model under My models');
await shot('10-search');
await ev(() => { window.__bsLib.query.value = ''; });
await sleep(400);
await ev(async (b64) => {
  const bin = atob(b64); const f = new File([bin], 'dropped.inc', { type: 'text/plain' });
  const dt = new DataTransfer(); dt.items.add(f);
  const el = document.querySelector('[data-my-models]');
  el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
  el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
}, Buffer.from('.MODEL DDROP D(IS=1e-12 N=1.2)\n').toString('base64'));
await sleep(1200);
check(await ev(() => [...document.querySelectorAll('[data-user-model]')].some(r => r.getAttribute('data-user-model') === 'DDROP')), 'a file dropped on My models is added');
await shot('11-dropped');

// ---- a reload keeps them
await boot('', url);
await sleep(800);
await openFamily();
const after = await ev(() => [...document.querySelectorAll('[data-user-model]')].map(r => r.getAttribute('data-user-model')));
console.log('after reload:', after.join(', '));
check(['DTEST', 'QTEST', 'AMP1', 'AMP2', 'DDROP', 'AFTER'].every(n => after.includes(n)), 'after a reload the imported models are still there');
await shot('12-after-reload');
// the placed diode still runs after the reload: the card is rebuilt from the store, not from memory
await ev(() => { window.__bsState.C.newDoc(); });
await placeFromRow('QTEST', 0, 0);
check(await ev(() => window.__bsState.C.doc.peek().parts.some(p => p.type === 'npn' && p.p?.model === 'QTEST' && Math.abs(p.p.bf - 416) < 1e-9)), 'after a reload a card is placed from the stored file (NPN, BF 416)');

// ---- a folder: indexed in place, kept after a reload
await ev(async () => {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('bs-models-qa', { create: true });
  const sub = await dir.getDirectoryHandle('vendor', { create: true });
  const put = async (d, name, text) => { const fh = await d.getFileHandle(name, { create: true }); const w = await fh.createWritable(); await w.write(text); await w.close(); };
  await put(dir, 'top.lib', '.MODEL FOLDD D(IS=1e-13 N=1.1)\n');
  await put(sub, 'deep.mod', '.SUBCKT FOLDSUB A B\nR1 A B 1k\n.ENDS\n');
  await put(dir, 'readme.pdf', 'not a model');
  window.showDirectoryPicker = async () => dir;
});
check(await ev(() => !!document.querySelector('[data-open-model-folder]')), 'a Chromium browser offers Open a model folder');
await page.click('[data-open-model-folder]');
await sleep(1500);
const fo = await ev(() => ({ folder: document.querySelector('[data-model-folder]')?.textContent ?? '', rows: [...document.querySelectorAll('[data-user-model]')].map(r => r.getAttribute('data-user-model')) }));
console.log('folder:', fo.folder.slice(0, 120));
check(fo.rows.includes('FOLDD') && fo.rows.includes('FOLDSUB'), 'the folder is indexed, sub-folders too');
check(/2 files indexed in place/.test(fo.folder), 'the folder reports its files and that nothing was copied');
const sizeF = await ev(() => document.querySelector('[data-models-size]')?.textContent ?? '');
console.log('size readout:', sizeF);
await shot('13-folder');
await boot('', url);
await sleep(1500);
await openFamily();
const fo2 = await ev(() => ({ folder: !!document.querySelector('[data-model-folder]'), rows: [...document.querySelectorAll('[data-user-model]')].map(r => r.getAttribute('data-user-model')) }));
check(fo2.folder && fo2.rows.includes('FOLDD'), 'after a reload the folder is still listed with its models');
await shot('14-folder-after-reload');

// ---- remove one, remove all
await page.click('[data-model-file="amp.sub"] .uact button');
await sleep(600);
check(!(await ev(() => [...document.querySelectorAll('[data-user-model]')].some(r => r.getAttribute('data-user-model') === 'AMP1'))), 'Remove takes one file out');
await page.click('[data-remove-all]'); await sleep(300);
check(/Press again/.test(await ev(() => document.querySelector('[data-remove-all]')?.textContent ?? '')), 'Remove all asks to be pressed twice');
await page.click('[data-remove-all]'); await sleep(900);
check(await ev(() => document.querySelectorAll('[data-user-model]').length === 0 && !document.querySelector('[data-model-folder]')), 'Remove all empties the list and the folders');
await shot('15-removed-all');
await boot('', url); await sleep(600);
await openFamily();
check(await ev(() => !!document.querySelector('[data-models-empty]')), 'after a reload Remove all stays done');

console.log('bad requests', JSON.stringify(bad));
check(bad.length === 0, 'no failed or 404 requests');
const errs = takeErrors();
console.log('console errors', JSON.stringify(errs));
const errs2 = errs.filter(e => !/status of 404/.test(e));
check(errs2.length === 0, 'no console errors (the 404 of the short-link service, which a static preview does not have, is the share dialog asking for api/s)');
console.log(failed ? `${failed} FAILED` : 'all passed');
await browser.close();
process.exit(failed ? 1 : 0);
