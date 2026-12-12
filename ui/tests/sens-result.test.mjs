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
  assert.equal(r1.perUnit, '−250 µV per Ω');
  assert.equal(r1.perPct, '−2.5 mV');
  assert.equal(r1.pctPerPct, '−0.50');
  assert.equal(r1.size, 0.5);
  assert.equal(v1.pctPerPct, '1.00');
  assert.equal(v1.rises, true);
  assert.equal(r1.rises, false);
  assert.equal(v1.size, 1);
});

test('an output of 0 V gives no % per %; a pure number has no unit', () => {
  const r = S.sensRows({ output: 'V(OUT)', output_unit: 'V', output_value: 0, rows: [{ name: 'E1.gain', part: 'E1', kind: 'vcvs', param: 'gain', value: 10, unit: '1', sensitivity: 0, normalized_relative: 0 }] });
  assert.equal(r[0].pctPerPct, '–');
  assert.equal(r[0].value, '10');
  assert.equal(r[0].perUnit, '0 V');
});

// the two T-pads of the approved screen: V(OUT) 49.25 mV, shunts 0.52 % per %, RS and RL 0.50, series arms 0.26
const pad = (part, kind, value, nr) => ({ name: part + (kind === 'vsin' ? '.amp' : '.r'), part, kind, param: kind === 'vsin' ? 'amp' : 'r', value, unit: kind === 'vsin' ? 'V' : 'ohm', sensitivity: nr / value, normalized_relative: nr });
const tpad = { output: 'V(OUT)', output_unit: 'V', output_value: 0.04925, rows: [
  pad('V1', 'vsin', 1, 0.04925), pad('RC1', 'res', 34.8, 0.0257), pad('RC2', 'res', 34.8, 0.0257), pad('RS', 'res', 50, -0.0246), pad('RL', 'res', 50, 0.0246),
  pad('RB1', 'res', 26.1, -0.0129), pad('RA2', 'res', 26.1, -0.0129), pad('RA1', 'res', 26.1, -0.0129), pad('RB2', 'res', 26.1, -0.0129),
] };

test('worst case: every part off by 1 % adds up to ±2.02 mV, 4.1 % of V(OUT)', () => {
  const w = S.worstCase(tpad, '1', []);
  assert.ok(Math.abs(w.value - 2.0145e-3) < 1e-7, String(w.value));
  assert.equal(w.pct.toFixed(1), '4.1');
});

test("worst case at each part's tolerance: a resistor 1 % unless it sets one, a sine source none", () => {
  const parts = [{ id: 'RS', type: 'res', p: { r: 50, tol: 5 } }];
  const w = S.worstCase(tpad, 'parts', parts);
  const want = 0.0246 * 0.05 + (0.0257 * 2 + 0.0246 + 0.0129 * 4) * 0.01;
  assert.ok(Math.abs(w.value - want) < 1e-9, String(w.value));
});

test('what it says: the parts that matter most, then the next clearly smaller group', () => {
  assert.deepEqual(S.sensSay(tpad), ['RC1 and RC2 matter most: 1 % moves V(OUT) by 0.52 %.', 'RA1, RA2, RB1 and RB2 matter half as much.']);
  assert.deepEqual(S.sensSay({ ...tpad, output_value: 0 }), []);
});

test('CSV: one row per parameter, largest first', () => {
  const lines = S.sensCsv(div).trim().split('\n');
  assert.equal(lines[0], 'part,parameter,value,unit,V(OUT) per unit,V(OUT) for 1 %,% per %');
  assert.equal(lines[1], 'V1,v,1,V,0.5,0.005,1');
  assert.equal(lines.length, 4);
});

test('the sensitivity setup needs an output', async () => {
  const C = await import('../src/panels/analysis/setup-check.ts');
  assert.ok(C.refusals('sens', { output: '', param: '', wtol: 'parts' }).output);
  assert.deepEqual(C.refusals('sens', { output: 'OUT', param: '', wtol: 'parts' }), {});
});

test('the Sensitivity tab exists: a setup, a label and a refusal without an output', async () => {
  const F = await import('../src/panels/analysis/fields.ts');
  assert.ok(F.FIELDS.sens.some(f => f.key === 'output'));
  assert.equal(F.KIND_LABEL.sens, 'Sensitivity');
});

test('the Parts choice gives the engine the resistors, the capacitors or the parts named', async () => {
  const parts = [{ id: 'R1', type: 'res' }, { id: 'R2', type: 'res' }, { id: 'C1', type: 'cap' }, { id: 'V1', type: 'vdc' }];
  assert.deepEqual(S.sensFilter({ scope: 'all', param: 'R1' }, parts), []);
  assert.deepEqual(S.sensFilter({ scope: 'r' }, parts), ['R1.r', 'R2.r']);
  assert.deepEqual(S.sensFilter({ scope: 'c' }, parts), ['C1.c']);
  assert.deepEqual(S.sensFilter({ scope: 'pick', param: 'R1, C1.c' }, parts), ['R1', 'C1.c']);
  assert.throws(() => S.sensFilter({ scope: 'c' }, parts.filter(x => x.type !== 'cap')), /No capacitors/);
});

test('a 5 % worst case moves every row by 5 %', () => {
  const j = { output: 'V(OUT)', output_value: 2, rows: [{ part: 'R1', param: 'r', kind: 'res', normalized_relative: 1 }, { part: 'R2', param: 'r', kind: 'res', normalized_relative: -0.5 }] };
  const w = S.worstCase(j, '5', []);
  assert.ok(Math.abs(w.value - 0.075) < 1e-12);
  assert.ok(Math.abs(w.pct - 3.75) < 1e-9);
});

test('the sensitivity setup with its shown step is runnable', async () => {
  const F = await import('../src/panels/analysis/fields.ts');
  const C = await import('../src/panels/analysis/setup-check.ts');
  const p = { ...F.defaults('sens'), output: 'V(OUT)' };
  assert.equal(C.setupProblem('sens', p), null);
  assert.equal(C.setupProblem('sens', { ...p, scope: 'pick', param: '' }), 'Picked parts: Name the parts.');
});

test('the change columns read to three figures, as the approved screen', () => {
  const j = { output: 'V(OUT)', output_unit: 'V', output_value: 0.04925, rows: [{ name: 'RC1.r', part: 'RC1', kind: 'res', param: 'r', value: 34.8, unit: 'ohm', sensitivity: 7.3921e-4, normalized_relative: 0.025724 }] };
  const r = S.sensRows(j)[0];
  assert.match(r.perUnit, /^739\sµV per Ω$/);
  assert.match(r.perPct, /^[+]257\sµV$/);
});
