// Failed parts in the live view (src/state/liveFault.ts): the modes a part offers and the document the live engine runs.
// Run: node --test ui/tests/live-fault.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const F = await import('../src/state/liveFault.ts');

const doc = () => ({ parts: [
  { id: 'V1', type: 'vsin', pins: [[0, 0], [0, 4]], p: { amp: 12 } },
  { id: 'RL', type: 'res', pins: [[4, 0], [4, 4]], p: { r: '220' } },
  { id: 'U1', type: 'reg', pins: [[6, 0], [8, 0], [7, 2]], p: {} },
  { id: 'GND1', type: 'gnd', pins: [[0, 4]] },
], wires: [], sim: {} });

test('a resistor fails open, short or drifts; a three-pin part only opens; a ground not at all', () => {
  const d = doc();
  assert.deepEqual(F.faultModes(d.parts[1]), ['open', 'short', 'high', 'low']);
  assert.deepEqual(F.faultModes(d.parts[0]), ['open', 'short']);
  assert.deepEqual(F.faultModes(d.parts[2]), ['open']);
  assert.deepEqual(F.faultModes(d.parts[3]), []);
});

test('the live engine runs the fault, the file keeps the part, part order is kept', () => {
  const d = doc();
  assert.equal(F.withFaults(d, {}), d);
  const open = F.withFaults(d, { RL: 'open' });
  assert.deepEqual(open.parts.map(p => p.id), ['V1', 'RL', 'U1', 'GND1']);
  assert.equal(open.parts[1].bypass, 'open');
  assert.equal(d.parts[1].bypass, undefined);
  assert.equal(F.withFaults(d, { RL: 'short' }).parts[1].bypass, 'short');
  assert.equal(F.withFaults(d, { RL: 'high' }).parts[1].p.r, 330);
  assert.equal(F.withFaults(d, { RL: 'low' }).parts[1].p.r, 110);
  assert.equal(F.withFaults(d, { U1: 'short' }), d, 'a mode the part cannot take is left out');
});

test('fail and put back, and the note text', () => {
  F.setFault('RL', 'open');
  assert.deepEqual(F.liveFaults.peek(), { RL: 'open' });
  assert.equal(F.faultText('RL', 'open'), 'RL failed open');
  F.setFault('RL', null);
  assert.deepEqual(F.liveFaults.peek(), {});
});
