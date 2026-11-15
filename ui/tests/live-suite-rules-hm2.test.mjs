// Beta hunt HM2: two rules of the live-vs-Simulate suite (tools/qa/live/lib.mjs), in closed form.
// HM2-5 (HL8): a pulse source that starts no second period in the run (a power-on step: colpitts-oscillator-bjt's VCC, period
// 20 s in a 60 us run) is not a periodic drive, so a free oscillation it powers is judged as an oscillator.
// HM2-6: an oscillating signal is compared by its mean over whole periods as well as its period, duty and amplitude, so an
// error that only moves its DC level fails.
// Run: node --test ui/tests/live-suite-rules-hm2.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const L = await import(pathToFileURL(path.join(here, '..', '..', 'tools', 'qa', 'live', 'lib.mjs')).href);

const vp = (p) => ({ id: 'V1', type: 'vpulse', pins: [[0, 0], [0, 4]], p });

test('HM2-5: a pulse that does not repeat in the run is a step, not a periodic drive', () => {
  const powerOn = { parts: [vp({ v1: 0, v2: 9, rise: 1e-6, fall: 1e-6, width: 10, period: 20 })] };
  assert.equal(L.hasDrive(powerOn, 6e-5), false);
  assert.equal(L.driveOf(powerOn, 6e-5, null), null);
  // the same source repeating within the run is a drive
  assert.equal(L.hasDrive({ parts: [vp({ v1: 0, v2: 9, width: 1e-6, period: 1e-5 })] }, 6e-5), true);
  // a delay that puts the second period past the stop
  assert.equal(L.hasDrive({ parts: [vp({ delay: 5e-5, width: 1e-6, period: 2e-5 })] }, 6e-5), false);
  // no stop given: as before, every pulse source with a period is a drive
  assert.equal(L.hasDrive(powerOn), true);
  // a power-on pulse beside a periodic source leaves that source's period as the drive's
  const d = L.driveOf({ parts: [vp({ v1: 0, v2: 9, rise: 1e-6, width: 10, period: 20 }), { ...vp({ width: 2e-6, period: 1e-5 }), id: 'V2' }] }, 6e-5, null);
  assert.equal(d.W, 1e-5);
  // the free oscillation of a powered-up circuit is an oscillator
  const t = [], v = [];
  for (let k = 0; k <= 6000; k++) { t.push(k * 1e-8); v.push(Math.sin(2 * Math.PI * 1e6 * k * 1e-8)); }
  assert.equal(L.classify('V(OUT)', t, v, 6e-5, 1e-8, powerOn), 'oscillator');
});

test('HM2-6: an oscillating signal moved only in its DC level fails, the same signal passes', () => {
  const run = (off, f = 1e6, a = 1) => {
    const t = [], v = [];
    for (let k = 0; k <= 6000; k++) { const x = k * 1e-8; t.push(x); v.push(off + a * Math.sin(2 * Math.PI * f * x)); }
    return { t, s: { 'V(OUT)': v } };
  };
  const doc = { parts: [] };
  const ref = run(0);
  const m = L.oscMetrics(ref.t, ref.s['V(OUT)'], 6e-5);
  assert.ok(Math.abs(m.mean) < 1e-3, `mean ${m.mean}`);
  assert.ok(Math.abs(L.oscMetrics(ref.t, run(0.3).s['V(OUT)'], 6e-5).mean - 0.3) < 1e-3);
  const same = L.compareSignal('V(OUT)', ref, run(0), 6e-5, 1e-8, L.TOL.js, doc, 1e-8);
  assert.equal(same.cls, 'oscillator');
  assert.equal(same.ok, true, JSON.stringify(same));
  // 3 % of the 2 V swing up: period, duty and amplitude unchanged, the mean 0.03 of the scale > 0.02
  const up = L.compareSignal('V(OUT)', ref, run(0.06), 6e-5, 1e-8, L.TOL.js, doc, 1e-8);
  assert.equal(up.cls, 'oscillator');
  assert.equal(up.ok, false);
  assert.ok(up.fails.some(f => /^mean /.test(f)), JSON.stringify(up.fails));
  // 1 % of the swing stays within the limit
  assert.equal(L.compareSignal('V(OUT)', ref, run(0.02), 6e-5, 1e-8, L.TOL.js, doc, 1e-8).ok, true);
});
