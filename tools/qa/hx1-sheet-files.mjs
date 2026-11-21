// Hunt HX1-14: a module kept in its own file (sheets[].file) was left out of the live view and Simulate until opened by
// double-click, without a word, and even then the live view ran without it; "Open inside" of the module pins window could
// not open it at all. The desktop app reads these files as the circuit opens. Here the desktop reader is stood in by a
// map of files (C.setSheetReader), so the browser build shows the same thing.
//   node tools/qa/hx1-sheet-files.mjs --url http://localhost:4401/   (exit 1 on a failure)
import { launch, sleep } from './lib.mjs';

const { browser, boot, ev, errors } = await launch({ width: 1600, height: 1000 });
await boot();
let bad = 0;
const check = (ok, what, extra = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const leg = (r4) => ({ bsc: 1, name: 'Load leg', sim: {}, parts: [
  { id: 'R3', type: 'res', pins: [[6, 4], [12, 4]], p: { r: 2000 } }, { id: 'R4', type: 'res', pins: [[12, 4], [12, 10]], p: { r: r4 } }, { id: 'G3', type: 'gnd', pins: [[12, 10]] }],
  wires: [], labels: [], probes: [], ports: [{ name: 'IN', at: [6, 4] }] });
const top = (file, name = 'Top') => ({ bsc: 1, name, sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, parts: [
  { id: 'V1', type: 'vdc', pins: [[0, 0], [0, 6]], p: { v: 10 } }, { id: 'G1', type: 'gnd', pins: [[0, 6]] },
  { id: 'R1', type: 'res', pins: [[0, 0], [6, 0]], p: { r: 1000 } }, { id: 'R2', type: 'res', pins: [[6, 0], [6, 6]], p: { r: 1000 } }, { id: 'G2', type: 'gnd', pins: [[6, 6]] }],
  wires: [[6, 0, 7, 0]], labels: [], probes: [{ label: 'mid', kind: 'v', at: [6, 0] }],
  sheets: [{ id: 'S1', name: 'Load leg', at: [7, -2], size: [8, 6], pins: [{ name: 'IN', side: 'l', offset: 2 }], file }] });
const files = { 'leg.bsc': JSON.stringify(leg(2000)), 'cycle.bsc': JSON.stringify(top('cycle.bsc', 'Cycle')) };
await ev(f => { window.__hxFiles = f; window.__bsState.C.setSheetReader(async name => { if (!(name in window.__hxFiles)) throw new Error('no such file'); return window.__hxFiles[name]; }); }, files);
const mid = () => ev(async () => { const { S } = window.__bsState; S.play(); await new Promise(r => setTimeout(r, 1200)); return S.pointV([6, 0]); });
// 1. open: the module is read with it and runs (hand: 10 * (1k || 4k) / (1k + 1k || 4k) = 4.444 V; without it 5 V)
await ev(d => window.__bs.openDocJson(d, 'top.bsc'), top('leg.bsc'));
await sleep(800);
const st = await ev(() => ({ loaded: !!window.__bsState.C.root.peek().sheets[0].doc, dirty: window.__bsState.C.dirty.peek() }));
let v = await mid();
check(Math.abs(v - 4.444) < 0.01, 'the module kept in its own file runs as soon as the circuit opens', `mid ${v} V, ${JSON.stringify(st)}`);
check(st.loaded && !st.dirty, 'reading it is not an edit: the circuit stays saved');
// 2. the module pins window's Open inside (C.openSheet without a loader of its own), an edit inside runs
const o = await ev(async () => { const ok = await window.__bsState.C.openSheet('S1'); return ok; });
check(o, 'Open inside without a loader of its own opens it');
await ev(() => window.__bsState.C.applyOps({ op: 'set', id: 'R4', key: 'r', value: 1000 }));
await ev(() => window.__bsState.C.gotoSheetLevel(0));
v = await mid();
check(Math.abs(v - 4.286) < 0.01, 'an edit inside runs (hand: 10 * (1k || 3k) / (1k + 1k || 3k) = 4.286 V)', `mid ${v} V`);
// 3. a module file that holds its own parent: one message, no endless reading
await ev(d => window.__bs.openDocJson(d, 'cycle.bsc'), top('cycle.bsc', 'Cycle'));
await sleep(1200);
const cy = await ev(() => ({ msgs: window.__bsState.C.docDiags.peek().map(d => d.message), alive: true }));
check(cy.msgs.some(m => /cannot contain itself/.test(m)), 'a module file that contains its own circuit is named in Diagnostics', JSON.stringify(cy.msgs.slice(-2)));
// 4. no reader (a browser): the module is named as left out
await ev(() => window.__bsState.C.setSheetReader(null));
await ev(d => window.__bs.openDocJson(d, 'top.bsc'), top('leg.bsc'));
await sleep(800);
const nr = await ev(() => window.__bsState.C.docDiags.peek().map(d => d.message));
check(nr.some(m => /left out of the simulation: its file leg\.bsc cannot be read here/.test(m)), 'without a reader the module is named as left out', JSON.stringify(nr.slice(-1)));
if (errors.length) { bad++; console.log('page errors', errors); }
console.log(bad ? `${bad} failed` : 'ALL PASS');
await browser.close();
process.exit(bad ? 1 : 0);
