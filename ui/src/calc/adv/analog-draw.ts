// Drawing a placed circuit in grid units for the analog Advanced views: parts with their pin positions, wires, and the
// wire splitter that cuts a wire where another wire's end or a pin lies on it (a T junction), so every wire ends on a
// pin or on another wire's end and the drawing check finds no dangling or crossing wire.
import type { Op } from '../../editor/docops';

type Pt = [number, number];
/** a drawing in grid units: parts, wires, and the wire splitter */
export class Draw {
  ops: Op[] = []; segs: [Pt, Pt][] = []; pins: Pt[] = []; g = 0;
  /** keys every resistor / capacitor drawn gets (the tolerance of a Monte Carlo run) */
  xR: Record<string, any> = {}; xC: Record<string, any> = {};
  constructor(public tag: string) {}
  part(id: string, type: string, at: Pt, rot: number, p: Record<string, any>, pins: Pt[], variant?: string) {
    this.ops.push({ op: 'add', part: { id, type, at, rot, p, ...(variant ? { variant } : {}) } });
    this.pins.push(...pins);
  }
  /** a resistor or capacitor: horizontal (rot 0) or vertical (rot 1), pins 2 either side of `at` */
  rc(kind: 'R' | 'C', id: string, at: Pt, vert: boolean, v: number, extra: Record<string, any> = {}) {
    const pins: Pt[] = vert ? [[at[0], at[1] - 2], [at[0], at[1] + 2]] : [[at[0] - 2, at[1]], [at[0] + 2, at[1]]];
    this.part(id, kind === 'R' ? 'res' : 'cap', at, vert ? 1 : 0, { ...(kind === 'R' ? { r: +v.toPrecision(6), ...this.xR } : { c: +v.toPrecision(6), ...this.xC }), ...extra }, pins);
  }
  /** an op the drawing does not wire (a power flag, a label, a probe); `pin` is a point wires may end on */
  raw(op: Op, pin?: Pt) { this.ops.push(op); if (pin) this.pins.push(pin); }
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

