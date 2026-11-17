// Placing the Advanced pad: a source behind Z1 (RS), the pad, a Z2 load (RL), IN and OUT probed, drawn with the
// calculators' ladder placer (lib/ladder.ts). The bridged T adds R4 over the top, from the input node to the output
// node, as drawn wires. The AC check: V(OUT) = −(attenuation + 6.02 dB + 10 log(Z1/Z2)), V(IN) = 20 log |Zin/(Z1 + Zin)|.
import type { Op } from '../../../editor/docops';
import type { CalcOpen } from '../../types';
import { ladderOps } from '../../lib/ladder';
import type { El } from '../../lib/num';
import { eng } from '../analog-lib';
import { voutGainDb, vinGainDb, atEval, type AttenResult } from './model';
import { cx, db } from '../analog-lib';

type Pt = [number, number];
const R = (at: 'series' | 'shunt', v: number, id: string): El => ({ at, t: 'R', v: +v.toPrecision(6), id });

/** the ladder elements of a Pi, T or L pad (the bridged T without its bridge) */
export function padLadder(r: AttenResult): El[] {
  const v = r.vals;
  if (r.topo === 'pi') return [R('shunt', v[0], 'R1'), R('series', v[1], 'R2'), R('shunt', v[2], 'R3')];
  if (r.topo === 't') return [R('series', v[0], 'R1'), R('shunt', v[1], 'R2'), R('series', v[2], 'R3')];
  if (r.topo === 'bt') return [R('series', v[0], 'R1'), R('shunt', v[2], 'R3'), R('series', v[1], 'R2')];
  return r.z1 >= r.z2 ? [R('series', v[0], 'R1'), R('shunt', v[1], 'R2')] : [R('shunt', v[0], 'R1'), R('series', v[1], 'R2')];
}

/** 'sin' the 1 kHz AC check, 'par' the pad resistors with their ESL and Cp (the response to fmax), 'worst' the pad
 *  resistors at their tolerance (the source and load resistors exact) and the AC setup the worst case repeats */
export type Src = 'sin' | 'par' | 'worst';
const p6 = (x: number) => +x.toPrecision(6);
const PAD = new Set(['R1', 'R2', 'R3', 'R4']);
export const WORST_AC = { source: 'V_PAD', fStart: 100, fStop: 10e3, ppd: 20 };

export function placeOps(r: AttenResult, o: Pt, src: Src = 'sin'): Op[] {
  const ops = ladderOps({ source: { id: 'V_PAD', type: 'vsin', p: { amp: 1, freq: 1000 } }, rs: p6(r.z1), els: padLadder(r), rl: p6(r.z2) }, o);
  if (r.topo === 'bt') {
    // the ladder: RS ends at x+6 (the IN node), R1 x+8..x+12, R3 shunt at x+16, R2 x+18..x+22 (the OUT node)
    const [X, Y] = o, yb = Y - 4;
    ops.push({ op: 'add', part: { id: 'R4', type: 'res', at: [X + 14, yb], rot: 0, p: { r: p6(r.vals[3]) } } });
    for (const [a, b] of [[[X + 6, Y], [X + 6, yb]], [[X + 6, yb], [X + 12, yb]], [[X + 16, yb], [X + 22, yb]], [[X + 22, yb], [X + 22, Y]]] as [Pt, Pt][]) ops.push({ op: 'wire', a, b });
  }
  const dist = r.o.dist === 'uniform' ? 'uniform' : 'gauss';
  const extra = (id: string) => (src === 'par' ? (PAD.has(id) ? { esl: p6(r.o.esl), cp: p6(r.o.cp) } : {}) : src === 'worst' ? (PAD.has(id) ? { tol: p6(r.o.tol), tolDist: dist } : { tol: 0 }) : {});
  for (const x of ops as any[]) if (x.op === 'add' && x.part.type === 'res') x.part = { ...x.part, p: { ...x.part.p, ...extra(x.part.id) } };
  if (src === 'worst') ops.push({ op: 'set', id: '$doc', key: 'sim.ac', value: WORST_AC } as Op);
  return ops;
}

/** the AC check after placing: the gain of V(OUT) and of V(IN) at 1 kHz */
export function placeOpen(r: AttenResult): CalcOpen {
  const g = voutGainDb(r), gi = vinGainDb(r);
  return {
    view: 'split',
    analysis: { kind: 'ac', args: { source: 'V_PAD', fStart: 10, fStop: 1e6, ppd: 20 } },
    measurements: [
      { name: 'Pad gain at 1 kHz', kind: 'gain', signal: 'V(OUT)', args: { at: 1000 }, min: +(g - 0.02).toFixed(3), max: +(g + 0.02).toFixed(3) },
      { name: 'Pad input match', kind: 'gain', signal: 'V(IN)', args: { at: 1000 }, min: +(gi - 0.05).toFixed(3), max: +(gi + 0.05).toFixed(3) },
    ],
    note: `Placed the pad between a ${eng(r.z1, 'Ω')} source and a ${eng(r.z2, 'Ω')} load. OUT must read ${g.toFixed(3)} dB and IN ${gi.toFixed(3)} dB.`,
  };
}

/** V(OUT) and V(IN) of the placed pad at f with the resistors' ESL and Cp (the calculator's response with parasitics) */
export function parGains(r: AttenResult, f: number) {
  const e = atEval(r.topo, r.vals, r.z1, r.z2, f, 'match', 'fwd', r.o.esl, r.o.cp)!;
  return { out: -(e.att + db(2) + 10 * Math.log10(r.z1 / r.z2)), inp: db(cx.abs(cx.div(e.zin, cx.add(e.zin, [r.z1, 0])))) };
}
export function parOpen(r: AttenResult): CalcOpen {
  const f = p6(r.o.fmax), g = parGains(r, f);
  return {
    view: 'split', analysis: { kind: 'ac', args: { source: 'V_PAD', fStart: 1e6, fStop: f, ppd: 40 } },
    measurements: [
      { name: `Pad gain at ${eng(f, 'Hz')}, parasitics`, kind: 'gain', signal: 'V(OUT)', args: { at: f }, min: +(g.out - 0.05).toFixed(3), max: +(g.out + 0.05).toFixed(3) },
      { name: `Pad input at ${eng(f, 'Hz')}, parasitics`, kind: 'gain', signal: 'V(IN)', args: { at: f }, min: +(g.inp - 0.05).toFixed(3), max: +(g.inp + 0.05).toFixed(3) },
    ],
    note: `Placed the pad with ESL ${eng(r.o.esl, 'H')} and Cp ${eng(r.o.cp, 'F')} on each resistor and ran the AC analysis to ${eng(f, 'Hz')}. OUT must read ${g.out.toFixed(2)} dB there.`,
  };
}
/** V(OUT) at 1 kHz over every tolerance corner of the pad resistors (the source and load exact) */
export function worstGains(r: AttenResult): { min: number; max: number; nom: number } {
  const n = r.vals.length, t = r.o.tol / 100, g = (v: number[]) => -(atEval(r.topo, v, r.z1, r.z2, 1e3)!.att + db(2) + 10 * Math.log10(r.z1 / r.z2));
  let min = Infinity, max = -Infinity;
  for (let k = 0; k < 1 << n; k++) { const x = g(r.vals.map((v, i) => v * (1 + ((k >> i) & 1 ? t : -t)))); min = Math.min(min, x); max = Math.max(max, x); }
  return { min, max, nom: g(r.vals) };
}
export function worstOpen(r: AttenResult): CalcOpen {
  const w = worstGains(r);
  return {
    view: 'split', analysis: { kind: 'tol', args: { mode: 'worst', base: 'ac', runs: 200, seed: 1 } },
    measurements: [{ name: 'Pad gain at 1 kHz, worst case', kind: 'gain', signal: 'V(OUT)', args: { at: 1000 }, min: +(w.min - 0.002).toFixed(4), max: +(w.max + 0.002).toFixed(4) }],
    note: `Placed the pad with its resistors at ±${r.o.tol} % and ran the worst case of the AC analysis. OUT at 1 kHz must stay within ${w.min.toFixed(3)} to ${w.max.toFixed(3)} dB.`,
  };
}
