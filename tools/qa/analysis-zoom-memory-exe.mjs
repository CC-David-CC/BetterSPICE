// The Analysis plot remembers its zoom (x window and each chart's y range) per analysis tab and per view mode while the
// result is open: zoom the transient, switch to the AC tab and back, to the Split view and back, the one-pane-per-unit
// toggle off and on: each comes back exactly as left. A new Simulate run over the same span keeps the zoom.
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> -- node tools/qa/analysis-zoom-memory-exe.mjs
// Screenshots go to $BS_SHOTS (default target/qa) as zoom-memory-*.png.
import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep } from './real-exe-lib.mjs';

const SHOTS = process.env.BS_SHOTS || 'target/qa';
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { browser, page, ev, log } = await connect();
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 60000 });
await sleep(1500);
const shot = name => page.screenshot({ path: path.join(SHOTS, `zoom-memory-${name}.png`) });

const doc = { bsc: 1, name: 'zoom memory', sim: { dt: 1e-6, speed: 1e-3, vRange: 10, simulate: { stop: 0.005, maxStep: 5e-6 }, ac: { source: 'V1', fStart: 10, fStop: 1e6 } }, parts: [
  { id: 'V1', type: 'vsquare', pins: [[10, 10], [10, 14]], p: { vlo: 0, vhi: 5, freq: 1000, duty: 0.5 } },
  { id: 'R1', type: 'res', pins: [[10, 10], [16, 10]], p: { r: 1000 } },
  { id: 'C1', type: 'cap', pins: [[16, 10], [16, 14]], p: { c: 1e-7 } },
  { id: 'G1', type: 'gnd', pins: [[10, 14]] }],
  wires: [[10, 14, 16, 14]], labels: [{ name: 'OUT', at: [16, 10] }],
  probes: [{ label: 'V OUT', kind: 'v', at: [16, 10] }, { label: 'I R1', kind: 'i', part: 'R1' }] };

// the plot's axes as drawn: the x window and each chart's y range (canvas data attributes)
const axes = () => page.evaluate(() => { const c = document.querySelector('canvas[aria-label="Waveform plot"]'); return c ? { vx: c.dataset.vx, yr: c.dataset.yr } : null; });
const waitIdle = async () => { for (let i = 0; i < 300 && await ev(() => window.__bs.A.analysisBusy.value); i++) await sleep(200); await sleep(1000); };
const mode = async m => { await ev(m => window.__bs.run('view.' + m), m); await sleep(900); };
const tab = async k => { await ev(k => { window.__bs.A.analysisKind.value = k; }, k); await sleep(900); };

await ev(async d => { await window.__bs.openDocJson(d, 'zoom memory'); window.__bs.run('view.schematic'); window.__bsState.S.play(); }, doc);
await sleep(1500);
await ev(async () => { const A = window.__bs.A; A.analysisKind.value = 'ac'; await A.runCurrentAnalysis(); });
await waitIdle();
await ev(() => window.__bs.run('sim.simulate'));
await waitIdle();
await mode('analysis');
const full = await axes();
console.log('full', JSON.stringify(full));

// zoom: a box drag over the middle of the first chart (x and that chart's y); `f` moves the box so each zoom differs
const zoomBox = async (f = 0) => {
  await ev(() => window.__bs.run('view.analysis')); await sleep(700);
  await page.evaluate(() => document.querySelector('canvas[aria-label="Waveform plot"]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await sleep(500);
  const c = await page.$('canvas[aria-label="Waveform plot"]');
  const b = await c.boundingBox();
  await page.mouse.move(b.x + b.width * (0.3 + f), b.y + b.height * 0.12);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * (0.4 + f), b.y + b.height * 0.2, { steps: 5 });
  await page.mouse.move(b.x + b.width * (0.5 + f), b.y + b.height * 0.3, { steps: 5 });
  await page.mouse.up();
  await sleep(800);
  return axes();
};
const same = (a, z) => !!a && a.vx === z.vx && a.yr === z.yr;

let zoomed = await zoomBox();
console.log('zoomed', JSON.stringify(zoomed));
check(zoomed && zoomed.vx !== full.vx, 'the box zoom changed the x window', JSON.stringify({ full, zoomed }));
await shot('1-zoomed');
await tab('ac');
const ac = await axes();
await shot('2-ac-tab');
await tab('tran');
let a = await axes();
check(same(a, zoomed), 'Transient tab -> AC tab -> Transient tab: the zoom is as left', JSON.stringify({ zoomed, ac, back: a }));
await shot('3-back-from-ac');

zoomed = await zoomBox(0.05);
await mode('split');
const sp = await axes();
await shot('4-split');
await mode('analysis');
a = await axes();
check(same(a, zoomed), 'Analysis view -> Split view -> Analysis view: the zoom is as left', JSON.stringify({ zoomed, split: sp, back: a }));
await shot('5-back-from-split');

zoomed = await zoomBox(0.1);
await page.evaluate(() => document.querySelector('button[aria-label="One pane per unit"]').click()); await sleep(700);
const one = await axes();
await page.evaluate(() => document.querySelector('button[aria-label="One pane per unit"]').click()); await sleep(700);
a = await axes();
check(same(a, zoomed), 'one pane per unit off and on: the zoom is as left', JSON.stringify({ zoomed, onePane: one, back: a }));

// a new run over the same span keeps the zoom
zoomed = await zoomBox(0.15);
await ev(() => window.__bs.run('sim.simulate'));
await waitIdle();
await mode('analysis');
a = await axes();
check(a && a.vx === zoomed.vx, 'a new Simulate run over the same span keeps the x window', JSON.stringify({ zoomed, rerun: a }));
await shot('6-after-rerun');

console.log('errors', log.errors.filter(e => !/favicon/.test(e)).slice(0, 5));
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await browser.disconnect?.();
process.exit(fails ? 1 : 0);
