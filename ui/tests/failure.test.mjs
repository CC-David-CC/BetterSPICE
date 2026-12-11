// Failure estimate view, the pure part: reading the engine's FMEA report JSON into the table rows, filters, count line,
// mission estimate and cascade chain. The report itself is the engine's (crates/bs-engine/src/fmea.rs, report_json).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const F = await import('../src/panels/analysis/failure.ts');
const rep = JSON.parse(readFileSync(new URL('./fixtures/fmea-ldo.json', import.meta.url), 'utf8'));
const eng = (v, u) => `${+v.toPrecision(3)} ${u}`;

test('the count line counts modes, spec failures (severity 2 and 3) and cascades', () => {
  assert.equal(F.countLine(rep.rows), '13 modes · 10 fail the spec · 2 cascades');
});

test('filters keep one part or one severity, and sort by rate or severity', () => {
  assert.deepEqual(F.filterRows(rep.rows, { ...F.NO_FILTER, part: 'RL' }).map(r => r.mode), ['open', 'short']);
  assert.equal(F.filterRows(rep.rows, { ...F.NO_FILTER, severity: '3' }).length, 2);
  const byRate = F.filterRows(rep.rows, { ...F.NO_FILTER, sort: 'rate' });
  for (let k = 1; k < byRate.length; k++) assert.ok(F.rowFit(byRate[k - 1]) >= F.rowFit(byRate[k]));
  assert.equal(F.filterRows(rep.rows, { ...F.NO_FILTER, sort: 'severity' })[0].severity, 3);
  assert.deepEqual(F.partsOf(rep.rows), ['D1', 'C1', 'RL', 'R2', 'R3', 'U1', 'LED1', 'SW1']);
});

test('the estimate is the report probability, with its interval and drivers by rate', () => {
  const e = F.estimate(rep);
  assert.equal(e.p, rep.probability.pFail);
  assert.ok(e.lo < e.p && e.p < e.hi);
  assert.equal(e.years, 10);
  assert.equal(e.top[0].row.part, 'U1');
  assert.ok(Math.abs(e.top.reduce((a, t) => a + t.share, 0) - 1) < 1e-12);
  assert.equal(F.estimate({ ...rep, probability: undefined }), null);
});

test('chance text and 1 in N', () => {
  assert.equal(F.pctText(0.1234), '12.3');
  assert.equal(F.pctText(0.0045), '0.45');
  assert.equal(F.pctText(0.00012), '0.012');
  assert.equal(F.oneIn(0.0004), '2 500');
});

test('the cascade chain starts with the fault and gives each step its stress against the rating', () => {
  const rl = rep.rows.find(r => r.part === 'RL' && r.mode === 'short');
  const c = F.chainOf(rl, eng);
  assert.equal(c.length, 2);
  assert.equal(c[0].what, 'Shorted (0 Ω)');
  assert.equal(c[1].part, 'D1');
  assert.equal(c[1].what, 'Over current, opens');
  assert.equal(c[1].stress, '48 A of 1 A · 48 ×');
});

test('severity names and a mode that does not apply', () => {
  assert.equal(F.sevName(2), 'Fails spec');
  assert.equal(F.sevName(null), 'Does not apply');
  assert.equal(F.modeText({ mode: 'pin_open', pins: ['IN'] }), 'pin open IN');
  assert.deepEqual(F.measureCell(undefined, eng), { text: '–', pass: null });
});

test('one estimate per measurement: its own failing rows, scaled to the report total', () => {
  const m = F.estimatesByMeasure(rep);
  assert.deepEqual(m.map(x => x.name), ['V(V LDO)', 'I(LED1)']);
  const v = m[0];
  assert.ok(v.top.every(t => t.row.severity === 3 || t.row.measurements[0].pass === false));
  assert.ok(v.lo < v.p && v.p < v.hi);
  assert.ok(m.every(x => x.lambda <= rep.probability.lambdaFit + 1e-9));
});

test('Export CSV: one line per row, a value and pass column per measurement, quoted where needed', () => {
  const csv = F.fmeaCsv(rep).trim().split('\n');
  assert.equal(csv.length, rep.rows.length + 1);
  assert.equal(csv[0], 'part,mode,pins,share,FIT,V(V LDO) (V),V(V LDO) pass,I(LED1) (A),I(LED1) pass,severity,cascade,note');
  assert.equal(csv[2], 'D1,short,,0.6,2.4,4.62,fail,0.0122,pass,Destructive,D3 open,');
  const q = F.fmeaCsv({ ...rep, rows: [{ ...rep.rows[0], diagnostic: 'no "pin", here' }] }).trim().split('\n')[1];
  assert.ok(q.endsWith(',"no ""pin"", here"'));
});
