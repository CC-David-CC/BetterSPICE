// Live-view equivalents of vendor subcircuits (ui/src/panels/library/equivs.ts). Run: node --test ui/tests/equiv.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { icPinout } from '../src/panels/library/pinroles.ts';
import { resolveAlias } from '../src/panels/library/aliases.ts';
import { partEquiv, equivPlacement, needsEquiv, equivOps, lookupIn, equivState, staleEquivs } from '../src/panels/library/equivs.ts';

const cap = {
  equiv: { type: 'cap', p: { c: 1e-7, esr: 0.03, esl: 5e-10 } },
  err: 0.03, max: 0.09, band: [100, 6e6],
  how: 'capacitor 100 nF, ESR 30 mΩ, ESL 500 pH, impedance fit within 3 % (100 Hz to 6 MHz)',
};
const diode = { equiv: { type: 'diode', p: { is: 1e-12, n: 1.4 }, pins: [1, 0] }, err: 0.1, how: 'diode IS 1 pA, N 1.4' };

test('the part gets the equivalent marked as an approximation, with its error and sentence', () => {
  const e = partEquiv(cap);
  assert.deepEqual(e.p, { c: 1e-7, esr: 0.03, esl: 5e-10 });
  assert.equal(e.type, 'cap');
  assert.equal(e.approx, true);
  assert.equal(e.err, 0.03);
  assert.match(e.how, /^capacitor 100 nF/);
  assert.equal(e.pins, undefined);
  // the pin map (anode on the second pin) is kept, and the record is copied, not shared
  assert.deepEqual(partEquiv(diode).pins, [1, 0]);
  e.p.c = 5;
  assert.equal(cap.equiv.p.c, 1e-7);
});

test('placing a model: the box keeps the vendor pins and runs as the equivalent', () => {
  const p = equivPlacement({ mpn: 'GRM188R71C104KA01' }, icPinout(['port1', 'port2']), cap);
  assert.equal(p.title, 'GRM188R71C104KA01');
  assert.equal(p.pinout.split(' ').length, 2);
  assert.match(p.pinout, /^port1:\w port2:\w$/);
  assert.equal(p.equiv.type, 'cap');
  assert.equal(p.equiv.approx, true);
});

test('only vendor subcircuits without an equivalent need one', () => {
  assert.equal(needsEquiv({ id: 'U1', type: 'subckt', p: { modelId: 'abc123', model: 'X' } }), true);
  assert.equal(needsEquiv({ id: 'U1', type: 'subckt', p: { modelId: 'abc123', equiv: { type: 'cap' } } }), false);
  assert.equal(needsEquiv({ id: 'U1', type: 'subckt', p: { model: 'X' } }), false); // not from the catalog
  assert.equal(needsEquiv({ id: 'U1', type: 'subckt', p: { modelId: '' } }), false);
  assert.equal(needsEquiv({ id: 'C1', type: 'cap', p: { modelId: 'abc123' } }), false); // a fitted part of its own type
  assert.equal(needsEquiv({ id: 'U2', type: 'subckt' }), false);
});

test('opening a circuit attaches the equivalent to the parts that lack it', () => {
  const all = { c1id: cap, d1id: diode };
  const aliases = { oldid: 'c1id' };
  const parts = [
    { id: 'U1', type: 'subckt', p: { modelId: 'c1id', model: 'A' } },
    { id: 'U2', type: 'subckt', p: { modelId: 'oldid', model: 'A' } }, // dropped duplicate: its keeper's equivalent
    { id: 'U3', type: 'subckt', p: { modelId: 'd1id', equiv: { type: 'diode', p: { is: 1 } } } }, // already has one: kept
    { id: 'U4', type: 'subckt', p: { modelId: 'unknown' } }, // not in the catalog's equivalents: nothing made up
    { id: 'R1', type: 'res', p: { r: 1000 } },
  ];
  const ops = equivOps(parts, id => lookupIn(all, id, k => resolveAlias(k, aliases)));
  assert.deepEqual(ops.map(o => o.id), ['U1', 'U2']);
  assert.ok(ops.every(o => o.op === 'set' && o.key === 'equiv' && o.value.type === 'cap' && o.value.approx));
  // run again on the result: nothing left to do (the watcher settles)
  const done = parts.map(p => (ops.find(o => o.id === p.id) ? { ...p, p: { ...p.p, equiv: ops.find(o => o.id === p.id).value } } : p));
  assert.deepEqual(equivOps(done, id => lookupIn(all, id, k => resolveAlias(k, aliases))), []);
});

test('lookups read own properties only', () => {
  assert.equal(lookupIn({}, 'toString'), undefined);
  assert.equal(lookupIn({}, '__proto__'), undefined);
  assert.equal(lookupIn({ a: cap }, 'a'), cap);
});

test('multi-pin records (power MOSFET, gate, generic N-port) keep their pin map and parameters', () => {
  const mos = { equiv: { type: 'nmos', variant: 'power', p: { vto: 3, kp: 20, lambda: 0.02, rd: 0.005, cgs: 2e-9, bodyDiode: 0, is: 1e-12 }, pins: [0, 1, 2] }, err: 0.08, how: 'n-channel power MOSFET: VTO 3 V' };
  const e = partEquiv(mos);
  assert.equal(e.type, 'nmos');
  assert.equal(e.variant, 'power');
  assert.deepEqual(e.pins, [0, 1, 2]);
  assert.equal(e.p.bodyDiode, 0);
  // a buffer maps both engine inputs onto one vendor pin
  assert.deepEqual(partEquiv({ equiv: { type: 'and', p: { vdd: 5 }, pins: [1, 1, 0] } }).pins, [1, 1, 0]);
  // the generic N-port has no pin map: one conductance per pair of the box's own pins
  const np = partEquiv({ equiv: { type: 'nport', p: { g3_4: 4e-4, g0_4: 1e-7 } }, how: 'generic loading model' });
  assert.equal(np.pins, undefined);
  assert.equal(np.p.g3_4, 4e-4);
  assert.equal(np.approx, true);
  const ops = equivOps([{ id: 'U1', type: 'subckt', p: { modelId: 'm1' } }], id => (id === 'm1' ? { equiv: { type: 'nport', p: { g1_n: 1e-9 } } } : undefined));
  assert.equal(ops.length, 1);
  assert.equal(ops[0].value.type, 'nport');
});

test('a multi-unit package keeps its units (a register of several flip-flops)', () => {
  const reg = { equiv: { type: 'multi', p: {}, units: [{ type: 'gate', variant: 'ff_d_r_nq', p: { slow: 1, family: 'ls' }, pins: [2, 1, 0, 4] }, { type: 'gate', variant: 'ff_d_r_nq', p: { slow: 1, family: 'ls' }, pins: [3, 1, 0, 5] }] }, how: '2-unit package' };
  const e = partEquiv(reg);
  assert.equal(e.type, 'multi');
  assert.equal(e.units.length, 2);
  assert.deepEqual(e.units[1].pins, [3, 1, 0, 5]);
  assert.equal(e.units[0].p.family, 'ls');
  // a copy: editing the placed part's units does not change the catalog record
  e.units[0].pins[0] = 9;
  assert.equal(reg.equiv.units[0].pins[0], 2);
});


test('a stored equivalent is compared with the catalog\'s: same, refitted, or no longer listed', () => {
  const stored = partEquiv(cap);
  assert.equal(equivState(stored, cap), 'same');
  // the sentence and the error do not matter; the values the live view runs do
  assert.equal(equivState(stored, { ...cap, err: 0.5, how: 'another sentence' }), 'same');
  assert.equal(equivState(stored, { ...cap, equiv: { ...cap.equiv, p: { ...cap.equiv.p, esr: 0.05 } } }), 'changed');
  assert.equal(equivState(stored, { ...cap, equiv: { ...cap.equiv, type: 'res', p: { r: 1 } } }), 'changed');
  assert.equal(equivState(stored, diode), 'changed');
  assert.equal(equivState(stored, undefined), 'gone');
  // key order in the stored parameters does not matter
  assert.equal(equivState({ ...stored, p: { esl: 5e-10, esr: 0.03, c: 1e-7 } }, cap), 'same');
});

test('staleEquivs lists the parts whose stored equivalent differs, on every sheet', () => {
  const cat = { C1: cap, D1: diode };
  const lookup = id => cat[id];
  const doc = {
    parts: [
      { id: 'U1', type: 'subckt', p: { modelId: 'C1', equiv: partEquiv(cap) } },                                 // current
      { id: 'U2', type: 'subckt', p: { modelId: 'C1', equiv: { ...partEquiv(cap), p: { c: 2e-7 } } } },            // refitted since
      { id: 'U3', type: 'subckt', p: { modelId: 'X9', equiv: partEquiv(cap) } },                                   // rejected / dropped
      { id: 'U4', type: 'subckt', p: { modelId: 'C1' } },                                                          // none stored: attached, not stale
      { id: 'R1', type: 'res', p: { r: 1 } },
    ],
    sheets: [{ name: 'Filter', doc: { parts: [{ id: 'U5', type: 'subckt', p: { modelId: 'D1', equiv: partEquiv(cap) } }] } }, { name: 'Empty' }],
  };
  assert.deepEqual(staleEquivs(doc, lookup), [
    { id: 'U2', sheet: '', state: 'changed' },
    { id: 'U3', sheet: '', state: 'gone' },
    { id: 'U5', sheet: 'Filter', state: 'changed' },
  ]);
});
