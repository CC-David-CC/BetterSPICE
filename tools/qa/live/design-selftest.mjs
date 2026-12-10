// Planted-error proofs of the per-case check design of the five LV-JS2 cases (accuracy.mjs JS2_CASE). One planted error
// per rule must still be caught (red); the unchanged run of the same case must pass; nothing here is part of the suite's
// item list (the checks themselves live in tests/accuracy.mjs and run in LV-JS2).
//   node tools/qa/live/design-selftest.mjs      (from a harness root with ui/node_modules; exit 1 if any proof fails;
//   needs the WASM package: node tools/qa/live/build.mjs first, or BSPICE_LIVE_PKG=<a web-target package folder>)
// Proofs:
//   1. bridge-lc-choke: the real case with the converged /16 reference and the 0.09 switching-level limit passes; the same
//      run with a 0.077 A commutation error planted in the JS diode currents I(D2)/I(D3) (their 0.831 A scale, limit
//      0.0748 A) fails the level check.
//   2. buck-discontinuous: an unmeasurable (NaN) JS edge is skipped like the reference's own NaN edges (the synthetic run
//      passes and says how many were skipped); a measurable JS edge past the 2-step limit still fails.
//   3. opamp-relaxation and triangle-square: the start-phase rule passes on the real case; the same run with the JS time
//      axis stretched by 1.5 % (a 1.5 % period error, over the 1 % limit) fails.
//   4. interleaved-two-phase-boost-nmos: the real case passes by its per-period figures against the converged /32
//      reference (the drive-rate replacement assertion passes too); the same run with a 0.06 V level error planted on
//      the JS V(SW1) rows fails the period-mean and settled figures, while the pointwise level, with the reference's
//      transition bands out, stays inside its 0.02 limit (so the figure check is what catches it).
import { closeVite } from './lib.mjs';
import { drivenCompare, run } from './tests/accuracy.mjs';

const checks = [];
const say = (ok, what, detail = '') => {
  checks.push({ ok, what, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? `\n      ${detail.replace(/\n/g, ' ').slice(0, 600)}` : ''}`);
};
const item = (f, extra = {}) => ({ kind: 'ex1', f: `examples/${f}.bsc`, fam: 'design-selftest', js: true, jsOnly: true, cost: 1, ...extra });
const js2Of = res => res.find(c => c.id.startsWith('LV-JS2:'));

// 1. bridge-lc-choke: the real case passes; a planted 0.077 A commutation error in I(D2)/I(D3) still fails.
{
  const f = 'diode-circuits/bridge-lc-choke-input-filter';
  const base = js2Of(await run(item(f)));
  say(!!base && base.ok && !base.skip, 'bridge: the real case passes against the converged /16 reference', base?.msg);
  const planted = js2Of(await run(item(f, {
    jsPlant: rows => {
      // a commutation error at the end of the run: 0.077 A on the diode pair that shares the 0.831 A scale, i.e. 0.0926 of
      // that scale against the 0.09 limit (the 0.856 A pair's limit is 0.07708 A, so a pure 0.077 A sits 0.1 % inside it)
      const t = rows.t;
      for (const n of ['I(D2)', 'I(D3)']) {
        const v = rows.s[n];
        if (!v) continue;
        for (let k = 0; k < t.length; k++) if (t[k] >= 0.235 && t[k] <= 0.245) v[k] += 0.077;
      }
    },
  })));
  say(!!planted && !planted.ok && !planted.skip && /level/.test(planted.msg) && /I\(D[234]\)/.test(planted.msg),
    'bridge: a planted 0.077 A commutation error still fails the 0.09 switching-level limit', planted?.msg);
}

// 2. buck-discontinuous: drivenCompare's edge loop. A synthetic driven square wave (10 V, drive period 1e-5 s, stop 3e-5 s,
// dt 2e-8 s) with the reference's transitions in the tenth of a period after each drive edge, as in the converter.
{
  const W = 1e-5, stop = 3e-5, sample = 2e-8, dt = 2e-8;
  const n = Math.round(stop / sample) + 1, t = new Float64Array(n), ref = new Float64Array(n);
  for (let k = 0; k < n; k++) t[k] = k * sample;
  // one drive edge per period, at the window's measurable edges (the signal low at the drive edge, rising a tenth of a
  // period later, falling half a period after the rise)
  const drive = { W, edges: [W, 2 * W] };
  const v = (k, rise) => { const f = (t[k] / W) % 1; return f >= rise && f < rise + 0.5 ? 10 : 0; };
  for (let k = 0; k < n; k++) ref[k] = v(k, 0.09);
  const mk = (rise1, rise2 = rise1) => { const a = new Float64Array(n); for (let k = 0; k < n; k++) a[k] = v(k, Math.floor((t[k] / W) % 2) === 1 ? rise2 : rise1); return { t, s: { 'V(SW)': a } }; };
  const x = { name: 'V(SW)', cls: 'switching', ratio: 2.9, fails: ['level 2.90 > 0.02 (tube 3 steps) at 0.579 of stop'] };
  const y = { ratio: 3.15 };
  const wl = mk(0.09), tw = mk(0.09);
  // NaN edge: the JS transition at the second drive edge comes at 0.102 of the period, past the tenth-of-a-period measure
  const jn = mk(0.09, 0.102);
  const nan = drivenCompare(x, y, 'synthetic reference', wl, jn, tw, stop, dt, drive);
  say(nan.ok && /unmeasurable JS edge skipped/.test(nan.note), 'buck: an unmeasurable (NaN) JS edge is skipped, the run passes', nan.note);
  // measurable but over the limit: the JS transition at 0.099 of the period, ~0.01 period past the reference's 0.089
  const jb = mk(0.09, 0.099);
  const bad = drivenCompare(x, y, 'synthetic reference', wl, jb, tw, stop, dt, drive);
  say(!bad.ok && /edge times/.test(bad.note), 'buck: a measurable JS edge past the 2-step limit still fails', bad.note);
  // every reproducible edge unmeasurable in the JS run: nothing to time, so the signal fails
  const allNan = mk(0.102, 0.102);
  const none = drivenCompare(x, y, 'synthetic reference', wl, allNan, tw, stop, dt, drive);
  say(!none.ok && /unmeasurable in the JS run/.test(none.note), 'buck: a run whose every reproducible edge is unmeasurable fails', none.note);
}

// 3. the start-phase rule: the real free-running oscillators pass; a 1.5 % period planted in the JS time axis fails.
for (const f of ['oscillators/opamp-relaxation', 'oscillators/triangle-square-function-generator']) {
  const base = js2Of(await run(item(f)));
  say(!!base && base.ok && !base.skip, `${f}: a free-running oscillator passes the start-phase rule`, base?.msg);
  const planted = js2Of(await run(item(f, {
    jsPlant: rows => { for (let k = 0; k < rows.t.length; k++) rows.t[k] *= 1.015; },
  })));
  say(!!planted && !planted.ok && !planted.skip && /period/.test(planted.msg), `${f}: a planted 1.5 % period error fails the start-phase rule`, planted?.msg);
}

// 4. interleaved-two-phase-boost-nmos: the real case passes by its per-period figures against the /32 reference; a
// planted 0.06 V level error on the JS V(SW1) rows is beyond the period-mean and settled limits.
{
  const f = 'discrete-switching-regulators/interleaved-two-phase-boost-nmos';
  const base = js2Of(await run(item(f)));
  say(!!base && base.ok && !base.skip && /period means/.test(base.msg) && /converged \/32 reference/.test(base.msg) && /drive-rate assertion passes/.test(base.msg),
    'interleaved: the real case passes by its per-period figures against the converged /32 reference', base?.msg);
  const planted = js2Of(await run(item(f, {
    jsPlant: rows => {
      // a level error of 0.06 V on the first switching node: 0.0048 of its 12.57 V scale, which is inside the 0.02
      // pointwise limit but beyond the 0.006 period-mean and 0.002 settled limits
      const v = rows.s['V(SW1)'];
      if (v) for (let k = 0; k < v.length; k++) v[k] += 0.06;
    },
  })));
  say(!!planted && !planted.ok && !planted.skip && /V\(SW1\)/.test(planted.msg) && /period mean/.test(planted.msg) && /settled/.test(planted.msg),
    'interleaved: a planted 0.06 V switching-node level error fails the per-period figures', planted?.msg);
}

await closeVite();
const bad = checks.filter(c => !c.ok).length;
console.log(`\ndesign self-test: ${checks.length - bad} of ${checks.length} proofs pass${bad ? ` (${bad} failed)` : ''}`);
process.exit(bad ? 1 : 0);
