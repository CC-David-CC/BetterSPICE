// P13 Real part symbols: whole-window screenshots (1600x1000) of a library part drawn with its LTspice symbol (the symbol the app
// gets from the .asy; read from D:/BetterSPICE-temp/agents/ps13/lt5400-sym.json, made by
// `P13_DUMP=<file> cargo test -p bs-import --test modelsym`) and of a generated symbol (names from the model, supply top, ground bottom,
// input left, output right, the no-connect pins left out). Start the UI first (cd ui && npx vite --port 4391), then:
//   node tools/qa/p13-shots.mjs --url http://localhost:4391/ --sym <lt5400-sym.json>
import fs from 'node:fs';
import path from 'node:path';
import { launch, opt, sleep, root } from './lib.mjs';

const out = path.join(root, 'design-previews', 'mockups-120', 'build');
fs.mkdirSync(out, { recursive: true });
const dump = JSON.parse(fs.readFileSync(opt('--sym', 'D:/BetterSPICE-temp/agents/ps13/lt5400-sym.json'), 'utf8'));
const OPAMP_P = { gain: 200000, gbw: 3000000, slew: 13000000, rail: 1.5, rout: 50 };

// LT5400-1 as the feedback resistors of an inverting amplifier (the approved screen p13-2): U1 at (24, 16), the pins where the .asy has them
function lt5400Doc() {
  const pins = [[21, 13], [21, 15], [21, 17], [21, 19], [27, 19], [27, 17], [27, 15], [27, 13], [24, 21]];
  const wires = [[8, 13, 21, 13], [27, 13, 30, 13], [27, 15, 30, 15], [30, 13, 30, 8], [30, 8, 34, 8], [21, 15, 18, 15], [18, 15, 18, 4], [18, 4, 44, 4], [44, 4, 44, 9], [40, 9, 44, 9], [24, 21, 24, 24], [8, 17, 8, 19], [32, 10, 34, 10], [44, 13, 44, 14]];
  return {
    bsc: 1, name: 'Inverting amplifier with an LT5400 resistor pair', category: 'Op-amp circuits', description: 'Unity-gain inverting stage.', sim: { simulate: { stop: 0.005, maxStep: 1e-5 } },
    parts: [
      { id: 'V1', type: 'vsin', pins: [[8, 13], [8, 17]], p: { amp: 0.5, freq: 1000 } }, { id: 'GND1', type: 'gnd', pins: [[8, 19]] },
      { id: 'U1', type: 'subckt', pins, symbol: dump.symbol.id, symPins: dump.symPins, p: { title: 'LT5400-1', model: 'LT5400-1', pinout: '1:l 2:l 3:l 4:l 5:r 6:r 7:r 8:r 9:b' } },
      { id: 'U2', type: 'opamp', variant: '3pin', pins: [[34, 10], [34, 8], [40, 9]], p: OPAMP_P }, { id: 'GND2', type: 'gnd', pins: [[32, 10]] },
      { id: 'RL', type: 'res', pins: [[44, 9], [44, 13]], p: { r: 10000 } }, { id: 'GND3', type: 'gnd', pins: [[44, 14]] }, { id: 'GND4', type: 'gnd', pins: [[24, 24]] },
    ],
    wires, labels: [], probes: [], symbols: { [dump.symbol.id]: dump.symbol }, graphics: [],
  };
}
// a 3.3 V LDO (AP2112K style): the pinout string is what icPinout gives for VIN, NC, VOUT, GND, EN, NC; U1 at (24, 14)
function ldoDoc() {
  return {
    bsc: 1, name: 'AP2112K 3.3 V regulator', category: 'Linear regulators', description: 'A 3.3 V LDO from 5 V.', sim: { simulate: { stop: 0.005, maxStep: 1e-5 } },
    parts: [
      { id: 'V1', type: 'vdc', pins: [[6, 9], [6, 13]], p: { v: 5 } }, { id: 'GND1', type: 'gnd', pins: [[6, 13]] },
      { id: 'CIN', type: 'cap', pins: [[12, 9], [12, 13]], p: { c: 1e-6 } }, { id: 'GND2', type: 'gnd', pins: [[12, 13]] },
      { id: 'U1', type: 'subckt', pins: [[24, 10], [24, 12], [29, 14], [24, 18], [19, 14], [24, 13]], p: { title: 'AP2112K-3.3', model: 'AP2112K-3.3', pinout: 'VIN:t NC:n VOUT:r GND:b EN:l NC_2:n' } },
      { id: 'COUT', type: 'cap', pins: [[36, 14], [36, 18]], p: { c: 1e-6 } }, { id: 'GND3', type: 'gnd', pins: [[36, 18]] },
      { id: 'RL', type: 'res', pins: [[42, 14], [42, 18]], p: { r: 66 } }, { id: 'GND4', type: 'gnd', pins: [[42, 18]] }, { id: 'GND5', type: 'gnd', pins: [[24, 20]] },
    ],
    wires: [[6, 9, 24, 9], [24, 9, 24, 10], [19, 14, 16, 14], [16, 14, 16, 9], [29, 14, 42, 14], [24, 18, 24, 20]],
    labels: [], probes: [], graphics: [],
  };
}

const { page, boot, shot, takeErrors } = await launch({ width: 1600, height: 1000 });
await boot();
const save = async name => { const p = await shot(name); fs.copyFileSync(p, path.join(out, name + '.png')); };
await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Schematic'); b && b.click(); }); await sleep(400);
const results = {};
for (const [n, doc] of [['p13-lt5400-symbol', lt5400Doc()], ['p13-ldo-generated', ldoDoc()]]) {
  await page.evaluate(d => window.__bs.openDocJson(d, 'p13.bsc'), doc); await sleep(1200);
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Not now'); b && b.click(); }); await sleep(200);
  // every pin of U1 as the app holds it, and the pins the file said: nothing moved
  results[n] = await page.evaluate(() => { const u = window.__bsState.C.doc.peek().parts.find(p => p.id === 'U1'); return u.pins; });
  await shot(n);
  await save(n);
}
console.log(JSON.stringify(results));
console.log('errors', JSON.stringify(takeErrors()));
process.exit(0);
