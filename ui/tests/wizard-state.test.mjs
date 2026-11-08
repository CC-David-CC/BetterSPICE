// Part Wizard drafts: older drafts and bad input load without a crash (panels/wizard/state.ts). Run: node --test ui/tests/wizard-state.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const S = await import('../src/panels/wizard/state.ts');

test('a draft saved before the Curves step (one text per curve) loads as grid rows', () => {
  const st = S.normalize({ step: 5, template: 'regulator.ldo', identity: { mpn: 'X' }, curves: { psrr: '100 68; 1k 65; 10k 52', vdo_vs_iout: '' } });
  assert.deepEqual(st.curves.psrr.rows, [{ x: '100', y: '68' }, { x: '1k', y: '65' }, { x: '10k', y: '52' }]);
  assert.equal(st.curves.vdo_vs_iout.rows.length, 0);
  assert.equal(st.curves.psrr.xScale, '');
});
test('a draft with the new curve documents keeps every field', () => {
  const c = { rows: [{ x: '1', y: '2' }], xScale: 'log', yScale: 'lin', page: '7', unverified: true, digitized: true, cond: { vgs: '10' }, note: 'Fig 3', extra: { source: { figure: 'Fig 3' } } };
  const st = S.normalize({ template: 'transistor.nmos', curves: { coss_vs_vds: c } });
  assert.deepEqual(st.curves.coss_vs_vds, c);
});
test('garbage in a draft never throws and gives empty curves', () => {
  for (const bad of [null, 5, [], 'x', { rows: 'no' }, { rows: [null, 3, { x: 1, y: null }] }, { xScale: 'sideways', cond: 7 }]) {
    const c = S.normalizeCurve(bad);
    assert.ok(Array.isArray(c.rows) && typeof c.page === 'string' && typeof c.cond === 'object');
  }
  const st = S.normalize({ curves: 3, values: 4, pkg: { pins: [null, 5, { number: 1 }] }, step: 99 });
  assert.equal(st.step, 0); assert.equal(st.pkg.pins.length, 1); assert.equal(st.pkg.pins[0].number, '1');
  assert.deepEqual(S.normalizeCurve({ rows: [null, 3, { x: 1, y: null }] }).rows, [{ x: '1', y: '' }]);
});
test('the steps are in the order the checks and the QA scripts count', () => {
  assert.deepEqual([...S.STEPS], ['Part type', 'Identity', 'Electrical', 'Pins and package', 'Thermal', 'Curves', 'Model and verify', 'Save']);
  assert.equal(S.STEP.curves, 5); assert.equal(S.STEP.model, 6); assert.equal(S.STEP.save, 7);
});
