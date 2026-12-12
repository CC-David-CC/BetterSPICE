// Derating tab model (ui/src/panels/derate/derate.ts). Run: node --test ui/tests/derate-view.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { ambientOf, ratedRows, unratedRows, counts, pct, barWidth, smokeList, nextRating, shownRows, partCounts, overBy, whenText, statusText, derateCsv, fig, stressName, groupedRows, partRange, rowCounts } = await import('../src/panels/derate/derate.ts');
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
  assert.equal(nextRating(res.rows[1], 80), 0.5); // 0.25 W / 0.8 = 0.3125 W: the report's next standard rating
  assert.equal(nextRating(res.rows[2], 80), 16); // 9 V / 0.8 = 11.25 V
  const s = smokeList(res);
  assert.deepEqual(s.map(x => x.part), ['R3', 'C1']);
  assert.equal(s[0].text, '0.25 W on a 0.125 W part. Use 0.5 W.');
  assert.equal(s[1].text, '9 V on a 10 V part. Use 16 V.');
  assert.equal(nextRating({ ...res.rows[0], unit: 'A', value: 1.81 }, 80), 3); // currents too, as the report
});

test('the setup switches stresses off; the count is of parts by their worst shown row', () => {
  assert.deepEqual(shownRows(res, { power: false, voltage: true, current: true }).map(r => r.part), ['C1']);
  assert.deepEqual(shownRows(res).map(r => r.part), ['R3', 'C1', 'R1']);
  assert.deepEqual(partCounts(shownRows(res)), { beyond: 1, near: 1, ok: 1 });
  const two = [row('R3', 'W', 0.25, 0.125, 'SMOKE'), { ...row('R3', 'V', 10, 200, 'PASS'), key: 'vmax' }];
  assert.deepEqual(partCounts(two), { beyond: 1, near: 0, ok: 0 });
});

test('row texts: over by, when, status', () => {
  assert.equal(overBy(res.rows[1]), '+0.125 W');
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

test('figures read as the approved screen: 0.125 W, 44.8 mW, 14.3 mA, 1.00 A, 10.0 V', () => {
  assert.equal(fig(0.125, 'W'), '0.125 W');
  assert.match(fig(0.0448, 'W'), /^44[.]8\smW$/);
  assert.equal(fig(0.0143, 'A'), '14.3 mA');
  assert.equal(fig(1, 'A'), '1.00 A');
  assert.equal(fig(10, 'V'), '10.0 V');
  assert.equal(fig(5, 'V'), '5.00 V');
  assert.equal(fig(0.6, 'V'), '0.60 V');
});

test('stresses in a word or two, steady when the run stays near its worst', () => {
  assert.equal(stressName({ what: 'working voltage' }), 'Voltage');
  assert.equal(stressName({ what: 'forward current' }), 'Current');
  assert.equal(stressName({ what: 'reverse voltage' }), 'Reverse voltage');
  assert.equal(stressName({ what: 'power' }), 'Power');
  assert.equal(whenText(res, { ...res.rows[1], time: 0.0026, avg: 0.249 }), 'steady');
  assert.match(whenText(res, { ...res.rows[1], time: 0.0026, avg: 0.05 }), /^at 2[.]60?\sms$/);
});

test('identical parts under one stress are one row of the worst, named D1 to D4; the count is of rows', () => {
  const d = (id, v, st) => ({ ...row(id, 'W', v, 1, st), kind: 'diode', key: 'ifmax', what: 'forward current', unit: 'A' });
  const rows = [d('D1', 1.81, 'SMOKE'), d('D2', 0.97, 'DERATE'), d('D3', 0.97, 'DERATE'), d('D4', 1.81, 'SMOKE'), row('R2', 'W', 0.04, 0.125, 'PASS'), row('R3', 'W', 0.25, 0.125, 'SMOKE')];
  const parts = ['D1', 'D2', 'D3', 'D4'].map(id => ({ id, type: 'diode', p: { model: '1N4007' } })).concat([{ id: 'R2', type: 'res', p: { r: 220 } }, { id: 'R3', type: 'res', p: { r: 100 } }]);
  const g = groupedRows(rows, parts);
  assert.deepEqual(g.map(x => [x.label, x.value]), [['R3', 0.25], ['D1 to D4', 1.81], ['R2', 0.04]]);
  assert.deepEqual(rowCounts(g), { beyond: 2, near: 0, ok: 1 });
  assert.deepEqual(groupedRows(rows).map(x => x.label), ['D1', 'D2', 'D3', 'D4', 'R2', 'R3']);
  assert.equal(partRange(['D3', 'D1']), 'D1, D3');
});

test('a sentence names watts in W, as the ratings are sold', () => {
  const r = { limit: 80, rows: [{ part: 'R1', what: 'rated power', key: 'prated', value: 0.1, rating: 0.05, unit: 'W', percent: 200, state: 'SMOKE' }] };
  assert.equal(smokeList(r)[0].text, '0.1 W on a 0.05 W part. Use 0.125 W.');
});

test('the Temperature row: its own switch, steady, the temperature around the parts and what to change', () => {
  // Tj 117 °C on a 125 °C part at 55 °C: (117 - 55) / (125 - 55) = 88.6 % of the allowed rise
  const t = { part: 'U1', kind: 'reg', key: 'tjmax', what: 'temperature', unit: '°C', value: 117, rating: 125, percent: 100 * 62 / 70, time: 0.004, rms: null, avg: 0.62, avgPercent: null, statistic: 'average', continuous: null, state: 'DERATE', note: null };
  const r = { ...res, rows: [...res.rows, t] };
  assert.equal(ambientOf(r.rows), 55);
  assert.equal(ambientOf(res.rows), null);
  assert.ok(shownRows(r).some(x => x.part === 'U1'));
  assert.ok(!shownRows(r, { power: true, voltage: true, current: true, temperature: false }).some(x => x.part === 'U1'));
  assert.equal(stressName(t), 'Temperature');
  assert.equal(fig(117, '°C'), '117 °C');
  assert.equal(whenText(r, t), 'steady, 55 °C around it');
  assert.equal(whenText({ ...r, temp: 40 }, t), 'steady, 40 °C around it');
  assert.equal(nextRating(t, 80), null);
  assert.deepEqual(smokeList(r).find(x => x.part === 'U1'), { part: 'U1', text: '117 °C on a 125 °C part. Lower its power or thermal resistance.' });
});

// Analysis > Derating sent the engine document, which leaves the parts' ratings out, so the desktop read every part
// as "no rating". The document it sends now carries the ratings and the temperature.
test('the derating document keeps the parts\' ratings and the temperature', async () => {
  const { derateDoc } = await import('../src/panels/derate/derate.ts');
  const { RATING_KEYS } = await import('../src/editor/rating.ts');
  const { readFileSync } = await import('node:fs');
  const root = JSON.parse(readFileSync(new URL('../../examples/power-management/high-side-shunt-failure-estimate.bsc', import.meta.url), 'utf8'));
  const rl = root.parts.find(p => p.id === 'RL');
  assert.ok(rl && 'prated' in rl, 'the example rates RL');
  // what analysisDoc gives the analyses: the parts without their rating notes (editor/flatten.ts withoutNotes)
  const engine = { ...root, parts: root.parts.map(p => Object.fromEntries(Object.entries(p).filter(([k]) => !RATING_KEYS.includes(k)))) };
  assert.ok(!('prated' in engine.parts.find(p => p.id === 'RL')), 'the engine document leaves the rating out');
  const doc = derateDoc(engine, root, false, 55);
  assert.equal(doc.parts.find(p => p.id === 'RL').prated, rl.prated);
  assert.equal(doc.sim.temp, 55);
  assert.equal(derateDoc(engine, root, false).sim?.temp, root.sim?.temp);
});
