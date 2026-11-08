// Key figures: which rows a kind has, the numbers as written (units, no float noise), the source mark of each row, and the
// golden lines the Rust reader (crates/bs-models/src/info.rs) must reproduce. Run: node --test ui/tests/keyfigures.test.mjs
// Regenerate the golden file after a deliberate change: node ui/tests/keyfigures.test.mjs --write
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const k = await import('../src/panels/library/keyfigures.ts');
const input = JSON.parse(readFileSync(new URL('./fixtures/keyfig-cases.input.json', import.meta.url), 'utf8'));
const GOLD = new URL('./fixtures/keyfig-cases.golden.json', import.meta.url);
const plain = s => s.replace(/⁠ ⁠/g, ' ');
const run = c => {
  const set = k.buildFigures({ kind: c.kind, mpn: c.mpn, m: c.m, pins: c.pins, params: c.params, cls: c.cls });
  return set ? set.figures.map(f => plain(k.figureLine(f))) : null;
};
const got = Object.fromEntries(input.cases.map(c => [c.name, run(c)]));
if (process.argv.includes('--write')) { writeFileSync(GOLD, JSON.stringify(got, null, 1) + '\n'); console.log('written'); process.exit(0); }

test('the lines match the golden file the Rust reader is tested against', () => assert.deepEqual(got, JSON.parse(readFileSync(GOLD, 'utf8'))));

test('op-amp: gain-bandwidth, slew in V/us, swing to each rail, rail-to-rail verdict', () => {
  const l = got.LM358;
  assert.match(l.find(x => x.startsWith('Gain-bandwidth')), /^Gain-bandwidth product 810 kHz \[bench\]/);
  assert.match(l.find(x => x.startsWith('Slew rate')), /^Slew rate 0\.223 V\/µs \[bench\]/);
  assert.match(l.find(x => x.startsWith('Output high')), /^Output high, below V\+ 1\.46 V/);
  assert.match(l.find(x => x.startsWith('Rail-to-rail')), /^Rail-to-rail output No/);
});

test('float noise is not a figure: -5.7 pV of offset is 0 V', () => assert.match(got['TL072 offset floor'].find(x => x.startsWith('Input offset')), /^Input offset voltage 0 V \[bench\]/));

test('a model name with a suffix finds its datasheet entry', () => {
  assert.ok(k.sheetOf('2N3904_C'));
  assert.ok(k.sheetOf('LM358'));
  assert.equal(k.sheetOf('NOSUCHPART123'), undefined);
});

test('a Zener below 5.5 V has no "reverse leakage at 5 V" row (that current is its breakdown)', () => {
  assert.ok(!got['1N4733A'].some(x => x.startsWith('Reverse leakage')));
  assert.ok(got['1N4148'].some(x => x.startsWith('Reverse leakage')));
});

test('an adjustable regulator says its output is set by the bench divider', () => {
  const v = got['LM317 adjustable'].find(x => x.startsWith('Output voltage'));
  assert.match(v, /bench divider/);
  assert.ok(!/datasheet/.test(v));
});

test('every row has a source mark, a unit-bearing text and no raw float tails', () => {
  for (const c of input.cases) {
    const set = k.buildFigures({ kind: c.kind, mpn: c.mpn, m: c.m, pins: c.pins });
    if (!set) continue;
    for (const f of set.figures) {
      assert.ok(['bench', 'measured', 'fit', 'card', 'datasheet'].includes(f.source), f.id);
      assert.ok(!/\d{6,}/.test(plain(f.text)), `${c.name} ${f.id}: ${f.text}`);
      assert.ok(!/NaN|Infinity|undefined/.test(f.text), f.id);
    }
  }
});

test('datasheet-only rows are marked datasheet, bench rows keep the datasheet beside them', () => {
  const set = k.buildFigures({ kind: 'nmos', mpn: 'IRF540N' });
  assert.ok(set.figures.length >= 5 && set.figures.every(f => f.source === 'datasheet'));
  assert.equal(set.noModelFigures, true);
  const w = k.buildFigures({ kind: 'nmos', mpn: 'IRF540N', m: { rds_on: 0.0369, vth_250u: 3.55 } });
  const r = w.figures.find(f => f.id === 'rds');
  assert.equal(r.source, 'bench');
  assert.equal(r.sheet.read, 'remembered');
  assert.match(plain(r.sheet.text), /max 44 mΩ/);
});

test('fit and card parameters are marked by the fit class', () => {
  const e = k.buildFigures({ kind: 'diode', mpn: 'X', params: { cjo: 2e-11, tt: 7e-7, is: 5e-9 }, cls: 'exact' });
  assert.ok(e.figures.length === 3 && e.figures.every(f => f.source === 'card'));
  const a = k.buildFigures({ kind: 'diode', mpn: 'X', params: { cjo: 2e-11 }, cls: 'approx' });
  assert.equal(a.figures[0].source, 'fit');
  const o = k.buildFigures({ kind: 'opamp', mpn: 'X', params: { gbw: 1e6, slew: 5e5, gain: 100000 }, cls: 'approx' });
  assert.equal(plain(o.figures.find(f => f.id === 'a0').text), '100 dB');
});

test('measured now is marked measured; PSpice-measured results say so', () => {
  const s = k.buildFigures({ kind: 'opamp', mpn: 'X', m: { gbw: 1e6 }, measured: true });
  assert.equal(s.figures[0].source, 'measured');
  const p = k.buildFigures({ kind: 'opamp', mpn: 'X', m: { gbw: 1e6, _sim: 'pspice' } });
  assert.match(p.figures[0].cond, /measured in PSpice/);
});

test('fmtValue: units and digits', () => {
  const f = (...a) => plain(k.fmtValue(...a));
  assert.equal(f(0.0369015, 'Ohm'), '36.9 mΩ');
  assert.equal(f(222550, 'V/µs', 1e-6), '0.223 V/µs');
  assert.equal(f(1.96e-9, 'F'), '1.96 nF');
  assert.equal(f(103.87, 'dB'), '104 dB');
  assert.equal(f(25, 'ppm/°C'), '25 ppm/°C');
  assert.equal(f(130.2, ''), '130');
  assert.equal(f(NaN, 'V'), '–');
});

test('the summary line is short and plain', () => {
  const s = k.summaryLine(k.buildFigures({ kind: 'opamp', mpn: 'TL072', m: { gbw: 4479940, slew: 14086400, a0_db: 105.964, vos: -5.6e-12, vs: 5 } }));
  assert.equal(s, 'GBW 4.48 MHz, Slew 14.1 V/µs, Gain 106 dB, Vos 0 V');
});

test('unknown kinds have no figures and the table covers the kinds with a bench', () => {
  assert.equal(k.buildFigures({ kind: 'other', mpn: 'X' }), undefined);
  for (const kind of ['opamp', 'comparator', 'regulator', 'reference', 'nmos', 'pmos', 'npn', 'pnp', 'diode', 'zener', 'schottky', 'led', 'jfet', 'timer', 'logic']) assert.ok(k.hasFigures(kind), kind);
});
