// The Transfer function tab's cards and table from the engine's .tf result (ui/src/panels/analysis/tfResult.ts).
// Run: node --test ui/tests/tf-result.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const T = await import('../src/panels/analysis/tfResult.ts');

test('inverting amplifier: gain -10, 20 dB, turned over; 1 kΩ in, 2.75 mΩ out', () => {
  const d = T.tfFromJson({ output: 'V(OUT)', source: 'V1', transfer: 'V(OUT)/V(V1)', gain: -9.99945, input_impedance: 1000.05, output_impedance: 0.00275, v_out: 0 });
  assert.equal(d.current, false);
  assert.deepEqual(d.cards.map(c => [c.title, c.value, c.unit]), [['Gain', '−9.9994', 'V/V'], ['Input resistance', '1.000', 'kΩ'], ['Output resistance', '2.75', 'mΩ']]);
  assert.match(d.cards[0].note, /^20\.00 dB · the output is turned over$/);
  assert.deepEqual(d.rows.map(r => r.what), ['Gain, V(OUT) / V1', 'Gain in dB', 'Input resistance at V1', 'Output resistance at V(OUT)', 'V(OUT) at rest']);
  assert.equal(d.rows[0].value, '−9.9994');
  assert.equal(d.rows[2].value, '1 000.05');
  assert.equal(d.rows[3].value, '0.00275');
  assert.equal(d.cards[1].note, '1 000.05 Ω seen by V1');
  assert.equal(d.rows[4].value, '0.000');
});

test('an insulated input (null) reads as infinite input resistance', () => {
  const d = T.tfFromJson({ output: 'V(OUT)', source: 'VG', transfer: 'V(OUT)/V(VG)', gain: 11, input_impedance: null, output_impedance: 0.01, v_out: 2.5 });
  assert.equal(d.cards[1].value, '∞');
  assert.equal(d.cards[1].unit, '');
  assert.equal(d.rows[2].value, '∞');
  assert.doesNotMatch(d.cards[0].note, /turned over/);
});

test('a current source gives a transresistance in Ω and no dB row', () => {
  const d = T.tfFromJson({ output: 'V(OUT)', source: 'I1', transfer: 'V(OUT)/I(I1)', gain: 4700, input_impedance: 4700, output_impedance: 4700, v_out: 1 });
  assert.equal(d.current, true);
  assert.deepEqual([d.cards[0].title, d.cards[0].value, d.cards[0].unit], ['Transresistance', '4.700', 'kΩ']);
  assert.equal(d.rows.some(r => r.unit === 'dB'), false);
});

test('CSV of the transfer function table', async () => {
  const T = await import('../src/panels/analysis/tfResult.ts');
  const lines = T.tfCsv({ output: 'V(OUT)', source: 'V1', transfer: 'V(OUT)/V1', gain: -9.9994, input_impedance: 1000.05, output_impedance: 0.00275, v_out: 0 }).trim().split(/\r?\n/);
  assert.equal(lines[0], 'quantity,value,unit');
  assert.equal(lines[1], '"Gain, V(OUT) / V1",-9.9994,V/V');
  assert.ok(lines.some(l => l.endsWith(',1000.05,Ω')), lines.join('|'));
  assert.equal(lines.length, 6);
});

test('a value that rounds to zero has no sign of its own', async () => {
  const T = await import('../src/panels/analysis/tfResult.ts');
  const d = T.tfFromJson({ output: 'V(OUT)', source: 'V1', transfer: 'V(OUT)/V(V1)', gain: 0.99999, input_impedance: 1000, output_impedance: 4.7, v_out: -0.0004 });
  assert.equal(d.cards[0].note, '0.00 dB');
  assert.ok(!d.rows.some(r => /^[−-]0[.,]0+(\s|$)/.test(r.value)), JSON.stringify(d.rows));
});
