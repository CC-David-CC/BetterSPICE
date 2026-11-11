// Several kept reference runs in the Analysis view (ui/src/panels/analysis/reference.ts).
// Run: node --test ui/tests/references.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const R = await import('../src/panels/analysis/reference.ts');
const tran = k => ({ kind: 'tran', waves: { t: Float64Array.from([0, 1, 2]), series: [{ name: 'V(out)', unit: 'V', values: Float64Array.from([k, k, k]), color: '#fff' }, { name: 'I(R1)', unit: 'A', values: Float64Array.from([0, k, 0]) }] } });
const ac = () => ({ kind: 'ac', bode: { f: Float64Array.from([1, 10]), series: [{ name: 'V(out)', magDb: Float64Array.from([0, -3]), phaseDeg: Float64Array.from([0, -45]) }] } });
let clock = 1000;
const keep = (refs, r) => { clock += 1; const res = R.addReference(refs, (name, color) => { const x = R.referenceOf(r, 'run', name, color); if (x) x.at = clock; return x; }); return res; };

test('each kept run gets the lowest free name and its slot colour', () => {
  let refs = [];
  for (let k = 1; k <= 3; k++) refs = keep(refs, tran(k)).refs;
  assert.deepEqual(refs.map(x => x.name), ['Ref 1', 'Ref 2', 'Ref 3']);
  assert.deepEqual(refs.map(x => x.color), R.REF_COLOURS.slice(0, 3));
  // deleting Ref 2 frees its name for the next one
  refs = refs.filter(x => x.name !== 'Ref 2');
  refs = keep(refs, tran(4)).refs;
  assert.deepEqual(refs.map(x => x.name), ['Ref 1', 'Ref 3', 'Ref 2']);
});
test('a sixth kept run drops the oldest', () => {
  let refs = [];
  for (let k = 1; k <= R.MAX_REFS; k++) refs = keep(refs, tran(k)).refs;
  const res = keep(refs, tran(9));
  assert.equal(res.refs.length, R.MAX_REFS);
  assert.equal(res.dropped.name, 'Ref 1');
  assert.equal(res.added.name, 'Ref 1');
  assert.equal(res.added.series[0].values[0], 9);
});
test('nothing to keep leaves the list as it was', () => {
  const refs = keep([], tran(1)).refs;
  const res = keep(refs, { kind: 'op' });
  assert.equal(res.added, null); assert.equal(res.refs, refs);
});
test('the shown references draw one trace each per signal of the run, in their colour, and compare with the live trace', () => {
  let refs = [];
  refs = keep(refs, tran(1)).refs; refs = keep(refs, tran(2)).refs; refs = keep(refs, ac()).refs;
  const tr = R.refTraces(refs, tran(5));
  assert.deepEqual(tr.map(s => s.name), ['Ref 1 · V(out)', 'Ref 1 · I(R1)', 'Ref 2 · V(out)', 'Ref 2 · I(R1)']);
  assert.ok(tr.every(s => s.ref));
  assert.deepEqual(tr.map(s => s.refOf), ['V(out)', 'I(R1)', 'V(out)', 'I(R1)']);
  assert.equal(tr[2].color, R.REF_COLOURS[1]);
  assert.equal(tr[2].values[0], 2);
  // a hidden one is not drawn
  const hidden = refs.map(x => (x.name === 'Ref 1' ? { ...x, on: false } : x));
  assert.deepEqual(R.refTraces(hidden, tran(5)).map(s => s.name), ['Ref 2 · V(out)', 'Ref 2 · I(R1)']);
  // the AC one only on an AC run
  const b = R.refBode(refs, ac());
  assert.deepEqual(b.map(s => s.name), ['Ref 3 · V(out)']); assert.equal(b[0].refOf, 'V(out)');
  assert.equal(R.refBode(refs, tran(1)).length, 0);
});
test('one reference given alone still works (the report and older callers)', () => {
  const one = keep([], tran(1)).added;
  assert.equal(R.refTraces(one, tran(2)).length, 2);
  assert.equal(R.refTraces(null, tran(2)).length, 0);
});
