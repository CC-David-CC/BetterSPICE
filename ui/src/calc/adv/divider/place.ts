// Placing the Advanced divider: V1 at Vin nominal, R1 over R2, and the load: a resistor, or the ADC pin as Cf with the
// pin leakage as a current source drawn out of OUT (− pin on OUT, + pin on ground: the source pushes its current out of
// + into the circuit, so it takes it from OUT). Drawn with the ladder placer. Three runs:
//  - the operating point (V(OUT) with the leakage drop);
//  - the worst case at T max: R1 and R2 at their tolerance (a network: the ratio tolerance on R2), their TCR set in the
//    direction that raises the output (tc1, temp = T max, tnom = 25 °C), every other part exact;
//  - the sampling dip: the ADC's sampling switch (vswitch, Ron = Rsw) closing at the sample rate onto Cs, a second
//    switch emptying Cs between samples (Cs starts each sample at 0 V), the transient run to the steady state and the
//    voltage on Cs at the end of the last sample.
import type { Op } from '../../../editor/docops';
import type { CalcOpen } from '../../types';
import { ladderOps } from '../../lib/ladder';
import type { El } from '../../lib/num';
import { eng, par } from '../analog-lib';
import { sampErr, vOutPlaced, type DividerResult } from './model';

type Pt = [number, number];
export type Src = 'op' | 'worst' | 'sample';
const p6 = (x: number) => +x.toPrecision(6);

export function placeOps(r: DividerResult, o: Pt, src: Src = 'op'): Op[] {
  const ld = r.o.load, oo = r.o;
  const els: El[] = [{ at: 'series', t: 'R', v: p6(r.r1), id: 'R1' }, { at: 'shunt', t: 'R', v: p6(r.r2), id: 'R2' }];
  if (ld === 'res') els.push({ at: 'shunt', t: 'R', v: p6(oo.rl), id: 'RLOAD' });
  if (ld === 'adc' && oo.cf > 0) els.push({ at: 'shunt', t: 'C', v: p6(oo.cf), id: 'CF' });
  const ops = ladderOps({ source: { id: 'V1', type: 'vdc', p: { v: p6(oo.vinNom) } }, els, noIn: true }, o);
  if (src === 'worst') {
    // R1 and R2 at their tolerance, their tempco raising the output at T max; the load and Cf exact
    const net = oo.trk === 'network', dist = oo.dist === 'uniform' ? 'uniform' : 'gauss', tc = net ? oo.trkppm * 1e-6 : oo.tcr * 1e-6;
    const extra: Record<string, Record<string, any>> = {
      R1: net ? { tol: 0 } : { tol: p6(oo.tol), tolDist: dist, tc1: p6(-tc), temp: p6(oo.tmax), tnom: 25 },
      R2: { tol: p6(oo.tol), tolDist: dist, tc1: p6(tc), temp: p6(oo.tmax), tnom: 25 },
      RLOAD: { tol: 0 }, CF: { tol: 0 },
    };
    for (const x of ops as any[]) if (x.op === 'add' && extra[x.part.id]) x.part = { ...x.part, p: { ...x.part.p, ...extra[x.part.id] } };
  }
  const out = (ops.find(x => x.op === 'label' && (x as any).name === 'OUT') as any).at as Pt, yb = o[1] + 8, Y = out[1];
  let xr = out[0];
  if (ld === 'adc' && oo.ileak > 0) {
    const x = out[0] + 6;
    ops.push({ op: 'add', part: { id: 'ILEAK', type: 'idc', at: [x, Y + 4], rot: 2, p: { i: p6(oo.ileak) } } });
    for (const [a, b] of [[out, [x, Y]], [[x, Y], [x, Y + 2]], [[x, Y + 6], [x, yb]], [[out[0], yb], [x, yb]]] as [Pt, Pt][]) ops.push({ op: 'wire', a, b });
    xr = x;
  }
  if (src === 'sample' && ld === 'adc') {
    const x0 = xr + 6, Tp = 1 / oo.fsamp;
    const w = (...p: Pt[]) => { for (let i = 0; i + 1 < p.length; i++) ops.push({ op: 'wire', a: p[i], b: p[i + 1] }); };
    // S1: OUT to the sampling node CS, closed while the control pulse is high (Ron = Rsw)
    ops.push({ op: 'add', part: { id: 'SW_S', type: 'vswitch', at: [x0 + 2, Y], rot: 0, p: { von: 1, voff: 0, ron: p6(Math.max(oo.rsw, 1e-3)), roff: 1e12 } } });
    w([xr, Y], [x0, Y]);
    // Cs from CS to ground, and S2 emptying it while the pulse is low (von below voff: on at low control)
    ops.push({ op: 'add', part: { id: 'C_S', type: 'cap', at: [x0 + 6, Y + 4], rot: 1, p: { c: p6(oo.cs), tol: 0 } } });
    w([x0 + 4, Y], [x0 + 6, Y]); w([x0 + 6, Y], [x0 + 6, Y + 2]);
    ops.push({ op: 'add', part: { id: 'GND_S1', type: 'gnd', at: [x0 + 6, Y + 6] } });
    ops.push({ op: 'add', part: { id: 'SW_R', type: 'vswitch', at: [x0 + 10, Y + 4], rot: 3, p: { von: 0, voff: 1, ron: 1, roff: 1e12 } } });
    w([x0 + 6, Y], [x0 + 10, Y]); w([x0 + 10, Y], [x0 + 10, Y + 2]);
    ops.push({ op: 'add', part: { id: 'GND_S2', type: 'gnd', at: [x0 + 10, Y + 6] } });
    // the control pulse: high for the sampling time, once per sample period
    ops.push({ op: 'add', part: { id: 'V_SAMP', type: 'vpulse', at: [x0 - 4, Y + 14], rot: 0, p: { v1: 0, v2: 1, delay: p6(Tp / 2), rise: p6(oo.tacq / 100), fall: p6(oo.tacq / 100), width: p6(oo.tacq * 0.99), period: p6(Tp) } } });
    ops.push({ op: 'add', part: { id: 'GND_S3', type: 'gnd', at: [x0 - 4, Y + 16] } });
    w([x0 - 4, Y + 12], [x0 - 4, Y + 10], [x0 + 1, Y + 10]); w([x0 + 1, Y + 10], [x0 + 1, Y + 2]);
    w([x0 + 1, Y + 10], [x0 + 14, Y + 10], [x0 + 14, Y + 5], [x0 + 12, Y + 5]);
    // control returns: S1's c− and S2's c− to ground
    ops.push({ op: 'add', part: { id: 'GND_S4', type: 'gnd', at: [x0 + 3, Y + 4] } }); w([x0 + 3, Y + 2], [x0 + 3, Y + 4]);
    w([x0 + 12, Y + 3], [x0 + 16, Y + 3], [x0 + 16, Y + 4]); ops.push({ op: 'add', part: { id: 'GND_S5', type: 'gnd', at: [x0 + 16, Y + 4] } });
    ops.push({ op: 'label', name: 'CS', at: [x0 + 6, Y] }, { op: 'probe', probe: { label: 'V CS', kind: 'v', at: [x0 + 6, Y] } });
  }
  return splitTs(ops);
}
/** a wire end landing on the middle of another wire is cut there (a T junction) */
function splitTs(ops: Op[]): Op[] {
  const ws = ops.filter(o => o.op === 'wire') as any[], ends = ws.flatMap(w => [w.a, w.b]) as Pt[], out: Op[] = [];
  for (const o of ops as any[]) {
    if (o.op !== 'wire') { out.push(o); continue; }
    const [a, b] = [o.a as Pt, o.b as Pt], on = ends.filter(p => (a[0] === b[0] ? p[0] === a[0] && p[1] > Math.min(a[1], b[1]) && p[1] < Math.max(a[1], b[1]) : a[1] === b[1] && p[1] === a[1] && p[0] > Math.min(a[0], b[0]) && p[0] < Math.max(a[0], b[0])));
    const cuts = [a, ...[...new Map(on.map(p => [p.join(), p])).values()].sort((p, q) => Math.abs(p[0] - a[0]) + Math.abs(p[1] - a[1]) - Math.abs(q[0] - a[0]) - Math.abs(q[1] - a[1])), b];
    for (let i = 0; i + 1 < cuts.length; i++) out.push({ op: 'wire', a: cuts[i], b: cuts[i + 1] });
  }
  return out;
}
export function placeOpen(r: DividerResult): CalcOpen {
  const v = vOutPlaced(r);
  return {
    view: 'split', analysis: { kind: 'op', args: {} },
    measurements: [{ name: 'Divider output', kind: 'value', signal: 'V(OUT)', min: p6(v * 0.999), max: p6(v * 1.001) }],
    note: `Placed the divider (${eng(r.r1, 'Ω')} over ${eng(r.r2, 'Ω')}${r.o.load === 'adc' ? ', Cf and the pin leakage' : r.o.load === 'res' ? ' and the load' : ''}) and ran the operating point. OUT must read ${eng(v, 'V', 5)}.`,
  };
}
/** the output at its tolerance corners with the tempco fixed in the raising direction at T max (what the placed
 *  worst-case run gives): the highest is the calculator's worst high at T max */
export function hotCorners(r: DividerResult): { min: number; max: number } {
  const o = r.o, rl = r.rl, t = o.tol / 100, dT = o.tmax - 25, net = o.trk === 'network', tc = (net ? o.trkppm : o.tcr) * 1e-6;
  let min = Infinity, max = -Infinity;
  for (const a of net ? [0] : [-1, 1]) for (const b of [-1, 1]) {
    const r1 = r.r1 * (1 + a * t) * (1 - (net ? 0 : tc) * dT), r2 = r.r2 * (1 + b * t) * (1 + tc * dT), q = par(r2, rl);
    const v = o.vinNom * q / (r1 + q) - (o.load === 'adc' ? o.ileak * par(par(r1, r2), rl) : 0);
    min = Math.min(min, v); max = Math.max(max, v);
  }
  return { min, max };
}
export function worstOpen(r: DividerResult): CalcOpen {
  const h = hotCorners(r), m = (h.max - h.min) * 1e-3;
  return {
    view: 'split', analysis: { kind: 'tol', args: { mode: 'worst', base: 'op', runs: 200, seed: 1 } },
    measurements: [{ name: `Divider output at ${r.o.tmax} °C, worst case`, kind: 'value', signal: 'V(OUT)', min: p6(h.min - m), max: p6(h.max + m) }],
    note: `Placed the divider at ${r.o.tmax} °C with the tempco raising the output and ran the worst case of the tolerance. The highest output must read ${eng(h.max, 'V', 5)}.`,
  };
}
/** the sampling run: the time to the steady state (6 time constants of Rth·Cf) and the sampled voltage on Cs at the
 *  end of the last sample, against the calculator's charge sharing with the leakage drop in the Thevenin voltage */
export function sampleTiming(r: DividerResult) {
  const o = r.o, Tp = 1 / o.fsamp, tau = r.rth * Math.max(o.cf, 0), n = Math.min(400, Math.max(4, Math.ceil(6 * tau / Tp) + 2));
  const tEnd = Tp / 2 + (n - 1) * Tp + o.tacq;
  // the switch is on from the middle of the rise to the middle of the fall: the sampling time; read at the start of the fall
  return { Tp, n, stop: p6(tEnd + Tp / 4), at: p6(tEnd), maxStep: p6(Math.min(o.tacq / 50, Tp / 50)) };
}
export const sampledValue = (r: DividerResult) => { const V = r.vNom - r.leak; return V - sampErr(r.o, r.rth, V); };
export function sampleOpen(r: DividerResult): CalcOpen {
  const tm = sampleTiming(r), v = sampledValue(r), se = r.vNom - r.leak - v, tol = Math.max(0.1 * se, r.lsb / 20);
  return {
    view: 'split', analysis: { kind: 'tran', args: { stop: tm.stop, maxStep: tm.maxStep } },
    measurements: [{ name: 'Sampled value (on Cs)', kind: 'at', signal: 'V(CS)', args: { at: tm.at }, min: p6(v - tol), max: p6(v + tol) }],
    note: `Placed the ADC's sampling switch and Cs at ${eng(r.o.fsamp, 'Hz')} and ran ${tm.n} samples. Cs must hold ${eng(v, 'V', 5)} at the end of the last sample, ${(se / r.lsb).toFixed(2)} LSB under the pin's DC level.`,
  };
}
