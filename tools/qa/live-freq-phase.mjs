// A frequency edited while the live view runs keeps the waveform's phase (HB, 0.7.0): a sine of 100 Hz dragged to 200 Hz
// at t = 1.2 s (20 steps of 5 Hz, each applied as a drag, the way the Inspector slider does) has no step larger than its own
// slope. Before: sin(2 pi f t) with t of seconds moved the phase by whole turns on every value, steps of 9.5 V on a 5 V sine
// and zero crossings every 2.8 to 4.4 ms instead of 9.5 down to 5 ms. Needs a WASM pkg built with the fix.
//   node tools/qa/live-freq-phase.mjs --url http://localhost:5601/
// Prints PASS or FAIL; exit code 1 on FAIL.
import { launch, opt } from './lib.mjs';
const { browser, boot, ev, takeErrors } = await launch({ width: 1200, height: 800 });
await boot('', opt('--url', 'http://localhost:5390/'));
const doc = { bsc: 1, name: 'f', sim: { dt: 1e-4, speed: 1, start: 'rest' }, parts: [
  { id: 'V1', type: 'vsin', pins: [[10, 10], [10, 14]], p: { amp: 5, freq: 100 } },
  { id: 'R1', type: 'res', pins: [[10, 10], [16, 10]], p: { r: 1000 } },
  { id: 'G1', type: 'gnd', pins: [[10, 14]] }], wires: [[16, 10, 16, 14], [16, 14, 10, 14]], labels: [], probes: [{ label: 'V s', kind: 'v', at: [10, 10] }] };
const r = await ev(async doc => {
  const { C, S } = window.__bsState; S.pause();
  window.__bs.openDocJson(doc, 'f'); S.pause(); await new Promise(r => setTimeout(r, 400));
  const rows = [];
  S.setSpeed(1);
  for (let i = 0; i < 6; i++) await S.step(2000);
  const t0 = S.time.peek();
  // every value of the drag, then 50 single steps reading the source's node after each
  for (let k = 1; k <= 20; k++) {
    S.applyDragged(() => C.applyOps({ op: 'set', id: 'V1', key: 'freq', value: 100 + k * 5 }, 'user', { history: false }));
    for (let j = 0; j < 50; j++) { await S.step(1); rows.push([S.time.peek(), S.pointV([10, 10])]); }
  }
  const t1 = S.time.peek();
  return { t0, t1, rows };
}, doc);
const rows = r.rows; const cr = [];
for (let i = 1; i < rows.length; i++) if (rows[i - 1][1] < 0 && rows[i][1] >= 0) cr.push(rows[i][0]);
const periods = cr.slice(1).map((c, i) => c - cr[i]);
const step = Math.max(...rows.slice(1).map((x, i) => Math.abs(x[1] - rows[i][1])));
// the slope of a 200 Hz, 5 V sine over one row (rows are one step of dt <= 1e-4 s apart): 5 x 2 pi x 200 x 1e-4 = 0.63 V
const slope = 5 * 2 * Math.PI * 205 * 1e-4;
console.log(`rows ${rows.length} crossings ${cr.length} largest step ${step.toFixed(3)} V (own slope ${slope.toFixed(3)} V) periods ms ${periods.map(p => (p * 1e3).toFixed(2)).join(' ')}`);
let ok = true;
if (!(step < slope * 1.2)) { ok = false; console.log('FAIL the waveform tears at a frequency edit'); }
// the periods fall from about 9.5 ms to about 5 ms, never back up by more than 10 %
if (periods.some((p, i) => i && p > periods[i - 1] * 1.1)) { ok = false; console.log('FAIL a period went up while the frequency was raised'); }
if (!(periods[0] > 8.5e-3 && periods[periods.length - 1] < 5.6e-3)) { ok = false; console.log('FAIL the periods do not run from 9.5 to 5 ms'); }
console.log('page errors', takeErrors().slice(0, 2));
await browser.close();
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
