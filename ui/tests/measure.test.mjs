// Named measurements: the same synthetic waveforms and expected numbers as the Rust tests in crates/bs-engine/src/measure.rs,
// so the window and the CLI agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { evalMeasure, unwrapPhase, verdict } = await import('../src/panels/measure/measure.ts');

const time = (t, series) => ({ kind: 'time', x: t, series: Object.entries(series).map(([name, values]) => ({ name, unit: 'V', values })) });
const val = (m, d) => { const r = evalMeasure(m, d); assert.notEqual(r.value, null, `${m.kind}: ${r.note}`); return r.value; };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b} (tol ${tol})`);
const lin = (n, span) => Array.from({ length: n }, (_, k) => k * span / (n - 1));

const rcStep = tau => { const t = lin(40001, 20 * tau); return time(t, { 'V(OUT)': t.map(x => 1 - Math.exp(-x / tau)) }); };

test('rise time of an RC step is tau ln 9, thresholds move it', () => {
  const d = rcStep(1e-3);
  near(val({ name: 'r', kind: 'rise', signal: 'V(OUT)' }, d), 1e-3 * Math.log(9), 3e-8);
  const want = 1e-3 * Math.abs(Math.log(1 - 0.2) - Math.log(1 - 0.8));
  near(val({ name: 'r', kind: 'rise', signal: 'V(OUT)', low: 0.2, high: 0.8 }, d), want, 3e-8);
});

test('settling of an RC step is tau ln 50 and the band is a fraction of the step', () => {
  const d = rcStep(1e-3);
  near(val({ name: 's', kind: 'settling', signal: 'V(OUT)' }, d), 1e-3 * Math.log(50), 2e-7);
  near(val({ name: 's', kind: 'settling', signal: 'V(OUT)', band: 0.1 }, d), 1e-3 * Math.log(10), 2e-7);
});

test('overshoot of a second order step is exp(-pi zeta / sqrt(1 - zeta^2))', () => {
  const zeta = 0.3, w0 = 2 * Math.PI * 1e3, wd = w0 * Math.sqrt(1 - zeta * zeta);
  const t = lin(40001, 20e-3);
  const v = t.map(x => 1 - Math.exp(-zeta * w0 * x) * (Math.cos(wd * x) + zeta * w0 / wd * Math.sin(wd * x)));
  const want = 100 * Math.exp(-Math.PI * zeta / Math.sqrt(1 - zeta * zeta));
  near(val({ name: 'o', kind: 'overshoot', signal: 'V(OUT)' }, time(t, { 'V(OUT)': v })), want, 0.02);
});

test('ripple is peak to peak after a start time, with limits', () => {
  const t = Array.from({ length: 4001 }, (_, k) => k * 1e-6);
  const v = t.map(x => x < 1e-3 ? 5 * x / 1e-3 : 5 + 0.1 * Math.abs(((x - 1e-3) / 1e-4) % 1 - 0.5) * 2 - 0.05);
  const d = time(t, { 'V(OUT)': v });
  const m = { name: 'rip', kind: 'ripple', signal: 'V(OUT)', from: 1.5e-3 };
  near(val(m, d), 0.1, 2e-3);
  assert.equal(evalMeasure({ ...m, min: 0, max: 0.05 }, d).pass, false);
  assert.equal(evalMeasure({ ...m, min: 0, max: 0.2 }, d).pass, true);
  assert.equal(evalMeasure(m, d).pass, null);
});

test('frequency, duty, mean, rms, max, pp and value at', () => {
  const t = Array.from({ length: 5001 }, (_, k) => k * 2e-6);
  const d = time(t, { 'V(SW)': t.map(x => ((x * 1e3) % 1) < 0.3 ? 10 : 0) });
  const s = 'V(SW)';
  near(val({ name: 'f', kind: 'freq', signal: s }, d), 1000, 1);
  near(val({ name: 'd', kind: 'duty', signal: s }, d), 30, 0.5);
  near(val({ name: 'm', kind: 'mean', signal: s }, d), 3, 0.05);
  near(val({ name: 'r', kind: 'rms', signal: s }, d), Math.sqrt(30), 0.05);
  assert.equal(val({ name: 'x', kind: 'max', signal: s }, d), 10);
  assert.equal(val({ name: 'p', kind: 'pp', signal: s }, d), 10);
  assert.equal(val({ name: 'a', kind: 'at', signal: s, at: 0.1e-3 }, d), 10);
  assert.equal(val({ name: 'a', kind: 'at', signal: s, at: 0.5e-3 }, d), 0);
});

test('mean and rms over a window cover the window ends (hunt HH1)', () => {
  // y = t every 1 ms over 0..10 ms, window 0.5..9.5 ms ends between samples: the mean is (a + b) / 2 = 5 ms
  const t = Array.from({ length: 11 }, (_, k) => k * 1e-3);
  const d = time(t, { 'V(X)': t });
  near(val({ name: 'm', kind: 'mean', signal: 'V(X)', from: 0.5e-3, to: 9.5e-3 }, d), 5e-3, 1e-15);
  const xs = [0.5e-3, ...Array.from({ length: 9 }, (_, k) => (k + 1) * 1e-3), 9.5e-3];
  let q = 0; for (let k = 1; k < xs.length; k++) q += (xs[k] - xs[k - 1]) * (xs[k] * xs[k] + xs[k - 1] * xs[k - 1]) / 2;
  near(val({ name: 'r', kind: 'rms', signal: 'V(X)', from: 0.5e-3, to: 9.5e-3 }, d), Math.sqrt(q / 9e-3), 1e-15);
  near(val({ name: 'm', kind: 'mean', signal: 'V(X)', from: 1e-3, to: 9e-3 }, d), 5e-3, 1e-15);
  // RC charge every 32 us to 12.8 ms, window 0..10 ms (no sample at 10 ms): within 2e-5 of the hand integral (1.7e-4 low before)
  const tau = 1e-3, t2 = Array.from({ length: 401 }, (_, k) => k * 32e-6);
  const d2 = time(t2, { 'V(OUT)': t2.map(x => 1 - Math.exp(-x / tau)) });
  const exact = 1 - tau * (1 - Math.exp(-10)) / 10e-3;
  near(val({ name: 'm', kind: 'mean', signal: 'V(OUT)', from: 0, to: 10e-3 }, d2), exact, 2e-5);
});

test('delay between two signals, rising and falling', () => {
  const t = Array.from({ length: 2001 }, (_, k) => k * 1e-6);
  const ramp = t0 => t.map(x => Math.min(1, Math.max(0, (x - t0) / 100e-6)));
  const fall = t0 => ramp(t0).map(v => 1 - v);
  near(val({ name: 'dl', kind: 'delay', signal: 'V(A)', signal2: 'V(B)' }, time(t, { 'V(A)': ramp(200e-6), 'V(B)': ramp(500e-6) })), 300e-6, 1e-8);
  near(val({ name: 'dl', kind: 'delay', signal: 'V(A)', signal2: 'V(B)', edge: 'fall' }, time(t, { 'V(A)': fall(300e-6), 'V(B)': fall(450e-6) })), 150e-6, 1e-8);
});

test('efficiency from two power expressions', () => {
  const t = lin(101, 0.1), c = x => t.map(() => x);
  const d = time(t, { 'V(OUT)': c(5), 'I(RL)': c(1), 'V(IN)': c(12), 'I(V1)': c(-0.5) });
  near(val({ name: 'e', kind: 'efficiency', signal: 'V(OUT)*I(RL)', signal2: '-V(IN)*I(V1)' }, d), 100 * 5 / 6, 1e-9);
  assert.equal(evalMeasure({ name: 'e', kind: 'efficiency', signal: 'V(OUT)*I(RL)', signal2: 'V(IN' }, d).value, null);
});

test('a missing signal gives no value, a note, and FAIL when a limit is set', () => {
  const d = rcStep(1e-3);
  const r = evalMeasure({ name: 'x', kind: 'max', signal: 'V(NOPE)', max: 2 }, d);
  assert.equal(r.value, null); assert.ok(r.note); assert.equal(r.pass, false);
  assert.equal(evalMeasure({ name: 'x', kind: 'max', signal: 'V(NOPE)' }, d).pass, null);
  assert.notEqual(evalMeasure({ name: 'x', kind: 'max', signal: 'out' }, d).value, null);
  assert.equal(verdict(1, 2, undefined), false);
  assert.equal(verdict(3, 2, 4), true);
});

const acPole = (fc, a0Db) => {
  const f = Array.from({ length: 601 }, (_, k) => Math.pow(10, k / 100));
  const a0 = Math.pow(10, a0Db / 20);
  return { kind: 'ac', f, series: [{ name: 'V(OUT)', magDb: f.map(x => 20 * Math.log10(a0 / Math.sqrt(1 + (x / fc) ** 2))), phaseDeg: f.map(x => -Math.atan(x / fc) * 180 / Math.PI) }] };
};

test('AC gain, -3 dB frequency and phase of a single pole', () => {
  const a = acPole(1000, 0);
  near(val({ name: 'g', kind: 'gain', signal: 'V(OUT)', at: 1000 }, a), -3.0103, 5e-3);
  near(val({ name: 'b', kind: 'bw3db', signal: 'V(OUT)' }, a), 1000, 5);
  near(val({ name: 'p', kind: 'phase', signal: 'V(OUT)', at: 1000 }, a), -45, 0.1);
  const r = evalMeasure({ name: 'x', kind: 'rise', signal: 'V(OUT)' }, a);
  assert.equal(r.value, null); assert.match(r.note, /transient/);
});

test('phase margin and gain margin of a loop', () => {
  const [p1, p2, a0] = [1e3, 1e4, 100];
  const f = Array.from({ length: 1201 }, (_, k) => Math.pow(10, k / 200));
  const g = x => a0 / (Math.sqrt(1 + (x / p1) ** 2) * Math.sqrt(1 + (x / p2) ** 2));
  const deg = Math.PI / 180;
  const two = { kind: 'ac', f, series: [{ name: 'V(T)', magDb: f.map(x => 20 * Math.log10(g(x))), phaseDeg: f.map(x => -(Math.atan(x / p1) + Math.atan(x / p2)) / deg) }] };
  let lo = 1e3, hi = 1e6;
  for (let i = 0; i < 200; i++) { const mid = Math.sqrt(lo * hi); if (g(mid) > 1) lo = mid; else hi = mid; }
  near(val({ name: 'u', kind: 'ugf', signal: 'V(T)' }, two) / lo, 1, 0.01);
  near(val({ name: 'pm', kind: 'phase_margin', signal: 'V(T)' }, two), 180 - (Math.atan(lo / p1) + Math.atan(lo / p2)) / deg, 0.3);
  assert.equal(evalMeasure({ name: 'gm', kind: 'gain_margin', signal: 'V(T)' }, two).value, null);
  const p3 = 2e4;
  const three = { kind: 'ac', f, series: [{ name: 'V(T)', magDb: f.map(x => 20 * Math.log10(g(x) / Math.sqrt(1 + (x / p3) ** 2))), phaseDeg: f.map(x => -(Math.atan(x / p1) + Math.atan(x / p2) + Math.atan(x / p3)) / deg) }] };
  const gm = val({ name: 'gm', kind: 'gain_margin', signal: 'V(T)' }, three);
  assert.ok(Number.isFinite(gm) && Math.abs(gm) < 60, String(gm));
  const inv = { kind: 'ac', f, series: [{ name: 'V(T)', magDb: three.series[0].magDb, phaseDeg: three.series[0].phaseDeg.map(p => { const q = p + 180; return q > 180 ? q - 360 : q; }) }] };
  near(val({ name: 'pm', kind: 'phase_margin', signal: 'V(T)' }, three), val({ name: 'pm', kind: 'phase_margin', signal: 'V(T)' }, inv), 1e-6);
});

test('phase margin of a loop with an integrator (the phase starts at -90, not at an inverting 180)', () => {
  const [fc, p2] = [1e3, 2e4];
  const f = Array.from({ length: 1201 }, (_, k) => Math.pow(10, k / 200));
  const g = x => (fc / x) / Math.sqrt(1 + (x / p2) ** 2);
  const deg = Math.PI / 180;
  const loop = { kind: 'ac', f, series: [{ name: 'V(T)', magDb: f.map(x => 20 * Math.log10(g(x))), phaseDeg: f.map(x => -90 - Math.atan(x / p2) / deg) }] };
  let lo = 1e2, hi = 1e6;
  for (let i = 0; i < 200; i++) { const mid = Math.sqrt(lo * hi); if (g(mid) > 1) lo = mid; else hi = mid; }
  near(val({ name: 'pm', kind: 'phase_margin', signal: 'V(T)' }, loop), 90 - Math.atan(lo / p2) / deg, 0.3);
  // the same loop measured inverted: the phase starts at +90 (minus a little) and the margin is the same
  const inv = { kind: 'ac', f, series: [{ name: 'V(T)', magDb: loop.series[0].magDb, phaseDeg: loop.series[0].phaseDeg.map(p => { const q = p + 180; return q > 180 ? q - 360 : q; }) }] };
  near(val({ name: 'pm', kind: 'phase_margin', signal: 'V(T)' }, inv), 90 - Math.atan(lo / p2) / deg, 0.3);
});

test('a value at a position the result does not cover is not measured (the ends are not held)', () => {
  const a = acPole(1000, 0); // 1 Hz to 1 MHz
  for (const kind of ['gain', 'phase']) {
    for (const at of [1e7, 0.1]) {
      const r = evalMeasure({ name: 'x', kind, signal: 'V(OUT)', at }, a);
      assert.equal(r.value, null, `${kind} at ${at}`); assert.match(r.note, /outside/);
    }
    assert.notEqual(evalMeasure({ name: 'x', kind, signal: 'V(OUT)', at: 1e6 }, a).value, null);
  }
  const d = rcStep(1e-3), end = d.x[d.x.length - 1];
  assert.equal(evalMeasure({ name: 'x', kind: 'at', signal: 'V(OUT)', at: end * 2 }, d).value, null);
  assert.equal(evalMeasure({ name: 'x', kind: 'at', signal: 'V(OUT)', at: -1 }, d).value, null);
  assert.notEqual(evalMeasure({ name: 'x', kind: 'at', signal: 'V(OUT)', at: end }, d).value, null);
});

test('unwrapPhase removes jumps', () => {
  assert.deepEqual(unwrapPhase([-170, -179, 179, 170, 160]), [-170, -179, -181, -190, -200]);
});

test('an operating point reads values by name', () => {
  const op = { kind: 'op', rows: [{ name: 'V(OUT)', value: 3.3, unit: 'V' }, { name: 'I(RL)', value: 0.1, unit: 'A' }] };
  assert.equal(val({ name: 'v', kind: 'final', signal: 'V(OUT)' }, op), 3.3);
  const r = evalMeasure({ name: 'v', kind: 'final', signal: 'V(OUT)', min: 3.2, max: 3.4 }, op);
  assert.equal(r.pass, true); assert.equal(r.unit, 'V');
  near(val({ name: 'e', kind: 'efficiency', signal: 'V(OUT)*I(RL)', signal2: '5*0.1' }, op), 66, 1);
});

// HX2-11: the gain margin as margin() of MATLAB / python-control gives it (the -180 crossing nearest 0 dB), the same five loops
// and values as gain_margin_as_margin_gives_it in crates/bs-engine/src/measure.rs (python-control 0.10.2).
test('gain margin follows margin(): the -180 degree crossing nearest 0 dB', () => {
  const cases = [
    ['third order, unstable', 1000, [], [1e3, 1e3, 1e3], -41.9382],
    ['third order, stable', 4, [], [1e3, 1e3, 1e3], 6.0206],
    ['conditionally stable, the crossing below fc nearer 0 dB', 1e7, [1e2, 1e2], [1, 1, 1, 1e5, 1e5], -26.5256],
    ['conditionally stable, the crossing above fc nearer 0 dB', 1e7, [1e2, 1e2], [1, 1, 1, 3e3, 3e3], 14.3489],
    ['two crossings below fc', 1e7, [1e2, 1e2], [1, 1, 1, 1e6], -26.5592],
    ['never reaches -180', 1000, [], [1e2, 1e6], null],
  ];
  const f = Array.from({ length: 11 * 200 + 1 }, (_, k) => 10 ** (-2 + k / 200));
  const wrap = p => p - 360 * Math.ceil((p + 180) / 360) + 360;
  for (const [name, K, zs, ps, want] of cases) {
    const t = x => { let m = 20 * Math.log10(K), p = 0; for (const z of zs) { m += 10 * Math.log10(1 + (x / z) ** 2); p += Math.atan(x / z) * 180 / Math.PI; } for (const q of ps) { m -= 10 * Math.log10(1 + (x / q) ** 2); p -= Math.atan(x / q) * 180 / Math.PI; } return [m, p]; };
    const d = { kind: 'ac', f, series: [{ name: 'V(T)', magDb: f.map(x => t(x)[0]), phaseDeg: f.map(x => wrap(t(x)[1])) }] };
    const r = evalMeasure({ name: 'gm', kind: 'gain_margin', signal: 'V(T)' }, d);
    if (want === null) assert.equal(r.value, null, name);
    else near(r.value, want, 0.02, name);
  }
});
