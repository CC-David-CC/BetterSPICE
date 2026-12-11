// The Sensitivity tab's ranked table from the engine's .sens result (ui/src/panels/analysis/sensResult.ts).
// Run: node --test ui/tests/sens-result.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const S = await import('../src/panels/analysis/sensResult.ts');

// a divider: V1 1 V, R1 1 kΩ on top, R2 1 kΩ below, V(OUT) = 0.5 V
const div = { output: 'V(OUT)', output_unit: 'V', output_value: 0.5, rows: [
  { name: 'R1.r', part: 'R1', kind: 'res', param: 'r', value: 1000, unit: 'ohm', sensitivity: -2.5e-4, normalized_relative: -0.25 },
  { name: 'V1.v', part: 'V1', kind: 'vdc', param: 'v', value: 1, unit: 'V', sensitivity: 0.5, normalized_relative: 0.5 },
  { name: 'R2.r', part: 'R2', kind: 'res', param: 'r', value: 1000, unit: 'ohm', sensitivity: 2.5e-4, normalized_relative: 0.25 },
] };

test('largest effect first, ties by name, ranks from 1', () => {
  const r = S.sensRows(div);
  assert.deepEqual(r.map(x => [x.rank, x.part]), [[1, 'V1'], [2, 'R1'], [3, 'R2']]);
});

test('per unit, per 1 %, % per % and the size bar', () => {
  const [v1, r1] = S.sensRows(div);
  assert.equal(r1.value, '1 kΩ');
  assert.equal(r1.perUnit, '−250 µV/Ω');
  assert.equal(r1.perPct, '−2.5 mV');
  assert.equal(r1.pctPerPct, '−0.5');
  assert.equal(r1.size, 0.5);
  assert.equal(v1.pctPerPct, '1');
  assert.equal(v1.size, 1);
});

test('an output of 0 V gives no % per %; a pure number has no unit', () => {
  const r = S.sensRows({ output: 'V(OUT)', output_unit: 'V', output_value: 0, rows: [{ name: 'E1.gain', part: 'E1', kind: 'vcvs', param: 'gain', value: 10, unit: '1', sensitivity: 0, normalized_relative: 0 }] });
  assert.equal(r[0].pctPerPct, '–');
  assert.equal(r[0].value, '10');
  assert.equal(r[0].perUnit, '0 V');
});
