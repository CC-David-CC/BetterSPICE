// Parts whose ids clean up to one element name in the ngspice deck (bs-engine export.rs spice_ids).
// Run: node --test ui/tests/spice-elems.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { spiceElems, seriesFinder, probeVectors } = await import('../src/panels/analysis/spiceNames.ts');

const res = (id) => ({ id, type: 'res', pins: [], p: {} });

test('the same rule as the exporter: the first keeps its name, later ones take _2, _3', () => {
  const m = spiceElems([res('R1'), res('r1'), res('R-1'), res('1'), { id: 'V1', type: 'vdc' }, { id: 'U1', type: 'opamp' }]);
  assert.equal(m.get('R1'), 'R1');
  assert.equal(m.get('r1'), 'R1_2');
  assert.equal(m.get('R-1'), 'R_1');
  assert.equal(m.get('1'), 'R1_3');
  assert.equal(m.get('V1'), 'V1');
  assert.equal(m.has('U1'), false);
  assert.equal(spiceElems([res('S1/R1'), res('S1_R1')]).get('S1_R1'), 'RS1_R1_2');
});

test('a renamed part reads its own current, not the other part of the same name', () => {
  const d = { parts: [res('R1'), res('r1'), res('R-1'), res('R_1')] };
  const series = ['I(R1)', 'I(R1_2)', 'I(R_1)', 'I(R_1_2)'].map(name => ({ name }));
  const find = seriesFinder(series, d, null);
  assert.equal(find('I(R1)').name, 'I(R1)');
  assert.equal(find('I(r1)').name, 'I(R1_2)');
  assert.equal(find('I(R-1)').name, 'I(R_1)');
  assert.equal(find('I(R_1)').name, 'I(R_1)', 'exact name of the series');
  // the built-in engine keeps the ids: nothing changes there
  const own = seriesFinder([{ name: 'I(R1)' }, { name: 'I(r1)' }], d, null);
  assert.equal(own('I(r1)').name, 'I(r1)');
  // no collision: case-insensitive as before
  assert.equal(seriesFinder([{ name: 'I(R7)' }], { parts: [res('r7')] }, null)('I(r7)').name, 'I(R7)');
});

test('the probed currents a long run keeps use the new name', () => {
  const d = { parts: [res('R1'), res('r1')] };
  assert.deepEqual(probeVectors([{ kind: 'i', part: 'r1', label: 'x' }], d, null), ['I(R1_2)']);
});
