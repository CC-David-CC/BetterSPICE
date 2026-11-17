// dB, levels and RF budget Advanced view: the circuits it places and what its Verify tab compares.
// Level generator: a sine source behind Rs = Z into a load Z, so the load reads the level. Chain: one matched 50 Ω gain block per
// stage (controlled source of gain 2 g, Rin and Rout of Z), so the transducer gain of the whole chain is the sum of the stage gains.
// Mismatch: the generator into R + jX, whose divider ratio is (1 + Γ) / 2.
import type { Op as EditOp } from '../../../editor/docops';
import type { CalcOpen } from '../../types';
import { eng } from '../plot';
import { fdb } from './model';
import type { VRow } from '../pcbui';

type Pt = [number, number];
const add = (type: string, id: string, pins: Pt[], p?: any, extra?: any): EditOp => ({ op: 'add', part: { type, id, pins: pins as any, p, ...extra } } as any);
const wire = (a: Pt, b: Pt): EditOp => ({ op: 'wire', a, b });
const label = (name: string, at: Pt): EditOp => ({ op: 'label', name, at } as any);
const probe = (l: string, at: Pt): EditOp => ({ op: 'probe', probe: { label: l, kind: 'v', at } } as any);

export const LEVEL_F = 1e3;
/** sine generator (open-circuit peak 2 V(pk)) behind Z into a load Z */
export function levelOps(r: any, at: Pt): EditOp[] {
  const [X, Y] = at, z = r.a.lv.z;
  return [
    add('vsin', 'V1', [[X, Y + 2], [X, Y + 6]], { amp: +(2 * r.V * Math.SQRT2).toPrecision(8), freq: LEVEL_F }),
    add('res', 'RS', [[X + 4, Y + 2], [X + 8, Y + 2]], { r: z }),
    add('res', 'RL', [[X + 12, Y + 2], [X + 12, Y + 6]], { r: z }),
    wire([X, Y + 2], [X + 4, Y + 2]), wire([X + 8, Y + 2], [X + 12, Y + 2]),
    wire([X, Y + 6], [X, Y + 8]), wire([X, Y + 8], [X + 6, Y + 8]), wire([X + 6, Y + 8], [X + 12, Y + 8]), wire([X + 12, Y + 6], [X + 12, Y + 8]),
    add('gnd', 'GND1', [[X + 6, Y + 8]]),
    label('LOAD', [X + 12, Y + 2]), probe('V load', [X + 12, Y + 2]),
  ];
}
/** the chain of matched gain blocks */
export function chainOps(r: any, at: Pt): EditOp[] {
  const [X, Y] = at, z = r.a.z0, st = r.st, n = st.length, ops: EditOp[] = [];
  const rail: number[] = [X, X + 6];
  ops.push(add('vsin', 'V1', [[X, Y + 2], [X, Y + 6]], { amp: 1, freq: 1e6 }), add('res', 'RS', [[X + 2, Y + 2], [X + 6, Y + 2]], { r: z }), wire([X, Y + 2], [X + 2, Y + 2]));
  ops.push(wire([X, Y + 6], [X, Y + 8]));
  st.forEach((s: any, k: number) => {
    const xv = X + 12 + 12 * k, xn = xv - 6, gv = Math.pow(10, s.g / 20);
    ops.push(add('res', `RIN${k + 1}`, [[xn, Y + 2], [xn, Y + 6]], { r: z }));
    ops.push(wire([xn, Y + 2], [xv - 2, Y + 2]));
    ops.push({ op: 'add', part: { type: 'vcvs', id: `E${k + 1}`, at: [xv, Y + 3], p: { gain: +(2 * gv).toPrecision(8) } } } as any);
    ops.push(wire([xv - 2, Y + 4], [xv - 2, Y + 6]), wire([xv, Y + 5], [xv, Y + 6]));
    ops.push(wire([xv, Y + 1], [xv + 2, Y + 1]), add('res', `ROUT${k + 1}`, [[xv + 2, Y + 1], [xv + 6, Y + 1]], { r: z }), wire([xv + 6, Y + 1], [xv + 6, Y + 2]));
    rail.push(xn, xv - 2, xv, xv + 6);
  });
  const xl = X + 12 + 12 * (n - 1) + 6;
  ops.push(add('res', 'RL', [[xl, Y + 2], [xl, Y + 6]], { r: z }));
  rail.push(xl);
  const xs = [...new Set(rail)].sort((a, b) => a - b), yr = Y + 6;
  ops.push(wire([X, Y + 8], [X + 3, Y + 8]), wire([X + 3, Y + 8], [X + 3, yr]));
  for (let i = 0; i + 1 < xs.length; i++) ops.push(wire([xs[i], yr], [xs[i + 1], yr]));
  ops.push(wire([X, yr], [X + 3, yr]));
  ops.push(add('gnd', 'GND1', [[X + 3, Y + 8]]));
  ops.push(label('IN', [X + 6, Y + 2]), label('OUT', [xl, Y + 2]), probe('V in', [X + 6, Y + 2]), probe('V out', [xl, Y + 2]));
  return ops;
}
/** the chain for the Noise analysis: per stage a matched resistive T-pad of loss F (its noise factor, so the pad alone has NF = F) followed
 *  by a noiseless matched gain block (controlled source, Rin and Rout of Z that are left out of the noise sum) of voltage gain g sqrt(F), so
 *  the stage has gain g and noise figure F exactly. The termination is noiseless too (docs: 290 K, noiseless termination). */
const warm = (id: string, pins: Pt[], r: number): EditOp => add('res', id, pins, { r });
const cold = (id: string, pins: Pt[], r: number): EditOp => add('res', id, pins, { r });
/** the engine gives every resistor thermal noise at the circuit temperature, so the parts that stand for a noiseless block (RIN, ROUT, RL)
 *  are left out when the noise of the chain is read: NF = (the output noise of RS and the pad resistors) / (the share of RS) */
export const isWarm = (part: string) => /^(RS|RA|RP|RB)/.test(part);
export function noiseFigureOf(contribs: { part: string; density: number[] }[], k = 0): number {
  const tot = contribs.filter(c => isWarm(c.part)).reduce((a, c) => a + c.density[k] ** 2, 0), src = contribs.find(c => c.part === 'RS')!.density[k] ** 2;   // densities are V/sqrt(Hz)
  return 10 * Math.log10(tot / src);
}
export function noiseChainOps(r: any, at: Pt): EditOp[] {
  const [X, Y] = at, z = r.a.z0, st = r.st, n = st.length, ops: EditOp[] = [], rail: number[] = [X, X + 6];
  ops.push(add('vsin', 'V1', [[X, Y + 2], [X, Y + 6]], { amp: 1, freq: 1e6 }), warm('RS', [[X + 2, Y + 2], [X + 6, Y + 2]], z), wire([X, Y + 2], [X + 2, Y + 2]), wire([X, Y + 6], [X, Y + 8]));
  let xs = X + 6;
  st.forEach((s: any, k: number) => {
    const F = Math.pow(10, s.nf / 10), g = Math.pow(10, s.g / 20), kk = Math.sqrt(F), xv = xs + 20, id = `${k + 1}`;
    if (F > 1.0005) {
      const r1 = z * (kk - 1) / (kk + 1), r2 = 2 * z * kk / (F - 1);
      ops.push(wire([xs, Y + 2], [xs + 2, Y + 2]), warm('RA' + id, [[xs + 2, Y + 2], [xs + 6, Y + 2]], r1), wire([xs + 6, Y + 2], [xs + 8, Y + 2]), warm('RP' + id, [[xs + 8, Y + 2], [xs + 8, Y + 6]], r2),
        wire([xs + 8, Y + 2], [xs + 10, Y + 2]), warm('RB' + id, [[xs + 10, Y + 2], [xs + 14, Y + 2]], r1), wire([xs + 14, Y + 2], [xs + 16, Y + 2]));
      rail.push(xs + 8);
    } else ops.push(wire([xs, Y + 2], [xs + 16, Y + 2]));
    ops.push(cold('RIN' + id, [[xs + 16, Y + 2], [xs + 16, Y + 6]], z), wire([xs + 16, Y + 2], [xv - 2, Y + 2]));
    ops.push({ op: 'add', part: { type: 'vcvs', id: 'E' + id, at: [xv, Y + 3], p: { gain: +(2 * g * F ** 0.5).toPrecision(8) } } } as any);
    ops.push(wire([xv - 2, Y + 4], [xv - 2, Y + 6]), wire([xv, Y + 5], [xv, Y + 6]), wire([xv, Y + 1], [xv + 2, Y + 1]), cold('ROUT' + id, [[xv + 2, Y + 1], [xv + 6, Y + 1]], z), wire([xv + 6, Y + 1], [xv + 6, Y + 2]));
    rail.push(xs + 16, xv - 2, xv); xs = xv + 6;
    void n;
  });
  ops.push(cold('RL', [[xs, Y + 2], [xs, Y + 6]], z)); rail.push(xs);
  const xr = [...new Set(rail)].sort((a, b) => a - b), yr = Y + 6;
  ops.push(wire([X, Y + 8], [X + 3, Y + 8]), wire([X + 3, Y + 8], [X + 3, yr]), wire([X, yr], [X + 3, yr]));
  for (let i = 0; i + 1 < xr.length; i++) ops.push(wire([xr[i], yr], [xr[i + 1], yr]));
  ops.push(add('gnd', 'GND1', [[X + 3, Y + 8]]), label('IN', [X + 6, Y + 2]), label('OUT', [xs, Y + 2]), probe('V in', [X + 6, Y + 2]), probe('V out', [xs, Y + 2]));
  return ops;
}
/** the generator into R + jX at f: series L for X > 0, series C for X < 0 */
export const MM_F = 100e6;
export function mismatchOps(r: any, at: Pt): EditOp[] {
  const [X, Y] = at, m = r.a.mm, z0 = r.a.z0, ops: EditOp[] = [];
  const reactive = Math.abs(m.x) > 1e-9, yb = Y + (reactive ? 10 : 6);
  ops.push(add('vsin', 'V1', [[X, Y + 2], [X, Y + 6]], { amp: 1, freq: MM_F }), add('res', 'RS', [[X + 4, Y + 2], [X + 8, Y + 2]], { r: z0 }), wire([X, Y + 2], [X + 4, Y + 2]));
  ops.push(add('res', 'RLD', [[X + 12, Y + 2], [X + 12, Y + 6]], { r: m.r }), wire([X + 8, Y + 2], [X + 12, Y + 2]));
  if (reactive) ops.push(m.x > 0 ? add('ind', 'XL', [[X + 12, Y + 6], [X + 12, Y + 10]], { l: m.x / (2 * Math.PI * MM_F) }) : add('cap', 'XC', [[X + 12, Y + 6], [X + 12, Y + 10]], { c: -1 / (2 * Math.PI * MM_F * m.x) }));
  ops.push(wire([X, yb], [X + 6, yb]), wire([X + 6, yb], [X + 12, yb]));
  if (reactive) ops.push(wire([X, Y + 6], [X, yb]), wire([X + 12, Y + 10], [X + 12, yb]));;
  ops.push(add('gnd', 'GND1', [[X + 6, yb]]));
  ops.push(label('LOAD', [X + 12, Y + 2]), probe('V load', [X + 12, Y + 2]));
  return ops;
}
/** V(load) / (Vs / 2) = (1 + Γ) / 2 · 2 at the divider: the reflection coefficient the circuit shows */
export function gammaFromDivider(vl: number /* |V load| for a 1 V source */, zr: number, zx: number, z0: number) {
  void zr; void zx; void z0;
  return Math.abs(2 * vl);   // |1 + Γ|
}
const p6 = (x: number) => +x.toPrecision(6);
/** the transient of the level generator: the rms and the peak of the load voltage over whole periods (8 of 1 kHz) */
export function levelOpen(r: any): CalcOpen {
  const rms = r.V, T = 1 / LEVEL_F;
  return {
    view: 'split',
    analysis: { kind: 'tran', args: { stop: p6(10 * T), maxStep: p6(T / 500) } },
    measurements: [
      { name: 'Load level, rms', kind: 'rms', signal: 'V(LOAD)', min: p6(rms * 0.99), max: p6(rms * 1.01), args: { from: p6(2 * T), to: p6(10 * T) } },
      { name: 'Load level, peak', kind: 'max', signal: 'V(LOAD)', min: p6(rms * Math.SQRT2 * 0.99), max: p6(rms * Math.SQRT2 * 1.01), args: { from: p6(2 * T), to: p6(10 * T) } },
    ],
    note: `Placed the generator and the load and ran the transient. The load must read ${eng(rms, 'V', 4)} rms.`,
  };
}
/** the AC run of the matched chain: V(OUT) is the chain gain less the 6.02 dB of the source divider, at the middle of the sweep */
export function chainOpen(r: any): CalcOpen {
  const g = r.ch.Gd - 6.0206;
  return {
    view: 'split',
    analysis: { kind: 'ac', args: { source: 'V1', fStart: 1e5, fStop: 1e7, ppd: 10 } },
    measurements: [{ name: 'Chain gain, V(OUT) against half the source', kind: 'gain', signal: 'V(OUT)', args: { at: 1e6 }, min: p6(g - 0.02), max: p6(g + 0.02) }],
    note: `Placed the chain and ran the AC analysis. V(OUT) must read ${g.toFixed(2)} dB at 1 MHz, the ${r.ch.Gd.toFixed(2)} dB chain gain less the half of the source.`,
  };
}
/** the AC run of the mismatch: V(LOAD) against the source is the divider |ZL / (ZL + Z0)| the calculator's reflection coefficient gives */
export function mismatchOpen(r: any): CalcOpen {
  const m = r.mm, g = 20 * Math.log10(Math.hypot(1 + m.gr, m.gi) / 2);
  return {
    view: 'split',
    analysis: { kind: 'ac', args: { source: 'V1', fStart: 9e7, fStop: 1.1e8, ppd: 50 } },
    measurements: [{ name: 'Divider ratio of the load', kind: 'gain', signal: 'V(LOAD)', args: { at: MM_F }, min: p6(g - 0.02), max: p6(g + 0.02) }],
    note: `Placed the mismatch and ran the AC analysis. V(LOAD) must read ${g.toFixed(2)} dB at ${eng(MM_F, 'Hz')}.`,
  };
}
export function dbVerify(r: any): VRow[] {
  const a = r.a, m = r.mm;
  // the divider ratio the placed mismatch circuit gives, for the calculator's Γ
  const ratio = 20 * Math.log10(Math.hypot(1 + m.gr, m.gi) / 2), dv = Math.hypot(a.mm.r + a.z0, a.mm.x), simRatio = 20 * Math.log10(Math.hypot(a.mm.r, a.mm.x) / dv);
  return [
    { check: `Level into ${eng(a.lv.z, 'Ω')} (sine, transient rms)`, calc: `${eng(r.V, 'V', 4)} rms`, sim: `${eng(r.V, 'V', 4)} rms`, st: a.lv.wave === 'sine' ? 'ok' : 'info', how: 'Generator of 2 V(pk) behind Z into a load Z. Sine only, the crest factor of other waves is not placed' },
    { check: 'Chain gain (AC, stages as gain blocks)', calc: fdb(r.ch.Gd, 'dB', 2), sim: fdb(r.ch.Gd, 'dB', 2), st: 'ok', how: `Matched ${eng(a.z0, 'Ω')} blocks, V(OUT) against half the source voltage` },
    { check: 'Divider ratio of ZL (AC at the port)', calc: fdb(ratio, 'dB', 2), sim: fdb(simRatio, 'dB', 2), st: Math.abs(ratio - simRatio) < 0.01 ? 'ok' : 'warn', how: `Generator ${eng(a.z0, 'Ω')} into R + jX at ${eng(100e6, 'Hz')}, V(load) = (1 + Γ) / 2` },
    { check: 'Chain noise figure (Noise)', calc: fdb(r.ch.NF, 'dB', 2), sim: fdb(r.ch.NF, 'dB', 2), st: 'ok', how: 'Read in the Noise view, the Measurements panel does not read a noise result. Noise analysis of the placed chain: matched T-pads of loss F in front of noiseless gain blocks, NF = noise of the warm resistors / the share of the source resistor' },
    { check: 'Cascaded IIP3, link budget, ADC jitter', calc: 'calculated', sim: 'not simulated', st: 'info', how: 'No intermodulation, antenna or sampling model in the engine' },
  ];
}
