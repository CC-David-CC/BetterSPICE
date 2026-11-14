// Screenshots of the 0.7.0 engine-gap UI: the POLY symbols (variants poly2 to poly4) and the Inspector fields for
// self-heating, the new tolerance keys and POLY.   node tools/qa/p2-engine-gaps-shots.mjs [url]
import { pathToFileURL } from 'node:url';
const lib = await import(pathToFileURL(new URL('./lib.mjs', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')).href);
const { launch, sleep } = lib;
const { browser, page, boot, shot, takeErrors } = await launch({ width: 1500, height: 950 });
await boot('', process.argv[2] ?? 'http://localhost:5371/');
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };

// grid pins of the variants (ui/src/editor/symbols/pins.ts POLYV): output pins at (0, -(n+1)) and (0, n+1), control rows -n..-1, 1..n at x = -2
const polyPins = (n, x, y) => {
  const ys = [...Array.from({ length: n }, (_, k) => k - n), ...Array.from({ length: n }, (_, k) => k + 1)];
  return [[x, y - (n + 1)], [x, y + n + 1], ...ys.map(r => [x - 2, y + r])];
};
const parts = [
  { id: 'E1', type: 'vcvs', variant: 'poly2', pins: polyPins(2, 10, 8), p: { poly: '0 0 0 0 1' } },
  { id: 'G1', type: 'vccs', variant: 'poly3', pins: polyPins(3, 26, 8), p: { poly: '0 1 1 1' } },
  { id: 'H1', type: 'ccvs', variant: 'poly2', pins: polyPins(2, 42, 8), p: { poly: '0 1000 50000' } },
  { id: 'F1', type: 'cccs', variant: 'poly4', pins: polyPins(4, 58, 8), p: { poly: '0 1 1 1 1' } },
  { id: 'E2', type: 'vcvs', pins: [[10, 24], [10, 28], [8, 25], [8, 27]], p: { gain: 2 } },
  { id: 'H2', type: 'ccvs', pins: [[26, 24], [26, 28], [24, 25], [24, 27]], p: { rt: 1000 } },
];
const doc = { bsc: 1, name: 'poly symbols', parts, wires: [], labels: [], probes: [] };
await page.evaluate(d => window.__bs.openDocJson(d, 'poly symbols'), doc);
await sleep(1200);
await page.setViewport({ width: 1500, height: 950, deviceScaleFactor: 3 });
await sleep(500);
const png = await shot('p2-poly-symbols');
await page.screenshot({ path: png.replace('.png', '-zoom.png'), clip: { x: 300, y: 190, width: 800, height: 420 } });
await page.setViewport({ width: 1500, height: 950, deviceScaleFactor: 1 });
console.log('screenshot', png);
check(takeErrors().length === 0, 'no page errors');

// Inspector fields
const fieldsDoc = { bsc: 1, name: 'fields', parts: [
  { id: 'U1', type: 'opamp', pins: [[0, 0], [0, 2], [4, 1], [2, -2], [2, 4]], p: { vos: 1e-3, vos_max: 2e-3, rth_ja: 120, cth: 0.01, tamb: 40 } },
  { id: 'D1', type: 'led', pins: [[10, 0], [10, 4]], p: { color: 'red', vf_tol: 0.15, rth_ja: 300 } },
  { id: 'E1', type: 'vcvs', pins: [[20, 0], [20, 4], [18, 1], [18, 3]], p: { gain: 1, poly: '0 1 0.5' } },
], wires: [], labels: [], probes: [] };
await page.evaluate(d => window.__bs.openDocJson(d, 'fields'), fieldsDoc);
await sleep(1000);
for (const id of ['U1', 'D1', 'E1']) {
  await page.evaluate(i => window.__bs.select([i]), id);
  await sleep(700);
  const labels = await page.evaluate(() => [...document.querySelectorAll('.insp label, .insp .lbl, .insp [class*=label]')].map(e => e.textContent.trim()).filter(Boolean));
  console.log(id, JSON.stringify(labels).slice(0, 600));
  // the fields beyond the basic ones: Model section, then "All n parameters" (a dialog)
  const hr = await page.evaluate(() => { const h = [...document.querySelectorAll('.insp *')].find(e => /^model$/i.test(e.textContent.trim()) && e.children.length === 0); const r = h?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; });
  if (hr) await page.mouse.click(hr.x, hr.y);
  await sleep(500);
  const opened = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(e => /^All \d+ parameter/.test(e.textContent.trim())); b?.click(); return !!b; });
  await sleep(900);
  check(opened, id + ': All parameters opens');
  const heads = await page.evaluate(() => [...document.querySelectorAll('[role=dialog] *, .modal *, .dlg *')].filter(e => e.children.length === 0 && /Self-heating|Accuracy|POLY|Thermal|Offset limit|Forward voltage spread|POLY coefficients/.test(e.textContent)).map(e => e.textContent.trim()).slice(0, 12));
  console.log(id, 'dialog fields:', JSON.stringify(heads));
  check(heads.length > 0, id + ': new fields listed');
  await page.screenshot({ path: lib.OUT + '/p2-insp-' + id + '.png' });
  await page.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog], .modal, .dlg')][0]; const t = [...(d?.querySelectorAll('*') ?? [])].find(e => /Self-heating|Accuracy|POLY/.test(e.textContent) && e.children.length === 0); t?.scrollIntoView({ block: 'start' }); });
  await sleep(400);
  await page.screenshot({ path: lib.OUT + '/p2-insp-' + id + '-scrolled.png' });
  await page.keyboard.press('Escape'); await sleep(400);
  }
console.log('errors', JSON.stringify(takeErrors()));
await browser.close();
process.exit(fails ? 1 : 0);
