// Key nets for the empty scope's probe suggestions (ui/src/panels/scope/keyNets.ts): outputs, labelled nets, rails,
// switching nodes and the input, from the netlist alone. Run: node --test ui/tests/key-nets.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { pickKeyNets, roleOfName } = await import('../src/panels/scope/keyNets.ts');

// pin names as the editor's catalog gives them (editor/symbols/pins.ts)
const TWO = { vsin: ['+', '−'], vdc: ['+', '−'], vpulse: ['+', '−'], res: ['a', 'b'], cap: ['a', 'b'], ind: ['a', 'b'], diode: ['anode', 'cathode'] };
const part = (id, type, nets, pins = TWO[type]) => ({ id, type, nets, pins });
const circuit = (parts, names = {}) => ({ parts, names: new Map(Object.entries(names).map(([n, s]) => [Number(n), s])), ground: 0 });
const pick = (c, max) => pickKeyNets(c, max).map(k => (k.kind === 'i' ? `I(${k.part})` : k.name || `net${k.net}`));

test('an RC low-pass without labels: the far end (the output) and the source signal', () => {
  const c = circuit([part('V1', 'vsin', [1, 0]), part('R1', 'res', [1, 2]), part('C1', 'cap', [2, 0])]);
  const k = pickKeyNets(c);
  assert.deepEqual(k.map(x => [x.net, x.why]), [[1, 'signal of V1'], [2, 'far end from the source']]);
});

test('an RC low-pass with IN and OUT labels: OUT first, then IN', () => {
  const c = circuit([part('V1', 'vsin', [1, 0]), part('R1', 'res', [1, 2]), part('C1', 'cap', [2, 0])], { 1: 'IN', 2: 'OUT' });
  assert.deepEqual(pick(c), ['OUT', 'IN']);
});

test('a 3-stage RC ladder: the last node is the far end, not the middle ones', () => {
  const c = circuit([part('V1', 'vsin', [1, 0]), part('R1', 'res', [1, 2]), part('C1', 'cap', [2, 0]), part('R2', 'res', [2, 3]), part('C2', 'cap', [3, 0]), part('R3', 'res', [3, 4]), part('C3', 'cap', [4, 0])]);
  assert.deepEqual(pickKeyNets(c).map(k => k.net), [1, 4]);
});

test('an inverting op-amp with supply rails: output, input, then the rails', () => {
  const c = circuit([
    part('V1', 'vsin', [1, 0]), part('R1', 'res', [1, 2]), part('R2', 'res', [2, 3]),
    part('U1', 'opamp', [0, 2, 3, 4, 5], ['in+', 'in−', 'out', 'v+', 'v−']),
    part('VCC', 'vdc', [4, 0]), part('VEE', 'vdc', [0, 5]),
  ]);
  const k = pickKeyNets(c);
  assert.deepEqual(k.map(x => [x.net, x.why]), [[3, 'output of U1'], [1, 'signal of V1'], [4, 'supply from VCC'], [5, 'supply from VEE']]);
  // the inverting input (a virtual ground) is not one of them
  assert.ok(!k.some(x => x.net === 2));
});

test('a buck converter without labels: switch node, output, inductor current, input rail', () => {
  const c = circuit([
    part('VIN', 'vdc', [1, 0]), part('M1', 'nmos', [1, 2, 3], ['d', 'g', 's']), part('VG', 'vpulse', [2, 0]),
    part('D1', 'diode', [0, 3]), part('L1', 'ind', [3, 4]), part('C1', 'cap', [4, 0]), part('RL', 'res', [4, 0]),
  ]);
  const k = pickKeyNets(c);
  assert.deepEqual(k.map(x => (x.kind === 'i' ? `I(${x.part})` : `${x.net}:${x.why}`)), ['3:switching node at L1', '4:far end from the source', 'I(L1)', '1:supply from VIN']);
});

test('a buck converter with labels: VOUT, SW, VIN and the inductor current', () => {
  const c = circuit([
    part('V1', 'vdc', [1, 0]), part('M1', 'nmos', [1, 2, 3], ['d', 'g', 's']), part('VG', 'vpulse', [2, 0]),
    part('D1', 'diode', [0, 3]), part('L1', 'ind', [3, 4]), part('C1', 'cap', [4, 0]), part('RL', 'res', [4, 0]),
  ], { 1: 'VIN', 3: 'SW', 4: 'VOUT' });
  assert.deepEqual(pick(c), ['VOUT', 'SW', 'VIN', 'I(L1)']);
});

test('logic: every gate output, ground never, at most max', () => {
  const g = (id, a, b, y) => part(id, 'and', [a, b, y], ['in1', 'in2', 'out']);
  const c = circuit([part('V1', 'vpulse', [1, 0]), part('V2', 'vpulse', [2, 0]), g('U1', 1, 2, 3), g('U2', 3, 2, 4), g('U3', 4, 1, 5)], { 0: 'GND' });
  const k = pickKeyNets(c, 3);
  assert.equal(k.length, 3);
  assert.deepEqual(k.map(x => x.net), [3, 4, 5]);
  assert.ok(pickKeyNets(c, 10).every(x => x.net !== 0));
  assert.deepEqual(pickKeyNets(c, 0), []);
});

test('a source in series with another (signal plus noise): only the grounded one marks its net', () => {
  const c = circuit([part('V1', 'vsin', [1, 0]), part('V2', 'vsin', [2, 1]), part('R1', 'res', [2, 3]), part('C1', 'cap', [3, 0])], { 2: 'IN', 3: 'OUT' });
  assert.deepEqual(pick(c), ['OUT', 'IN']);
  // no ground at all: both sides of the source
  const f = { ...circuit([part('V1', 'vdc', [1, 2]), part('R1', 'res', [1, 2])]), ground: null };
  assert.deepEqual(pickKeyNets(f).map(k => k.net), [1, 2]);
});

test('a labelled rail and a named ground; nothing to pick in an empty circuit', () => {
  const c = circuit([part('B1', 'battery', [1, 2], ['+', '−']), part('R1', 'res', [1, 2])], { 1: '+12V', 2: 'AGND' });
  assert.deepEqual(pick(c), ['+12V']);
  assert.deepEqual(pickKeyNets(circuit([])), []);
});

test('net name roles', () => {
  assert.equal(roleOfName('VOUT').why, 'named output');
  assert.equal(roleOfName('out2').why, 'named output');
  assert.equal(roleOfName('SW').why, 'switching node');
  assert.equal(roleOfName('LX1').why, 'switching node');
  assert.equal(roleOfName('FB').why, 'feedback');
  assert.equal(roleOfName('VIN').why, 'input');
  assert.equal(roleOfName('IN').why, 'input');
  assert.equal(roleOfName('VCC').why, 'supply rail');
  assert.equal(roleOfName('+5V').why, 'supply rail');
  assert.equal(roleOfName('3.3V').why, 'supply rail');
  assert.equal(roleOfName('V3V3').why, 'supply rail');
  assert.equal(roleOfName('VSENSE').why, 'labelled net');
  assert.equal(roleOfName('BIAS').why, 'labelled net');
  assert.equal(roleOfName('GND'), null);
  assert.equal(roleOfName('0'), null);
});
