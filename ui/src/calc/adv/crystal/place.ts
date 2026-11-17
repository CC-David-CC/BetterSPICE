// The load check circuit the crystal Advanced view places: the AC source in the loop through the ground, C2 (with its pin
// stray 2 Cs added), the xtal, C1 (with its stray) and a 1 ohm sense resistor, so the loop current is the voltage OUT across
// it. At the frequency where the crystal and its load capacitance resonate (fs (1 + Cm / (2 (C0 + CL))), the engine's BVD)
// the loop current is in phase with the drive: phase of V(OUT) is 0 there. Measuring the phase at the calculated frequency
// checks the load error to about 1 ppm (the phase turns 180 degrees across the crystal's few-ppm bandwidth).
// The amplifier, the start-up and the drive level are not placed: they are the user's oscillator.
import type { Op } from '../../../editor/docops';
import type { CalcContext, CalcOpen } from '../../types';

type Pt = [number, number];
const r6 = (x: number) => +x.toPrecision(6);
export function placeXtal(r: any, ctx: CalcContext): Op[] {
  const s = r.s, x = s.x, b = s.b, [X, Y] = ctx.placeAt, ops: Op[] = [];
  const wire = (a: Pt, c: Pt) => { if (a[0] !== c[0] || a[1] !== c[1]) ops.push({ op: 'wire', a, b: c }); };
  const add = (id: string, type: string, at: Pt, rot = 0, p?: Record<string, any>) => ops.push({ op: 'add', part: { id, type, at, rot, p } });
  const f = x.f * (1 + r.err0 * 1e-6);
  add('V1', 'vsin', [X, Y + 4], 0, { amp: 1, freq: r6(f) });
  wire([X, Y], [X, Y + 2]); wire([X, Y + 6], [X, Y + 14]);
  add('GND1', 'gnd', [X, Y + 14]);
  wire([X, Y], [X + 2, Y]);
  add('C2', 'cap', [X + 4, Y], 0, { c: r6(r.c2 + 2 * b.cs) });
  // the two nodes either side of the crystal have no DC path (capacitors and the crystal block it): 1 Gohm to ground each
  wire([X + 6, Y], [X + 7, Y]); wire([X + 7, Y], [X + 8, Y]);
  add('RD1', 'res', [X + 7, Y + 4], 1, { r: 1e9 }); wire([X + 7, Y], [X + 7, Y + 2]); wire([X + 7, Y + 6], [X + 7, Y + 14]);
  add('X1', 'xtal', [X + 10, Y], 0, { freq: x.f, cl: x.cl, esr: x.esr, c0: x.c0, cm: x.cm });
  wire([X + 12, Y], [X + 14, Y]); wire([X + 14, Y], [X + 16, Y]);
  add('RD2', 'res', [X + 14, Y + 4], 1, { r: 1e9 }); wire([X + 14, Y], [X + 14, Y + 2]); wire([X + 14, Y + 6], [X + 14, Y + 14]);
  add('C1', 'cap', [X + 16, Y + 4], 1, { c: r6(r.c1 + 2 * b.cs) });
  wire([X + 16, Y], [X + 16, Y + 2]); wire([X + 16, Y + 6], [X + 16, Y + 8]);
  add('RM1', 'res', [X + 16, Y + 10], 1, { r: 1 });
  wire([X + 16, Y + 12], [X + 16, Y + 14]);
  wire([X, Y + 14], [X + 7, Y + 14]); wire([X + 7, Y + 14], [X + 14, Y + 14]); wire([X + 14, Y + 14], [X + 16, Y + 14]);
  ops.push({ op: 'label', name: 'IN', at: [X, Y] });
  ops.push({ op: 'probe', probe: { label: 'V IN', kind: 'v', at: [X, Y] } });
  ops.push({ op: 'label', name: 'OUT', at: [X + 16, Y + 8] });
  ops.push({ op: 'probe', probe: { label: 'V OUT', kind: 'v', at: [X + 16, Y + 8] } });
  return ops;
}
export function openXtal(r: any, deg = 6): CalcOpen {
  const f = r.s.x.f * (1 + r.err0 * 1e-6), w = 3e-4;
  return { view: 'split', analysis: { kind: 'ac', args: { source: 'V1', fStart: r6(f * (1 - w)), fStop: r6(f * (1 + w)), ppd: 4e6 } }, measurements: [
    { name: 'Loop phase at the loaded frequency', kind: 'phase', signal: 'V(OUT)', args: { at: r6(f) }, min: -deg, max: deg },
  ] };
}
