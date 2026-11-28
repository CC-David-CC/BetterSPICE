// V5 (1.0.0): files dragged onto the real desktop window from outside (Explorer, a desktop folder). The window keeps HTML5
// drag and drop (tauri.conf.json dragDropEnabled: false, so library drags onto the canvas work), so an OS file drop reaches
// the page as a drop event with File objects; ui/src/shell/dropFiles.ts opens circuits in a new tab, adds parts to My parts,
// imports netlists and refuses other files with a note.
// The drop is made with the devtools protocol's Input.dispatchDragEvent (with real file paths), which feeds Chromium's drag
// pipeline below the page: the same browser-side path an OLE drop from Explorer takes, after the OS hands over the file
// list. The OLE drag itself (a mouse held down over another program's window) cannot be driven on the hidden test desktop.
//   python tools/qa/real-exe.py --exe <harness exe> --identifier <id> --port <port> --scratch <dir> -- node tools/qa/drop-files-exe.mjs
// Prints PASS / FAIL lines, ends with ALL PASS or "n FAILED". Screenshots: <scratch>/drop-*.png
import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep, SCRATCH, root } from './real-exe-lib.mjs';

let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };

// the window's own config: with dragDropEnabled true, Tauri would take every OS drop for itself and the page would get none
const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
check(conf.app.windows.find(w => w.label === 'main')?.dragDropEnabled === false, 'the main window leaves file drops to the page (dragDropEnabled: false)');

const dir = path.join(SCRATCH, 'drop');
fs.mkdirSync(dir, { recursive: true });
const f = {
  bsc: path.join(dir, 'dropped divider.bsc'),
  part: path.join(dir, '1n4148.bspart'),
  cir: path.join(dir, 'dropped-rc.cir'),
  txt: path.join(dir, 'shopping list.txt'),
};
fs.writeFileSync(f.bsc, JSON.stringify({ bsc: 1, name: 'dropped divider', parts: [
  { id: 'V1', type: 'vdc', pins: [[10, 10], [10, 14]], p: { v: 10 } }, { id: 'R1', type: 'res', pins: [[10, 10], [16, 10]], p: { r: 7777 } }, { id: 'G1', type: 'gnd', pins: [[10, 14]] }],
  wires: [[16, 10, 16, 14], [16, 14, 10, 14]], labels: [], probes: [] }));
fs.copyFileSync(path.join(root, 'parts', 'library', '1n4148.bspart'), f.part);
fs.writeFileSync(f.cir, '* dropped rc\nV1 in 0 DC 5\nR1 in out 1k\nC1 out 0 100n\n.tran 1u 1m\n.end\n');
fs.writeFileSync(f.txt, 'not a circuit\n');

const { browser, page, ev, log } = await connect();
await page.waitForFunction(() => document.body.innerText.length > 200, { timeout: 90000 });
await sleep(2000);
await ev(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Not now')?.click());
await sleep(500);
const s = await page.target().createCDPSession();
const vp = await ev(() => ({ w: innerWidth, h: innerHeight }));
const at = { x: Math.round(vp.w / 2), y: Math.round(vp.h / 2) };
async function drop(files) {
  const data = { items: [], files, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) await s.send('Input.dispatchDragEvent', { type, ...at, data, modifiers: 0 });
}
const tabs = () => ev(() => [...document.querySelectorAll('[role="tab"]')].map(e => e.textContent.trim()));
const toastText = () => ev(() => [...document.querySelectorAll('.toast')].map(e => e.textContent).join(' | '));
const shot = n => page.screenshot({ path: path.join(SCRATCH, `drop-${n}.png`) }).catch(() => {});
async function waitText(fn, re, ms = 10000) { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (re.test(v)) return v; await sleep(250); } return await fn(); }

// a circuit: a new tab with its name, and its part values
const before = await tabs();
let err = null;
try { await drop([f.bsc]); } catch (e) { err = String(e.message ?? e); }
check(!err, 'the devtools protocol takes a drop with a file path', err ?? '');
const t1 = await waitText(async () => (await tabs()).join(' | '), /dropped divider/);
// a new tab, or the empty start tab it replaces (dropFiles opens with newTab, adapters reuse an untouched blank sheet)
check(/dropped divider/.test(t1) && (await tabs()).length >= before.length, 'a dropped .bsc opens in a tab named after it', t1);
await shot('circuit');
// a part file: added to My parts
await drop([f.part]);
const t2 = await waitText(toastText, /Added .* to My parts/);
check(/Added .* to My parts/.test(t2), 'a dropped .bspart goes to My parts and says so', t2.slice(0, 160));
// a SPICE netlist: imported as a drawn schematic in a new tab, with its report
const n3 = (await tabs()).length;
await drop([f.cir]);
const t3 = await waitText(async () => (await tabs()).join(' | ') + ' || ' + await toastText(), /dropped.rc/, 15000);
check((await tabs()).length === n3 + 1 && /dropped.rc/i.test(t3), 'a dropped .cir netlist is imported into a new tab', t3.slice(0, 200));
await shot('netlist');
// something else: refused with a note that names what it takes
await drop([f.txt]);
const t4 = await waitText(toastText, /shopping list\.txt: BetterSPICE opens/);
check(/shopping list\.txt: BetterSPICE opens \.bsc circuits/.test(t4), 'another file is refused with a note naming the file types', t4.slice(0, 160));
// two files in one drop: both open
const n5 = (await tabs()).length;
const f2 = path.join(dir, 'second drop.bsc');
fs.writeFileSync(f2, fs.readFileSync(f.bsc, 'utf8').replace('dropped divider', 'second drop'));
await drop([f2, f.cir]);
await waitText(async () => (await tabs()).join(' | '), /second drop/);
await sleep(2500);
check((await tabs()).length === n5 + 2, 'two files in one drop open two tabs', (await tabs()).join(' | '));
await shot('two');
check(!log.errors.length, 'no page errors', log.errors.slice(0, 3).join(' | '));
await browser.disconnect().catch(() => {});
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
