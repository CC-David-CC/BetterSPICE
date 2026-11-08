// Standing overstress warnings (ui/src/editor/overstress.ts): same codes and thresholds as crates/bs-engine/src/stress.rs.
// Run: node --test ui/tests/overstress.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { overstress, W_OVER_POWER, W_OVER_VOLTAGE, W_OVER_CURRENT, W_DIODE_ACROSS_SOURCE } = await import('../src/editor/overstress.ts');

const plain = x => x.replace(/⁠/g, '').replace(/[   ]/g, ' ');   // the UI writes a word joiner inside a number and its unit
const pins = [[0, 0], [0, 4]];
const none = () => undefined;

test('a resistor over its power rating is flagged, within it or unrated is not', () => {
  const r = (extra) => [{ id: 'R1', type: 'res', pins, ...extra }];
  const f = { v: 10, i: 0.01, p: 0.1 };
  const d = overstress(r({ prated: 0.05 }), () => f, none);
  assert.equal(d.length, 1);
  assert.equal(d[0].code, W_OVER_POWER);
  assert.match(plain(d[0].message), /^R1 dissipates 100 mW, over its 50 mW power rating\.$/);
  assert.deepEqual(d[0].parts, ['R1']);
  assert.equal(overstress(r({ prated: 0.25 }), () => f, none).length, 0);
  assert.equal(overstress(r({}), () => f, none).length, 0);
});

test('a capacitor over its voltage rating, and a polarised one driven backwards', () => {
  const c = (extra) => [{ id: 'C1', type: 'cap', pins, ...extra }];
  const d = overstress(c({ vwork: 6.3 }), () => ({ v: 12, i: 0, p: 0 }), none);
  assert.equal(d[0].code, W_OVER_VOLTAGE);
  assert.match(plain(d[0].message), /^C1 sees 12 V, over its 6\.3 V voltage rating\.$/);
  assert.equal(overstress(c({ vwork: 25 }), () => ({ v: 12, i: 0, p: 0 }), none).length, 0);
  const back = overstress(c({ variant: 'polarized', vwork: 16 }), () => ({ v: -5, i: 0, p: 0 }), none);
  assert.match(plain(back[0].message), /reverse-biased by 5 V/);
});

test('diode forward current and reverse voltage, inductor current, transistor limits', () => {
  const dio = [{ id: 'D1', type: 'diode', pins, ifmax: 0.2, vrmax: 50 }];
  assert.equal(overstress(dio, () => ({ v: 0.8, i: 0.43, p: 0.3 }), none)[0].code, W_OVER_CURRENT);
  assert.equal(overstress(dio, () => ({ v: -60, i: 0, p: 0 }), none)[0].code, W_OVER_VOLTAGE);
  assert.equal(overstress(dio, () => ({ v: 0.7, i: 0.1, p: 0.07 }), none).length, 0);
  const ind = [{ id: 'L1', type: 'ind', pins, iwork: 3 }];
  assert.equal(overstress(ind, () => ({ v: 0, i: -4, p: 0 }), none)[0].code, W_OVER_CURRENT);
  const q = [{ id: 'Q1', type: 'npn', pins: [[0, 0], [1, 1], [0, 4]], vmax: 6, imax: 0.5, pmax: 0.5 }];
  const d = overstress(q, () => ({ v: 12, i: 0.01, p: 0.1 }), none);
  assert.equal(d.length, 1);
  assert.equal(d[0].code, W_OVER_VOLTAGE);
});

test('a diode or LED straight across a source warns with no rating, a series resistor or a reverse diode does not', () => {
  const parts = [{ id: 'V1', type: 'vdc', pins }, { id: 'D1', type: 'diode', pins }, { id: 'D2', type: 'led', pins }];
  const net = (i, k) => (i === 0 ? [1, 0][k] : i === 1 ? [1, 0][k] : [1, 0][k]);
  const d = overstress(parts, id => (id === 'D1' ? { v: 5, i: 1e6, p: 5e6 } : { v: 5, i: 1.47, p: 7 }), net);
  assert.deepEqual(d.map(x => x.code), [W_DIODE_ACROSS_SOURCE, W_DIODE_ACROSS_SOURCE]);
  assert.match(plain(d[0].message), /^D1 sits straight across V1: nothing limits its forward current, so the model lets it grow past 1 MA\.$/);
  assert.match(plain(overstress(parts, id => (id === 'D1' ? { v: 5, i: 20, p: 100 } : { v: 5, i: 1.47, p: 7 }), net)[0].message), /which reaches 20 A\.$/);
  // 4 A through a diode is below the 5 A line, 0.9 A through an LED below its 1 A line
  assert.equal(overstress(parts, id => (id === 'D1' ? { v: 5, i: 4, p: 20 } : { v: 5, i: 0.9, p: 4 }), net).length, 0);
  // not on the source's nets (a resistor in series makes the diode's net its own)
  assert.equal(overstress(parts, () => ({ v: 5, i: 1e6, p: 1 }), (i, k) => (i === 0 ? [1, 0][k] : [2, 0][k])).length, 0);
  // reverse across the source: no forward current
  assert.equal(overstress(parts, () => ({ v: -5, i: -1e-9, p: 0 }), net).length, 0);
});

test('no reading, no warning', () => {
  assert.equal(overstress([{ id: 'R1', type: 'res', pins, prated: 0.01 }], () => null, none).length, 0);
});
