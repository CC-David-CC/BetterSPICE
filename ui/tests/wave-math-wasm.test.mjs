// Waveform math in the WASM engine: the package's `wavemath` entry (crates/bs-wasm/src/lib.rs, the wrapper around
// bs_engine::wavemath::eval) is run on closed-form signals and every operator is checked against its analytic value.
// The signals, formulas and tolerances are the ones the engine's own transient tests pin
// (crates/bs-engine/tests/it/wave_math.rs): a 2 V, 1 kHz sine at 5 us steps, a 1 mA / 3.5 V constant on a non-uniform
// grid with 1, 8, 3, 6, 2 us steps, a decaying exponential, a square with edges on sample points, a 10 V sine for the
// dB peak and the -400 dB floor, and a sine/cosine pair for xy.
//
// The test prints one row per case (max error, the tolerance at that sample, error/tolerance) and one summary row per
// operator, then the two counts the check asks for: operators_checked and operators_off_closed_form.
//
// Needs a built package (scripts/build-wasm.ps1): ui/src/engine/wasm/pkg, or BSPICE_WASM_PKG / BSPICE_LIVE_PKG.
// Skips without a package; a package that is present but has no wavemath entry fails.
// Run: node --test ui/tests/wave-math-wasm.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = process.env.BSPICE_WASM_PKG || process.env.BSPICE_LIVE_PKG || path.join(here, '..', 'src', 'engine', 'wasm', 'pkg');
const glue = path.join(pkg, 'bs_wasm.js');
const wasmBytes = path.join(pkg, 'bs_wasm_bg.wasm');
const haveFiles = fs.existsSync(glue) && fs.existsSync(wasmBytes);
let wasm = null;
if (haveFiles) {
  wasm = await import(pathToFileURL(glue).href);
  wasm.initSync({ module: fs.readFileSync(wasmBytes) });
}
const HAS_ENTRY = !!wasm && typeof wasm.wavemath === 'function';
const SKIP = haveFiles ? false : `no WASM package at ${pkg} (run scripts/build-wasm.ps1)`;

// The 1 kHz sine of the engine tests: A sin(wt), A = 2 V.
const A = 2.0;
const F = 1.0e3;
const W = 2.0 * Math.PI * F;

/** A uniform grid of `periods` periods of the 1 kHz sine, `h` seconds a step (wave_math.rs uniform_grid). */
function uniformGrid(h, periods) {
  const n = Math.round(periods / (h * F)) + 1;
  const t = new Float64Array(n);
  for (let k = 0; k < n; k++) t[k] = k * h;
  return t;
}

/** A non-uniform grid: steps cycle 1, 8, 3, 6, 2 us (wave_math.rs breakpoint_grid). */
function breakpointGrid(maxT) {
  const steps = [1e-6, 8e-6, 3e-6, 6e-6, 2e-6];
  const out = [0.0];
  let x = 0.0;
  for (let k = 0; ; k++) {
    const next = x + steps[k % steps.length];
    if (next > maxT) break;
    x = next;
    out.push(x);
  }
  return Float64Array.from(out);
}

const sine = (t, amp = A) => Float64Array.from(t, x => amp * Math.sin(W * x));
const series = (name, unit, values) => ({ name, unit, values });

/** One wavemath call: the JSON text back, parsed, NaN (JSON null) kept as NaN. */
function call(t, ss, name) {
  let text;
  try {
    text = wasm.wavemath(t, ss, name);
  } catch (e) {
    throw new Error(`wavemath(${JSON.stringify(name)}) threw: ${e && e.message ? e.message : e}`);
  }
  if (typeof text !== 'string') throw new Error(`wavemath(${JSON.stringify(name)}) returned ${typeof text}, not JSON text`);
  const v = JSON.parse(text);
  for (const key of ['x', 'y']) if (Array.isArray(v[key])) v[key] = v[key].map(q => (q === null ? NaN : q));
  return v;
}

const OPS = ['ddt', 'integ', 'avg', 'rms', 'db', 'xy'];
const stats = {};
function row(name) {
  if (!stats[name]) stats[name] = { name, cases: [], samples: 0 };
  return stats[name];
}
const metaFails = [];
/** One non-numeric expectation (unit, name, kind, length, an error thrown): recorded, not thrown, so the table prints. */
function meta(name, label, actual, expected) {
  if (!Object.is(actual, expected)) metaFails.push(`${name} ${label}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}

// The numeric comparison: got/want arrays, one tolerance per sample (a number, an array or k => number).
// A case records its largest |error| with that sample's tolerance, and its largest error/tolerance ratio (the case
// passes when every ratio is <= 1; a NaN on one side but not the other fails).
function cmp(name, label, got, want, tol) {
  const r = row(name);
  const n = Math.min(got.length, want.length);
  let maxAbs = { found: false, err: 0, tol: 0, k: -1 };
  let worst = { found: false, err: 0, tol: 0, ratio: 0, k: -1 };
  let ok = got.length === want.length && got.length > 0;
  for (let k = 0; k < n; k++) {
    const g = got[k];
    const w = want[k];
    const isTolArray = Array.isArray(tol) || ArrayBuffer.isView(tol);
    const t = typeof tol === 'function' ? tol(k) : isTolArray ? tol[k] : tol;
    const bothNaN = Number.isNaN(g) && Number.isNaN(w);
    const err = bothNaN ? 0 : Math.abs(g - w);
    const ratio = t > 0 ? err / t : err === 0 ? 0 : Infinity;
    if (!(ratio <= 1)) ok = false;
    if (!maxAbs.found || err > maxAbs.err) maxAbs = { found: true, err, tol: t, k };
    if (!worst.found || ratio > worst.ratio) worst = { found: true, err, tol: t, ratio, k };
  }
  r.cases.push({ label, n, maxAbs, worst, ok });
  r.samples += n;
  return ok;
}

const fmt = x => (x === 0 ? '0' : Number.isFinite(x) ? x.toExponential(3) : String(x));
const tolText = x => (x === 0 ? 'exact' : fmt(x));

test('every waveform operator of the WASM export matches its closed form', { skip: SKIP }, () => {
  assert.ok(HAS_ENTRY, `the package at ${pkg} has no wavemath export: rebuild it with scripts/build-wasm.ps1`);

  // --- the shared signals ---------------------------------------------------------------------------------------
  const h = 5e-6;
  const t5 = uniformGrid(h, 5.0); // 5 periods of the 1 kHz sine, 1001 samples
  const t2 = uniformGrid(h, 2.0); // 2 periods, 401 samples (the 10 V peak)
  const t1 = uniformGrid(h, 1.0); // 1 period, 201 samples (the xy circle)
  const tbp = breakpointGrid(5.0e-3); // non-uniform: 1, 8, 3, 6, 2 us steps
  let hmax = 0.0;
  for (let k = 1; k < tbp.length; k++) hmax = Math.max(hmax, tbp[k] - tbp[k - 1]);

  const tau = 2.0e-4;
  const te = uniformGrid(1.0e-6, 1.0); // 1 ms, 1001 samples
  const expo = Float64Array.from(te, x => Math.exp(-x / tau));

  const hsq = 5e-6;
  const tsq = uniformGrid(hsq, 5.0); // exactly 100 samples per half period: edges at samples 0, 100, 200, ...
  const level = k => (Math.floor(k / 100) % 2 === 0 ? 1.0 : -1.0);
  const square = Float64Array.from(tsq, (_, k) => level(k));
  const square2 = Float64Array.from(tsq, (_, k) => 2.0 * level(k));

  const sineVals = sine(t5);
  const sineRun = [series('V(OUT)', 'V', sineVals)];

  // --- ddt: the analytic derivative ----------------------------------------------------------------------------
  {
    const v = call(t5, sineRun, 'ddt(V(OUT))');
    meta('ddt', 'kind', v.kind, 'series');
    meta('ddt', 'name', v.name, 'ddt(V(OUT))');
    meta('ddt', 'unit', v.unit, 'V/s');
    meta('ddt', 'x length', v.x.length, t5.length);
    // T1: A w cos(wt) at every sample; the three-point stencils are exact for a quadratic, leading error
    // h^2/6 |f'''| central and h^2/3 one-sided, so A w^3 h^2 / 2 bounds both.
    cmp('ddt', 'sine 1 kHz, 5 periods, every sample', v.y, t5.map(x => A * W * Math.cos(W * x)), A * W ** 3 * h * h / 2.0);
    // T1: the function name is case-insensitive.
    const again = call(t5, sineRun, 'DDT(V(OUT))');
    cmp('ddt', 'DDT is ddt, same numbers', again.y, v.y, 0);
  }
  {
    // T10: a non-uniform grid, the real steps; h_max is the grid's largest step.
    const run = [series('V(SIN)', 'V', sine(tbp)), series('V(T)', 'V', Float64Array.from(tbp, x => 1e6 * x)), series('V(T2)', 'V', Float64Array.from(tbp, x => 1e6 * x * x))];
    const d = call(tbp, run, 'ddt(V(SIN))');
    cmp('ddt', 'sine on the non-uniform grid', d.y, tbp.map(x => A * W * Math.cos(W * x)), A * W ** 3 * hmax * hmax / 2.0);
    // T10: a quadratic is differentiated exactly on any grid.
    const dq = call(tbp, run, 'ddt(V(T2))');
    cmp('ddt', 't^2 on the non-uniform grid, exact', dq.y, tbp.map(x => 2e6 * x), tbp.map(x => 1e-9 * (1.0 + Math.abs(2e6 * x))));
    // A decaying exponential: d/dt e^(-t/tau) = -e^(-t/tau)/tau; bound h^2/2 |f'''| = h^2/(2 tau^3).
    const de = call(te, [series('V(E)', 'V', expo)], 'ddt(V(E))');
    cmp('ddt', 'exp(-t/tau), every sample', de.y, te.map(x => -Math.exp(-x / tau) / tau), 1e-6 ** 2 / (2.0 * tau ** 3));
    // A square with edges on sample points: away from an edge all three samples are one level, so ddt is 0 (1e-9
    // covers the f64 cancellation of the three large coefficients on a constant).
    const ds = call(tsq, [series('V(SQ)', 'V', square)], 'ddt(V(SQ))');
    const flat = [];
    for (let k = 0; k < tsq.length; k++) if (square[k - 1] === square[k] && square[k] === square[k + 1]) flat.push(ds.y[k]);
    cmp('ddt', 'square, samples whose stencil misses an edge', Float64Array.from(flat), Float64Array.from(flat, () => 0), 1e-9);
    // T14: n = 2 is the secant at both samples.
    const d2 = call(new Float64Array([0, 1]), [series('V(OUT)', 'V', Float64Array.from([1, 3]))], 'ddt(V(OUT))');
    cmp('ddt', 'two samples: the secant', d2.y, Float64Array.from([2, 2]), 0);
  }

  // --- integ: the analytic integral ----------------------------------------------------------------------------
  {
    // T2: a constant current integrates to charge "C", exactly for the trapezoid (1e-12 relative is f64 rounding).
    const iMa = 1e-3;
    const run = [series('I(R1)', 'A', Float64Array.from(tbp, () => iMa))];
    const q = call(tbp, run, 'integ(I(R1))');
    meta('integ', 'unit of a current integral', q.unit, 'C');
    cmp('integ', '1 mA constant -> C (first sample 0)', q.y, tbp.map(x => iMa * (x - tbp[0])), k => (k === 0 ? 0 : 1e-12 * Math.abs(iMa * (tbp[k] - tbp[0]))));
    // T2: a voltage integrates to "V*s".
    const runV = [series('V(OUT)', 'V', Float64Array.from(tbp, () => 3.5))];
    const vi = call(tbp, runV, 'integ(V(OUT))');
    meta('integ', 'unit of a voltage integral', vi.unit, 'V*s');
    const last = tbp[tbp.length - 1];
    cmp('integ', '3.5 V constant -> V*s', Float64Array.from([vi.y[vi.y.length - 1]]), Float64Array.from([3.5 * last]), 1e-12 * 3.5 * last);
    // T3: integ(A sin) = A (1 - cos w t)/w from t0 = 0; the trapezoid's leading error is at most A w h^2 / 6.
    const v = call(t5, sineRun, 'integ(V(OUT))');
    meta('integ', 'unit', v.unit, 'V*s');
    cmp('integ', 'sine 1 kHz, every sample after t0', v.y.slice(1), t5.slice(1).map(x => A * (1.0 - Math.cos(W * x)) / W), A * W * h * h / 4.0);
    for (let m = 1; m <= 5; m++) {
      const k = Math.round((m * 1.0e-3) / h);
      cmp('integ', `sine over ${m} whole period(s) is 0`, Float64Array.from([v.y[k]]), Float64Array.from([0]), 1e-9);
    }
    // Exponential: integral tau (1 - e^(-t/tau)); leading trapezoid error h^2/12 |f'(t) - f'(0)| <= h^2/(12 tau).
    const ie = call(te, [series('V(E)', 'V', expo)], 'integ(V(E))');
    cmp('integ', 'exp(-t/tau)', ie.y, te.map(x => tau * (1.0 - Math.exp(-x / tau))), 1e-6 ** 2 / (12.0 * tau));
    // T10: a linear function is integrated exactly on any grid.
    const runL = [series('V(T)', 'V', Float64Array.from(tbp, x => 1e6 * x))];
    const il = call(tbp, runL, 'integ(V(T))');
    cmp('integ', 't on the non-uniform grid, exact', il.y, tbp.map(x => 5e5 * x * x), tbp.map(x => 1e-12 * (1.0 + Math.abs(5e5 * x * x))));
    // A square with edges on sample points: the trapezoid splits each jump over its two neighbouring steps, so it
    // is exact inside a level and off by at most h * jump / 2 = 5e-6 after an edge it crossed (1e-6 relative more
    // covers the f64 time value at the edge sample).
    const sqInt = t => {
      const p = t % 1e-3;
      return p < 0.5e-3 ? p : 1e-3 - p;
    };
    const is = call(tsq, [series('V(SQ)', 'V', square)], 'integ(V(SQ))');
    cmp('integ', 'square with edges on samples', is.y, tsq.map(sqInt), 5e-6 * 1.000001);
    for (let m = 1; m <= 5; m++) {
      const k = Math.round((m * 1.0e-3) / hsq);
      cmp('integ', `square over ${m} whole period(s) is 0`, Float64Array.from([is.y[k]]), Float64Array.from([0]), 1e-9);
    }
    // T14: n = 2.
    const i2 = call(new Float64Array([0, 1]), [series('V(OUT)', 'V', Float64Array.from([1, 3]))], 'integ(V(OUT))');
    cmp('integ', 'two samples: the trapezoid', i2.y, Float64Array.from([0, 2]), 0);
  }

  // --- avg: the running time-weighted mean from t0 -------------------------------------------------------------
  {
    const a = call(t5, sineRun, 'avg(V(OUT))');
    meta('avg', 'kind', a.kind, 'series');
    meta('avg', 'name', a.name, 'avg(V(OUT))');
    meta('avg', 'unit', a.unit, 'V');
    meta('avg', 'first sample is the sample itself', a.y[0], 0);
    // T4: over whole periods the h^2 term cancels by periodicity; measured error below 1e-15 V.
    for (let m = 1; m <= 5; m++) {
      const k = Math.round((m * 1.0e-3) / h);
      cmp('avg', `sine over ${m} whole period(s) is 0`, Float64Array.from([a.y[k]]), Float64Array.from([0]), 1e-9);
    }
    // T4: a constant averages to itself on the non-uniform grid.
    const runC = [series('V(OUT)', 'V', Float64Array.from(tbp, () => 3.5))];
    const ac = call(tbp, runC, 'avg(V(OUT))');
    meta('avg', 'constant at t0', ac.y[0], 3.5);
    cmp('avg', '3.5 V constant on the non-uniform grid', ac.y, Float64Array.from(tbp, () => 3.5), 1e-12 * 3.5);
    // T6: running from t0, not a period or a sliding window: at 0.3, 0.7, 1.3 ms a unit sine has
    // avg = (1 - cos wt)/(wt).
    const tr = uniformGrid(1e-6, 5.0);
    const ar = call(tr, [series('V(OUT)', 'V', sine(tr, 1.0))], 'avg(V(OUT))');
    for (const k of [300, 700, 1300]) {
      const tk = tr[k];
      cmp('avg', `running from t0 at ${tk} s`, Float64Array.from([ar.y[k]]), Float64Array.from([(1.0 - Math.cos(W * tk)) / (W * tk)]), 1e-5);
    }
    // Exponential: the running mean is tau (1 - e^(-t/tau)) / t; the trapezoid error bound h^2/(12 tau t) is under
    // 2.1e-6 V here (same 1e-5 as T6).
    const ae = call(te, [series('V(E)', 'V', expo)], 'avg(V(E))');
    cmp('avg', 'running mean of exp(-t/tau)', ae.y.slice(1), te.slice(1).map(x => (tau * (1.0 - Math.exp(-x / tau))) / x), 1e-5);
    // A square with edges on sample points: over whole periods the trapezoid is exact, so the mean is 0.
    const as = call(tsq, [series('V(SQ)', 'V', square)], 'avg(V(SQ))');
    for (let m = 1; m <= 5; m++) {
      const k = Math.round((m * 1.0e-3) / hsq);
      cmp('avg', `square over ${m} whole period(s) is 0`, Float64Array.from([as.y[k]]), Float64Array.from([0]), 1e-9);
    }
    // T14: n = 2.
    const a2 = call(new Float64Array([0, 1]), [series('V(OUT)', 'V', Float64Array.from([1, 3]))], 'avg(V(OUT))');
    cmp('avg', 'two samples', a2.y, Float64Array.from([1, 2]), 0);
  }

  // --- rms: the running RMS from t0 ----------------------------------------------------------------------------
  {
    const r = call(t5, sineRun, 'rms(V(OUT))');
    meta('rms', 'kind', r.kind, 'series');
    meta('rms', 'unit', r.unit, 'V');
    meta('rms', 'first sample is |y0|', r.y[0], 0);
    // T5: over whole periods sin^2 has whole periods, so the h^2 term cancels: A/sqrt(2) within 1e-9 V.
    const want = A / Math.sqrt(2.0);
    for (let m = 1; m <= 5; m++) {
      const k = Math.round((m * 1.0e-3) / h);
      cmp('rms', `sine over ${m} whole period(s) is A/sqrt(2)`, Float64Array.from([r.y[k]]), Float64Array.from([want]), 1e-9);
    }
    // T5: a constant, sign dropped.
    const runC = [series('V(OUT)', 'V', Float64Array.from(tbp, () => -2.5))];
    const rc = call(tbp, runC, 'rms(V(OUT))');
    meta('rms', 'constant at t0', rc.y[0], 2.5);
    cmp('rms', '-2.5 V constant on the non-uniform grid', rc.y, Float64Array.from(tbp, () => 2.5), 1e-12 * 2.5);
    // T6: running from t0: rms = sqrt(1/2 - sin(2wt)/(4wt)).
    const tr = uniformGrid(1e-6, 5.0);
    const rr = call(tr, [series('V(OUT)', 'V', sine(tr, 1.0))], 'rms(V(OUT))');
    for (const k of [300, 700, 1300]) {
      const tk = tr[k];
      cmp('rms', `running from t0 at ${tk} s`, Float64Array.from([rr.y[k]]), Float64Array.from([Math.sqrt(0.5 - Math.sin(2.0 * W * tk) / (4.0 * W * tk))]), 1e-5);
    }
    // Exponential: running rms = sqrt(tau (1 - e^(-2t/tau)) / (2t)); same 1e-5 as T6.
    const re = call(te, [series('V(E)', 'V', expo)], 'rms(V(E))');
    cmp('rms', 'running rms of exp(-t/tau)', re.y.slice(1), te.slice(1).map(x => Math.sqrt((tau * (1.0 - Math.exp((-2.0 * x) / tau))) / (2.0 * x))), 1e-5);
    // A square with edges on sample points: over whole periods rms = 1 exactly for the trapezoid.
    const rs = call(tsq, [series('V(SQ)', 'V', square)], 'rms(V(SQ))');
    for (let m = 1; m <= 5; m++) {
      const k = Math.round((m * 1.0e-3) / hsq);
      cmp('rms', `square over ${m} whole period(s) is 1`, Float64Array.from([rs.y[k]]), Float64Array.from([1]), 1e-9);
    }
    // T14: n = 2, rms = sqrt((1^2 + 3^2)/2) = sqrt(5) at the second sample.
    const r2 = call(new Float64Array([0, 1]), [series('V(OUT)', 'V', Float64Array.from([1, 3]))], 'rms(V(OUT))');
    cmp('rms', 'two samples', r2.y, Float64Array.from([1, Math.sqrt(5)]), 1e-15);
  }

  // --- db: 20 log10 |x|, the -400 dB floor ---------------------------------------------------------------
  {
    // T8: the 10 V peak of a 2-period 10 V sine reads 20 dB (sample 50 is t = 0.25 ms).
    const v10 = sine(t2, 10.0);
    const dv = call(t2, [series('V(OUT)', 'V', v10)], 'db(V(OUT))');
    meta('db', 'kind', dv.kind, 'series');
    meta('db', 'name', dv.name, 'db(V(OUT))');
    meta('db', 'unit', dv.unit, 'dB');
    const k = Math.round(2.5e-4 / h);
    cmp('db', '10 V peak reads 20 dB', Float64Array.from([dv.y[k]]), Float64Array.from([20.0]), 1e-6);
    // T8: a flat run covers the values, the sign drop, the floor and NaN.
    const flat = [series('V(OUT)', 'V', Float64Array.from([0.5, -0.5, 1e-3, 0.0, 1e-30]))];
    const df = call(Float64Array.from([0, 1, 2, 3, 4]), flat, 'db(V(OUT))');
    const six = 6.020599913279624;
    cmp('db', '0.5 V, -0.5 V, 1 mV', df.y.slice(0, 3), Float64Array.from([-six, -six, -60.0]), 1e-12);
    cmp('db', '0 V and 1e-30 are the -400 dB floor', df.y.slice(3), Float64Array.from([-400.0, -400.0]), 0);
    const dn = call(Float64Array.from([0, 1]), [series('V(OUT)', 'V', Float64Array.from([NaN, 1.0]))], 'db(V(OUT))');
    meta('db', 'NaN reads as null in the JSON and stays NaN', Number.isNaN(dn.y[0]), true);
    // Exponential: db(e^(-t/tau)) = -20 t / (tau ln 10).
    const de = call(te, [series('V(E)', 'V', expo)], 'db(V(E))');
    cmp('db', 'exp(-t/tau) is -20 t/(tau ln 10)', de.y, te.map(x => (-20.0 * x) / (tau * Math.LN10)), 1e-6);
    // A square of +-2 V: db drops the sign, so every sample reads 20 log10(2).
    const dsq = call(tsq, [series('V(SQ)', 'V', square2)], 'db(V(SQ))');
    cmp('db', 'square +-2 V reads 20 log10 2', dsq.y, tsq.map(() => 20.0 * Math.log10(2.0)), 1e-12);
    // T12: nested db(ddt(V(OUT))) composes to 20 log10 |A w cos(wt)|, 0.01 dB (the inner ddt is second order).
    const s5 = sine(t5);
    const dn2 = call(t5, [series('V(OUT)', 'V', s5)], 'db(ddt(V(OUT)))');
    meta('db', 'nested unit', dn2.unit, 'dB');
    for (const k of [0, 20, 40, 60, 80, 100]) {
      const want = 20.0 * Math.log10(Math.abs(A * W * Math.cos(W * t5[k])));
      cmp('db', `db(ddt) at ${t5[k]} s`, Float64Array.from([dn2.y[k]]), Float64Array.from([want]), 0.01);
    }
  }

  // --- xy: the curve of pairs ----------------------------------------------------------------------------------
  {
    const s1 = sine(t1, 1.0);
    const c1 = Float64Array.from(t1, x => Math.cos(W * x));
    const crv = call(t1, [series('V(S)', 'V', s1), series('V(C)', 'V', c1)], 'xy(V(S), V(C))');
    meta('xy', 'kind', crv.kind, 'xy');
    meta('xy', 'name is the source text', crv.name, 'xy(V(S), V(C))');
    meta('xy', 'xName', crv.xName, 'V(S)');
    meta('xy', 'yName', crv.yName, 'V(C)');
    meta('xy', 'xUnit', crv.xUnit, 'V');
    meta('xy', 'yUnit', crv.yUnit, 'V');
    meta('xy', 'x length', crv.x.length, t1.length);
    meta('xy', 'y length', crv.y.length, t1.length);
    meta('xy', 'x at t0', crv.x[0], 0);
    meta('xy', 'y at t0', crv.y[0], 1);
    // T9: every pair is on the unit circle to f64 rounding.
    cmp('xy', 'sine/cosine pairs on the unit circle', Float64Array.from(crv.x, (x, k) => x * x + crv.y[k] * crv.y[k]), Float64Array.from(t1, () => 1.0), 1e-12);
    // An exponential pair: e^(-t/tau) * e^(+t/tau) = 1 for every pair.
    const e1 = expo;
    const e2 = Float64Array.from(te, x => Math.exp(x / tau));
    const crv2 = call(te, [series('V(E1)', 'V', e1), series('V(E2)', 'V', e2)], 'xy(V(E1), V(E2))');
    meta('xy', 'exponential pair xName', crv2.xName, 'V(E1)');
    meta('xy', 'exponential pair yName', crv2.yName, 'V(E2)');
    cmp('xy', 'exp(-t/tau) x exp(+t/tau) = 1', Float64Array.from(crv2.x, (x, k) => x * crv2.y[k]), Float64Array.from(te, () => 1.0), 1e-12);
  }

  // --- the error path stays an EngineError with the engine's message -------------------------------------------
  {
    let threw = null;
    try {
      call(t5, sineRun, 'ddt(V(NOPE))');
    } catch (e) {
      threw = e;
    }
    meta('error', 'a missing signal throws', threw !== null, true);
    meta('error', 'the message names the signal', String(threw && threw.message).includes('V(NOPE)'), true);
  }

  // --- the table -----------------------------------------------------------------------------------------------
  const lines = [];
  lines.push('case results (tolerance is the one at the max-error sample; ratio is max |error|/tolerance over the case):');
  lines.push('| operator | case | samples | max |error| | tolerance | ratio | pass |');
  lines.push('|---|---|---:|---:|---:|---:|---|');
  for (const name of OPS) {
    const r = stats[name];
    if (!r) continue;
    for (const c of r.cases) {
      lines.push(`| ${name} | ${c.label} | ${c.n} | ${fmt(c.maxAbs.err)} | ${tolText(c.maxAbs.tol)} | ${c.worst.ratio === Infinity ? 'inf' : fmt(c.worst.ratio)} | ${c.ok ? 'PASS' : 'FAIL'} |`);
    }
  }
  lines.push('');
  lines.push('operator summary:');
  lines.push('| operator | cases | samples | worst case | max |error| | tolerance | ratio | pass |');
  lines.push('|---|---:|---:|---|---:|---:|---:|---|');
  const off = [];
  let checked = 0;
  for (const name of OPS) {
    const r = stats[name];
    if (!r || r.cases.length === 0) {
      off.push(`${name} (not checked)`);
      continue;
    }
    checked++;
    let worst = null;
    for (const c of r.cases) if (!worst || c.worst.ratio > worst.c.worst.ratio) worst = { c };
    const allOk = r.cases.every(c => c.ok);
    if (!allOk) off.push(`${name} (${r.cases.filter(c => !c.ok).map(c => c.label).join('; ')})`);
    lines.push(`| ${name} | ${r.cases.length} | ${r.samples} | ${worst.c.label} | ${fmt(worst.c.worst.err)} | ${tolText(worst.c.worst.tol)} | ${worst.c.worst.ratio === Infinity ? 'inf' : fmt(worst.c.worst.ratio)} | ${allOk ? 'PASS' : 'FAIL'} |`);
  }
  lines.push('');
  lines.push(`operators_checked=${checked}`);
  lines.push(`operators_off_closed_form=${off.length}`);
  console.log(lines.join('\n'));

  assert.deepEqual(metaFails, [], `shape or name mismatches:\n${metaFails.join('\n')}`);
  assert.equal(checked, 6, `operators checked: ${checked} of 6`);
  assert.equal(off.length, 0, `operators off their closed form: ${off.join(', ')}`);
});
