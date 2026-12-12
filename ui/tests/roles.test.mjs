// Part roles from the nets (panels/analysis/roles.ts): the sensitivity table's Where column and the transfer function's
// What sets it column with the gain by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const R = await import('../src/panels/analysis/roles.ts');

// inverting stage: V1 on net 1, RIN 1-2, RF 2-3, op-amp in+ ground, in- 2, out 3, RL 3-0
const inv = [
  { id: 'V1', type: 'vdc', nets: [1, 0] }, { id: 'RIN', type: 'res', nets: [1, 2], p: { r: 1000 } }, { id: 'RF', type: 'res', nets: [2, 3], p: { r: 10000 } },
  { id: 'U1', type: 'opamp', nets: [0, 2, 3] }, { id: 'RL', type: 'res', nets: [3, 0], p: { r: 10000 } },
];

test('an inverting stage: RF over RIN, by hand −10, the op-amp output resistance cut by the loop gain', () => {
  const w = R.tfWhy(inv, 3, 'V1', 0);
  assert.deepEqual(w, { gain: 'RF over RIN', db: '20 log of the gain', rin: 'RIN', rout: "The op-amp's 50 Ω, cut by the loop gain", rest: 'No offset', hand: 'By hand: −RF / RIN = −10.' });
  const ni = [{ id: 'V1', type: 'vdc', nets: [1, 0] }, { id: 'RF', type: 'res', nets: [2, 3], p: { r: 9000 } }, { id: 'RG', type: 'res', nets: [2, 0], p: { r: 1000 } }, { id: 'U1', type: 'opamp', nets: [1, 2, 3], p: { rout: 75 } }];
  assert.equal(R.tfWhy(ni, 3, 'V1', 0.1).hand, 'By hand: 1 + RF / RG = 10.');
  assert.equal(R.tfWhy(ni, 3, 'V1', 0.1).rest, '–');
  assert.equal(R.tfWhy(ni, 3, 'V1', 0).rout, "The op-amp's 75 Ω, cut by the loop gain");
  assert.equal(R.tfWhy([{ id: 'V1', type: 'vdc', nets: [1, 0] }, { id: 'R1', type: 'res', nets: [1, 2] }], 2, 'V1', 0).gain, '–', 'no op-amp: not read');
});

test('roles: source, source resistance, series, shunt to ground, load, feedback, input', () => {
  const att = [
    { id: 'V1', type: 'vdc', nets: [1, 0] }, { id: 'RS', type: 'res', nets: [1, 2] }, { id: 'RA1', type: 'res', nets: [2, 0] },
    { id: 'RB1', type: 'res', nets: [2, 3] }, { id: 'RC1', type: 'res', nets: [3, 0] }, { id: 'RL', type: 'res', nets: [3, 0] },
  ];
  const r = R.partRoles(att, 3);
  assert.deepEqual(Object.fromEntries(r), { V1: 'source', RS: 'source resistance', RA1: 'shunt to ground', RB1: 'series', RC1: 'shunt to ground', RL: 'load' });
  const ri = R.partRoles(inv, 3);
  assert.deepEqual([ri.get('RF'), ri.get('RIN'), ri.get('RL'), ri.get('U1')], ['feedback', 'input', 'load', 'amplifier']);
  assert.equal(R.netByName('V(OUT)', new Map([[3, 'OUT']])), 3);
  assert.equal(R.netByName('V(X)', new Map([[3, 'OUT']])), null);
});
