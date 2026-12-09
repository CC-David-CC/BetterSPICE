// The JS fallback twin of the engine's waveform math (ui/src/engine/js/wavemath.ts): the six operators `ddt`, `integ`,
// `avg`, `rms`, `db` and `xy` with the engine's definitions (crates/bs-engine/src/wavemath.rs), its first-sample edge
// rules, dB floor, xy length rules and its one `E_PARAM` diagnostic per failure.
//
// Two halves, the same way the engine's own tests are split:
// * closed-form cases on the twin (the signals and tolerances of crates/bs-engine/tests/it/wave_math.rs, T1-T14), and
// * JS against the WASM `wavemath` export on three example circuits' real transients, one of them switching, sample by
//   sample (1e-12 relative; the floor of 1 in the denominator is for a sample at 0, where "relative" has none and both
//   sides are expected to be the same float).
// The WASM half needs the engine package (BSPICE_LIVE_PKG, else ui/src/engine/wasm/pkg) and skips loudly without one.
// Run: node --test ui/tests/wave-math-js.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { waveMathJson } = await import('../src/engine/js/wavemath.ts');

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');

// --------------------------------------------------------------------------------------------------------------- helpers

const A = 2.0;
const F = 1.0e3;
const omega = () => 2.0 * Math.PI * F;
const s = (name, unit, values) => ({ name, unit, values });
/** One synthetic run: the twin's input is the WASM export's (t, series, name). */
const run = (t, series) => ({ t, series });
/** The twin's answer, parsed from the JSON text the WASM `wavemath` export also returns. */
const evalWave = (r, name) => JSON.parse(waveMathJson(r.t, r.series, name));
/** One thrown EngineError (the shape both engines throw). */
const thrown = (fn) => { try { fn(); } catch (e) { return e; } assert.fail('expected an EngineError'); };
/** The engine's engine_error/ throw(): one Diag per failure. */
const oneError = (fn) => {
  const e = thrown(fn);
  assert.equal(e.name, 'EngineError', 'a failure is an EngineError');
  assert.ok(Array.isArray(e.diags) && e.diags.length === 1, 'one diagnostic');
  const d = e.diags[0];
  assert.equal(d.severity, 'Error');
  assert.equal(d.code, 'E_PARAM');
  assert.ok(d.message.trim().length > 0, 'the message says what is wrong');
  assert.ok(d.fix.trim().length > 0, 'the fix says what to do');
  return d;
};
/** A uniform grid of `periods` periods of the 1 kHz sine, h seconds a step (the engine test's uniform_grid). */
function uniformGrid(h, periods) {
  const n = Math.round(periods / (h * F)) + 1;
  return Array.from({ length: n }, (_, k) => k * h);
}
/** Steps cycling 1, 8, 3, 6, 2 us: a transient's adaptive grid, breakpoints included (the engine test's grid). */
function breakpointGrid(maxT) {
  const steps = [1e-6, 8e-6, 3e-6, 6e-6, 2e-6];
  const t = [0.0];
  let x = 0.0, k = 0;
  for (;;) {
    const next = x + steps[k % steps.length];
    if (next > maxT) break;
    x = next;
    t.push(x);
    k += 1;
  }
  return t;
}
const near = (got, want, tol, what) => assert.ok(Math.abs(got - want) <= tol, `${what}: ${got} for ${want} (tolerance ${tol})`);

// --------------------------------------------------------------------------------- T1: ddt(sin) = A w cos(wt)

test('ddt of a sine is A*w*cos at every sample, ends included', () => {
  const h = 5e-6;
  const t = uniformGrid(h, 5.0);
  const values = t.map(x => A * Math.sin(omega() * x));
  const w = run(t, [s('V(OUT)', 'V', values)]);
  const v = evalWave(w, 'ddt(V(OUT))');
  assert.equal(v.kind, 'series');
  assert.equal(v.name, 'ddt(V(OUT))');
  assert.equal(v.unit, 'V/s');
  assert.equal(v.y.length, t.length, 'one derivative per sample');
  const tol = A * omega() ** 3 * h * h / 2.0;
  for (let k = 0; k < t.length; k++) near(v.y[k], A * omega() * Math.cos(omega() * t[k]), tol, `ddt at sample ${k}`);
  // the function names are case-insensitive and give the same numbers
  const again = evalWave(w, 'DDT(V(OUT))');
  assert.deepEqual(again.y, v.y);
});

// ------------------------------------------------------------------------------- T2/T3: integ(const), integ(sin)

test('integ of a constant is c*(t-t0) and of a sine is (1-cos)/w, the unit composed', () => {
  const t = breakpointGrid(5e-3);
  assert.ok(t.length > 100, 'a real grid has many samples');
  const iMa = 1e-3;
  const q = evalWave(run(t, [s('I(R1)', 'A', t.map(() => iMa))]), 'integ(I(R1))');
  assert.equal(q.unit, 'C', 'an integrated current is charge');
  assert.equal(q.y[0], 0.0, 'the integral starts at zero');
  for (let k = 1; k < t.length; k++) {
    const want = iMa * (t[k] - t[0]);
    assert.ok(Math.abs(q.y[k] - want) <= 1e-12 * Math.abs(want), `charge at sample ${k}: ${q.y[k]} for ${want} C`);
  }
  // a voltage integrates to V*s
  const vi = evalWave(run(t, [s('V(OUT)', 'V', t.map(() => 3.5))]), 'integ(V(OUT))');
  assert.equal(vi.unit, 'V*s');
  const last = t[t.length - 1];
  near(vi.y[vi.y.length - 1], 3.5 * last, 1e-12 * 3.5 * last, 'the last sample');

  // a sine: the trapezoid is second order, tolerance A w h^2 / 4
  const h = 5e-6;
  const ts = uniformGrid(h, 5.0);
  const sine = evalWave(run(ts, [s('V(OUT)', 'V', ts.map(x => A * Math.sin(omega() * x)))]), 'integ(V(OUT))');
  assert.equal(sine.unit, 'V*s');
  assert.equal(sine.y[0], 0.0);
  const tol = A * omega() * h * h / 4.0;
  for (let k = 1; k < ts.length; k++) near(sine.y[k], A * (1 - Math.cos(omega() * ts[k])) / omega(), tol, `integ at sample ${k}`);
  for (let m = 1; m <= 5; m++) {
    const k = Math.round((m * 1e-3) / h);
    assert.ok(Math.abs(sine.y[k]) <= 1e-9, `integral over ${m} whole period(s): ${sine.y[k]} V*s`);
  }
});

// ------------------------------------------------------------------------------------------ T4/T6: avg running

test('avg of a sine over whole periods is zero, and avg runs from t0', () => {
  const h = 5e-6;
  const t = uniformGrid(h, 5.0);
  const w = run(t, [s('V(OUT)', 'V', t.map(x => A * Math.sin(omega() * x)))]);
  const v = evalWave(w, 'avg(V(OUT))');
  assert.equal(v.unit, 'V', 'an average keeps the unit');
  assert.equal(v.y[0], 0.0, 'avg at t0 is the first sample, not 0/0');
  for (let m = 1; m <= 5; m++) {
    const k = Math.round((m * 1e-3) / h);
    assert.ok(Math.abs(v.y[k]) <= 1e-9, `average over ${m} whole period(s): ${v.y[k]} V`);
  }
  // a constant averages to itself on the non-uniform grid
  const tc = breakpointGrid(5e-3);
  const c = evalWave(run(tc, [s('V(OUT)', 'V', tc.map(() => 3.5))]), 'avg(V(OUT))');
  assert.equal(c.y[0], 3.5);
  for (let k = 1; k < tc.length; k++) near(c.y[k], 3.5, 1e-12 * 3.5, `avg of 3.5 V at sample ${k}`);
  // running from t0, not over one period: a unit sine at 0.3, 0.7 and 1.3 ms
  const h1 = 1e-6;
  const t1 = uniformGrid(h1, 5.0);
  const unit = evalWave(run(t1, [s('V(OUT)', 'V', t1.map(x => Math.sin(omega() * x)))]), 'avg(V(OUT))');
  for (const k of [300, 700, 1300]) {
    const want = (1 - Math.cos(omega() * t1[k])) / (omega() * t1[k]);
    near(unit.y[k], want, 1e-5, `running avg at t=${t1[k]} s`);
  }
});

// ------------------------------------------------------------------------------------------ T5/T6: rms running

test('rms of a sine over whole periods is A/sqrt2, rms runs from t0, and the sign is dropped', () => {
  const h = 5e-6;
  const t = uniformGrid(h, 5.0);
  const w = run(t, [s('V(OUT)', 'V', t.map(x => A * Math.sin(omega() * x)))]);
  const v = evalWave(w, 'rms(V(OUT))');
  assert.equal(v.unit, 'V');
  assert.equal(v.y[0], 0.0, 'rms at t0 is |y0|');
  const want = A / Math.SQRT2;
  for (let m = 1; m <= 5; m++) {
    const k = Math.round((m * 1e-3) / h);
    near(v.y[k], want, 1e-9, `rms over ${m} whole period(s)`);
  }
  // a constant: rms = |c|
  const tc = breakpointGrid(5e-3);
  const c = evalWave(run(tc, [s('V(OUT)', 'V', tc.map(() => -2.5))]), 'rms(V(OUT))');
  near(c.y[0], 2.5, 1e-15, 'rms at t0 of -2.5 V');
  for (let k = 1; k < tc.length; k++) near(c.y[k], 2.5, 1e-12 * 2.5, `rms of -2.5 V at sample ${k}`);
  // running from t0
  const h1 = 1e-6;
  const t1 = uniformGrid(h1, 5.0);
  const unit = evalWave(run(t1, [s('V(OUT)', 'V', t1.map(x => Math.sin(omega() * x)))]), 'rms(V(OUT))');
  for (const k of [300, 700, 1300]) {
    const wantR = Math.sqrt(0.5 - Math.sin(2 * omega() * t1[k]) / (4 * omega() * t1[k]));
    near(unit.y[k], wantR, 1e-5, `running rms at t=${t1[k]} s`);
  }
});

// --------------------------------------------------------------------------------------------- T7/T8: db

test('db is 20 log10 |x|, drops the sign, floors at -400 dB and keeps NaN', () => {
  const h = 5e-6;
  const t = uniformGrid(h, 2.0);
  const sine = evalWave(run(t, [s('V(OUT)', 'V', t.map(x => 10.0 * Math.sin(omega() * x)))]), 'db(V(OUT))');
  assert.equal(sine.unit, 'dB');
  near(sine.y[Math.round(2.5e-4 / h)], 20.0, 1e-6, 'db of the 10 V peak');
  // sign, floor at zero and below 1e-20, NaN (JSON has no NaN: it reads null)
  const flat = evalWave(run([0, 1, 2, 3, 4, 5], [s('V(OUT)', 'V', [0.5, -0.5, 1e-3, 0.0, 1e-30, 1e-20])]), 'db(V(OUT))');
  near(flat.y[0], -6.020599913279624, 1e-12, 'db of 0.5 V');
  near(flat.y[1], -6.020599913279624, 1e-12, 'db drops the sign');
  near(flat.y[2], -60.0, 1e-12, 'db of 1 mV');
  assert.equal(flat.y[3], -400.0, 'db of 0 is the floor, not -inf and not an error');
  assert.equal(flat.y[4], -400.0, 'db of 1e-30 is floored');
  assert.equal(flat.y[5], -400.0, 'db of exactly 1e-20 is floored (the bound is strict)');
  const nan = evalWave(run([0, 1], [s('V(OUT)', 'V', [NaN, 1.0])]), 'db(V(OUT))');
  assert.equal(nan.y[0], null, 'db of NaN stays visible as JSON null, not a plausible number');
  // an AC series whose unit is already dB: db is the identity, keeping the AC display floor (-300 dB, not -400)
  const ac = evalWave(run([1e3], [s('V(OUT)', 'dB', [-300.0])]), 'db(V(OUT))');
  assert.equal(ac.unit, 'dB');
  assert.deepEqual(ac.y, [-300.0]);
});

// ----------------------------------------------------------------------------------------------- T9: xy

test('xy of a sine and its cosine is the unit circle, with each operand\'s name and unit', () => {
  const h = 5e-6;
  const t = uniformGrid(h, 1.0);
  const w = run(t, [s('V(S)', 'V', t.map(x => Math.sin(omega() * x))), s('V(C)', 'V', t.map(x => Math.cos(omega() * x)))]);
  const c = evalWave(w, 'xy(V(S), V(C))');
  assert.equal(c.kind, 'xy');
  assert.equal(c.name, 'xy(V(S), V(C))');
  assert.equal(c.xName, 'V(S)');
  assert.equal(c.yName, 'V(C)');
  assert.equal(c.xUnit, 'V');
  assert.equal(c.yUnit, 'V');
  assert.equal(c.x.length, t.length);
  assert.equal(c.y.length, t.length);
  assert.ok(Math.abs(c.x[0]) <= 1e-15, `x at t0 (sin 0): ${c.x[0]}`);
  assert.ok(Math.abs(c.y[0] - 1) <= 1e-15, `y at t0 (cos 0): ${c.y[0]}`);
  for (let k = 0; k < t.length; k++) {
    const r2 = c.x[k] * c.x[k] + c.y[k] * c.y[k];
    assert.ok(Math.abs(r2 - 1) <= 1e-12, `pair ${k}: x^2+y^2 = ${r2}`);
  }
  // one constant axis is a curve too (the engine allows xy(V(S), 2)); two numbers are refused
  const flat = evalWave(w, 'xy(V(S), 2)');
  assert.equal(flat.kind, 'xy');
  assert.equal(flat.xName, 'V(S)');
  assert.equal(flat.yName, '2');
  assert.equal(flat.yUnit, '');
  assert.equal(flat.y[0], 2);
  oneError(() => waveMathJson(w.t, w.series, 'xy(1, 2)'));
});

// ------------------------------------------------------------------- T10: a non-uniform grid uses the real steps

test('a non-uniform grid with breakpoints uses the real steps (quadratic exact, linear exact)', () => {
  const t = breakpointGrid(5e-3);
  let hMax = 0.0;
  for (let k = 1; k < t.length; k++) hMax = Math.max(hMax, t[k] - t[k - 1]);
  near(hMax, 8e-6, 1e-18, 'the grid\'s largest step');
  const sine = t.map(x => A * Math.sin(omega() * x));
  const lin = t.map(x => 1e6 * x);
  const quad = t.map(x => 1e6 * x * x);
  const w = run(t, [s('V(SIN)', 'V', sine), s('V(T)', 'V', lin), s('V(T2)', 'V', quad)]);
  const d = evalWave(w, 'ddt(V(SIN))');
  const i = evalWave(w, 'integ(V(SIN))');
  const dtol = A * omega() ** 3 * hMax * hMax / 2.0;
  const itol = A * omega() * hMax * hMax / 4.0;
  for (let k = 0; k < t.length; k++) {
    near(d.y[k], A * omega() * Math.cos(omega() * t[k]), dtol, `ddt at sample ${k} (non-uniform)`);
    near(i.y[k], A * (1 - Math.cos(omega() * t[k])) / omega(), itol, `integ at sample ${k} (non-uniform)`);
  }
  // a quadratic is exact for the three-point derivative, one-sided ends included
  const dq = evalWave(w, 'ddt(V(T2))');
  for (let k = 0; k < t.length; k++) {
    const want = 2e6 * t[k];
    assert.ok(Math.abs(dq.y[k] - want) <= 1e-9 * (1 + Math.abs(want)), `ddt(t^2) at sample ${k}: ${dq.y[k]} for ${want}`);
  }
  // a linear function is exact for the trapezoid
  const il = evalWave(w, 'integ(V(T))');
  for (let k = 0; k < t.length; k++) {
    const want = 5e5 * t[k] * t[k];
    assert.ok(Math.abs(il.y[k] - want) <= 1e-12 * (1 + Math.abs(want)), `integ(t) at sample ${k}: ${il.y[k]} for ${want}`);
  }
  // a quadratic shows the trapezoid's own h^3 error, bounded from the grid
  const iq = evalWave(w, 'integ(V(T2))');
  let sumH3 = 0.0;
  for (let k = 1; k < t.length; k++) {
    const h = t[k] - t[k - 1];
    sumH3 += h * h * h;
    const want = 1e6 * t[k] ** 3 / 3.0;
    const bound = 1e6 * sumH3 / 6.0;
    assert.ok(Math.abs(iq.y[k] - want) <= bound * 1.01 + 1e-12, `integ(t^2) at sample ${k}: ${iq.y[k]} for ${want} (bound ${bound})`);
  }
});

// ---------------------------------------------------------------------------------------------- T14: short runs

test('a two-sample run uses the secant and the trapezoid; one sample is an error for the four time operators', () => {
  const w2 = run([0.0, 1.0], [s('V(OUT)', 'V', [1.0, 3.0])]);
  assert.deepEqual(evalWave(w2, 'ddt(V(OUT))').y, [2.0, 2.0]);
  assert.deepEqual(evalWave(w2, 'integ(V(OUT))').y, [0.0, 2.0]);
  assert.deepEqual(evalWave(w2, 'avg(V(OUT))').y, [1.0, 2.0]);
  const r = evalWave(w2, 'rms(V(OUT))').y;
  near(r[0], 1.0, 1e-15, 'rms at t0');
  near(r[1], Math.sqrt(5), 1e-15, 'rms of [1,3] over one interval');
  const one = run([0.0], [s('V(OUT)', 'V', [-3.0])]);
  for (const expr of ['ddt(V(OUT))', 'integ(V(OUT))', 'avg(V(OUT))', 'rms(V(OUT))']) oneError(() => waveMathJson(one.t, one.series, expr));
  near(evalWave(one, 'db(V(OUT))').y[0], 9.542425094393248, 1e-12, 'db of -3 V on one sample');
});

// ----------------------------------------------------------------------------------------- T13: plain names

test('a signal name alone is its own waveform; whitespace is ignored', () => {
  const t = uniformGrid(1e-6, 1.0);
  const values = t.map(x => Math.sin(omega() * x));
  const w = run(t, [s('V(OUT)', 'V', values)]);
  for (const src of ['V(OUT)', 'OUT', 'v(out)']) {
    const v = evalWave(w, src);
    assert.deepEqual(v.y, values, `${src} reads V(OUT)`);
    assert.equal(v.name, 'V(OUT)', `${src} reports the series it resolved to`);
    assert.equal(v.unit, 'V', `${src} keeps the unit`);
  }
  const spaced = evalWave(w, '  ddt( V(OUT) )  ');
  const plain = evalWave(w, 'ddt(V(OUT))');
  assert.deepEqual(spaced.y, plain.y);
  assert.equal(spaced.name, 'ddt( V(OUT) )', 'the name is the trimmed source text');
});

// ---------------------------------------------------------------------------------------------- T12: errors

test('every failure is one E_PARAM EngineError that names the bad thing and carries a fix', () => {
  // parse-level, no run needed
  let d = oneError(() => waveMathJson([], [], 'foo(V(OUT))'));
  assert.ok(d.message.includes('foo'), `the message names the function: ${d.message}`);
  for (const f of ['ddt', 'integ', 'avg', 'rms', 'db', 'xy']) assert.ok(d.fix.includes(f), `the fix lists ${f}: ${d.fix}`);
  for (const bad of ['', '   ', 'ddt(V(OUT)', 'ddt()', 'xy(V(OUT))', 'xy(V(OUT),)', 'db(xy(V(OUT), V(OUT)))', 'xy(V(OUT), V(OUT)) + 1', '1m']) {
    oneError(() => waveMathJson([], [], bad));
  }
  assert.ok(oneError(() => waveMathJson([], [], '1m')).message.includes('SI suffix'), 'the SI suffix message');
  // 33 levels are refused before a deep tree is built
  const deep = 'ddt('.repeat(40) + 'V(OUT)' + ')'.repeat(40);
  d = oneError(() => waveMathJson([0, 1], [s('V(OUT)', 'V', [0, 1])], deep));
  assert.ok(d.message.includes('32'), `the depth message says the limit: ${d.message}`);
  // run-level: a missing signal names itself and the fix names a signal the run has
  const t = uniformGrid(1e-6, 1.0);
  const w = run(t, [s('V(OUT)', 'V', t.map(() => 1.0)), s('I(V1)', 'A', t.map(() => 0.0))]);
  d = oneError(() => waveMathJson(w.t, w.series, 'ddt(V(NOPE))'));
  assert.ok(d.message.includes('V(NOPE)'), `the message names the missing signal: ${d.message}`);
  assert.ok(d.fix.includes('V(OUT)'), `the fix names a signal of the run: ${d.fix}`);
  // an x axis that does not strictly increase
  d = oneError(() => waveMathJson([0, 1e-3, 5e-4], [s('V(OUT)', 'V', [0, 1, 2])], 'ddt(V(OUT))'));
  assert.ok(d.message.toLowerCase().includes('increase'), `the message says the axis must increase: ${d.message}`);
  // a series shorter than the axis names itself
  d = oneError(() => waveMathJson(breakpointGrid(1e-5), [s('V(OUT)', 'V', [0, 1])], 'ddt(V(OUT))'));
  assert.ok(d.message.includes('V(OUT)'), `the message names the series: ${d.message}`);
  // an operator applied to a number inside a bigger expression is refused, not silently zero
  d = oneError(() => waveMathJson([0, 1], [s('V(OUT)', 'V', [0, 1])], 'ddt(2) + V(OUT)'));
  assert.ok(d.message.includes('ddt'), `the message names the operator: ${d.message}`);
});

// ------------------------------------------------------------------------------------------------ output shape

test('the output is the wave_math_json shape: kind, name, unit, x, y (xy has the two axes)', () => {
  const t = [0, 1e-3, 2e-3];
  const w = run(t, [s('V(OUT)', 'V', [1, 2, 3])]);
  const v = JSON.parse(waveMathJson(w.t, w.series, 'avg(V(OUT))'));
  // JSON object key order is not part of the shape: serde_json's map (the WASM side) sorts its keys
  assert.deepEqual(Object.keys(v).sort(), ['kind', 'name', 'unit', 'x', 'y'].sort());
  assert.equal(v.kind, 'series');
  assert.deepEqual(v.x, t, 'the x axis is the run\'s t, one value per sample');
  assert.deepEqual(v.y, [1, 1.5, 2]);
  const c = JSON.parse(waveMathJson(w.t, w.series, 'xy(V(OUT), 2)'));
  assert.deepEqual(Object.keys(c).sort(), ['kind', 'name', 'xName', 'yName', 'xUnit', 'yUnit', 'x', 'y'].sort());
  assert.deepEqual(c.x, [1, 2, 3]);
  assert.deepEqual(c.y, [2, 2, 2]);
});

// ------------------------------------------------------------------------------------- JS vs WASM parity

const pkg = process.env.BSPICE_LIVE_PKG || path.join(here, '..', 'src', 'engine', 'wasm', 'pkg');
let wasm = null;
if (fs.existsSync(path.join(pkg, 'bs_wasm.js'))) {
  wasm = await import(pathToFileURL(path.join(pkg, 'bs_wasm.js')).href);
  wasm.initSync({ module: fs.readFileSync(path.join(pkg, 'bs_wasm_bg.wasm')) });
}
const noWasm = wasm ? false : 'no WASM package (BSPICE_LIVE_PKG or ui/src/engine/wasm/pkg): copy a build of the engine sources';

/** Three example circuits' own transients: one RC step, one switching buck (square edges and a zeroish switch node), one
 *  series RLC ringing sine. Each entry names the series the expressions read; every [series, expression] pair is run
 *  through both engines on the very same Float64Arrays. */
const CIRCUITS = [
  {
    file: 'examples/basics/rc-charge.bsc',
    cases: [
      ['V(IN)', 'ddt(V(IN))'],
      ['V(C1)', 'integ(V(C1))'],
      ['V(C1)', 'avg(V(C1))'],
      ['I(V1)', 'rms(I(V1))'],
      ['V(C1)', 'db(V(C1))'],
      ['V(IN),V(C1)', 'xy(V(IN),V(C1))'],
      ['V(IN)', 'db(ddt(V(IN)))'],
    ],
  },
  {
    file: 'examples/switching-converters/buck-12v-to-5v.bsc',
    cases: [
      ['V(SW)', 'ddt(V(SW))'],
      ['V(SW)', 'integ(V(SW))'],
      ['V(SW)', 'avg(V(SW))'],
      ['V(SW)', 'rms(V(SW))'],
      ['V(SW)', 'db(V(SW))'],
      ['V(SW),V(VOUT)', 'xy(V(SW),V(VOUT))'],
      ['V(SW)', 'db(ddt(V(SW)))'],
    ],
  },
  {
    file: 'examples/basics/rlc-series-resonance.bsc',
    cases: [
      ['V(IN)', 'ddt(V(IN))'],
      ['V(VC)', 'integ(V(VC))'],
      ['V(IN)', 'avg(V(IN))'],
      ['V(IN)', 'rms(V(IN))'],
      ['V(VC)', 'db(V(VC))'],
      ['V(IN),V(VC)', 'xy(V(IN),V(VC))'],
      ['I(L1)', 'integ(I(L1))'],
    ],
  },
];

/** 1e-12 relative, with 1 V (or dB) as the floor where a sample is 0: those samples must be the same float. */
const close = (a, b) => Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));

test('JS and WASM give the same waveform math on three example circuits\' real waveforms, sample by sample', { skip: noWasm }, () => {
  for (const circuit of CIRCUITS) {
    const doc = JSON.parse(fs.readFileSync(path.join(root, circuit.file), 'utf8'));
    const stop = doc.sim?.simulate?.stop ?? 1e-3;
    const maxStep = doc.sim?.simulate?.maxStep ?? stop / 1000;
    const w = wasm.tranArrays(JSON.stringify(doc), stop, maxStep);
    assert.ok(w.t.length > 100, `${circuit.file}: the run has samples (${w.t.length})`);
    assert.ok(w.diags.filter(d => d.severity === 'Error').length === 0, `${circuit.file}: the transient has no error Diag`);
    // the twin takes the same typed arrays the WASM export takes
    const t = w.t;
    const series = w.series.map(x => ({ name: x.name, unit: x.unit, values: x.values }));
    let switchingEdges = 0;
    for (const [read, expr] of circuit.cases) {
      const wasmText = wasm.wavemath(t, series, expr);
      const jsText = waveMathJson(t, series, expr);
      const a = JSON.parse(wasmText);
      const b = JSON.parse(jsText);
      // JSON object key order is not part of the shape: serde_json's map (the WASM side) sorts its keys
      assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort(), `${circuit.file} ${expr}: the JSON shape`);
      assert.equal(b.kind, a.kind, `${circuit.file} ${expr}: kind`);
      assert.equal(b.name, a.name, `${circuit.file} ${expr}: name`);
      if (a.kind === 'series') {
        assert.equal(b.unit, a.unit, `${circuit.file} ${expr}: unit`);
        assert.equal(b.x.length, a.x.length, `${circuit.file} ${expr}: x length`);
        for (let k = 0; k < a.x.length; k++) assert.equal(b.x[k], a.x[k], `${circuit.file} ${expr}: x[${k}]`);
        assert.equal(b.y.length, a.y.length, `${circuit.file} ${expr}: y length`);
        let worst = 0, at = 0;
        for (let k = 0; k < a.y.length; k++) {
          const d = Math.abs(a.y[k] - b.y[k]);
          if (d > worst) { worst = d; at = k; }
          assert.ok(close(a.y[k], b.y[k]), `${circuit.file} ${expr}: sample ${k} (t=${a.x[k]}): WASM ${a.y[k]} JS ${b.y[k]}`);
        }
        console.log(`parity ${circuit.file} ${expr}: ${a.y.length} samples, max |WASM-JS| ${worst} (sample ${at}, t=${a.x[at]})`);
        if (expr === 'ddt(V(SW))') {
          for (let k = 1; k < a.y.length; k++) if (Math.abs(a.y[k] - a.y[k - 1]) > 1e9) switchingEdges += 1;
        }
      } else {
        assert.equal(b.xName, a.xName);
        assert.equal(b.yName, a.yName);
        assert.equal(b.xUnit, a.xUnit);
        assert.equal(b.yUnit, a.yUnit);
        for (let k = 0; k < a.x.length; k++) {
          assert.ok(close(a.x[k], b.x[k]), `${circuit.file} ${expr}: x[${k}]`);
          assert.ok(close(a.y[k], b.y[k]), `${circuit.file} ${expr}: y[${k}]`);
        }
        console.log(`parity ${circuit.file} ${expr}: ${a.x.length} pairs`);
      }
    }
    if (circuit.file.includes('buck')) assert.ok(switchingEdges > 10, `the switching node's ddt has sharp edges (${switchingEdges})`);
  }
});

test('JS and WASM throw the same E_PARAM diagnostic for the same bad expression', { skip: noWasm }, () => {
  const t = [0, 1, 2];
  const series = [{ name: 'V(OUT)', unit: 'V', values: [1, 2, 3] }, { name: 'I(V1)', unit: 'A', values: [0, 0, 0] }];
  const bad = ['foo(V(OUT))', 'ddt(V(NOPE))', 'ddt(V(OUT)', 'ddt()', 'xy(V(OUT))', 'xy(1,2)', 'db(xy(V(OUT),V(OUT)))', '1m', '', 'ddt(2) + V(OUT)'];
  for (const expr of bad) {
    let a = null, b = null;
    try { wasm.wavemath(Float64Array.from(t), series, expr); } catch (e) { a = e; }
    try { waveMathJson(t, series, expr); } catch (e) { b = e; }
    assert.ok(a && b, `${expr}: both engines refuse it`);
    assert.equal(b.name, a.name, `${expr}: the error name`);
    assert.equal(b.message, a.message, `${expr}: the thrown message (first message + fix)`);
    assert.deepEqual(b.diags, a.diags, `${expr}: the full Diag array`);
  }
});
