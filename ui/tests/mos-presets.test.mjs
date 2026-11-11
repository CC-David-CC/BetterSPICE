// "Set from rating" presets of a generic N-channel MOSFET (ui/src/panels/inspector/mosPresets.ts) and the hint that names them.
// Run: node --test ui/tests/mos-presets.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const M = await import('../src/panels/inspector/mosPresets.ts');
const G = await import('../src/panels/inspector/gateCaps.ts');

test('the five classes the owner asked for, each from a named datasheet, all VDMOS', () => {
  assert.deepEqual(M.MOS_PRESETS.map(x => x.label), ['30 V 5 A', '60 V 30 A', '100 V 50 A', '650 V SiC 30 A', '100 V GaN 30 A']);
  assert.deepEqual(M.MOS_PRESETS.map(x => x.part), ['AO3400A', 'FQP30N06L', 'IRF3710', 'C3M0060065D', 'EPC2204']);
  for (const pr of M.MOS_PRESETS) {
    assert.equal(pr.p.vdmos, 1);
    for (const k of ['vto', 'kp', 'rd', 'rs', 'rg', 'cgs', 'cgdmin', 'cgdmax', 'a', 'cjo']) assert.ok(pr.p[k] > 0, `${pr.part} ${k}`);
    assert.ok(pr.p.cgdmax > pr.p.cgdmin, pr.part);
  }
});
test('one op list: the variant, every preset key, and null for the keys of another class or a level-1 model', () => {
  const part = { variant: 'gan', p: { vdmos: 1, mtriode: 2, n: 2, cgd: 1e-10, bodyDiode: 1, kp: 32 } };
  const ops = M.presetOps('M1', part, M.MOS_PRESETS[2]);
  assert.deepEqual(ops[0], { op: 'set', id: 'M1', key: 'variant', value: 'power' });
  const set = Object.fromEntries(ops.slice(1).map(o => [o.key, o.value]));
  assert.equal(set.kp, 18); assert.equal(set.cgs, 3.06e-9);
  for (const k of ['mtriode', 'n', 'cgd', 'bodyDiode']) assert.equal(set[k], null, k);
  // on the same variant no variant op
  assert.notEqual(M.presetOps('M1', { variant: 'power', p: {} }, M.MOS_PRESETS[0])[0].key, 'variant');
  // GaN keeps its own n and mtriode
  const gan = Object.fromEntries(M.presetOps('M1', { variant: 'power', p: {} }, M.MOS_PRESETS[4]).map(o => [o.key, o.value]));
  assert.equal(gan.variant, 'gan'); assert.equal(gan.n, 2); assert.equal(gan.mtriode, 2); assert.equal(gan.lambda, null);
});
test('only an N-channel MOSFET without a vendor model gets the menu', () => {
  assert.ok(M.presetsFor({ type: 'nmos', p: {} }));
  assert.ok(!M.presetsFor({ type: 'pmos', p: {} }));
  assert.ok(!M.presetsFor({ type: 'igbt', p: {} }));
  assert.ok(!M.presetsFor({ type: 'nmos', p: { model: 'IRF540N' } }));
});
test('the hint says whose values a part set from a rating has', () => {
  const pr = M.MOS_PRESETS[0];
  assert.match(G.gateCapsHint({ type: 'nmos', variant: 'power', p: { ...pr.p } }), /^Values of the AO3400A \(30 V 5 A\)\. Draw package inductance/);
  assert.match(G.gateCapsHint({ type: 'nmos', variant: 'power', p: { ...pr.p, cgs: 1e-9 } }), /^Capacitances typical of a 55 V, 47 A part/);
});
test('the menu shows the preset the part has (so the arrow keys of the closed menu step on from it)', () => {
  const pr = M.MOS_PRESETS[1];
  assert.equal(M.presetOf({ p: { ...pr.p } })?.id, pr.id);
  assert.equal(M.presetOf({ p: { ...pr.p, kp: 17 } }), undefined);
  assert.equal(M.presetOf({ p: {} }), undefined);
  assert.equal(M.presetOf({}), undefined);
});
