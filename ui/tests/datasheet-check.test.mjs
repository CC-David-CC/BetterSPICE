// "Checked against datasheet" (panels/library/dsCheckStore.ts, DatasheetCheck.tsx, the library chip in catalog.ts).
// Bundles the modules with vite first (a few seconds). Run: node --test ui/tests/datasheet-check.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let S, V;
before(async () => {
  const { build } = await import('vite');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-dscheck-'));
  const entry = path.join(out, 'entry.ts');
  const lib = path.join(ui, 'src/panels/library').replace(/\\/g, '/');
  fs.writeFileSync(entry, `export * as S from '${lib}/dsCheckStore';\nexport * as V from '${lib}/DatasheetCheck';\n`);
  await build({
    configFile: false, root: ui, logLevel: 'silent', publicDir: false, cacheDir: path.join(out, '.vite'),
    resolve: { alias: { '@': path.join(ui, 'src') } },
    ssr: { noExternal: true },
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    build: { ssr: entry, outDir: out, emptyOutDir: false, minify: false, rollupOptions: { output: { format: 'es', entryFileNames: '[name].mjs' } } },
  });
  ({ S, V } = await import(pathToFileURL(path.join(out, 'entry.mjs')).href));
}, { timeout: 180000 });

const rec = (o, specs, n = 0) => ({ c: 1, d: '2026-11-20', o, v: 'diodes', k: 'npn', t: 'FMMT555', u: 'https://x.com/a.pdf', h: 'ab', n, s: specs });
const OK = { i: 'vcesat', r: 'PASS', lo: undefined, ty: 0.097, hi: 0.3, u: 'V', m: 0.125, p: 4 };
const BAD = { i: 'hfe', r: 'FLAG', lo: 100, u: '', m: 8.85, p: 1 };

// all text of a vnode tree (function components are called with their props)
function text(n) {
  if (n == null || n === false || n === true) return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(text).join('');
  if (typeof n.type === 'function') return text(n.type(n.props));
  return text(n.props?.children);
}

test('only a model with a record is marked; an unknown id shows nothing', () => {
  S.setChecks({ m1: rec('PASS', [OK]) });
  assert.equal(S.checkOfId('m1')?.o, 'PASS');
  assert.equal(S.checkOfId('m2'), undefined);
  assert.equal(S.checkOfId(undefined), undefined);
  assert.equal(S.isChecked({ id: 'm1' }), true);
  assert.equal(S.isChecked({ id: 'm2' }), false);
});

test('a placed part: its modelId, but not an edited copy of the model text', () => {
  S.setChecks({ m1: rec('PASS', [OK]) });
  assert.equal(S.checkOfPart({ p: { model: 'X', modelId: 'm1' } })?.o, 'PASS');
  assert.equal(S.checkOfPart({ p: { model: 'X', modelId: 'm1', modelText: '.model X NPN' } }), undefined);
  assert.equal(S.checkOfPart({ p: { model: 'X' } }), undefined);
});

test('the Datasheet checked chip is in the library filter and keeps only checked models', () => {
  // catalog.ts needs the whole app (window, location) to load, so the wiring is read from its source
  const src = fs.readFileSync(path.join(ui, 'src/panels/library/catalog.ts'), 'utf8');
  assert.match(src, /CHIPS = \[[^\]]*'Verified only', 'Datasheet checked'\]/);
  assert.match(src, /active\.includes\('Datasheet checked'\) && !isChecked\(m\)\) return false/);
  assert.match(fs.readFileSync(path.join(ui, 'src/panels/library/Library.tsx'), 'utf8'), /\['Datasheet checked', 'Checked against datasheet'\]/);
  S.setChecks({ m1: rec('PASS', [OK]) });
  assert.deepEqual(['m1', 'm2'].filter(id => S.isChecked({ id })), ['m1']);
});

test('SI formatting and the sheet text', () => {
  assert.equal(S.fmtSI(0.000097, 'V'), '97 µV');
  assert.equal(S.fmtSI(0.125, 'V'), '125 mV');
  assert.equal(S.fmtSI(8.85, ''), '8.85');
  assert.equal(S.fmtSI(3e6, 'V/s'), '3 MV/s');
  assert.equal(S.sheetText(OK), 'typ 97 mV · max 300 mV');
});

test('the mark says pass or flag; the details list spec, sheet value with page, model value and verdict', () => {
  assert.match(text(V.CheckMark({ c: rec('PASS', [OK]) })), /✓ datasheet/);
  assert.match(text(V.CheckMark({ c: rec('FLAG', [OK, BAD]) })), /! datasheet/);
  const t = text(V.CheckDetails({ c: rec('FLAG', [OK, BAD], 1) }));
  assert.match(t, /Vce\(sat\)/);
  assert.match(t, /typ 97 mV · max 300 mV · page 4/);
  assert.match(t, /125 mV/);
  assert.match(t, /DC current gain/);
  assert.match(t, /min 100 · page 1/);
  assert.match(t, /Flag/);
  assert.match(t, /1 more spec of this part could not be read/);
  assert.match(t, /checked 2026-11-20/);
});

test('the sentence names the flagged specs, or counts the passing ones', () => {
  assert.match(S.checkSentence(rec('FLAG', [OK, BAD])), /DC current gain \(hFE\) outside/);
  assert.match(S.checkSentence(rec('PARTIAL', [OK], 2)), /1 spec within the sheet, 2 could not be checked/);
});

test('a series datasheet is named as such in the mark and the agent record', () => {
  const c = { ...rec('PASS', [OK]), g: 'IHLP-2525CZ-01' };
  assert.equal(S.overallText(c), 'Checked against the series datasheet (IHLP-2525CZ-01)');
  assert.equal(S.overallText({ ...c, o: 'FLAG' }), 'Series datasheet check: flagged (IHLP-2525CZ-01)');
  assert.equal(S.overallText(rec('PASS', [OK])), 'Checked against datasheet');
  assert.match(V.CheckMark({ c }).props.title, /^Checked against the series datasheet \(IHLP-2525CZ-01\): /);
  assert.equal(S.checkForAgent(c).datasheet.seriesDatasheet, 'IHLP-2525CZ-01');
  assert.equal(S.checkForAgent(rec('PASS', [OK])).datasheet.seriesDatasheet, undefined);
});

test('the agent record has plain keys', () => {
  const a = S.checkForAgent(rec('PASS', [OK]));
  assert.equal(a.checkedAgainstDatasheet, true);
  assert.equal(a.specs[0].datasheetMax, 0.3);
  assert.equal(a.specs[0].datasheetPage, 4);
  assert.equal(S.checkForAgent(undefined), undefined);
});
