// Loop-gain analysis in the UI: the engine result in the view's shape, the break point a schematic click gives, the
// setup defaults and refusals, the CSV and what an agent reads. Run: node --test ui/tests/loop-gain.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { loopFromJson, loopDefaults, breakFromClick, loopCsv, loopToJson, loopSummary } = await import('../src/panels/analysis/loopGain.ts');
const { refusals, setupProblem } = await import('../src/panels/analysis/setup-check.ts');
const { FIELDS, KIND_LABEL } = await import('../src/panels/analysis/fields.ts');

// a result as bs_engine::loopgain::LoopGainResult serialises it
const ENGINE = {
  f: [10, 100, 1000], mag_db: [76.9, 56.0, 36.0], phase_deg: [-45, -84.3, -89.4], re: [1, 2, 3], im: [0, 0, 0],
  at: 'U1.in-', source: 'VLOOP', added_source: true, break_desc: 'U1 pin in- (off net FB)', enters: 'U1 pin in-', returns: 'FB (RF pin 2, RG pin 1)',
  crossover: 85717.57, phase_margin: 59.49, gain_margin: null, gain_margin_f: null, low_gain_db: 76.9,
  crossings: [{ kind: 'gain', f: 85717.57, mag_db: 0, phase_deg: -120.51, margin: 59.49 }], method: 'double injection (Tian / Middlebrook)', diags: [],
};

test('the engine result in the view shape', () => {
  const d = loopFromJson(ENGINE);
  assert.deepEqual(Array.from(d.f), [10, 100, 1000]);
  assert.deepEqual(Array.from(d.magDb), [76.9, 56.0, 36.0]);
  assert.equal(d.crossover, 85717.57);
  assert.equal(d.phaseMargin, 59.49);
  assert.equal(d.gainMargin, null);
  assert.equal(d.gainMarginF, null);
  assert.equal(d.addedSource, true);
  assert.equal(d.crossings.length, 1);
  assert.equal(d.crossings[0].kind, 'gain');
  assert.equal(d.crossings[0].margin, 59.49);
  assert.equal(d.engine, undefined);
  assert.equal(loopFromJson({ ...ENGINE, engine: 'ngspice' }).engine, 'ngspice');
  // back to the engine's JSON for an agent: the same numbers
  const j = loopToJson(d);
  assert.equal(j.crossover, 85717.57);
  assert.equal(j.phase_margin, 59.49);
  assert.deepEqual(j.mag_db, [76.9, 56.0, 36.0]);
  const s = loopSummary({ ...j, analysis: 'loopgain' });
  assert.equal(s.phaseMargin, 59.49);
  assert.equal(s.crossings.length, 1);
  assert.equal(s.points.length, 3);
  assert.equal(loopSummary({ f: [1], onoise: [1] }), null);
});

test('the CSV has a header and a row per frequency', () => {
  const rows = loopCsv(loopFromJson(ENGINE)).split('\n');
  assert.equal(rows[0], 'f (Hz),T (dB),T phase (deg)');
  assert.equal(rows.length, 4);
  assert.equal(rows[2], '100,56,-84.3');
});

test('a click gives a source, a wire or a reason', () => {
  const doc = {
    parts: [{ id: 'VINJ', type: 'vdc' }, { id: 'R1', type: 'res' }, { id: 'V1', type: 'vsin' }],
    wires: [[0, 0, 10, 0], [10, 0, 10, 5], [3, -4, 3, 4]],
  };
  assert.equal(breakFromClick(doc, 'VINJ', undefined), 'VINJ');
  assert.equal(breakFromClick(doc, 'V1', [1, 1]), 'V1');
  assert.equal(breakFromClick(doc, undefined, [5, 0]), 'wire:5,0');
  assert.equal(breakFromClick(doc, undefined, [10, 2]), 'wire:10,2');
  assert.match(breakFromClick(doc, undefined, [10, 0]).why, /junction/); // the corner of two wires
  assert.match(breakFromClick(doc, undefined, [3, 0]).why, /junction/); // a crossing
  assert.match(breakFromClick(doc, undefined, [20, 20]).why, /no wire/);
  assert.match(breakFromClick(doc, 'R1', undefined).why, /not a voltage source/);
  // a part clicked on a wire point: the wire
  assert.equal(breakFromClick(doc, 'R1', [5, 0]), 'wire:5,0');
});

test('setup defaults: a 0 V injection source is the break', () => {
  assert.equal(loopDefaults({ parts: [{ id: 'V1', type: 'vdc', p: { v: 5 } }, { id: 'VINJ', type: 'vdc', p: { v: 0 } }] }).at, 'VINJ');
  assert.equal(loopDefaults({ parts: [{ id: 'VLOOP', type: 'vdc' }] }).at, 'VLOOP');
  assert.equal(loopDefaults({ parts: [{ id: 'VINJ', type: 'vdc', p: { v: 1 } }] }).at, '');
  assert.equal(loopDefaults({ parts: [{ id: 'V1', type: 'vdc', p: { v: 0 } }] }).at, '');
  const p = loopDefaults({});
  assert.equal(p.fStart, '10');
  assert.equal(p.fStop, '10Meg');
  assert.equal(p.ppd, '20');
});

test('the setup refuses a missing break and a bad sweep', () => {
  assert.equal(KIND_LABEL.loop, 'Loop gain');
  assert.deepEqual(FIELDS.loop.map(f => f.key), ['at', 'fStart', 'fStop', 'ppd']);
  const ok = { at: 'U1.in-', fStart: '10', fStop: '10Meg', ppd: '20' };
  assert.deepEqual(refusals('loop', ok), {});
  assert.equal(setupProblem('loop', ok), null);
  assert.match(refusals('loop', { ...ok, at: ' ' }).at, /Mark where the loop is opened/);
  assert.match(refusals('loop', { ...ok, fStart: '0' }).fStart, /above zero/);
  assert.match(refusals('loop', { ...ok, fStop: '5' }).fStop, /above the start/);
  assert.match(refusals('loop', { ...ok, ppd: '0' }).ppd, /whole number/);
  assert.match(setupProblem('loop', { ...ok, at: '' }), /^Break point:/);
});
