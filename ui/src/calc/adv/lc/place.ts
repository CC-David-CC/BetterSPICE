// The circuit the LC Advanced view places: AC source with the source resistance, the tank (or series L C) with the
// inductor's dcr set to its AC resistance at f0 and its srf, the capacitor's esr (from DF) and esl, the board stray as its
// own capacitor (parallel) or added to C (series), and the load. The engine inductor has a constant series R, so R_ac(f)
// (skin effect) is fixed at its f0 value and the skirts far from f0 differ slightly.
import type { Op } from '../../../editor/docops';
import type { CalcContext, CalcOpen } from '../../types';
import { ladderOps } from '../../lib/ladder';
import { cx, TWO_PI } from '../timing/common';

const r6 = (x: number) => +x.toPrecision(6);
export function placeLC(r: any, ctx: CalcContext): Op[] {
  const s = r.s, par = r.par, ck = s.ckt;
  const esr = s.cap.df / 100 / (TWO_PI * r.f0 * r.C);
  const els: any[] = par
    ? [{ at: 'shunt', t: 'L', v: r6(r.L), id: 'L1' }, { at: 'shunt', t: 'C', v: r6(r.C), id: 'C1' }, ...(s.v.cs > 0 ? [{ at: 'shunt', t: 'C', v: r6(s.v.cs), id: 'CS1' }] : [])]
    : [{ at: 'series', t: 'L', v: r6(r.L), id: 'L1' }, { at: 'series', t: 'C', v: r6(r.C + s.v.cs), id: 'C1' }];
  const ops = ladderOps({ source: { id: 'V1', type: 'vsin', p: { amp: ck.vs, freq: r6(r.f0) } }, rs: ck.rs, els, rl: ck.rl, noIn: true }, ctx.placeAt);
  return ops.map(o => {
    if (o.op !== 'add') return o;
    const id = o.part.id ?? '', q: any = { ...(o.part.p ?? {}) };
    if (id === 'L1') Object.assign(q, { dcr: r6(r.RL), srf: s.ind.srf });
    if (id === 'C1') Object.assign(q, { esr: r6(esr), esl: s.cap.esl });
    return { ...o, part: { ...o.part, p: q } } as Op;
  });
}
export function openLC(r: any): CalcOpen {
  const span = Math.max(3, Math.min(30, 1 + 6 / Math.max(r.QL, 0.3))), g = 20 * Math.log10(r.peak);
  return { view: 'split', analysis: { kind: 'ac', args: { source: 'V1', fStart: r6(r.f0 / span), fStop: r6(r.f0 * span), ppd: 200 } }, measurements: [
    { name: 'Gain at f0', kind: 'gain', signal: 'V(OUT)', args: { at: r6(r.f0) }, min: r6(g - 0.3), max: r6(g + 0.3) },
  ] };
}
export const _cx = cx;
