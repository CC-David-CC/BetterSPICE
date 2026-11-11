// Noise and pole-zero analyses in the UI: the band integration (the engine's power-law rule), the engine result in the
// views' shapes, the setup defaults and refusals. Run: node --test ui/tests/noise-pz.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { integrateStep, bandRms, noiseFromJson, pzFromJson, noiseDefaults, noiseCsv, pzCsv } = await import('../src/panels/analysis/noisePz.ts');
const { refusals, setupProblem } = await import('../src/panels/analysis/setup-check.ts');
const { FIELDS, KIND_LABEL } = await import('../src/panels/analysis/fields.ts');

const close = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

test('a power-law density integrates exactly (white, 1/f, f^2)', () => {
  close(integrateStep(2, 2, 1, 11), 20);
  close(integrateStep(1 / 10, 1 / 1000, 10, 1000), Math.log(100));
  close(integrateStep(1, 100, 1, 10), (1000 - 1) / 3, 1e-9);
});

test('the rms over a band: whole sweep, a band between points, white and 1/f', () => {
  const f = [1, 10, 100, 1000, 10000];
  const white = f.map(() => 4e-9); // 4 nV/rtHz
  close(bandRms(f, white, 1, 10000), 4e-9 * Math.sqrt(9999), 1e-9);
  close(bandRms(f, white, 20, 20000), 4e-9 * Math.sqrt(10000 - 20), 1e-9); // clipped to the sweep's end
  close(bandRms(f, white, 30, 300), 4e-9 * Math.sqrt(270), 1e-9);
  const flicker = f.map(x => Math.sqrt(1e-16 / x)); // 1e-16/f V^2/Hz
  close(bandRms(f, flicker, 2, 5000), Math.sqrt(1e-16 * Math.log(2500)), 1e-9);
  assert.equal(bandRms(f, white, 500, 400), 0);
});

test('the engine noise result in the view shape', () => {
  const n = noiseFromJson({ f: [1, 10], output: 'V(OUT)', source: 'V1', input_unit: 'V', onoise: [2e-9, 1e-9], inoise: [4e-9, 2e-9], gain: [0.5, 0.5],
    onoise_total: 3e-9, inoise_total: 6e-9, contribs: [{ part: 'R1', type: 'res', density: [2e-9, 1e-9], total: 3e-9, total_in: 6e-9, sources: [{ name: 'thermal', density: [2e-9, 1e-9], total: 3e-9 }] }], noiseless: ['U2'] });
  assert.equal(n.inputUnit, 'V');
  assert.ok(n.f instanceof Float64Array && n.onoise[1] === 1e-9);
  assert.equal(n.parts[0].name, 'R1');
  assert.equal(n.parts[0].sources[0].name, 'thermal');
  assert.deepEqual(n.noiseless, ['U2']);
  const csv = noiseCsv(n).split('\n');
  assert.equal(csv[0], 'f (Hz),onoise (V/rtHz),inoise (V/rtHz),gain,R1 (V/rtHz)');
  assert.equal(csv.length, 3);
});

test('the engine pole-zero result in the view shape', () => {
  const z = pzFromJson({ output: 'V(OUT)', source: 'V1', transfer: 'V(OUT)/V(V1)', poles: [{ re: -1e4, im: 0, f: 1591.5 }, { re: -5, im: 31, f: 5, q: 3.16 }], zeros: [], gain: 1e4, dc_gain: 1, check: 1e-16 });
  assert.equal(z.poles.length, 2);
  assert.equal(z.poles[0].q, null);
  assert.equal(z.poles[1].q, 3.16);
  assert.equal(z.dcGain, 1);
  // ngspice (vendor models) gives no gain or check
  assert.equal(pzFromJson({ poles: [], zeros: [], gain: null, check: null }).check, null);
  assert.equal(pzCsv(z).split('\n')[1], 'pole,-10000,0,1591.5,');
});

test('the noise and pole-zero tabs have labels, fields and the AC tab\'s source and output', () => {
  assert.equal(KIND_LABEL.noise, 'Noise');
  assert.equal(KIND_LABEL.pz, 'Pole-zero');
  assert.deepEqual(FIELDS.noise.map(f => f.key), ['out', 'source', 'fStart', 'fStop', 'ppd']);
  assert.deepEqual(FIELDS.pz.map(f => f.key), ['out', 'source']);
  const d = { labels: [{ name: 'IN' }, { name: 'VOUT' }] };
  assert.equal(noiseDefaults('noise', d, { source: 'V3', out: '' }).out, 'VOUT');
  assert.equal(noiseDefaults('noise', d, { source: 'V3', out: '' }).source, 'V3');
  assert.equal(noiseDefaults('pz', d, { source: 'V3', out: 'MID' }).out, 'MID');
  assert.equal(noiseDefaults('pz', { labels: [] }, { source: '' }).out, '');
});

test('a noise or pole-zero setup without an output, or with a bad band, is refused before the run', () => {
  const ok = { out: 'OUT', source: 'V1', fStart: '1', fStop: '1Meg', ppd: '20' };
  assert.equal(setupProblem('noise', ok), null);
  assert.equal(setupProblem('pz', { out: 'OUT', source: 'V1' }), null);
  assert.match(setupProblem('noise', { ...ok, out: ' ' }), /Output node: Name the output net/);
  assert.match(setupProblem('pz', { out: '', source: 'V1' }), /Output node/);
  assert.ok(refusals('noise', { ...ok, fStart: '0' }).fStart);
  assert.ok(refusals('noise', { ...ok, fStop: '1' }).fStop);
  assert.ok(refusals('noise', { ...ok, ppd: '0' }).ppd);
});
