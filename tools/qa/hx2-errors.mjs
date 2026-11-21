// HX2-6 (1.0.0 hunt): a failed run is worded by its error, not by a warning listed before it. A current source into a
// resistor whose other pin is open: the engine says "R1 pin 2 is not connected" (warning) and "I1 has no DC path for its
// current" (the error). The operating point said only the warning ("Wire R1 pin 2 ... or delete the part": deleting R1
// leaves the run failing). Against a built UI: node tools/qa/hx2-errors.mjs --url http://localhost:4402/
import { launch, URL0 } from './lib.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const { browser, page, boot } = await launch({ width: 1600, height: 1000 });
const fails = [];
try {
  await boot('', URL0);
  const parts = [{ id: 'I1', type: 'idc', pins: [[0, 4], [0, 0]], p: { i: 1e-3 } }, { id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 1000 } }, { id: 'V1', type: 'vdc', pins: [[8, 0], [8, 4]], p: { v: 1 } }, { id: 'R2', type: 'res', pins: [[8, 0], [8, 4]], p: { r: 1000 } }, { id: 'G', type: 'gnd', pins: [[0, 4]] }, { id: 'G2', type: 'gnd', pins: [[8, 4]] }];
  await page.evaluate(d => { window.__bs.openDocJson(d, 'isrc-open.bsc'); window.__bs.run('view.split'); }, { bsc: 1, name: 'isrc open', sim: { dt: 1e-6 }, parts, wires: [], labels: [], probes: [{ label: 'V top', kind: 'v', at: [0, 0] }], graphics: [] });
  await sleep(1000);
  for (const [kind, params] of [['op', {}], ['dc', { source: 'V1', start: '0', stop: '1', step: '0.1' }], ['ac', { source: 'V1', fStart: '1', fStop: '1k', ppd: '5' }], ['tran', { stop: '1m', maxStep: '10u' }]]) {
    const err = await page.evaluate(async (kind, params) => { const A = window.__bs.A; for (const [k, v] of Object.entries(params)) A.setParam(kind, k, v); A.analysisKind.value = kind; await A.runCurrentAnalysis(); return A.analysisError.value ? String(A.analysisError.value) : null; }, kind, params);
    console.log(kind.padEnd(5), err?.slice(0, 160));
    if (!err || !/no DC path/.test(err)) fails.push(`${kind}: "${err?.slice(0, 120)}" does not name the error (I1 has no DC path)`);
  }
} finally { await browser.close(); }
console.log(fails.length ? 'FAIL\n' + fails.join('\n') : 'PASS');
process.exit(fails.length ? 1 : 0);
