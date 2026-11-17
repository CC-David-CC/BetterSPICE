// The circuit the reactance Advanced view places: the part with its parasitics driven by an AC current source of 1 A, so the
// voltage across it is Z. Capacitor: cap with esr / n, esl / n and C_eff (DC bias and n parts folded into C), the mounting
// inductance as a series ind; the pair adds a second branch. Inductor: ind with dcr, srf (the engine derives cp) and rp.
// AC gain in dB at a node driven by 1 A is 20 log |Z| (dB re 1 ohm) and the phase is the phase of Z.
import type { Op } from '../../../editor/docops';
import type { CalcContext, CalcOpen } from '../../types';
import { cx, TWO_PI } from '../timing/common';

type Pt = [number, number];
const r6 = (x: number) => +x.toPrecision(6);
export function placeReact(r: any, ctx: CalcContext): Op[] {
  const s = r.s, [X, Y] = ctx.placeAt, ops: Op[] = [];
  const wire = (a: Pt, b: Pt) => { if (a[0] !== b[0] || a[1] !== b[1]) ops.push({ op: 'wire', a, b }); };
  const add = (id: string, type: string, at: Pt, rot = 0, p?: Record<string, any>) => ops.push({ op: 'add', part: { id, type, at, rot, p } });
  const YB = Y + 14, XA = X + 6, XB = X + 12;
  add('I1', 'isin', [X, Y + 4], 0, { amp: 1, freq: r6(r.v.f) });
  wire([X, Y], [X, Y + 2]); wire([X, Y + 6], [X, YB]);
  add('GND1', 'gnd', [X, YB]);
  const branch = (x: number, tag: string, part: { type: string; p: Record<string, any> } , mount: boolean) => {
    wire([x, Y], [x, mount ? Y + 2 : Y + 4]);
    if (mount) {
      add('LM' + tag, 'ind', [x, Y + 4], 1, { l: r6(s.cap.mnt) });
      wire([x, Y + 6], [x, Y + 8]);
      add(part.p.id, part.type, [x, Y + 10], 1, part.p.keys);
    } else add(part.p.id, part.type, [x, Y + 6], 1, part.p.keys);
    const yEnd = mount ? Y + 12 : Y + 8;
    wire([x, yEnd], [x, YB]);
  };
  // the current source needs a DC path to ground when a capacitor blocks it: 1 Gohm
  wire([X, Y], [X + 3, Y]); wire([X + 3, Y], [XA, Y]);
  add('RD1', 'res', [X + 3, Y + 4], 1, { r: 1e9 }); wire([X + 3, Y], [X + 3, Y + 2]); wire([X + 3, Y + 6], [X + 3, YB]);
  if (r.isC) {
    branch(XA, '1', { type: 'cap', p: { id: 'C1', keys: { c: r6(r.Ceff), esr: r6(r.ESR), esl: r6(s.cap.esl / r.n) } } }, true);
    if (r.two) { wire([XA, Y], [XB, Y]); branch(XB, '2', { type: 'cap', p: { id: 'C2', keys: { c: r6(s.two.c), esr: r6(s.two.esr), esl: r6(s.two.esl) } } }, true); }
  } else branch(XA, '1', { type: 'ind', p: { id: 'L1', keys: { l: r6(r.v.l), dcr: r6(s.ind.dcr), srf: s.ind.srf, rp: s.ind.rp } } }, false);
  wire([X, YB], [X + 3, YB]); wire([X + 3, YB], [XA, YB]); if (r.isC && r.two) wire([XA, YB], [XB, YB]);
  ops.push({ op: 'label', name: 'OUT', at: [X, Y] });
  ops.push({ op: 'probe', probe: { label: 'V OUT', kind: 'v', at: [X, Y] } });
  return ops;
}
export function openReact(r: any): CalcOpen {
  const f = r.v.f, z = r.Zt(f), g = 20 * Math.log10(cx.abs(z)), ph = cx.arg(z);
  const lo = Math.min(f, r.srf, r.srf2) / 30, hi = Math.max(f, r.srf, r.srf2) * 30;
  return { view: 'split', analysis: { kind: 'ac', args: { source: 'I1', fStart: r6(lo), fStop: r6(hi), ppd: 200 } }, measurements: [
    { name: '|Z| at f (dB re 1 Ω)', kind: 'gain', signal: 'V(OUT)', args: { at: r6(f) }, min: r6(g - 0.3), max: r6(g + 0.3) },
    { name: 'Phase of Z at f', kind: 'phase', signal: 'V(OUT)', args: { at: r6(f) }, min: r6(ph - 3), max: r6(ph + 3) },
  ] };
}
export const _w = TWO_PI;
