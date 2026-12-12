// THD run plan (auto stop time and step), the sweeps' amplitudes, verdict and CSV, and the THD setup refusals.
// Run: node --test ui/tests/thd-sweeps.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const R = await import('../src/panels/analysis/thdSweep.ts');
const V = R;
const C = await import('../src/panels/analysis/setup-check.ts');

const doc = (freq = 1000, amp = 0.3) => ({ parts: [{ id: 'VI', type: 'vsin', p: { amp, freq, offset: 0 } }, { id: 'R1', type: 'res', p: { r: 1e3 } }] });
/** eng() text with its word joiners and thin spaces as plain spaces */
const plain = t => t.replace(/\u2060/g, '').replace(/[\u2009\u202f\u00a0]/g, ' ');
const P = { f0mode: 'source', f0: '', harmonics: '9', settleP: '5', periods: '20', bw: '20k', show: 'both', max: '-40' };

test('plan: 1 kHz source, 5 + 20 periods: stop 25 ms, the engine THD+N step bound T/800, 20 000 steps', () => {
  const x = R.thdPlan(doc(), P);
  assert.equal(x.f0, 1000); assert.equal(x.source, 'VI');
  assert.ok(Math.abs(x.stop - 25e-3) < 1e-12);
  // the engine grades a thdn definition with max(20 H, 4 grid) samples per period: 800 at H 9, grid 200
  assert.ok(Math.abs(x.maxStep - R.stepBound('thdn', 9, 1000)) < 1e-18);
  assert.ok(Math.abs(x.maxStep - 1e-3 / 800) < 1e-15);
  assert.equal(x.steps, 20000);
  assert.equal(plain(R.planText(x)), 'Stop 25 ms, 25 periods. Max step 1.3 µs, T/800. 20 000 steps.');
});

test('plan: 50 harmonics need a finer step, T/1000', () => {
  const x = R.thdPlan(doc(), { ...P, harmonics: '50' });
  assert.ok(Math.abs(x.maxStep - 1e-6) < 1e-15);
});

test('plan: a given fundamental wins over the source; no source and no value is refused with the fix', () => {
  assert.equal(R.thdPlan(doc(), { ...P, f0mode: 'given', f0: '2k' }).f0, 2000);
  assert.throws(() => R.thdPlan({ parts: [] }, P), /No sine source/);
  assert.throws(() => R.thdPlan(doc(), { ...P, f0mode: 'given', f0: '' }), /Give the fundamental/);
});

test('sweep amplitudes: 1-2-5 values from a quarter to 50 times the source', () => {
  assert.deepEqual(R.sweepAmps(0.02), [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1]);
  assert.deepEqual(R.SWEEP_FREQS, [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]);
});

const pt = (x, dB, stop = 0.025) => ({ x, thd: 10 ** (dB / 20), stop });

test('verdict: the first amplitude and frequency above the limit, or a pass', () => {
  const s = { source: 'VI', amp: [pt(0.01, -55), pt(0.02, -45), pt(0.05, -30)], freq: [pt(1000, -42), pt(2000, -39.7), pt(5000, -31)] };
  const say = (w, m) => { const v = V.sweepVerdict(w, m); return v && { ...v, text: plain(v.text) }; };
  assert.deepEqual(say(s, -40), { text: 'Fails from 50 mV and from 2 kHz', fail: true });
  assert.deepEqual(V.sweepVerdict(s, -20), { text: 'Passes every run', fail: false });
  assert.deepEqual(say({ ...s, freq: [pt(1000, -42)] }, -40), { text: 'Fails from 50 mV', fail: true });
  assert.equal(V.sweepVerdict(s, undefined), null);
});

test('sweeps CSV: one line per run, THD in % and dB, the stop time', () => {
  const csv = V.thdSweepCsv({ source: 'VI', amp: [pt(0.02, -40)], freq: [{ x: 20, thd: NaN, stop: 0.25 }] });
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'Sweep,Value,Unit,THD (%),THD (dB),Stop time (s)');
  const a = lines[1].split(',');
  assert.equal(a[0], 'amplitude'); assert.equal(a[2], 'V');
  assert.ok(Math.abs(Number(a[3]) - 1) < 1e-9); assert.ok(Math.abs(Number(a[4]) + 40) < 1e-9);
  assert.equal(lines[2], 'frequency,20,Hz,,,0.25');
});

test('setup: a THD setup the run would refuse', () => {
  assert.deepEqual(C.refusals('thd', P), {});
  assert.deepEqual(Object.keys(C.refusals('thd', { ...P, f0mode: 'given', f0: '' })), ['f0']);
  assert.equal(C.refusals('thd', { ...P, harmonics: '60' }).harmonics, 'A whole number from 2 to 50.');
  assert.equal(C.refusals('thd', { ...P, periods: '0' }).periods, 'A whole number of 1 or more.');
});

test('the THD table CSV gives the probe unit: A for a current probe', () => {
  const d = { unit: 'A', thd: 0.01, thdn: 0.012, harmonics: [{ n: 1, freq: 1000, mag: 0.5, normMag: 1 }, { n: 2, freq: 2000, mag: 0.005, normMag: 0.01 }] };
  const csv = R.thdTableCsv(d);
  assert.match(csv, /^Harmonic,Frequency [(]Hz[)],Peak amplitude [(]A[)],dBc/);
  assert.ok(!/V[)]/.test(csv.split('\n')[0]));
  assert.match(R.thdTableCsv({ ...d, unit: undefined }), /Peak amplitude [(]V[)]/);
});

// the problems need the engine's Fourier core
import { readFileSync, existsSync } from 'node:fs';
const M = await import('../src/panels/measure/measure.ts');
const pkg = new URL('../src/engine/wasm/pkg/', import.meta.url);
const have = existsSync(new URL('bs_wasm_bg.wasm', pkg));
async function core() { const w = await import(new URL('bs_wasm.js', pkg).href); w.initSync({ module: readFileSync(new URL('bs_wasm_bg.wasm', pkg)) }); M.setFourier(w.fourier); }
/** 1 kHz, 10 periods sampled at T/800, third harmonic `a` in the first five periods and `b` in the last five */
function drift(a, b) {
  const n = 8001, t = Array.from({ length: n }, (_, k) => k * 10e-3 / (n - 1));
  const y = t.map(x => Math.sin(2 * Math.PI * 1e3 * x) + (x < 5e-3 ? a : b) * Math.sin(2 * Math.PI * 3e3 * x));
  return { t, y };
}
const def = { name: 'THD', kind: 'thdn', signal: 'OUT', f0: 1000, harmonics: 9, periods: 10 };

test('Not settled compares the first half with the last half, as the engine: 10 % then 9.3 % is not settled', { skip: !have && 'no WASM package' }, async () => {
  await core();
  const { t, y } = drift(0.10, 0.093);
  const p = R.thdProblems(def, 5, t, y);
  assert.ok(p.some(x => x.what === 'Not settled'), JSON.stringify(p));
  const s = drift(0.10, 0.10);
  assert.ok(!R.thdProblems(def, 5, s.t, s.y).some(x => x.what === 'Not settled'));
});

test('Too few periods: under five analysed or five settled periods, as the engine grades it', { skip: !have && 'no WASM package' }, async () => {
  await core();
  const { t, y } = drift(0.1, 0.1);
  assert.ok(R.thdProblems({ ...def, periods: 4 }, 5, t, y).some(x => x.what === 'Too few periods' && x.key === 'periods'));
  assert.ok(R.thdProblems(def, 4, t, y).some(x => x.what === 'Too few periods' && x.key === 'settleP'));
  assert.ok(!R.thdProblems(def, 5, t, y).some(x => x.what === 'Too few periods'));
});

test('setup: a harmonics or periods count that is not a number is refused before the run', () => {
  const S = { ...P };
  assert.ok(C.setupProblem('thd', { ...S, harmonics: 'nine' }));
  assert.ok(C.setupProblem('thd', { ...S, periods: 'five' }));
  assert.equal(C.setupProblem('thd', S), null);
});

test('the THD setup keeps the limit for the result, which edits it, and has no row for it', async () => {
  const F = await import('../src/panels/analysis/fields.ts');
  const max = F.FIELDS.thd.find(f => f.key === 'max');
  assert.equal(F.defaults('thd').max, '-40');
  assert.equal(max.when({}), false);
  assert.ok(F.FIELDS.thd.find(f => f.key === 'signal').pickText);
});
