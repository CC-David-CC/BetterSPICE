// The Analysis view's CSV (ui/src/panels/analysis/csvWrite.ts): the text is the export's as it always was, and the
// pieces the desktop app writes one after the other join to that same text. Run: node --test ui/tests/csv-write.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvText, csvPieces, writeCsvPieces, CSV_ROWS } from '../src/panels/analysis/csvWrite.ts';

/** The export before csvWrite.ts (AnalysisView.tsx toCsv and shell/files.ts csvField, copied as they were). */
function csvField(s) { return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
function oldToCsv(x, xName, cols, i0 = 0, i1 = x.length) {
  const lines = [[xName, ...cols.map(c => c.name)].map(csvField).join(',')];
  const step = Math.max(1, Math.floor((i1 - i0) / 200000));
  for (let i = i0; i < i1; i += step) lines.push([x[i], ...cols.map(c => c.values[i])].join(','));
  return lines.join('\n');
}

function run(n) {
  const t = new Float64Array(n), a = new Float64Array(n), b = new Float64Array(n);
  for (let i = 0; i < n; i++) { t[i] = i * 1e-8; a[i] = Math.sin(i / 37) * 3.3; b[i] = i % 97 === 0 ? NaN : -1e-12 * i; }
  return { t, cols: [{ name: 'V(OUT)', values: a }, { name: 'I(R1),"x"', values: b }, { name: 'short', values: [1, 2, 3] }] };
}

test('the text is byte-identical to the old export (small, zoomed, thinned past 200,000 rows)', () => {
  for (const [n, i0, i1] of [[1, 0, 1], [1000, 0, 1000], [5000, 1234, 4321], [450001, 0, 450001], [0, 0, 0]]) {
    const { t, cols } = run(n);
    assert.equal(csvText(t, 's', cols, i0, i1), oldToCsv(t, 's', cols, i0, i1), `n=${n} [${i0}, ${i1})`);
  }
  assert.equal(CSV_ROWS, 200000);
});

test('the pieces join to the same text, each under the piece size plus one row', () => {
  const { t, cols } = run(20000);
  const whole = csvText(t, 's', cols);
  for (const piece of [1, 100, 4096, 1 << 20]) {
    const ps = [...csvPieces(t, 's', cols, 0, t.length, CSV_ROWS, piece)];
    assert.equal(ps.join(''), whole, `piece ${piece}`);
    if (piece >= 4096) assert.ok(ps.length > 1 || whole.length < piece, `${ps.length} pieces of ${piece}`);
    assert.ok(ps.every(p => p.length < piece + 200), 'no piece much past the size');
    assert.ok(ps.slice(1).every(p => p.startsWith('\n')), 'each later piece starts with the break that ends the row before');
  }
});

test('writeCsvPieces writes every row, in order, through begin and append, and closes with last', async () => {
  const n = 250000; // past CSV_ROWS: the old export thinned this, the desktop writes it whole
  const { t, cols } = run(n);
  const out = [];
  let lasts = 0;
  const r = await writeCsvPieces(t, 's', cols, 0, n, async text => { out.push(text); return 'C:/tmp/x.csv'; },
    async (p, text, last) => { assert.equal(p, 'C:/tmp/x.csv'); out.push(text); if (last) lasts++; }, 1 << 20);
  assert.deepEqual(r, { path: 'C:/tmp/x.csv', rows: n });
  assert.equal(lasts, 1, 'the last piece says so once');
  assert.ok(out.length > 5, `${out.length} pieces`);
  const text = out.join('');
  assert.equal(text, csvText(t, 's', cols, 0, n, Infinity), 'every row');
  assert.equal(text.split('\n').length, n + 1, 'header and one line per sample');
  // a small export through the same path: the old text exactly
  const s = run(3000), small = [];
  await writeCsvPieces(s.t, 's', s.cols, 0, 3000, async x => { small.push(x); return 'p'; }, async (_p, x, last) => { small.push(x); assert.ok(last); });
  assert.equal(small.join(''), oldToCsv(s.t, 's', s.cols));
  // cancel in the Save dialog: nothing appended
  let appended = 0;
  assert.equal(await writeCsvPieces(s.t, 's', s.cols, 0, 3000, async () => null, async () => { appended++; }), null);
  assert.equal(appended, 0);
});
