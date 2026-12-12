// Which packages each kind of part offers (panels/wizard/packages.ts, editor/rating.ts). Run: node --test ui/tests/wizard-packages.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { PACKAGES, PACKAGES_BY_KIND, packagesFor, findPackage } = await import('../src/panels/wizard/packages.ts');
const { KINDS } = await import('../src/editor/rating.ts');

const root = new URL('../../', import.meta.url);
const json = p => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const index = json('parts/templates/index.json');
const templates = index.map(e => ({ ...json('parts/templates/' + e.file), kind: e.kind, file: e.file }));
const names = kind => packagesFor(kind, undefined, []).map(p => p.name);

const CHIP = ['0201', '0402', '0603', '0805', '1206', '1210', '2010', '2512'];
const DIODE_CASE = ['SOD-123', 'SOD-323', 'SOD-523', 'SOD-923', 'MiniMELF', 'MELF', 'SMA', 'SMB', 'SMC', 'DO-214AA', 'DO-214AB', 'DO-214AC', 'PowerDI-123', 'DO-35', 'DO-41', 'DO-201'];
/** the only parts made in chip sizes: passives, chip LEDs and photo parts, chip ESD / TVS diodes, thermistors, chip antennas */
const CHIP_KINDS = new Set(['passive.resistor', 'passive.capacitor', 'passive.inductor', 'passives.ferrite', 'protection.fuse', 'protection.mov', 'protection.pptc', 'protection.esd',
  'sensors.ntc', 'sensors.ptc', 'sensors.rtd', 'diode.led', 'diode.tvs', 'opto.photodiode', 'opto.phototr', 'rf.antenna']);
const DIODE_KINDS = /^(diode\.|diodes\.(crd|diac)|protection\.esd|opto\.photodiode|sensors\.(ntc|ptc)$)/;

test('every part template has a list, and the table names no template that is gone', () => {
  const kinds = new Set(templates.map(t => t.kind));
  for (const k of kinds) if (k !== 'generic.device') assert.ok(k in PACKAGES_BY_KIND, `${k} has no package list`);
  for (const k of Object.keys(PACKAGES_BY_KIND)) assert.ok(kinds.has(k), `${k} is no template`);
});

test('every package the table names exists', () => {
  const known = new Set(PACKAGES.map(p => p.name));
  for (const [k, list] of Object.entries(PACKAGES_BY_KIND)) for (const n of list.split(/\s+/).filter(Boolean)) assert.ok(known.has(n), `${k}: ${n}`);
  assert.equal(known.size, PACKAGES.length, 'package names are unique');
});

test('chip sizes only on parts really made in them', () => {
  for (const k of Object.keys(PACKAGES_BY_KIND)) {
    const on = names(k).filter(n => CHIP.includes(n));
    if (!CHIP_KINDS.has(k)) assert.deepEqual(on, [], `${k} offers ${on}`);
  }
  for (const k of ['passive.resistor', 'passive.capacitor', 'passive.inductor']) for (const n of CHIP) assert.ok(names(k).includes(n), `${k} lacks ${n}`);
});

test('diode cases only on diodes (and the parts built in them)', () => {
  for (const k of Object.keys(PACKAGES_BY_KIND)) {
    const on = names(k).filter(n => DIODE_CASE.includes(n));
    if (!DIODE_KINDS.test(k) && k !== 'passive.resistor') assert.deepEqual(on, [], `${k} offers ${on}`);
  }
});

test('a part of more than two pins is never offered a two-pin package', () => {
  for (const t of templates) {
    if (t.kind === 'generic.device') continue;
    const counts = t.pins_by_variant ? Object.values(t.pins_by_variant).map(p => p.length) : [t.pins.length];
    if (Math.min(...counts) <= 2) continue;
    const two = packagesFor(t.kind, undefined, []).filter(p => p.pins === 2 && !p.name.startsWith('Terminal') && !p.name.startsWith('Header')).map(p => p.name);
    assert.deepEqual(two, [], `${t.kind} offers ${two}`);
  }
});

test('an LDO: its real packages and nothing else', () => {
  for (const k of ['regulator.ldo', 'power.ldo']) {
    const l = names(k);
    for (const n of ['TO-220', 'TO-92', 'SOT-223', 'SOT-89', 'SOT-89-5', 'SOT-23', 'SOT-23-5', 'DPAK', 'D2PAK', 'TO-263-5', 'DFN-6', 'DFN-8', 'SOIC-8']) assert.ok(l.includes(n), `${k} lacks ${n}`);
    for (const n of [...CHIP, ...DIODE_CASE, 'Axial', 'Radial-2', '5mm-LED', 'Header-1x2', 'Terminal-2', 'LQFP-100']) assert.ok(!l.includes(n), `${k} offers ${n}`);
  }
});

test('the generic part follows the device type chosen', () => {
  const all = templates.filter(t => t.kind !== 'generic.device');
  const of = d => packagesFor('generic.device', d, all).map(p => p.name);
  assert.deepEqual(of(''), [], 'nothing before a device is chosen');
  assert.ok(of('res').includes('0603'));
  assert.ok(of('reg').includes('TO-220') && !of('reg').includes('0603'));
  assert.ok(of('nmos').includes('TO-220') && !of('nmos').includes('0603'));
  assert.ok(of('diode').includes('SOD-123'));
});

test('the library parts all sit on a package their kind offers', () => {
  const dir = new URL('parts/library/', root);
  let checked = 0;
  for (const f of readdirSync(dir).filter(f => f.endsWith('.bspart'))) {
    const d = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    const pre = findPackage(d.package?.name ?? '');
    const kind = d.identity?.category ?? d.kind ?? d.template;
    if (!pre || !kind || !(kind in PACKAGES_BY_KIND)) continue;
    checked++;
    assert.ok(names(kind).includes(pre.name), `${f}: ${kind} on ${pre.name}`);
  }
  assert.ok(checked >= 15, `only ${checked} parts were checked`);
});

test('the inspector: chip sizes only on resistors, capacitors, inductors and LEDs', () => {
  for (const k of KINDS) {
    const chip = k.pkgs.filter(p => CHIP.some(c => p.name.includes(c)));
    if (chip.length) assert.ok(/^(res|cap-mlcc|ind|led)$/.test(k.id), `${k.id}: ${chip.map(p => p.name)}`);
  }
  // transistors carry maximum ratings (voltage classes, never chip sizes): see the check on the chip names above
  assert.ok(KINDS.find(k => k.has('nmos', undefined))?.pkgs.every(p => p.group === 'Voltage class'));
  for (const t of ['ldo', 'reg', 'opamp', 'comparator', 'ctrl', 'timer555']) assert.equal(KINDS.find(k => k.has(t, undefined))?.pkgs.length ?? 0, 0, `${t} shows a package list`);
  // a regulator carries only its thermal ratings, for Derating's Temperature row
  assert.deepEqual(KINDS.find(k => k.has('reg', undefined))?.limits.map(l => l.key), ['tjmax', 'rth']);
});
