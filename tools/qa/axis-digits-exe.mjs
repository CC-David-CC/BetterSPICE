// Axis tick labels and readout digits of the Analysis plot on a signal near 15 V that moves by microvolts (owner, 0.8.0:
// zoomed into an OPA2990 output the Y ticks all read "79922634 V", the cursor showed 15.06 V and 15.05 V).
//   python tools/qa/real-exe.py --exe <harness exe> --scratch <dir> [--identifier I --port P] -- node tools/qa/axis-digits-exe.mjs
//   or against a dev server: node tools/qa/axis-digits-exe.mjs --url http://localhost:5173/
// Screenshots go to $BS_SHOTS (default target/qa) as axis-digits-*.png. Checks need the canvas data-yticks / data-xticks
// attributes (the labels as drawn); an older build only gets the screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './lib.mjs';
import { open } from './qa-target.mjs';

const SHOTS = process.env.BS_SHOTS || 'target/qa';
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { page, boot, close } = await open({ width: 1600, height: 1000 });
const ev = (fn, ...a) => page.evaluate(fn, ...a);
await boot();
const shot = name => page.screenshot({ path: path.join(SHOTS, `axis-digits-${name}.png`) });
const src = (id, x, label, p) => [
  { id, type: 'vsin', pins: [[x, 0], [x, 4]], p },
  { id: 'R' + id, type: 'res', pins: [[x, 0], [x + 6, 0]], p: { r: 1000 } },
  { id: 'G' + id, type: 'gnd', pins: [[x, 4]] }];
const doc = (name, list) => ({ bsc: 1, name, sim: { dt: 1e-6, speed: 1e-3, vRange: 20, simulate: { stop: 2e-4, maxStep: 2e-7 } },
  parts: list.flatMap(([id, x, , p]) => src(id, x, null, p)), wires: [],
  labels: list.map(([, x, label]) => ({ name: label, at: [x + 6, 0] })),
  probes: list.map(([, x, label]) => ({ label: 'V ' + label, kind: 'v', at: [x + 6, 0] })) });
const ticks = () => page.evaluate(() => { const c = document.querySelector('canvas[aria-label="Waveform plot"]'); return c ? { y: c.dataset.yticks ?? null, x: c.dataset.xticks ?? null, yr: c.dataset.yr, vx: c.dataset.vx } : null; });
const waitIdle = async () => { for (let i = 0; i < 300 && await ev(() => window.__bs.A.analysisBusy.value); i++) await sleep(200); await sleep(1000); };
const distinct = labels => labels.length >= 2 && new Set(labels).size === labels.length;
const parsed = s => { try { return JSON.parse(s); } catch { return null; } };

const run = async (name, list) => {
  await ev(async (d, n) => { await window.__bs.openDocJson(d, n); window.__bs.run('view.schematic'); }, doc(name, list), name);
  await sleep(1200);
  await ev(() => window.__bs.run('sim.simulate'));
  await waitIdle();
  await ev(() => window.__bs.run('view.analysis')); await sleep(1200);
};
const zoomBox = async (x0, x1) => {
  const c = await page.$('canvas[aria-label="Waveform plot"]'); const b = await c.boundingBox();
  await page.mouse.move(b.x + b.width * x0, b.y + b.height * 0.5); await page.mouse.down();
  await page.mouse.move(b.x + b.width * (x0 + x1) / 2, b.y + b.height * 0.5, { steps: 4 });
  await page.mouse.move(b.x + b.width * x1, b.y + b.height * 0.5, { steps: 4 }); await page.mouse.up(); await sleep(900);
};
const report = async (tag) => {
  const t = await ticks(); console.log(tag, JSON.stringify(t));
  const y = parsed(t?.y), x = parsed(t?.x);
  if (y) for (const [i, pane] of y.entries()) check(distinct(pane.labels), `${tag}: Y tick labels of pane ${i + 1} differ`, JSON.stringify(pane));
  if (x) check(distinct(x.labels), `${tag}: X tick labels differ`, JSON.stringify(x));
  return { y, x };
};

// 1. microvolts on 15 V: 15.0579922634 V + 5 uV sine, the owner's upper pane
await run('uV on 15 V', [['V1', 0, 'OUT_A', { offset: 15.0579922634, amp: 5e-6, freq: 1e4 }]]);
await shot('1-uv'); await report('uV');
// 2. a fraction of a nanovolt on 15 V (below the 12 digits of the old labels)
await run('nV on 15 V', [['V1', 0, 'OUT_C', { offset: 15.0579922634, amp: 2e-10, freq: 1e4 }]]);
await shot('2-nv'); await report('nV');
// 3. two outputs 15.06 V and 15.05 V, zoomed in time far enough for the x ticks to need digits
await run('two outputs', [['V1', 0, 'OUT_A', { offset: 15.0579922634, amp: 5e-6, freq: 1e4 }], ['V2', 12, 'OUT_B', { offset: 15.0512, amp: 1e-3, freq: 1e4 }]]);
await shot('3-two');
for (let k = 0; k < 4; k++) await zoomBox(0.45, 0.47);
await shot('4-two-zoomed'); await report('x-zoom');
// 4. the readout digits setting: the playhead at 100 us (typed in Go to), chips at Auto, then + + (6 digits) with real clicks
await page.evaluate(() => document.querySelector('canvas[aria-label="Waveform plot"]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
await sleep(500);
await page.click('#ws-time', { clickCount: 3 }); await page.keyboard.type('100u'); await page.keyboard.press('Enter'); await sleep(700);
const chips = () => page.evaluate(() => [...document.querySelectorAll('.wave-legend .tr-chip b')].map(e => e.textContent.replace(/\u2060/g, '')));
const ctl = await page.$('.wave-legend .dig-ctl');
check(!!ctl, 'the Analysis legend strip has the Digits control');
const auto = await chips(); console.log('chips Auto', JSON.stringify(auto));
check(auto.length === 2 && auto.every(t => /^15\.\d\d\sV$/.test(t)), 'Auto: chips show 4 digits', JSON.stringify(auto));
if (ctl) {
  await page.click('.wave-legend .dig-ctl button[aria-label="More digits"]'); await sleep(300);
  await page.click('.wave-legend .dig-ctl button[aria-label="More digits"]'); await sleep(500);
  const d = await ev(() => window.__bs.readDigits?.value);
  const six = await chips(); console.log('chips 6', JSON.stringify(six), 'digits', d);
  check(d === 6 && six.length === 2 && six.every(t => /^15\.\d{4}\sV$/.test(t)) && six[0] !== six[1], '+ + gives 6 digits in the chips (15.0xxx V)', JSON.stringify(six));
  const c = await page.$('canvas[aria-label="Waveform plot"]'); const bb = await c.boundingBox();
  await page.mouse.move(bb.x + bb.width * 0.3, bb.y + bb.height * 0.5); await sleep(600);
  const tip = await page.evaluate(() => [...document.querySelectorAll('.wave-tip:not(.pinned) .wt-row b')].map(e => e.textContent.replace(/\u2060/g, '')));
  console.log('hover tip', JSON.stringify(tip));
  check(tip.length > 0 && tip.every(t => /^15\.\d{4}\sV/.test(t)), 'the hover readout shows 6 digits', JSON.stringify(tip));
  await shot('5-digits-6');
  // the Split view and the live scope show the same control
  await ev(() => window.__bs.run('view.split')); await sleep(1200);
  await shot('6-split');
  // the live scope (schematic view, Scope tab): the same setting, its own control, the chips and the Y ticks of 15 V + 5 uV
  await ev(() => { window.__bs.run('view.schematic'); window.__bs.run('view.scope'); window.__bsState.S.play(); }); await sleep(2500);
  await ev(() => window.__bs.pause()); await sleep(800);
  const scopeCtl = await page.$('.scope .scope-h .dig-ctl');
  check(!!scopeCtl, 'the scope toolbar has the Digits control');
  const sc = () => page.evaluate(() => [...document.querySelectorAll('.sp-legend .tr-chip b')].map(e => e.textContent.replace(/⁠/g, '')));
  const scChips = await sc(); console.log('scope chips', JSON.stringify(scChips));
  check(scChips.length === 2 && scChips.every(t => /^15\.\d{4}\sV$/.test(t)), 'the scope chips follow the same setting (6 digits)', JSON.stringify(scChips));
  const st = await page.evaluate(() => { const c = document.querySelector('.sp-plot canvas[aria-label="Waveform plot"]'); return c ? { y: c.dataset.yticks, x: c.dataset.xticks } : null; });
  console.log('scope ticks', JSON.stringify(st));
  for (const [i, pane] of (parsed(st?.y) ?? []).entries()) check(distinct(pane.labels), `scope: Y tick labels of pane ${i + 1} differ`, JSON.stringify(pane));
  await shot('7-scope');
  await ev(() => window.__bs.run('view.analysis')); await sleep(800);
  await page.click('.wave-legend .dig-ctl .dig-v'); await sleep(400);
  check(await ev(() => window.__bs.readDigits?.value) === 0, 'a click on the number goes back to Auto');
}
await close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
