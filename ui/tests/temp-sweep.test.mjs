// Temperature step and corners of the parameter step (ui/src/panels/analysis/stepRuns.ts). Run: node --test ui/tests/temp-sweep.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const R = await import('../src/panels/analysis/stepRuns.ts');

const doc = () => ({ bsc: 1, name: 't', sim: { dt: 1e-6 }, parts: [
  { id: 'VIN', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 12 } },
  { id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 1000 } },
  { id: 'G', type: 'gnd', pins: [[0, 4]], p: {} },
], wires: [], labels: [], probes: [] });

test('temperatures: a list or a range, at most 12, inside -273 to 1000 °C', () => {
  assert.deepEqual(R.tempValues('-40, 25, 85').values, [-40, 25, 85]);
  assert.deepEqual(R.tempValues('-40 to 85 step 62.5').values, [-40, 22.5, 85]);
  assert.deepEqual(R.tempValues('125 to 25 step 50').values, [125, 75, 25]);
  assert.match(R.tempValues('-40 to 125').why, /step/);
  assert.match(R.tempValues('-40 to 125 step 5').why, /At most 12/);
  assert.match(R.tempValues('hot').why, /not a temperature/);
  assert.match(R.tempValues('-300').why, /outside/);
  assert.match(R.tempValues('').why, /at least one/);
});

test('a temperature step: one copy of the circuit per temperature, labelled', () => {
  const runs = R.stepRuns(doc(), { mode: 'temp', temps: '-40, 25, 85' });
  assert.deepEqual(runs.map(r => r.label), ['-40 °C', '25 °C', '85 °C']);
  assert.deepEqual(runs.map(r => r.doc.sim.temp), [-40, 25, 85]);
  assert.equal(runs[0].doc.sim.dt, 1e-6, 'the rest of sim stays');
});

test('corners: supply values times temperatures, the source value and 10 % either side by default', () => {
  const d = doc();
  assert.equal(R.defaultSupplyValues(d, ''), '10.8, 12, 13.2');
  const runs = R.stepRuns(d, { mode: 'corners', supply: '', supplyValues: '', temps: '-40, 85' });
  assert.deepEqual(runs.map(r => r.label), ['VIN 10.8 V, -40 °C', 'VIN 10.8 V, 85 °C', 'VIN 12 V, -40 °C', 'VIN 12 V, 85 °C', 'VIN 13.2 V, -40 °C', 'VIN 13.2 V, 85 °C']);
  assert.equal(runs[0].doc.parts[0].p.v, 10.8);
  assert.equal(runs[5].doc.sim.temp, 85);
  assert.equal(d.parts[0].p.v, 12, 'the circuit itself is not changed');
  assert.throws(() => R.stepRuns(d, { mode: 'corners', supply: 'V9', temps: '25' }), /no part V9/);
  assert.throws(() => R.stepRuns(d, { mode: 'corners', supply: 'VIN', supplyValues: '1, 2, 3', temps: '-40, 0, 25, 85, 125' }), /make 15/);
});

test('the setup refusals and counts the toolbar and Run use', () => {
  const why = () => null;
  assert.deepEqual(R.stepRefusals({ mode: 'temp', temps: '-40, 25' }, why), {});
  assert.ok(R.stepRefusals({ mode: 'temp', temps: 'x' }, why).temps);
  assert.ok(R.stepRefusals({ mode: 'corners', temps: '-40, 0, 25, 85', supplyValues: '1, 2, 3, 4' }, why).supplyValues);
  assert.equal(R.stepCount({ mode: 'corners', temps: '-40, 25, 85', supplyValues: '' }, () => 0), 9);
  assert.equal(R.stepCount({ mode: 'temp', temps: '-40 to 85 step 25' }, () => 0), 6);
  assert.equal(R.stepWords({ mode: 'temp', temps: '-40, 85' }), 'temperature -40, 85 °C');
});

test('corners refuse a supply that has no such value instead of running identical circuits (HU3)', () => {
  const p = { mode: 'corners', temps: '25', supplyValues: '10, 12' };
  assert.equal(R.stepRuns(doc(), { ...p, supply: 'VIN' }).length, 2);           // the source's own value
  assert.throws(() => R.stepRuns(doc(), { ...p, supply: 'R1' }), /R1 has no value "v"/);      // a resistor has no v
  assert.throws(() => R.stepRuns(doc(), { ...p, supply: 'VIN.nokey' }), /no value "nokey"/);
  assert.equal(R.stepRuns(doc(), { ...p, supply: 'R1.r' }).length, 2);          // a real value of any part is allowed
  const d = doc(); d.parts[0] = { id: 'VP', type: 'vpulse', pins: [[0, 0], [0, 4]], p: { v1: 0, v2: 5 } };
  assert.throws(() => R.stepRuns(d, { ...p, supply: '' }), /VP has no value "v"/);
  assert.equal(R.stepRuns(d, { ...p, supply: 'VP.v2' }).length, 2);
  const e = doc(); e.parts[0] = { id: 'VIN', type: 'vdc', pins: [[0, 0], [0, 4]], p: {} };   // v left at its default
  assert.equal(R.stepRuns(e, { ...p, supply: '' }).length, 2);
});
