// Inspector fields for keys the engine reads (0.7.0 gap list: supercap slow branch, unbuffered inverter, BJT substrate).
// Run: node --test ui/tests/p3-gap-fields.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { paramDefs } = await import('../src/panels/inspector/params.ts');

const keys = (part) => paramDefs(part).map(d => d.key);
const def = (part, k) => paramDefs(part).find(d => d.key === k);

test('a supercapacitor shows its slow RC branch, other capacitors do not', () => {
  const s = keys({ type: 'cap', variant: 'supercap', p: {} });
  assert.ok(s.includes('r2') && s.includes('c2'));
  assert.equal(def({ type: 'cap', variant: 'supercap', p: {} }, 'r2').unit, 'Ω');
  assert.equal(def({ type: 'cap', variant: 'supercap', p: {} }, 'c2').unit, 'F');
  for (const v of [undefined, 'ceramic', 'polarized', 'tantalum']) {
    const k = keys({ type: 'cap', variant: v, p: {} });
    assert.ok(!k.includes('r2') && !k.includes('c2'), String(v));
  }
});

test('the unbuffered inverter (variant u04) shows gain, output resistance and supply current only for itself', () => {
  const u = keys({ type: 'logic', variant: 'u04', p: {} });
  for (const k of ['gain', 'rout', 'icc']) assert.ok(u.includes(k), k);
  assert.equal(def({ type: 'logic', variant: 'u04', p: {} }, 'rout').def, 'auto');
  assert.equal(def({ type: 'logic', variant: 'u04', p: {} }, 'gain').def, 20);
  const n = keys({ type: 'logic', variant: '00', p: {} });
  assert.ok(!n.includes('gain') && n.includes('rout') && n.includes('icc'));
});

test('a BJT offers the substrate connection, empty means vertical NPN and lateral PNP', () => {
  for (const type of ['npn', 'pnp']) {
    const d = def({ type, p: {} }, 'subs');
    assert.ok(d, type);
    assert.ok(d.unset);
  }
});

test('the new fields carry plain text', () => {
  for (const part of [{ type: 'cap', variant: 'supercap', p: {} }, { type: 'logic', variant: 'u04', p: {} }, { type: 'npn', p: {} }]) {
    for (const d of paramDefs(part)) assert.ok(!/[;!]|—/.test(d.label + (d.note ?? '')), `${part.type} ${d.key}`);
  }
});

test('a VDMOS offers the Rds(on) and gate-charge curves with their test conditions, a level 1 MOSFET does not', () => {
  const v = { type: 'nmos', variant: 'vdmos', p: {} };
  for (const k of ['rds_t', 'qg', 'qg_vds', 'qg_id', 'crss', 'rdson']) assert.ok(keys(v).includes(k), k);
  assert.ok(def(v, 'rds_t').curve && def(v, 'qg').curve);
  assert.equal(def(v, 'qg_vds').def, 48);
  const m = keys({ type: 'nmos', p: {} });
  for (const k of ['rds_t', 'qg', 'qg_vds', 'qg_id', 'crss']) assert.ok(!m.includes(k), k);
  for (const d of paramDefs(v)) assert.ok(!/[;!]|—/.test(d.label + (d.note ?? '') + (d.curve?.hint ?? '')), d.key);
});

test('winding, coil and diode temperature and capacitance fields', () => {
  assert.ok(keys({ type: 'ind', p: {} }).includes('dcr_tc'));
  for (const t of ['relay']) for (const k of ['tc_coil', 'temp', 'tnom']) assert.ok(keys({ type: t, p: {} }).includes(k), k);
  for (const v of ['signal', 'schottky', 'zener']) for (const k of ['cjv', 'vr_cj']) assert.ok(keys({ type: 'diode', variant: v, p: {} }).includes(k), k);
  assert.ok(!keys({ type: 'diode', variant: 'tvs_bi', p: {} }).includes('cjv'));
  assert.ok(keys({ type: 'logic', variant: '00', p: {} }).includes('rout') && keys({ type: 'gate', p: {} }).includes('icc'));
});

test('a power block with no kind shows the fields of its variant, as the engines run it (D07)', () => {
  const buck = { type: 'reg', variant: 'buck', p: {} };
  assert.equal(def(buck, 'kind').def, 'buck');
  for (const k of ['fsw', 'ripple', 'eff']) assert.ok(keys(buck).includes(k), k);
  for (const k of ['vdo', 'psrr_db', 'fu']) assert.ok(!keys(buck).includes(k), k);
  // the kind key wins over the variant, and a block with neither is an LDO
  const ldo = { type: 'reg', variant: 'buck', p: { kind: 'ldo' } };
  assert.ok(keys(ldo).includes('psrr_db') && !keys(ldo).includes('fsw'));
  assert.equal(def({ type: 'reg', p: {} }, 'kind').def, 'ldo');
  assert.ok(keys({ type: 'reg', p: {} }).includes('vdo'));
});
