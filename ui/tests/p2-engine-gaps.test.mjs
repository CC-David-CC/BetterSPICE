// Inspector fields for the 0.7.0 engine gaps: self-heating, tolerance keys of every part with a stated accuracy, POLY.
// Run: node --test ui/tests/p2-engine-gaps.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { paramDefs } = await import('../src/panels/inspector/params.ts');
const { readoutLabel } = await import('../src/panels/inspector/ext-readouts.ts');
const { lowOf, highOf } = await import('../src/state/bandPlan.ts');

const keys = (part) => (paramDefs(part) ?? []).map(d => d.key);

test('every self-heating type offers the thermal fields once', () => {
  for (const type of ['diode', 'led', 'npn', 'pnp', 'nmos', 'pmos', 'njf', 'pjf', 'igbt', 'reg', 'ldo', 'vref', 'opamp']) {
    const k = keys({ type, p: {} });
    for (const f of ['rth_ja', 'rth_jc', 'rth_ca', 'cth', 'tamb']) assert.equal(k.filter(x => x === f).length, 1, `${type} ${f}`);
  }
  assert.ok(!keys({ type: 'res', p: {} }).includes('rth_ja'));
});

test('the junction temperature has a readable live label', () => {
  assert.match(readoutLabel('diode', 'tj').label, /Junction temperature/);
});

test('tolerance keys of the new kinds', () => {
  const has = (type, ...fs) => { const k = keys({ type, p: {} }); for (const f of fs) assert.ok(k.includes(f), `${type} ${f}`); };
  has('opamp', 'vos_max', 'tolDist');
  has('comparator', 'vos_max');
  has('led', 'vf_tol');
  has('diode', 'vf_tol', 'bv_tol');
  has('reg', 'tol');
  has('xfmr', 'ratio_tol');
  has('timer555', 'kthr_tol', 'ktrig_tol');
  has('adc', 'ofs_max', 'gain_max');
  for (const type of ['xtal', 'ntc', 'asensor', 'hall', 'solar', 'rtd', 'ptc', 'resonator', 'xfmr_multi', 'buckic', 'boostic', 'inamp', 'csa', 'osc', 'dac']) {
    // types the inspector knows get their key; a type with no table here is not invented
    const k = keys({ type, p: {} });
    if (k.length) assert.ok(k.some(f => /tol|_max|ppm_tol/.test(f)), type);
  }
});

test('POLY coefficients on the four controlled sources, text without semicolons', () => {
  for (const type of ['vcvs', 'vccs', 'ccvs', 'cccs']) {
    const d = paramDefs({ type, p: {} }).find(x => x.key === 'poly');
    assert.ok(d && d.text, type);
    assert.ok(!/[;]|—/.test(d.note + d.label));
  }
});

test('an absolute tolerance moves the value by the amount, a relative one by the fraction', () => {
  const rel = { id: 'R1', key: 'r', nominal: 1000, tol: 0.01, dist: 'gauss', explicit: true };
  const abs = { id: 'U1', key: 'vos', nominal: 0.001, tol: 0.002, dist: 'gauss', explicit: true, abs: true, fresh: true };
  assert.equal(lowOf(rel), 990);
  assert.equal(highOf(rel), 1010);
  assert.ok(Math.abs(lowOf(abs) + 0.001) < 1e-15);
  assert.ok(Math.abs(highOf(abs) - 0.003) < 1e-15);
});

test('new field texts have no semicolons or long dashes', () => {
  for (const type of ['diode', 'led', 'opamp', 'reg', 'timer555', 'adc', 'vcvs']) {
    for (const d of paramDefs({ type, p: {} })) assert.ok(!/[;!]|—/.test(`${d.label} ${d.note ?? ''}`), `${type} ${d.key}`);
  }
});
