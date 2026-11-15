// J6 group G: tline with losses or a geometry (j6/tline.ts: tline.rs TLine with tline_geom.rs resolve) against WASM at every
// step and against the closed forms the Rust cites (see ../js-fallback-j6.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JsEngine, noWasm, load, P, doc, jsRun, wasmRun, at, assertClose } from './harness.mjs';

const C0 = 299792458, MU0 = 1.25663706212e-6, ETA0 = MU0 * C0;
/** a step from a 50 ohm source into the line, the far end into rl; A- and B- grounded */
function lineDoc(name, variant, p, rl, dt, rise = 1e-10) {
  const parts = [
    P('V1', 'vpulse', [[0, 0], [0, 10]], { v1: 0, v2: 1, delay: 1e-9, rise, fall: rise, width: 1, period: 2 }),
    P('RS', 'res', [[0, 0], [6, 0]], { r: 50 }),
    P('T1', 'tline', [[6, 0], [6, 10], [16, 0], [16, 10]], p, variant ? { variant } : {}),
    P('RL', 'res', [[16, 0], [16, 10]], { r: rl }), P('G', 'gnd', [[0, 10]]),
  ];
  return doc(name, dt, parts, [[0, 10, 6, 10], [6, 10, 16, 10]], [['A', [6, 0]], ['B', [16, 0]]]);
}
const PINS = [['T1', 0], ['T1', 1], ['T1', 2], ['T1', 3]];

test('tline geometries resolve to the published Z0 and delay: coax eta0 / (2 pi sqrt er) ln(D / d), wire, pair, microstrip (Hammerstad-Jensen), stripline (Wheeler, Cohn for t = 0), cpwg, twisted', async () => {
  const T = await load('/src/engine/js/j6/tline.ts');
  const r = (v, p) => { const l = T.resolve(v, p); assert.equal(typeof l, 'object', String(l)); return l; };
  // coax: RG-58 class defaults (d 0.81 mm, D 2.95 mm, er 2.25): Z0 = 60 / 1.5 ln(3.642) = 51.7 ohm, v = c / 1.5
  const cx = r('coax', { len: 50 });
  assert.ok(Math.abs(cx.m.z0 - ETA0 / (2 * Math.PI * 1.5) * Math.log(2.95 / 0.81)) < 1e-9 && Math.abs(cx.m.v - C0 / 1.5) < 1e-6, `coax ${cx.m.z0} ohm, ${cx.m.v} m/s`);
  assert.ok(Math.abs(cx.m.z0 - 51.67) < 0.05);
  // coax DC loop resistance: centre 4 rho / (pi d^2) and shield rho / (pi (D + tsh) tsh)
  const rho = 1.72e-8;
  assert.ok(Math.abs(cx.m.rdc - (4 * rho / (Math.PI * 0.81e-3 ** 2) + rho / (Math.PI * (2.95e-3 + 0.15e-3) * 0.15e-3))) < 1e-15);
  // wire over a plane: eta0 / (2 pi) acosh(2h / d) in air; a pair: eta0 / pi acosh(s / d)
  assert.ok(Math.abs(r('wire', {}).m.z0 - ETA0 / (2 * Math.PI) * Math.acosh(10)) < 1e-9);
  assert.ok(Math.abs(r('pair', {}).m.z0 - ETA0 / Math.PI * Math.acosh(6)) < 1e-9);
  // microstrip 3 mm on 1.6 mm FR-4 (er 4.5, t 35 um): about 50 ohm (Hammerstad-Jensen); a 0.1 m line about 0.57 ns
  const ms = r('microstrip', {});
  assert.ok(ms.m.z0 > 48 && ms.m.z0 < 52, `microstrip ${ms.m.z0} ohm`);
  const ee = (C0 / ms.m.v) ** 2; assert.ok(ee > 3.2 && ee < 3.6, `eps_eff ${ee}`);
  // stripline: t = 0 Wheeler against Cohn's exact elliptic form within 0.5 %
  const S = T.stripline(0.24e-3, 0.6e-3, 0, 4.2), Sc = T.striplineCohn(0.24e-3, 0.6e-3, 4.2);
  assert.ok(Math.abs(S - Sc) / Sc < 5e-3, `stripline Wheeler ${S}, Cohn ${Sc}`);
  const cp = r('cpwg', {}); assert.ok(cp.m.z0 > 30 && cp.m.z0 < 80, `cpwg ${cp.m.z0}`);
  // twisted: ereff 2 and the helix: v = c / sqrt(2) cos(atan(pi s T))
  const tw = r('twisted', {}), s = 0.511e-3 + 0.4e-3;
  assert.ok(Math.abs(tw.m.v - C0 / Math.SQRT2 * Math.cos(Math.atan(Math.PI * s * 30))) < 1e-3, `twisted ${tw.m.v} m/s`);
  // the Rust texts of a bad value
  assert.equal(T.resolve('coax', { dout: 0.5e-3 }), 'dout = 0.0005 m must be more than the inner diameter d = 0.00081 m');
  assert.equal(T.resolve('wire', { h: 1e-4 }), 'h = 0.0001 m must be more than d/2 = 0.0005 m (wire centre above the plane)');
  assert.equal(T.resolve('foo', {}), 'variant foo is unknown. Allowed values: ideal, microstrip, stripline, cpwg, wire, pair, coax, twisted');
  assert.equal(T.resolve('ideal', { r: -1 }), 'parameters r and g must be >= 0');
});

test('tline coax 50 m into an open end: the step arrives one delay later, its height and the DC loop resistance, every node and pin current as WASM', { skip: noWasm }, () => {
  const d = lineDoc('cx', 'coax', { len: 50 }, 1e6, 1e-9);
  const j = jsRun(d, 1.2e-6, ['A', 'B'], PINS), w = wasmRun(d, 1.2e-6, ['A', 'B'], PINS);
  assertClose(j.rows, w.rows, ['A', 'B', 'IA+', 'IA-', 'IB+', 'IB-'], [1e-6, 1e-6, 1e-8, 1e-8, 1e-8, 1e-8]);
  const td = 50 * 1.5 / C0, z0 = ETA0 / (2 * Math.PI * 1.5) * Math.log(2.95 / 0.81);
  // the launched step: z0 / (z0 + 50) at A before the reflection, nothing at B before one delay
  assert.ok(Math.abs(at(j.rows, 1e-9 + td / 2, 1) - z0 / (z0 + 50)) < 0.01, `A ${at(j.rows, 1e-9 + td / 2, 1)} V, closed form ${z0 / (z0 + 50)} V`);
  assert.ok(Math.abs(at(j.rows, 1e-9 + 0.95 * td, 2)) < 1e-3, `B ${at(j.rows, 1e-9 + 0.95 * td, 2)} V before the wave arrives (delay ${td} s)`);
  assert.ok(at(j.rows, 1e-9 + td + 2e-8, 2) > 0.8, `B ${at(j.rows, 1e-9 + td + 2e-8, 2)} V after it, the open end doubling the attenuated wave`);
});

test('tline DC: the coax loop resistance is in series (A to B over rdc len), and an ideal line with r and g as WASM', { skip: noWasm }, async () => {
  const T = await load('/src/engine/js/j6/tline.ts');
  const d = lineDoc('dc', 'coax', { len: 50 }, 10, 1e-9, 1e-9);
  const j = jsRun(d, 2e-7, ['A', 'B']);
  // at the DC point V1 = 0: run on to the settled step, then compare with the divider through 50 + R + 10
  const e = new JsEngine(); e.load(structuredClone({ ...d, parts: d.parts.map(p => (p.id === 'V1' ? P('V1', 'vdc', p.pins, { v: 1 }) : p)) }));
  const f = e.frame(), key = l => f.nodeV[f.netOfPoint.get(d.labels.find(x => x.name === l).at.join(','))];
  const rl = T.resolve('coax', { len: 50 }).m.rdc * 50;
  assert.ok(Math.abs(key('B') - 10 / (60 + rl)) < 1e-6, `B at DC ${key('B')} V, closed form 10 / (60 + ${rl}) = ${10 / (60 + rl)} V`);
  assert.ok(j.rows.length > 10);
  const dl = lineDoc('rg', undefined, { len: 2, z0: 75, vf: 0.7, r: 0.5, g: 1e-4 }, 75, 1e-10);
  const jl = jsRun(dl, 1e-7, ['A', 'B'], PINS), wl = wasmRun(dl, 1e-7, ['A', 'B'], PINS);
  assertClose(jl.rows, wl.rows, ['A', 'B', 'IA+', 'IA-', 'IB+', 'IB-'], [1e-6, 1e-6, 1e-8, 1e-8, 1e-8, 1e-8]);
});

test('tline microstrip with skin and dielectric loss cells (the pcb trace of the examples), and nseg 8, as WASM at every step', { skip: noWasm }, () => {
  for (const [name, p] of [['ms', { len: 0.15, w: 0.3e-3, h: 0.2e-3, t: 35e-6, er: 4.3, tand: 0.02 }], ['ms8', { len: 0.3, w: 0.3e-3, h: 0.2e-3, t: 35e-6, er: 4.3, tand: 0.02, nseg: 8 }]]) {
    const d = lineDoc(name, 'microstrip', p, 1e4, 2e-11, 2e-10);
    const j = jsRun(d, 1.5e-8, ['A', 'B'], PINS), w = wasmRun(d, 1.5e-8, ['A', 'B'], PINS);
    assertClose(j.rows, w.rows, ['A', 'B', 'IA+', 'IA-', 'IB+', 'IB-'], [1e-6, 1e-6, 1e-8, 1e-8, 1e-8, 1e-8]);
  }
});

test('tline stripline, cpwg, wire, pair and twisted lines and a bad geometry (E_PARAM with the Rust text) as WASM', { skip: noWasm }, () => {
  for (const [v, p] of [['stripline', { len: 0.2 }], ['cpwg', { len: 0.1 }], ['wire', { len: 1 }], ['pair', { len: 1 }], ['twisted', { len: 2 }]]) {
    const d = lineDoc(v, v, p, 100, 2e-11, 2e-10);
    const j = jsRun(d, 2e-8, ['A', 'B'], PINS), w = wasmRun(d, 2e-8, ['A', 'B'], PINS);
    assertClose(j.rows, w.rows, ['A', 'B', 'IA+', 'IA-', 'IB+', 'IB-'], [1e-6, 1e-6, 1e-8, 1e-8, 1e-8, 1e-8]);
  }
  const bad = lineDoc('bad', 'coax', { len: 1, dout: 0.5e-3 }, 100, 1e-9);
  const e = new JsEngine(), ld = e.load(structuredClone(bad)).filter(x => x.code === 'E_PARAM');
  assert.equal(ld.length, 1);
  assert.equal(ld[0].message, 'T1 (tline coax): dout = 0.0005 m must be more than the inner diameter d = 0.00081 m.');
});
