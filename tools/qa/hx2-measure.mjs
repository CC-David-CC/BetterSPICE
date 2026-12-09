// HX2 (1.0.0 hunt): the Measurements panel against hand calculations, and its editor. Against a built UI:
//   node tools/qa/hx2-measure.mjs --url http://localhost:4402/
// Circuit: examples/basics/rc-charge.bsc (V1 pulse 0 to 5 V, width 5 ms, period 10 ms, rise and fall 1 us; R1 1 k,
// C1 1 u: tau 1 ms), its own transient (20 ms, max step 10 us) and an AC sweep of V1 (1 Hz to 1 MHz).
// HX2-4: editing a delay measurement whose level is set (30 %) and saving it unchanged made it 0.3 %.
import { launch, URL0 } from './lib.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const { browser, page, boot, takeErrors } = await launch({ width: 1600, height: 1000 });
const fails = [];
const tau = 1e-3, E = Math.exp;
// hand calculations (the input ramp of 1 us is left out: under 0.1 % on every number below)
const peak1 = 5 * (1 - E(-5)), low1 = peak1 * E(-5), peak2 = 5 - (5 - low1) * E(-5);
const want = {
  'max': [peak2, 1e-3], 'min': [0, 0, 1e-6], 'pp': [peak2, 1e-3], 'final': [peak2 * E(-5), 0.01],
  'freq': [100, 1e-3], 'duty': [50, 1e-3], 'mean': [2.5, 2e-3], 'rms': [Math.sqrt(12.5), 2e-3],
  'at': [5 * (1 - E(-1)), 2e-3],
  'rise': [tau * (Math.log(1 / (1 - 0.9 * peak1 / 5)) - Math.log(1 / (1 - 0.1 * peak1 / 5))), 5e-3],
  'fall': [tau * (Math.log(1 / (1 - 0.9 * peak1 / 5)) - Math.log(1 / (1 - 0.1 * peak1 / 5))), 5e-3],
  'overshoot': [0, 0, 1e-6], 'settling': [-tau * Math.log((0.02 * peak1 + 5 - peak1) / 5), 5e-3],
  'ripple': [peak2 - low1, 1e-3], 'delay': [tau * Math.log(1 / (1 - 0.5 * peak2 / 5)) - 0.5e-6, 5e-3],
  'gain': [-10 * Math.log10(1 + (2 * Math.PI * 1e3 * tau) ** 2), 2e-3], 'phase': [-Math.atan(2 * Math.PI * 1e3 * tau) * 180 / Math.PI, 2e-3],
  'bw3db': [1 / (2 * Math.PI * tau), 5e-3],
  // mean(V C1^2) / mean(V in^2) over the second period (10 to 20 ms): the integrals of the two exponentials
  'efficiency': [100 * ((125 - 10 * (5 - low1) * (1 - E(-5)) + (5 - low1) ** 2 * (1 - E(-10)) / 2 + peak2 ** 2 * (1 - E(-10)) / 2) / 10) / 12.5, 3e-3],
  // the three-pole loop below: 1000 / (1 + s / w0)^3, w0 = 2 pi 1 kHz
  'ugf': [1e3 * Math.sqrt(99), 3e-3], 'pm': [180 - 3 * Math.atan(Math.sqrt(99)) * 180 / Math.PI, 3e-3], 'gm': [-20 * Math.log10(1000 / 8), 3e-3],
  'bw3': [1e3 * Math.sqrt(2 ** (1 / 3) - 1), 5e-3],
};
const defs = [
  { name: 'max', kind: 'max', signal: 'V C1' }, { name: 'min', kind: 'min', signal: 'V C1' }, { name: 'pp', kind: 'pp', signal: 'V C1' },
  { name: 'final', kind: 'final', signal: 'V C1' }, { name: 'freq', kind: 'freq', signal: 'V in' }, { name: 'duty', kind: 'duty', signal: 'V in' },
  { name: 'mean', kind: 'mean', signal: 'V in' }, { name: 'rms', kind: 'rms', signal: 'V in' }, { name: 'at', kind: 'at', signal: 'V C1', at: 1e-3 },
  { name: 'rise', kind: 'rise', signal: 'V C1', from: 0, to: 5e-3 }, { name: 'fall', kind: 'fall', signal: 'V C1', from: 5e-3, to: 10e-3 },
  { name: 'overshoot', kind: 'overshoot', signal: 'V C1', from: 0, to: 5e-3 }, { name: 'settling', kind: 'settling', signal: 'V C1', from: 0, to: 5e-3 },
  { name: 'ripple', kind: 'ripple', signal: 'V C1', from: 10e-3 }, { name: 'delay', kind: 'delay', signal: 'V in', signal2: 'V C1' },
  { name: 'efficiency', kind: 'efficiency', signal: '"V C1"*"V C1"', signal2: '"V in"*"V in"', from: 10e-3, to: 20e-3 },
  { name: 'gain', kind: 'gain', signal: 'V C1', at: 1e3 }, { name: 'phase', kind: 'phase', signal: 'V C1', at: 1e3 }, { name: 'bw3db', kind: 'bw3db', signal: 'V C1' },
];
// the values the table shows, read back as numbers (eng prefixes)
const PFX = { f: 1e-15, p: 1e-12, n: 1e-9, 'µ': 1e-6, u: 1e-6, m: 1e-3, '': 1, k: 1e3, M: 1e6, G: 1e9 };
const num = txt => { const m = /(-?[0-9.]+)\s*([fpnµumkMG]?)/.exec(txt.replace(/[⁠  ]/g, ' ')); return m ? +m[1] * PFX[m[2]] : NaN; };
try {
  await boot('', URL0);
  await page.evaluate(async () => { await window.__bs.openExamplePath('basics/rc-charge.bsc'); window.__bs.run('view.split'); });
  await sleep(800);
  await page.evaluate(d => window.__bsState.C.applyOps({ op: 'doc', key: 'measurements', value: d }, 'user', { summary: 'qa' }), defs);
  for (const kind of ['tran', 'ac']) {
    await page.evaluate(async (kind) => { const A = window.__bs.A; if (kind === 'ac') { A.setParam('ac', 'source', 'V1'); A.setParam('ac', 'fStart', '1'); A.setParam('ac', 'fStop', '1Meg'); A.setParam('ac', 'ppd', '50'); } A.analysisKind.value = kind; await A.runCurrentAnalysis(); }, kind);
    await sleep(800);
    await page.evaluate(async () => { const t = document.querySelector('.ms .ms-t'); if (t && t.getAttribute('aria-expanded') === 'false') { t.click(); await new Promise(r => setTimeout(r, 300)); } });  // the Measurements panel starts closed
    const rows = await page.evaluate(() => [...document.querySelectorAll('.ms-tab tbody tr')].map(tr => [tr.querySelector('td')?.textContent.trim(), tr.querySelector('td.ms-val')?.textContent.trim()]));
    for (const [name, txt] of rows) {
      if (!want[name] || !txt || /^–/.test(txt) && /Applies to/.test(txt)) continue;
      if (/Applies to/.test(txt)) continue;
      const [w, rel, abs = 0] = want[name], v = num(txt);
      const ok = Math.abs(v - w) <= Math.max(abs, Math.abs(w) * rel) + Math.abs(w) * 5e-3; // the table shows 3 digits
      console.log(`${kind} ${name.padEnd(10)} table ${txt.padEnd(14)} hand ${w.toPrecision(5)} ${ok ? 'ok' : 'WRONG'}`);
      if (!ok) fails.push(`${name}: table ${txt}, hand ${w.toPrecision(5)}`);
    }
  }
  // ugf, phase and gain margin on a three-pole loop: V1 -> E1 (gain 1000) -> three RC sections (1 k, 159 nF: 1 kHz),
  // buffered by unity-gain VCVS (pins coincide: no wires)
  {
    const C = 1 / (2 * Math.PI * 1e6), parts = [{ id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 0 } }, { id: 'E1', type: 'vcvs', pins: [[10, 0], [10, 4], [0, 0], [0, 4]], p: { gain: 1000 } }];
    [[10, 14, 20], [20, 24, 30], [30, 34, null]].forEach(([a, b, e], k) => {
      parts.push({ id: `R${k + 1}`, type: 'res', pins: [[a, 0], [b, 0]], p: { r: 1000 } }, { id: `C${k + 1}`, type: 'cap', pins: [[b, 0], [b, 4]], p: { c: C } });
      if (e) parts.push({ id: `E${k + 2}`, type: 'vcvs', pins: [[e, 0], [e, 4], [b, 0], [b, 4]], p: { gain: 1 } });
    });
    [0, 10, 14, 20, 24, 30, 34].forEach((x, i) => parts.push({ id: `GND${i + 1}`, type: 'gnd', pins: [[x, 4]] }));
    const doc = { bsc: 1, name: 'Three-pole loop', sim: { dt: 1e-6 }, parts, wires: [], labels: [], probes: [{ label: 'V OUT', kind: 'v', at: [34, 0] }], graphics: [],
      measurements: [{ name: 'ugf', kind: 'ugf', signal: 'V OUT' }, { name: 'pm', kind: 'phase_margin', signal: 'V OUT' }, { name: 'gm', kind: 'gain_margin', signal: 'V OUT' }, { name: 'bw3', kind: 'bw3db', signal: 'V OUT' }] };
    await page.evaluate(d => { window.__bs.openDocJson(d, 'three-pole.bsc'); }, doc);
    await sleep(600);
    await page.evaluate(async () => { const A = window.__bs.A; A.setParam('ac', 'source', 'V1'); A.setParam('ac', 'fStart', '10'); A.setParam('ac', 'fStop', '1Meg'); A.setParam('ac', 'ppd', '50'); A.analysisKind.value = 'ac'; await A.runCurrentAnalysis(); });
    await sleep(600);
    await page.evaluate(async () => { const t = document.querySelector('.ms .ms-t'); if (t && t.getAttribute('aria-expanded') === 'false') { t.click(); await new Promise(r => setTimeout(r, 300)); } });  // the Measurements panel starts closed
    const rows = await page.evaluate(() => [...document.querySelectorAll('.ms-tab tbody tr')].map(tr => [tr.querySelector('td')?.textContent.trim(), tr.querySelector('td.ms-val')?.textContent.trim()]));
    for (const [name, txt] of rows) {
      const [w, rel] = want[name], v = num(txt), ok = Math.abs(v - w) <= Math.abs(w) * (rel + 5e-3);
      console.log(`loop ${name.padEnd(10)} table ${txt.padEnd(14)} hand ${w.toPrecision(5)} ${ok ? 'ok' : 'WRONG'}`);
      if (!ok) fails.push(`${name}: table ${txt}, hand ${w.toPrecision(5)}`);
    }
    await page.evaluate(async () => { await window.__bs.openExamplePath('basics/rc-charge.bsc'); });
    await sleep(600);
  }
  // HX2-4: Add a delay at 30 %, Edit, Save unchanged: still 30 %
  await page.evaluate(() => { const A = window.__bs.A; A.analysisKind.value = 'tran'; return A.runCurrentAnalysis(); });
  await sleep(600);
  await page.evaluate(() => window.__bsState.C.applyOps({ op: 'doc', key: 'measurements', value: [{ name: 'd30', kind: 'delay', signal: 'V in', signal2: 'V C1', level: 0.3 }] }, 'user', { summary: 'qa' }));
  await sleep(300);
  const click = (sel, t) => page.evaluate((sel, t) => { const b = [...document.querySelectorAll(sel)].find(x => x.textContent.trim() === t); b?.click(); return !!b; }, sel, t);
  await click('.ms-tab button', 'Edit'); await sleep(300);
  const shown = await page.evaluate(() => [...document.querySelectorAll('.ms-ed label')].find(x => x.textContent.startsWith('Level'))?.querySelector('input').value);
  await click('.ms-ed button', 'Save'); await sleep(300);
  const lvl = await page.evaluate(() => window.__bsState.C.root.peek().measurements[0].level);
  console.log('delay level 0.3: the editor shows', JSON.stringify(shown), '; after Save', lvl);
  if (shown !== '30' || lvl !== 0.3) fails.push(`HX2-4: delay level 30 %: Edit showed "${shown}", Save stored ${lvl}`);
  const errs = takeErrors(); if (errs.length) fails.push('page errors: ' + errs.join(' / ').slice(0, 300));
} finally { await browser.close(); }
console.log(fails.length ? 'FAIL\n' + fails.join('\n') : 'PASS');
process.exit(fails.length ? 1 : 0);
