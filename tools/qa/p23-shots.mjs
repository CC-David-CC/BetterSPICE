// P23 Real symbols from Assign model: whole-window screenshots (1600x1000, dark theme) of a part before and after its model is assigned.
//  1. a generic IC box with the 9 pins of LT5400-2, wired, then Assign model gives it the LTspice symbol (the symbol document is the one
//     `bspice app add-part` wrote into a circuit, --sym <file.bsc>); the wire on pin 1 follows the pin.
//  2. a generic box for an 8-pin resistor network, then Assign model of a model with no symbol file: the generated box draws its
//     internal resistors, partners on one row.
// The Assign dialog reads the .asy through the desktop app only, so the page runs the same assignModel call the dialog makes.
// Start the UI first (cd ui && npx vite --port 4423), then: node tools/qa/p23-shots.mjs --url http://localhost:4423/ --sym <circuit.bsc> --out <folder>
import fs from 'node:fs';
import path from 'node:path';
import { launch, opt, sleep } from './lib.mjs';

const out = opt('--out', 'D:/BetterSPICE-temp/agents/sp23');
fs.mkdirSync(out, { recursive: true });
const src = JSON.parse(fs.readFileSync(opt('--sym'), 'utf8'));
const sym = Object.values(src.symbols)[0], symPins = src.parts[0].symPins;

const { page, boot, shot, takeErrors } = await launch({ width: 1600, height: 1000 });
await boot();
await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Schematic'); b && b.click(); }); await sleep(400);
// the app's own add: openDocJson of an empty circuit, then the add op through the circuit state
const openEmpty = () => page.evaluate(() => window.__bs.openDocJson({ bsc: 1, name: 'p23', category: 'Test', description: 'P23', sim: { simulate: { stop: 0.005, maxStep: 1e-5 } }, parts: [], wires: [], labels: [], probes: [], graphics: [] }, 'p23.bsc'));
const addBox = (pinout, title, at) => page.evaluate((pinout, title, at) => window.__bsState.C.applyOps([{ op: 'add', part: { type: 'subckt', at, p: { pinout, title } } }], 'user', { summary: 'add' }), pinout, title, at);
const dismiss = async () => { await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Not now'); b && b.click(); }); await sleep(200); };
const pinsOf = () => page.evaluate(() => window.__bsState.C.doc.peek().parts.find(p => p.type === 'subckt').pins);
const res = {};

// 1. LT5400-2: a generic box, then the symbol
await openEmpty(); await sleep(800); await dismiss();
await addBox('1:l 2:l 3:l 4:l 5:l 6:l 7:r 8:r 9:r', 'LT5400-2', [24, 16]);
await page.evaluate(() => window.__bsState.C.applyOps([{ op: 'wire', a: [10, 9], b: [17, 9] }], 'user', { summary: 'wire' }));
await sleep(800);
await shot('p23-1-before-assign'); res.before = await pinsOf();
await page.evaluate((sym, symPins) => window.__bsState.C.assignModel(window.__bsState.C.doc.peek().parts.find(p => p.type === 'subckt').id, 'LT5400-2', { params: { pinout: '1:l 2:l 3:l 4:l 5:r 6:r 7:r 8:r 9:b', title: 'LT5400-2', res: null }, symbol: { doc: sym, symPins } }), sym, symPins);
await sleep(900);
await shot('p23-2-after-assign'); res.after = await pinsOf();

// 2. a resistor network: a generic box, then its generated box with the resistors
await openEmpty(); await sleep(600); await dismiss();
await addBox('A:l B:l C:l D:l E:l F:r G:r H:r', 'RNET8', [24, 16]);
await sleep(800);
await shot('p23-3-before-network'); res.net0 = await pinsOf();
await page.evaluate(() => window.__bsState.C.assignModel(window.__bsState.C.doc.peek().parts.find(p => p.type === 'subckt').id, 'RNET8', { params: { pinout: 'A:l B:l C:l D:l E:r F:r G:r H:r', title: 'RNET8', res: '1-5 2-6 3-7 4-8' } }));
await sleep(900);
await shot('p23-4-after-network'); res.net1 = await pinsOf();
console.log(JSON.stringify(res));
console.log('errors', JSON.stringify(takeErrors()));
for (const n of ['p23-1-before-assign', 'p23-2-after-assign', 'p23-3-before-network', 'p23-4-after-network']) fs.copyFileSync(path.join('target', 'qa', n + '.png'), path.join(out, n + '.png'));
process.exit(0);
