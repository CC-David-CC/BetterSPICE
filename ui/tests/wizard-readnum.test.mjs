// Part Wizard field values (panels/wizard/build.ts readNum): the unit a field shows is accepted as typed, PDF minus signs and decimal commas read.
// build.ts imports the part catalog and the template JSON, so the test bundles it with vite first (a few seconds).
// Run: node --test ui/tests/wizard-readnum.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let B;
before(async () => {
  const { build } = await import('vite');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-readnum-'));
  await build({
    configFile: false, root: ui, logLevel: 'silent', publicDir: false, cacheDir: path.join(out, '.vite'),
    resolve: { alias: { '@': path.join(ui, 'src') } },
    ssr: { noExternal: true },
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    build: { ssr: path.join(ui, 'src/panels/wizard/build.ts'), outDir: out, emptyOutDir: true, minify: false, rollupOptions: { output: { format: 'es', entryFileNames: '[name].mjs' } } },
  });
  B = await import(pathToFileURL(path.join(out, 'build.mjs')).href);
}, { timeout: 120000 });

test('a unit that starts with a prefix letter is accepted as the field shows it', () => {
  for (const [t, u, want] of [['5 ppm', 'ppm', 5], ['50ppm/°C', 'ppm/C', 50], ['100 ppm/V', 'ppm/V', 100], ['2 mV/V', 'mV/V', 2], ['3 mT', 'mT', 3], ['1.5 N·m', 'N·m', 1.5], ['4 unit', 'unit', 4], ['2 A2s', 'A2s', 2]]) {
    assert.equal(B.readNum(t, u).v, want, `${t} in ${u}`);
  }
  // prefixes on a normal unit still scale
  assert.equal(B.readNum('5 mA', 'A').v, 0.005); assert.equal(B.readNum('13 V/µs', 'V/s').v, 13e6);
  assert.match(B.readNum('5 mV', 'A').err, /not A/);
});
test('a Unicode minus and a decimal comma read like the plain number', () => {
  assert.equal(B.readNum('−3.3', 'V').v, -3.3); assert.equal(B.readNum('3,3V', 'V').v, 3.3); assert.equal(B.readNum('1,5k', 'Ohm').v, 1500);
  assert.equal(B.readNum('0,5', 'V').v, 0.5); assert.equal(B.readNum('1.234,5', 'Ohm').v, 1234.5);
  assert.match(B.readNum('1.2.3', 'V').err, /not a number/);
});
test('every unit the templates use takes the number typed with that unit', async () => {
  const dirs = [path.join(ui, '../parts/templates'), path.join(ui, '../parts/templates/ext')];
  const units = new Set();
  for (const d of dirs) for (const f of fs.readdirSync(d)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    let j; try { j = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch { continue; }
    for (const x of j.fields ?? []) units.add(x.unit);
  }
  assert.ok(units.size > 20, `${units.size} units`);
  const bad = [];
  for (const u of units) {
    if (!u || /^\d/.test(u)) continue;
    const shown = B.dispUnit(u);
    for (const t of [`5 ${shown}`, `-5 ${shown}`]) if (B.readNum(t, u).err) bad.push(t);
  }
  assert.deepEqual(bad, []);
});

test('opening a part and saving it again keeps curve points to 12 digits', () => {
  const tplDir = path.join(ui, '../parts/templates');
  const nmos = JSON.parse(fs.readFileSync(path.join(tplDir, 'nmos.json'), 'utf8'));
  const bs = JSON.parse(fs.readFileSync(path.join(ui, '../crates/bs-parts/tests/fixtures/wizard-nmos-curves.bspart'), 'utf8'));
  const k = Object.keys(bs.curves)[0];
  const pts = [[0.123456789, 1.23456789e-9], [0.5, 2.5e-9], [12.3456789012, 9.87654321e-10]];
  bs.curves[k].points = pts;
  const st = B.bspartToWiz(bs, [nmos]);
  const out = JSON.parse(JSON.stringify(B.buildBspart(st, nmos)));
  assert.deepEqual(out.curves[k].points, pts);
});
