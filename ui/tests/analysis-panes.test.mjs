// Panes of the transient plot that the user arranges (ui/src/panels/analysis/panes.ts). Run: node --test ui/tests/analysis-panes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { seedFromPlans, placeTraces, planCustom, moveToPane, removePaneAt } = await import('../src/panels/analysis/panes.ts');
const { planPanes } = await import('../src/panels/analysis/view-options.ts');

const s = (name, unit) => ({ name, unit, values: [0, 1] });
const A = s('V(a)', 'V'), B = s('V(b)', 'V'), I = s('I(r)', 'A'), J = s('I(c)', 'A'), P = s('P(r)', 'W');

test('the first arrangement looks like the automatic plan', () => {
  const plans = planPanes([A, B, I], { split: true, stacked: false, overlay: false });
  assert.deepEqual(seedFromPlans(plans), { panes: 2, pane: { 'V(a)': 0, 'V(b)': 0, 'I(r)': 1 } });
  // currents on the right axis stay with their voltages
  const over = planPanes([A, I], { split: true, stacked: false, overlay: true });
  assert.deepEqual(seedFromPlans(over), { panes: 1, pane: { 'V(a)': 0, 'I(r)': 0 } });
  assert.equal(seedFromPlans([]).panes, 1);
});

test('a trace the user has not placed goes by its unit, else to an empty pane, else a new one', () => {
  const ch = { panes: 3, pane: { 'V(a)': 0, 'I(r)': 1 } };
  const p = placeTraces([A, B, I, J, P], ch);
  assert.equal(p.of['V(b)'], 0);            // the pane with a voltage
  assert.equal(p.of['I(c)'], 1);            // the pane with a current
  assert.equal(p.of['P(r)'], 2);            // a unit nobody has: the empty pane
  assert.equal(p.n, 3);
  assert.deepEqual(p.fresh, { 'V(b)': 0, 'I(c)': 1, 'P(r)': 2 });
  // no empty pane left: a new one
  const q = placeTraces([A, I, P], { panes: 2, pane: { 'V(a)': 0, 'I(r)': 1 } });
  assert.equal(q.of['P(r)'], 2); assert.equal(q.n, 3);
  // a placed trace stays where it was put whatever else is there
  const r = placeTraces([B, A], { panes: 2, pane: { 'V(a)': 1 } });
  assert.equal(r.of['V(a)'], 1); assert.equal(r.of['V(b)'], 1);
  assert.deepEqual(r.fresh, { 'V(b)': 1 });
});

test('the same unit goes to the lowest pane that has one', () => {
  const p = placeTraces([A, B, I], { panes: 3, pane: { 'V(a)': 2, 'I(r)': 0, 'V(b)': 1 } });
  assert.deepEqual(p.fresh, {});
  const q = placeTraces([A, B, s('V(c)', 'V')], { panes: 3, pane: { 'V(a)': 2, 'V(b)': 1 } });
  assert.equal(q.of['V(c)'], 1);
});

test('planCustom: one group per pane, an empty pane is a hint, a mixed pane follows the layout options', () => {
  const ch = { panes: 3, pane: { 'V(a)': 0, 'V(b)': 0, 'I(r)': 1 } };
  const place = placeTraces([A, B, I], ch);
  const c = planCustom([A, B, I], place, { split: true, overlay: false });
  assert.deepEqual(c.paneOf, [0, 1, 2]);
  assert.deepEqual(c.plans.map(x => x.series.map(t => t.name)), [['V(a)', 'V(b)'], ['I(r)'], []]);
  assert.equal(c.plans[2].empty, true);
  assert.equal(new Set(c.plans.map(x => x.key)).size, 3, 'each chart has its own key for the scale modes');
  // volts and amps in one pane: split gives a chart each, overlay the right axis, neither one chart
  const mixed = placeTraces([A, I], { panes: 1, pane: { 'V(a)': 0, 'I(r)': 0 } });
  assert.deepEqual(planCustom([A, I], mixed, { split: true, overlay: false }).paneOf, [0, 0]);
  const ov = planCustom([A, I], mixed, { split: true, overlay: true });
  assert.equal(ov.plans.length, 1); assert.deepEqual(ov.plans[0].series2.map(t => t.name), ['I(r)']);
  assert.equal(planCustom([A, I], mixed, { split: false, overlay: false }).plans.length, 1);
  // a hidden trace is not plotted but its pane stays (an empty chart with no hint when nothing at all is plotted)
  const none = planCustom([], place, { split: true, overlay: false });
  assert.equal(none.plans.length, 3); assert.ok(none.plans.every(x => !x.empty));
});

test('move a trace, make a pane, remove a pane', () => {
  const ch = { panes: 2, pane: { 'V(a)': 0, 'I(r)': 1 } };
  assert.deepEqual(moveToPane(ch, 'V(a)', 1), { panes: 2, pane: { 'V(a)': 1, 'I(r)': 1 } });
  assert.deepEqual(moveToPane(ch, 'V(a)', 2), { panes: 3, pane: { 'V(a)': 2, 'I(r)': 1 } });
  // removing pane 1 (of 3): its traces join pane 0, the pane after moves up
  const three = { panes: 3, pane: { x: 0, y: 1, z: 2 } };
  assert.deepEqual(removePaneAt(three, 1), { panes: 2, pane: { x: 0, y: 0, z: 1 } });
  // the first pane's traces join what was the second
  assert.deepEqual(removePaneAt(three, 0), { panes: 2, pane: { x: 0, y: 0, z: 1 } });
  assert.deepEqual(removePaneAt(three, 2), { panes: 2, pane: { x: 0, y: 1, z: 1 } });
  // the last pane stays
  assert.equal(removePaneAt({ panes: 1, pane: { x: 0 } }, 0).panes, 1);
});
