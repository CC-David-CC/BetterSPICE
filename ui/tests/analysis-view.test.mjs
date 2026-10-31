// Analysis view plot options (ui/src/panels/analysis/view-options.ts, scope/trace-stats.ts). Run: node --test ui/tests/analysis-view.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { applyTraceOv, canOverlay, planPanes, autoRangeOf, scaleRanges, statCols, statRows, EMPTY_OV } = await import('../src/panels/analysis/view-options.ts');
const { windowIdx, traceStats } = await import('../src/panels/scope/trace-stats.ts');

const s = (name, unit, values) => ({ name, unit, values });
const t = Array.from({ length: 101 }, (_, i) => i / 100);
const sq = t.map(x => (x % 0.2 < 0.06 ? 3 : 0)); // 5 cycles of 0.2 s, 30 % duty, 3 V
const V1 = s('V(a)', 'V', sq), V2 = s('V(b)', 'V', t.map(() => 1)), I1 = s('I(r)', 'A', t.map(x => x * 2));

test('hidden and removed traces are not plotted; a chosen colour is applied', () => {
  const ov = { ...EMPTY_OV, hidden: ['V(b)'], removed: ['I(r)'], colour: { 'V(a)': 'red' } };
  const out = applyTraceOv([V1, V2, I1], ov);
  assert.deepEqual(out.map(x => x.name), ['V(a)']);
  assert.equal(out[0].color, 'red');
  assert.equal(V1.color, undefined); // the result's series are not touched
});

test('panes: one per unit, one per trace, everything together, currents on the right axis', () => {
  const all = [V1, V2, I1];
  assert.deepEqual(planPanes(all, { split: true, stacked: false, overlay: false }).map(p => p.key), ['u:V', 'u:A']);
  assert.deepEqual(planPanes(all, { split: false, stacked: false, overlay: false }).map(p => p.key), ['*']);
  assert.equal(planPanes(all, { split: true, stacked: true, overlay: true }).length, 3); // stacking wins
  const ov = planPanes(all, { split: true, stacked: false, overlay: true });
  assert.equal(ov.length, 1);
  assert.deepEqual(ov[0].series.map(x => x.name), ['V(a)', 'V(b)']);
  assert.deepEqual(ov[0].series2.map(x => x.name), ['I(r)']);
  assert.equal(canOverlay([V1, V2]), false);
  assert.equal(canOverlay([V1, s('x', 'W', [1])]), false);
  assert.deepEqual(planPanes([], { split: true, stacked: false, overlay: false }), []);
});

test('auto range pads 8 %, widens a flat line, null without data', () => {
  assert.deepEqual(autoRangeOf([s('a', 'V', [0, 10])], 0, 2), [-0.8, 10.8]);
  assert.deepEqual(autoRangeOf([s('a', 'V', [5, 5])], 0, 2), [4.5, 5.5]);
  assert.deepEqual(autoRangeOf([s('a', 'V', [0, 0])], 0, 2), [-1, 1]);
  assert.equal(autoRangeOf([s('a', 'V', [NaN, NaN])], 0, 2), null);
});

test('scale modes: auto leaves it to the plot, max spans the run, fixed freezes the window it was chosen in', () => {
  const plans = planPanes([V1, I1], { split: true, stacked: false, overlay: false });
  const held = new Map();
  assert.deepEqual(scaleRanges(plans, t, 'auto', [0, 0.1], held, 'tran|'), [{ yRange: undefined }, { yRange: undefined }]);
  const max = scaleRanges(plans, t, 'max', [0, 0.1], held, 'tran|');
  assert.deepEqual(max[0].yRange, [-0.24, 3.24]); // whole run: 0 .. 3 V
  assert.ok(Math.abs(max[1].yRange[1] - 2.16) < 1e-9); // I(r) reaches 2 A
  assert.equal(held.size, 0);
  const fixed = scaleRanges(plans, t, 'fixed', [0, 0.1], held, 'tran|');
  assert.equal(held.size, 2);
  // the current in 0 .. 0.1 s only reaches 0.2 A: that range stays when the window moves on
  assert.ok(Math.abs(fixed[1].yRange[1] - 0.216) < 1e-9);
  const later = scaleRanges(plans, t, 'fixed', [0.5, 1], held, 'tran|');
  assert.deepEqual(later[1].yRange, fixed[1].yRange);
  // overlay panes carry the right axis range too
  const ovp = planPanes([V1, I1], { split: true, stacked: false, overlay: true });
  const r = scaleRanges(ovp, t, 'max', null, new Map(), 'x|');
  assert.ok(r[0].yRange && r[0].y2Range);
});

test('statistics cover the visible window only: a 30 % duty square wave, 5 Hz, 3 V', () => {
  const [i0, i1] = windowIdx(t, [0.2, 0.8]);
  assert.ok(t[i0] >= 0.2 && t[i0 - 1] < 0.2);
  const full = statRows(t, [V1], null)[0].stats;
  assert.equal(full.max, 3); assert.equal(full.min, 0);
  assert.ok(Math.abs(full.freq - 5) < 0.3, `freq ${full.freq}`);
  assert.ok(Math.abs(full.duty - 0.3) < 0.06, `duty ${full.duty}`);
  // a window with only the flat part of the second trace: min = max, no frequency
  const flat = statRows(t, [V2], [0.2, 0.8])[0].stats;
  assert.equal(flat.max, 1); assert.equal(flat.min, 1); assert.ok(Number.isNaN(flat.freq));
  // the ramp 2x over [0.2, 0.8] averages 1 A (its mid value), not over the whole run
  const ramp = statRows(t, [I1], [0.2, 0.8])[0].stats;
  assert.ok(Math.abs(ramp.avg - 1.0) < 1e-9, `avg ${ramp.avg}`);
  assert.ok(ramp.min >= 0.4 - 1e-9 && ramp.max <= 1.6 + 1e-9);
  assert.equal(statRows(t, [V1, V2], null).length, 2);
});

test('stat columns: all against time, a short set for spectra, Bode plots and sweeps', () => {
  assert.equal(statCols('s', false).length, 7);
  assert.deepEqual(statCols('Hz', true), ['max', 'min', 'pp']);
  assert.deepEqual(statCols('V', false), ['max', 'min', 'pp']);
});

test('traceStats is still the scope\'s (time-weighted average of an uneven square)', () => {
  const x = [0, 0.3, 0.3001, 1], v = [3, 3, 0, 0];
  assert.ok(Math.abs(traceStats(x, v).avg - 0.9) < 0.01);
});
