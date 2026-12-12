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

/** A report with R1 (reference 10 FIT) failing only M_R and U1 (10 FIT) failing only M_U, each part at its own
 *  Arrhenius factor (R1 2, U1 8: 20 and 80 FIT at the mission temperature), and X1 with modes but no rate. */
const two = () => {
  const m = (name, pass) => ({ name, kind: 'final', unit: 'V', nominal: 1, value: 1, min: 0.9, max: 1.1, pass });
  const row = (part, a, b) => ({ part, kind: 'res', mode: 'open', pins: [], share: 1, rateFit: part === 'X1' ? 1 : 10, source: '', severity: 2, measurements: [m('M_R', a), m('M_U', b), m('M_X', part !== 'X1')], warnings: [], diagnostic: null, cascade: [] });
  return {
    faultsPlanned: 3, faultsRun: 3, cascadeRuns: 0, maxDepth: 3, partsTotal: 3, partsWithData: 3, noFailureData: [], noRating: [],
    summary: { severity: {}, unsupported: 0, failedRuns: 0 },
    nominal: [{ name: 'M_R', value: 1, unit: 'V' }, { name: 'M_U', value: 1, unit: 'V' }, { name: 'M_X', value: 1, unit: 'V' }],
    rows: [row('R1', false, true), row('U1', true, false), row('X1', true, true)],
    probability: { missionHours: 87600, lambdaFit: 100, pFail: 1 - Math.exp(-100e-9 * 87600), importance: [], noRate: ['X1'],
      part: [{ part: 'R1', accelerationFactor: 2 }, { part: 'U1', accelerationFactor: 8 }, { part: 'X1', accelerationFactor: 8 }] },
  };
};

test('each part is scaled by its own Arrhenius factor, not one average factor', () => {
  const e = F.estimatesByMeasure(two());
  assert.deepEqual(e.slice(0, 2).map(x => +x.lambda.toFixed(6)), [20, 80]);
  assert.deepEqual(e[0].top.map(t => [t.row.part, +t.fit.toFixed(6)]), [['R1', 20]]);
  assert.ok(Math.abs(e[1].p - (1 - Math.exp(-80e-9 * 87600))) < 1e-12);
});

test('a part with modes but no rate is no driver and shows no FIT', () => {
  const r = two();
  const e = F.estimatesByMeasure(r);
  assert.equal(e[2].lambda, 0);
  assert.deepEqual(e[2].top, []);
  assert.ok(!F.estimate(r).top.some(t => t.row.part === 'X1'));
  assert.equal(F.tableFit(r, r.rows[2]), null);
  assert.equal(F.tableFit(r, r.rows[0]), 10);
  assert.match(F.fmeaCsv(r).split('\n')[3], /^X1,open,,1,,/);
});

test('a whole-circuit rate the engine wrote as null shows a dash, never a crash', () => {
  const r = two();
  r.probability.lambdaFit = null;
  assert.equal(F.wholeText(F.estimate(r)), `${F.pctText(r.probability.pFail)} %`);
  assert.equal(F.wholeText(null), '–');
  assert.equal(F.wholeText({ p: 0.0045, lambda: 51.23 }), '0.45 % · 51.2 FIT');
});

test('the failure estimate gets the parts\' ratings the engine document leaves out', async () => {
  const root = { parts: [{ id: 'D1', type: 'diode', pins: [[0, 0], [0, 4]], p: {}, ifmax: 1, vrmax: 50 }, { id: 'R1', type: 'res', pins: [[2, 0], [2, 4]], p: { r: 10 } }], wires: [], labels: [], probes: [], sim: {} };
  const eng = { ...root, parts: [{ id: 'D1', type: 'diode', pins: [[0, 0], [0, 4]], p: {} }, root.parts[1]] };
  const d = F.withRatings(eng, root);
  assert.equal(d.parts[0].ifmax, 1);
  assert.equal(d.parts[0].vrmax, 50);
  assert.equal(d.parts[1], eng.parts[1]);
});
