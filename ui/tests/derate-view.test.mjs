// Derating tab model (ui/src/panels/derate/derate.ts). Run: node --test ui/tests/derate-view.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { ratedRows, unratedRows, counts, pct, barWidth, smokeList, nextRating } = await import('../src/panels/derate/derate.ts');

const row = (part, unit, value, rating, state, extra = {}) => ({ part, kind: 'res', key: unit === 'W' ? 'prated' : 'vwork', what: unit === 'W' ? 'power' : 'working voltage', unit, value, rating, percent: value == null ? null : 100 * value / rating, time: 0, rms: null, avg: null, avgPercent: null, statistic: 'peak', state, ...extra });
const res = {
  file: 'x.bsc', limit: 80, analysis: { op: true, tran: { stop: 0.01, maxStep: 1e-6 } },
  summary: { parts: 5, rated: 3, pass: 1, derate: 1, smoke: 1, noRating: 1, notChecked: 0 },
  rows: [
    row('R1', 'W', 0.05, 0.25, 'PASS'),
    row('R3', 'W', 0.25, 0.125, 'SMOKE'),
    row('C1', 'V', 9, 10, 'DERATE'),
    { ...row('U1', null, null, null, 'NO_RATING'), key: 'none', what: null, kind: 'opamp', percent: null },
  ],
};

test('rated rows come heaviest first; unrated rows are kept apart', () => {
  assert.deepEqual(ratedRows(res).map(r => r.part), ['R3', 'C1', 'R1']);
  assert.deepEqual(unratedRows(res).map(r => r.part), ['U1']);
  assert.deepEqual(counts(res), { beyond: 1, near: 1, ok: 1 });
});

test('percent text and bar width', () => {
  assert.equal(pct(200), '200 %');
  assert.equal(pct(5.25), '5.3 %');
  assert.equal(pct(null), '–');
  assert.equal(barWidth(62.5), 50);
  assert.equal(barWidth(400), 100);
  assert.equal(barWidth(null), 0);
});

test('likely to smoke first names the next rating that keeps the part under the limit', () => {
  assert.equal(nextRating(res.rows[1], 80), 0.333); // 0.25 W / 0.8 = 0.3125 W
  assert.equal(nextRating(res.rows[2], 80), 16); // 9 V / 0.8 = 11.25 V
  const s = smokeList(res);
  assert.deepEqual(s.map(x => x.part), ['R3', 'C1']);
  assert.match(s[0].text, /^250\smW on a 125\smW part\. Use 333\smW\.$/);
});
