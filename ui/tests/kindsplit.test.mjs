// Library groups of zener-kind models (zener / TVS / ESD) and AVX capacitor codes: every case is a real catalog entry.
// Run: node --test ui/tests/kindsplit.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { zenerGroup, CAP_MPN } = await import('../src/panels/library/kindsplit.ts');

const g = (mpn, desc = '', file = '') => zenerGroup({ mpn, desc, file });

test('zeners stay zeners', () => {
  for (const n of ['BZX84C5V1', 'DI_DDZ10C', 'CMZ5334B', 'mm3z3v3t1g', 'szmmsz5235bt1g', '1N4733A', 'DI_ZM4742A', 'PZU5.1B', 'CMHZ4697', 'DFLZ12'])
    assert.equal(g(n), 'diodes/zener', n);
});

test('TVS families go to Protection > TVS', () => {
  for (const n of ['SMAJ5.0A', 'smbj5_0a', 'P6KE6V8A', '1.5KE18A', '1pmt12at3', '3smc22ca', 'tpsma16a', 'smf24at1', 'sa5_0a', 'SA5V0A',
    'TVSP_DO-214AA_824520162', 'TVS_DFN2020_824043817', 'nup2105l-tvs', 'p6smb11tvs', 'P6AFC18A-AU', 'bzw04p53', '1sma26at3g'])
    assert.equal(g(n), 'protection/tvs', n);
  // by the file or the description when the name says nothing
  assert.equal(g('824500302', '', 'wurth-pspice/library/WE-TVS-Standard-Series.lib'), 'protection/tvs');
  assert.equal(g('X1', 'Transient Voltage Suppressor 400 W'), 'protection/tvs');
});

test('ESD diodes go to Protection > ESD', () => {
  for (const n of ['esd7004mutag', 'ESD5B50T1G-Z', 'PESD5V0S1BA', 'esdm3031tvs', 'szesd9b5.0st5g']) assert.equal(g(n), 'protection/esd', n);
});

test('names that look alike are not TVS', () => {
  // SA157 / SA263 are rectifiers (no A suffix after the voltage), P600x are 6 A rectifiers, TVSOP is a TI package
  for (const n of ['SA157', 'SA263', 'P600J', 'TVSOP_PKG']) assert.equal(g(n), 'diodes/zener', n);
});

test('AVX tantalum, polymer and niobium oxide codes are capacitors', () => {
  for (const n of ['TACH226K004R', 'TAJA106K010R', 'TPSW476K010R0125_IC', 'TCJA106K010R0300', 'NOJA106K006R', 'THJA105K016R']) assert.ok(CAP_MPN.test(n), n);
  for (const n of ['TPS54383', 'TPS61020', 'TL431', 'TCA0372', 'NOT1G04']) assert.ok(!CAP_MPN.test(n), n);
});
