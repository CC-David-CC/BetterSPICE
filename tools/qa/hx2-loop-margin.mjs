// HX2-8 (1.0.0 hunt): the loop-gain view's gain margin of a loop whose phase reaches -180 degrees below the crossover.
// T = 1000 / (1 + s / w0)^3, w0 = 2 pi 1 kHz (VCVS gain 1000 and three buffered 1 k / 159 nF poles), broken at VINJ:
// margin() of MATLAB / python-control and the hand calculation give -41.94 dB at 1.732 kHz (unstable); the header said
// "none (the phase stays above -180 deg)". Against a built UI: node tools/qa/hx2-loop-margin.mjs --url http://localhost:4402/
import { launch, URL0 } from './lib.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const { browser, page, boot, takeErrors } = await launch({ width: 1600, height: 1000 });
const fails = [];
try {
  await boot('', URL0);
  const C = 1 / (2 * Math.PI * 1e6);
  // E1 out = 1000 * (REF - FB); three buffered RC poles at 1 kHz to OUT; VINJ (0 V) from OUT to FB is the break point
  const parts = [{ id: 'V1', type: 'vdc', pins: [[0, 10], [0, 14]], p: { v: 0 } }, { id: 'E1', type: 'vcvs', pins: [[10, 0], [10, 4], [0, 10], [40, 10]], p: { gain: 1000 } }];
  [[10, 14, 20], [20, 24, 30], [30, 34, null]].forEach(([a, b, e], k) => {
    parts.push({ id: `R${k + 1}`, type: 'res', pins: [[a, 0], [b, 0]], p: { r: 1000 } }, { id: `C${k + 1}`, type: 'cap', pins: [[b, 0], [b, 4]], p: { c: C } });
    if (e) parts.push({ id: `E${k + 2}`, type: 'vcvs', pins: [[e, 0], [e, 4], [b, 0], [b, 4]], p: { gain: 1 } });
  });
  parts.push({ id: 'VINJ', type: 'vdc', pins: [[34, 0], [40, 10]], p: { v: 0 } }, { id: 'RL', type: 'res', pins: [[40, 10], [40, 14]], p: { r: 1e6 } });
  [[0, 14], [10, 4], [14, 4], [20, 4], [24, 4], [30, 4], [34, 4], [40, 14]].forEach((pt, i) => parts.push({ id: `GND${i + 1}`, type: 'gnd', pins: [pt] }));
  await page.evaluate(d => { window.__bs.openDocJson(d, 'loop.bsc'); window.__bs.run('view.analysis'); }, { bsc: 1, name: 'loop', sim: { dt: 1e-6 }, parts, wires: [], labels: [], probes: [{ label: 'V OUT', kind: 'v', at: [34, 0] }], graphics: [] });
  await sleep(800);
  await page.evaluate(async () => { const A = window.__bs.A; A.setParam('loop', 'at', 'VINJ'); A.setParam('loop', 'fStart', '10'); A.setParam('loop', 'fStop', '1Meg'); A.analysisKind.value = 'loop'; await A.runCurrentAnalysis(); });
  await sleep(1000);
  const r = await page.evaluate(() => ({ err: window.__bs.A.analysisError.value, head: (document.querySelector('.nz-sum')?.innerText ?? '').replace(/\s+/g, ' ') }));
  console.log(JSON.stringify(r));
  const m = /Gain margin (-?[0-9.]+) dB at ([0-9.]+)\s*kHz/.exec(r.head.replace(/[⁠ ]/g, ''));
  if (!m || Math.abs(+m[1] + 41.94) > 0.06 || Math.abs(+m[2] - 1.732) > 0.002) fails.push(`HX2-8: header "${r.head}" does not give -41.94 dB at 1.732 kHz`);
  if (!/unstable at this gain/.test(r.head)) fails.push('HX2-8: the header does not say the loop is unstable at this gain');
  await page.screenshot({ path: (process.env.HX_SHOT || 'loop-margin.png') });
  const errs = takeErrors(); if (errs.length) fails.push('page errors: ' + errs.join(' / ').slice(0, 300));
} finally { await browser.close(); }
console.log(fails.length ? 'FAIL\n' + fails.join('\n') : 'PASS');
process.exit(fails.length ? 1 : 0);
