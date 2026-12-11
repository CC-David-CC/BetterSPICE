// Derating tab model (ui/src/panels/derate/derate.ts). Run: node --test ui/tests/derate-view.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { ratedRows, unratedRows, counts, pct, barWidth, smokeList, nextRating, shownRows, partCounts, overBy, whenText, statusText, derateCsv } = await import('../src/panels/derate/derate.ts');
const { refusals, unreadable } = await import('../src/panels/analysis/setup-check.ts');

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
  assert.equal(barWidth(60), 50); // the track ends at 120 % of the rating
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

test('the setup switches stresses off; the count is of parts by their worst shown row', () => {
  assert.deepEqual(shownRows(res, { power: false, voltage: true, current: true }).map(r => r.part), ['C1']);
  assert.deepEqual(shownRows(res).map(r => r.part), ['R3', 'C1', 'R1']);
  assert.deepEqual(partCounts(shownRows(res)), { beyond: 1, near: 1, ok: 1 });
  const two = [row('R3', 'W', 0.25, 0.125, 'SMOKE'), { ...row('R3', 'V', 10, 200, 'PASS'), key: 'vmax' }];
  assert.deepEqual(partCounts(two), { beyond: 1, near: 0, ok: 0 });
});

test('row texts: over by, when, status', () => {
  assert.match(overBy(res.rows[1]), /^[+]125\smW$/);
  assert.equal(overBy(res.rows[0]), '–');
  assert.match(whenText(res, { ...res.rows[0], time: 0.0123 }), /^at 12[.]3\sms$/);
  assert.equal(whenText({ ...res, analysis: { op: true, tran: null } }, res.rows[0]), 'steady');
  assert.equal(statusText(res.rows[2], 80), 'Above 80 %');
  assert.equal(statusText(res.rows[1], 80), 'Beyond');
  assert.equal(statusText(res.rows[0], 80), 'Within');
});

test('CSV has a header and one line per shown row', () => {
  const lines = derateCsv(res, { power: true, voltage: false, current: true }).trim().split('\n');
  assert.equal(lines[0], 'part,stress,rating,worst,unit,time_s,percent_of_rating,status');
  assert.deepEqual(lines.slice(1).map(l => l.split(',')[0]), ['R3', 'R1']);
  assert.equal(lines[1].split(',').at(-1), 'Beyond');
});

test('the derating setup: empty temperature and window are fine, a bad limit or window is refused', () => {
  const p = { limit: '80', temp: '', power: 'on', voltage: 'on', current: 'on', start: '', stop: '' };
  assert.deepEqual(unreadable('derate', p), []);
  assert.deepEqual(refusals('derate', p), {});
  assert.deepEqual(Object.keys(refusals('derate', { ...p, limit: '0' })), ['limit']);
  assert.deepEqual(Object.keys(refusals('derate', { ...p, start: '20m', stop: '10m' })), ['stop']);
  assert.deepEqual(unreadable('derate', { ...p, temp: 'abc' }), ['temp']);
});
