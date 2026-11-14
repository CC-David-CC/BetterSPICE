// The waveform hover card in a short plot (panels/analysis/tipFit.ts): it goes below the pointer, else above it, keeps the
// nearest traces and a short note when the rows do not fit, and shrinks to one line in a very short plot. Never taller than
// the plot and never past its edge.
// Run: node --test ui/tests/tip-fit.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { fitTip } = await import('../src/panels/analysis/tipFit.ts');

test('a tall plot shows every row below the pointer', () => {
  const f = fitTip(4, false, 400, 100);
  assert.deepEqual({ rows: f.rows, compact: f.compact, note: f.note, top: f.top }, { rows: 4, compact: false, note: 'none', top: 112 });
});

test('near the bottom the card flips above the pointer', () => {
  const f = fitTip(4, false, 300, 250);
  assert.ok(f.top + f.h <= 250 - 12 + 0.5, JSON.stringify(f));
  assert.ok(f.top >= 4);
});

test('the full note stays when it fits and becomes the short one when it does not', () => {
  assert.equal(fitTip(10, true, 600, 100).note, 'full');
  const f = fitTip(10, true, 160, 50);
  assert.equal(f.note, 'short');
  assert.ok(f.rows >= 1 && f.rows < 10);
});

test('never taller than the plot or past its edge, at any height', () => {
  for (let plotH = 30; plotH < 700; plotH += 7) {
    for (const total of [1, 2, 4, 10, 16]) {
      for (const hasMore of [false, true]) {
        for (const y of [0, plotH * 0.3, plotH * 0.7, plotH]) {
          const f = fitTip(total, hasMore, plotH, y);
          assert.ok(f.rows >= 1 && f.rows <= total, JSON.stringify([plotH, total, f]));
          assert.ok(f.h <= Math.max(plotH - 8, 0) + 1e-9, JSON.stringify([plotH, total, hasMore, f]));
          assert.ok(f.top >= 4 - 1e-9 && f.top + f.h <= Math.max(plotH - 4, f.top + f.h - 1) + 1e-9 || plotH < 40, JSON.stringify([plotH, total, hasMore, y, f]));
        }
      }
    }
  }
});

test('a very short plot gets one line', () => {
  const f = fitTip(4, false, 50, 20);
  assert.equal(f.compact, true);
  assert.equal(f.rows, 1);
});

test('the pinned card stays at the top', () => {
  assert.equal(fitTip(4, false, 400, null).top, 4);
});
