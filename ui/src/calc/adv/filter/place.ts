// Placing the active filter: V1 (a 1 V sine, the AC source) and the sections left to right, each an op-amp (3-pin, the
// calculator's GBW, A0 and Ro) with its resistors and capacitors drawn with library symbols and wires. Signal row on y,
// feedback parts above it, shunt parts below to their own ground symbol. Every wire ends on a pin or on another wire's
// end (T junctions are split), so the drawing check finds no dangling or crossing wire. IN and OUT are labelled and
// probed. The AC check: the gain at the passband point, the −3 dB point (bw3db for a low pass, the gain at f3 for a high
// pass) and the stopband, against the calculator's real-op-amp response.
import type { Op } from '../../../editor/docops';
import type { CalcOpen } from '../../types';
import { eng } from '../analog-lib';
import { flVerifyPoints, type FilterResult, type Stage } from './model';

type Pt = [number, number];

/** a drawing in grid units: parts, wires, and the wire splitter */
class Draw {
  ops: Op[] = []; segs: [Pt, Pt][] = []; pins: Pt[] = []; g = 0;
  constructor(public tag: string) {}
  part(id: string, type: string, at: Pt, rot: number, p: Record<string, any>, pins: Pt[], variant?: string) {
    this.ops.push({ op: 'add', part: { id, type, at, rot, p, ...(variant ? { variant } : {}) } });
    this.pins.push(...pins);
  }
  /** a resistor or capacitor: horizontal (rot 0) or vertical (rot 1), pins 2 either side of `at` */
  rc(kind: 'R' | 'C', id: string, at: Pt, vert: boolean, v: number) {
    const pins: Pt[] = vert ? [[at[0], at[1] - 2], [at[0], at[1] + 2]] : [[at[0] - 2, at[1]], [at[0] + 2, at[1]]];
    this.part(id, kind === 'R' ? 'res' : 'cap', at, vert ? 1 : 0, kind === 'R' ? { r: +v.toPrecision(6) } : { c: +v.toPrecision(6) }, pins);
  }
  gnd(at: Pt) { this.part(`GND_${this.tag}${++this.g}`, 'gnd', at, 0, {}, [at]); }
  w(...pts: Pt[]) { for (let i = 0; i + 1 < pts.length; i++) if (pts[i][0] !== pts[i + 1][0] || pts[i][1] !== pts[i + 1][1]) this.segs.push([pts[i], pts[i + 1]]); }
  /** the wires, each split where another wire's end or a pin lies on it (a T junction) */
  wires(): Op[] {
    const pts = [...this.pins, ...this.segs.flatMap(s => s)], key = (p: Pt) => p[0] + ',' + p[1], out: Op[] = [];
    const seen = new Set<string>();
    for (const [a, b] of this.segs) {
      const on = pts.filter(p => (a[0] === b[0] ? p[0] === a[0] && p[1] > Math.min(a[1], b[1]) && p[1] < Math.max(a[1], b[1]) : p[1] === a[1] && p[0] > Math.min(a[0], b[0]) && p[0] < Math.max(a[0], b[0])));
      const cuts = [a, ...[...new Map(on.map(p => [key(p), p])).values()].sort((p, q) => (Math.abs(p[0] - a[0]) + Math.abs(p[1] - a[1])) - (Math.abs(q[0] - a[0]) + Math.abs(q[1] - a[1]))), b];
      for (let i = 0; i + 1 < cuts.length; i++) { const k = [key(cuts[i]), key(cuts[i + 1])].sort().join('|'); if (!seen.has(k)) { seen.add(k); out.push({ op: 'wire', a: cuts[i], b: cuts[i + 1] }); } }
    }
    return out;
  }
}

/** one section with its input at (x0, y) on the signal row; returns the x of its output on the same row */
function section(d: Draw, s: Stage, n: number, x0: number, y: number, amp: Record<string, number>): number {
  const c = s.comps, u = (dx: number, dy: number): Pt => [x0 + dx, y + dy], t = s.type, lp = t.includes('lp');
  const id = (k: string) => `${k}_${n}`, oa = id('U');
  // op-amp, 3 pin: in+ (-3, +1), in- (-3, -1), out (+3, 0) from its centre
  const opamp = (cxy: Pt) => d.part(oa, 'opamp', cxy, 0, { ...amp }, [[cxy[0] - 3, cxy[1] + 1], [cxy[0] - 3, cxy[1] - 1], [cxy[0] + 3, cxy[1]]], '3pin');
  const A = lp ? 'R' : 'C', B = lp ? 'C' : 'R';
  if (t === 'sk-lp2' || t === 'sk-hp2') {
    // series 1, series 2, shunt to ground at the + input, feedback from the middle node to the output; buffer feedback
    d.rc(A, id(lp ? 'R1' : 'C1'), u(2, 0), false, lp ? c.R1! : c.C1!); d.rc(A, id(lp ? 'R2' : 'C2'), u(8, 0), false, lp ? c.R2! : c.C2!);
    d.w(u(4, 0), u(6, 0)); opamp(u(15, -1)); d.w(u(10, 0), u(12, 0));
    d.rc(B, id(lp ? 'C2' : 'R2'), u(11, 3), true, lp ? c.C2! : c.R2!); d.w(u(11, 0), u(11, 1)); d.gnd(u(11, 5));
    d.w(u(12, -2), u(12, -4), u(20, -4));
    d.rc(B, id(lp ? 'C1' : 'R1'), u(8, -6), false, lp ? c.C1! : c.R1!); d.w(u(5, 0), u(5, -6), u(6, -6)); d.w(u(10, -6), u(20, -6), u(20, -4), u(20, -1), u(20, 0));
    d.w(u(18, -1), u(20, -1));
    return x0 + 20;
  }
  if (t === 'sk-lp1' || t === 'sk-hp1') {
    d.rc(A, id(lp ? 'R1' : 'C1'), u(2, 0), false, lp ? c.R1! : c.C1!); opamp(u(9, -1)); d.w(u(4, 0), u(6, 0));
    d.rc(B, id(lp ? 'C1' : 'R1'), u(5, 3), true, lp ? c.C1! : c.R1!); d.w(u(5, 0), u(5, 1)); d.gnd(u(5, 5));
    d.w(u(6, -2), u(6, -4), u(14, -4), u(14, -1), u(14, 0)); d.w(u(12, -1), u(14, -1));
    return x0 + 14;
  }
  if (t === 'mfb-lp2' || t === 'mfb-hp2') {
    // series 1 into node 2, shunt node 2 to ground, series 2 into the - input; node 2 to the output (outer row) and the
    // - input to the output (inner row); + input to ground
    d.rc(A, id(lp ? 'R1' : 'C1'), u(2, 0), false, lp ? c.R1! : c.C1!); d.rc(A, id(lp ? 'R3' : 'C2'), u(8, 0), false, lp ? c.R3! : c.C2!);
    d.w(u(4, 0), u(6, 0)); opamp(u(15, 1)); d.w(u(10, 0), u(12, 0)); d.w(u(12, 2), u(12, 3)); d.gnd(u(12, 3));
    d.rc(B, id(lp ? 'C1' : 'R1'), u(5, 3), true, lp ? c.C1! : c.R1!); d.w(u(5, 0), u(5, 1)); d.gnd(u(5, 5));
    d.rc(B, id(lp ? 'C2' : 'R2'), u(15, -4), false, lp ? c.C2! : c.R2!); d.w(u(11, 0), u(11, -4), u(13, -4)); d.w(u(17, -4), u(20, -4));
    d.rc(A, id(lp ? 'R2' : 'C3'), u(8, -7), false, lp ? c.R2! : c.C3!); d.w(u(5, 0), u(5, -7), u(6, -7)); d.w(u(10, -7), u(20, -7), u(20, -4), u(20, 0), u(20, 1)); d.w(u(18, 1), u(20, 1));
    return x0 + 20;
  }
  if (t === 'mfb-lp1') {
    d.rc('R', id('R1'), u(2, 0), false, c.R1!); opamp(u(9, 1)); d.w(u(4, 0), u(6, 0)); d.w(u(6, 2), u(6, 3)); d.gnd(u(6, 3));
    d.rc('R', id('R2'), u(8, -4), false, c.R2!); d.w(u(5, 0), u(5, -4), u(6, -4)); d.w(u(10, -4), u(14, -4));
    d.rc('C', id('C1'), u(8, -7), false, c.C1!); d.w(u(5, -4), u(5, -7), u(6, -7)); d.w(u(10, -7), u(14, -7), u(14, -4), u(14, 0), u(14, 1)); d.w(u(12, 1), u(14, 1));
    return x0 + 14;
  }
  // mfb-hp1: C1 then R1 into the - input, R2 from the - input to the output
  d.rc('C', id('C1'), u(2, 0), false, c.C1!); d.rc('R', id('R1'), u(8, 0), false, c.R1!); d.w(u(4, 0), u(6, 0));
  opamp(u(15, 1)); d.w(u(10, 0), u(12, 0)); d.w(u(12, 2), u(12, 3)); d.gnd(u(12, 3));
  d.rc('R', id('R2'), u(15, -4), false, c.R2!); d.w(u(11, 0), u(11, -4), u(13, -4)); d.w(u(17, -4), u(20, -4), u(20, 0), u(20, 1)); d.w(u(18, 1), u(20, 1));
  return x0 + 20;
}

export function placeOps(r: FilterResult, o: Pt): Op[] {
  const [X, Y] = o, d = new Draw('FL'), amp = { gbw: +r.o.gbw.toPrecision(6), gain: +(10 ** (r.o.a0db / 20)).toPrecision(6), rout: +r.o.ro.toPrecision(6) };
  d.part('V1', 'vsin', [X, Y + 4], 0, { amp: 1, freq: +r.o.fc.toPrecision(6) }, [[X, Y + 2], [X, Y + 6]]);
  d.gnd([X, Y + 6]); d.w([X, Y], [X, Y + 2]); d.w([X, Y], [X + 2, Y]);
  let x = X + 2;
  r.st.forEach((s, i) => { const xe = section(d, s, i + 1, x, Y, amp); d.w([xe, Y], [xe + 2, Y]); x = xe + 2; });
  const ops = [...d.ops, ...d.wires()];
  ops.push({ op: 'label', name: 'IN', at: [X, Y] }, { op: 'probe', probe: { label: 'V IN', kind: 'v', at: [X, Y] } });
  ops.push({ op: 'label', name: 'OUT', at: [x, Y] }, { op: 'probe', probe: { label: 'V OUT', kind: 'v', at: [x, Y] } });
  return ops;
}

/** the AC sweep and the measurements of the placed chain */
export function placeOpen(r: FilterResult): CalcOpen {
  const v = flVerifyPoints(r), m: NonNullable<CalcOpen['measurements']> = [];
  if (r.low) m.push({ name: 'Filter -3 dB', kind: 'bw3db', signal: 'V(OUT)', min: +(v.f3 * 0.99).toPrecision(6), max: +(v.f3 * 1.01).toPrecision(6) });
  else m.push({ name: 'Filter gain at -3 dB point', kind: 'gain', signal: 'V(OUT)', args: { at: +v.f3.toPrecision(6) }, min: +(v.g3 - 0.15).toFixed(3), max: +(v.g3 + 0.15).toFixed(3) });
  m.push({ name: 'Filter passband gain', kind: 'gain', signal: 'V(OUT)', args: { at: +v.fRef.toPrecision(6) }, min: +(v.gRef - 0.1).toFixed(3), max: +(v.gRef + 0.1).toFixed(3) });
  m.push({ name: 'Filter stopband gain', kind: 'gain', signal: 'V(OUT)', args: { at: +v.fStop.toPrecision(6) }, min: +(v.gStop - 0.5).toFixed(3), max: +(v.gStop + 0.5).toFixed(3) });
  return {
    view: 'split',
    analysis: { kind: 'ac', args: { source: 'V1', fStart: +(r.low ? v.fRef / 1.01 : Math.min(r.o.fstop, r.o.fc) / 20).toPrecision(4), fStop: +(r.low ? Math.max(r.o.fstop, r.o.fc) * 20 : v.fRef * 1.01).toPrecision(4), ppd: 100 } },
    measurements: m,
    note: `Placed ${r.st.length} op-amp section${r.st.length > 1 ? 's' : ''} with V1 and ran the AC analysis. The −3 dB point must read ${eng(v.f3, 'Hz')} and the stopband ${v.gStop.toFixed(1)} dB at ${eng(v.fStop, 'Hz')}.`,
  };
}
