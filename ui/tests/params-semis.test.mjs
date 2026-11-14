// The SPICE parameters the Inspector lists for diodes, BJTs, MOSFETs, VDMOS and JFETs (devparams-x.ts) are keys the
// engine really reads (crates/bs-engine/src/devices/semi), each with a unit, a label and the default the engine uses;
// the passives' and sources' keys are read by passive_x.rs / sources.rs. Run: node --test ui/tests/params-semis.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const vite = await createServer({ root: path.join(here, '..'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const X = await vite.ssrLoadModule('/src/panels/inspector/devparams-x.ts');
const PR = await vite.ssrLoadModule('/src/panels/inspector/params.ts');
const PP = await vite.ssrLoadModule('/src/panels/inspector/passive-params.ts');
const src = f => fs.readFileSync(path.join(root, 'crates/bs-engine/src', f), 'utf8');
const reads = (text, key) => new RegExp(`"${key}"`).test(text);

const FILES = {
  diode: ['devices/semi/diode.rs', 'noise.rs'], led: ['devices/semi/diode.rs', 'noise.rs'],
  npn: ['devices/semi/bjt.rs', 'noise.rs'], pnp: ['devices/semi/bjt.rs', 'noise.rs'],
  nmos: ['devices/semi/mos.rs', 'devices/semi/vdmos.rs', 'noise.rs'], pmos: ['devices/semi/mos.rs', 'devices/semi/vdmos.rs', 'noise.rs'],
  njf: ['devices/semi/jfet.rs', 'noise.rs'], pjf: ['devices/semi/jfet.rs', 'noise.rs'],
};

test('every extra SPICE key is read by the engine of its part', () => {
  const lists = { diode: X.DIODE_X, led: X.DIODE_X, npn: X.BJT_X, pnp: X.BJT_X, nmos: [...X.MOS_X, ...X.VDMOS_X], pmos: [...X.MOS_X, ...X.VDMOS_X], njf: X.JFET_X, pjf: X.JFET_X };
  for (const [type, defs] of Object.entries(lists)) {
    const text = FILES[type].map(src).join('\n');
    for (const d of defs) assert.ok([d.key, ...(d.aliases ?? [])].some(k => reads(text, k)), `${type}: the engine never reads ${d.key}`);
  }
});

test('the extras are listed in the Inspector with a unit label, a group or a note, and no key twice', () => {
  const cases = [['diode', undefined, { }], ['led', undefined, { }], ['npn', undefined, { }], ['pnp', undefined, { }], ['nmos', undefined, { }], ['nmos', 'vdmos', { vdmos: 1 }], ['njf', undefined, { }], ['pjf', undefined, { }]];
  for (const [type, variant, p] of cases) {
    const defs = PR.paramDefs({ type, variant, p });
    const keys = defs.map(d => d.key);
    assert.equal(new Set(keys).size, keys.length, `${type}${variant ? ':' + variant : ''} lists a key twice: ${keys.filter((k, i) => keys.indexOf(k) !== i)}`);
    for (const k of ['kf', 'af']) assert.ok(keys.includes(k) || variant === 'vdmos', `${type} lacks ${k}`);
    for (const d of defs) assert.ok(d.label && d.label.length > 2, `${type}.${d.key} has no label`);
  }
  const bjt = PR.paramDefs({ type: 'npn', p: {} }).map(d => d.key);
  for (const k of ['ptf', 'nkf', 'iss', 'rco', 'quasimod']) assert.ok(bjt.includes(k), `npn ${k}`);
  const mos = PR.paramDefs({ type: 'nmos', p: {} }).map(d => d.key);
  for (const k of ['mjsw', 'rsh', 'tpg', 'delvto', 'nrd']) assert.ok(mos.includes(k), `nmos ${k}`);
  const vd = PR.paramDefs({ type: 'nmos', variant: 'vdmos', p: { vdmos: 1 } }).map(d => d.key);
  for (const k of ['texp0', 'texp1', 'trd1', 'tcvth', 'mu']) assert.ok(vd.includes(k), `vdmos ${k}`);
  assert.ok(!vd.includes('tpg') && !vd.includes('rsh'), 'level 1-3 keys are not listed for a VDMOS');
});

test('the defaults are the engine defaults that keep results unchanged', () => {
  const d = (type, key, part = {}) => PR.paramDefs({ type, p: {}, ...part }).find(x => x.key === key)?.def;
  assert.equal(d('npn', 'nkf'), 0.5);
  assert.equal(d('npn', 'ns'), 1);
  assert.equal(d('npn', 'vo'), 10);
  assert.equal(d('diode', 'php'), 1);
  assert.equal(d('diode', 'ntun'), 30);
  assert.equal(d('nmos', 'nrd'), 1);
  assert.equal(d('nmos', 'tpg'), 1);
  assert.equal(d('nmos', 'mjsw'), 0.5);
  assert.equal(d('njf', 'xti'), 3);
  assert.equal(PR.paramDefs({ type: 'nmos', variant: 'vdmos', p: { vdmos: 1 } }).find(x => x.key === 'texp1').def, 0.3);
  assert.equal(PR.paramDefs({ type: 'nmos', variant: 'vdmos', p: { vdmos: 1 } }).find(x => x.key === 'mu').def, -1.5);
});

test('the passives\' extra keys are read by passive_x.rs and exported', () => {
  const eng = src('devices/passive_x.rs'), exp = src('export.rs');
  for (const defs of [PP.RES_EXTRA, PP.CAP_EXTRA, PP.IND_EXTRA]) {
    for (const d of defs) {
      assert.ok([d.key, ...(d.aliases ?? [])].some(k => reads(eng, k) || reads(src('devices/passive.rs'), k) || (d.when && reads(src('devices/ext/board.rs'), k))), `${d.key} is not read by the engine`);
    }
  }
  for (const k of ['rleak', 'cbias', 'lisat', 'srf', 'vc1', 'vc2', 'tc1']) assert.ok(reads(eng, k) || reads(exp, k), k);
  assert.ok(exp.includes('passive_x_cap') && exp.includes('passive_x_ind') && exp.includes('passive_x_res'));
});

test('the sources\' keys are read by sources.rs and exported', () => {
  const s = src('devices/sources.rs'), exp = src('export.rs');
  for (const k of ['theta', 'rs', 'rp', 'td1', 'tau1', 'mdi', 'oc', 'ac_mag', 'vmin', 'imax']) assert.ok(reads(s, k) || reads(src('analysis.rs'), k), `sources.rs never reads ${k}`);
  assert.ok(exp.includes('"rs"') && exp.includes('"rp"') && /SIN\(\{\} \{\} \{\} \{\} \{\} \{\}\)/.test(exp), 'the export carries rs, rp and theta');
});

test('docs/DEVICES.md documents every new key', () => {
  const doc = fs.readFileSync(path.join(root, 'docs/DEVICES.md'), 'utf8');
  const keys = [...X.DIODE_X, ...X.BJT_X, ...X.MOS_X, ...X.VDMOS_X, ...X.JFET_X, ...PP.RES_EXTRA, ...PP.CAP_EXTRA, ...PP.IND_EXTRA, ...X.LED_X, ...X.RDSON_X, ...X.IGBT_X, ...X.TVS_X, ...X.DIODE_DS].map(d => d.key)
    .concat(['theta', 'rs', 'rp', 'td1', 'tau1', 'td2', 'tau2', 'mdi', 'fs', 'oc', 'fm', 'ac_mag', 'ac_phase', 'vmin', 'vmax', 'imin', 'imax', 'ocv']);
  const missing = [...new Set(keys)].filter(k => !doc.includes('`' + k + '`'));
  assert.deepEqual(missing, []);
});

test('the P1 datasheet helpers are listed and read by the engine', () => {
  const defs0 = (type, variant) => PR.paramDefs({ type, variant, p: {} }).map(d => d.key);
  const ds = src('devices/semi/datasheet.rs'), semi = src('devices/semi.rs'), prot = src('devices/ext/prot.rs'), board = src('devices/ext/board.rs');
  for (const d of X.LED_X) assert.ok(reads(ds, d.key), `led ${d.key}`);
  for (const d of X.RDSON_X) assert.ok(reads(ds, d.key), `mos ${d.key}`);
  for (const d of X.IGBT_X) assert.ok(reads(semi, d.key), `igbt ${d.key}`);
  for (const d of X.DIODE_DS) assert.ok(reads(ds, d.key), `diode ${d.key}`);
  assert.ok(defs0('diode').includes('ir') && defs0('diode', 'tvs_bi').includes('rdyn') && !defs0('diode', 'tvs_bi').includes('ir') && !defs0('led').includes('ir'));
  for (const k of ['cies', 'coes', 'cres']) assert.ok(defs0('igbt').includes(k), k);
  for (const d of X.TVS_X) assert.ok(reads(prot, d.key), `tvs ${d.key}`);
  assert.ok(reads(board, 'ocv'));
  const defs = (type, variant, p = {}) => PR.paramDefs({ type, variant, p }).map(d => d.key);
  for (const k of ['vf', 'if_test', 'iv']) assert.ok(defs('led').includes(k), k);
  for (const t of ['nmos', 'pmos']) for (const k of ['rdson', 'vgs_rds', 'rdson2', 'vgs_rds2']) assert.ok(defs(t).includes(k), `${t} ${k}`);
  for (const k of ['rce', 'ic_vce', 'tf', 'tail_frac', 'fwd']) assert.ok(defs('igbt').includes(k), k);
  assert.ok(defs('diode', 'tvs_bi').includes('rdyn') && !defs('diode', 'signal').includes('rdyn'));
  assert.equal(PR.paramDefs({ type: 'diode', variant: 'tvs_bi', p: {} }).find(d => d.key === 'bv').def, 6.8);
  assert.equal(PR.paramDefs({ type: 'led', p: {} }).find(d => d.key === 'iv').curve.y.log, true);
});
