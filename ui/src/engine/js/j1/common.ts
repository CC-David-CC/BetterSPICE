// The shared pieces of J1's ports, line for line from crates/bs-engine/src/devices/msig.rs (Thresh, SupOut, LvlOut,
// SoftDiode, Leak, at_instant, reached, next_after) and circuit.rs Part::num / has / str: the parameter reads of the Rust
// parts, so a port reads every value as its Rust part does (a missing or unreadable value gives the default).
import type { BscPart } from '../../types';
import { partNum } from '../../format';
import { stG, stI, nv, Edge, type Ctx } from '../devices';

/** circuit.rs Part::num */
export const num = (p: BscPart, k: string, d: number) => partNum(p.p?.[k], d);
/** circuit.rs Part::has: set and not an emptied text field */
export const has = (p: BscPart, k: string) => { const v = p.p?.[k]; return v !== undefined && v !== null && (typeof v !== 'string' || v.trim() !== ''); };
/** circuit.rs Part::str */
export const str = (p: BscPart, k: string): string | undefined => (typeof p.p?.[k] === 'string' ? p.p[k] : undefined);
/** f64::clamp (lo <= hi) and num.rs ClampF::clampf (NaN stays NaN, lo wins when lo > hi) */
export const clampf = (x: number, lo: number, hi: number) => { if (Number.isNaN(x)) return x; const y = x > hi ? hi : x; return y < lo ? lo : y; };
/** Rust f64::max / min: a NaN operand gives the other one */
export const fmax = (a: number, b: number) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.max(a, b));
export const fmin = (a: number, b: number) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.min(a, b));
/** num.rs pos: the C1 ramp, 0 below 0, x^2 / 2w up to w, x - w / 2 above */
export const pos = (x: number, w: number) => (x <= 0 ? 0 : x < w ? x * x / (2 * w) : x - 0.5 * w);

/** msig.rs at_instant: the step landed on this instant */
export const atInstant = (t: number, inst: number) => Number.isFinite(inst) && Math.abs(t - inst) <= 1e-12 + 1e-9 * Math.abs(inst);
/** msig.rs reached */
export const reached = (t: number, inst: number) => t >= inst || atInstant(t, inst);
/** msig.rs next_after: the smallest time of the list after t (INFINITY for none) */
export function nextAfter(t: number, cands: number[]): number {
  let b = Infinity;
  for (const c of cands) if (c > t && c < b) b = c;
  return b;
}

/** msig.rs Thresh: a digital input with hysteresis, high above hi, low below lo */
export class Thresh {
  hi: number; lo: number; state = false;
  constructor(vth: number, hyst: number) { const h = Math.max(hyst, 0); this.hi = vth + 0.5 * h; this.lo = vth - 0.5 * h; }
  static with(lo: number, hi: number) { const t = new Thresh(0, 0); t.hi = Math.max(hi, lo); t.lo = Math.min(lo, hi); return t; }
  want(v: number) { return this.state ? v > this.lo : v >= this.hi; }
  /** the change: true rising, false falling, null none */
  update(v: number): boolean | null { const w = this.want(v); if (w !== this.state) { this.state = w; return w; } return null; }
  init(v: number) { this.state = v >= 0.5 * (this.hi + this.lo); }
  clone() { const t = new Thresh(0, 0); t.hi = this.hi; t.lo = this.lo; t.state = this.state; return t; }
}

/** msig.rs Leak: a weak resistor between a and b */
export class Leak {
  g: number;
  constructor(public a: number, public b: number, r: number) { this.g = 1 / Math.max(r, 1e-6); }
  stamp(c: Ctx) { stG(c, this.a, this.b, this.g); }
  current(c: Ctx) { return this.g * (nv(c, this.a) - nv(c, this.b)); }
}

/** msig.rs LvlOut: an output of level(t) volts relative to the block's gnd pin behind rout (internal supply); the current
 *  returns through the gnd pin */
export class LvlOut {
  edge: Edge; rout: number;
  constructor(public out: number, public gnd: number, rout: number, tr: number) { this.edge = new Edge(0, tr); this.rout = Math.max(rout, 1e-6); }
  stampA(c: Ctx) { stG(c, this.out, this.gnd, 1 / this.rout); }
  /** G2::current(-g level): the level's Norton current from gnd into out */
  stampZ(c: Ctx) { const g = 1 / this.rout; stI(c, this.out, this.gnd, -g * this.edge.value(c.t)); }
  /** the current into the out pin at the solution (the gnd pin carries the negative) */
  current(c: Ctx, t: number) { return (nv(c, this.out) - nv(c, this.gnd) - this.edge.value(t)) / this.rout; }
  set(t: number, v: number, dc: boolean) { if (dc) this.edge = new Edge(v, this.edge.tr); else this.edge.go(t, v); }
  hold(v: number) { this.edge = new Edge(v, this.edge.tr); }
}

/** msig.rs SupOut: a push-pull output between a high rail node and a low rail node, high side s / rh, low side (1 - s) / rl
 *  (each side ROFF when off), s the edge's value */
export const ROFF = 1e9;
export class SupOut {
  edge: Edge; rh: number; rl: number;
  constructor(public hi: number, public out: number, public lo: number, rh: number, rl: number, tr: number) { this.edge = new Edge(0, tr); this.rh = Math.max(rh, 1e-6); this.rl = Math.max(rl, 1e-6); }
  g(t: number): [number, number] { const s = this.edge.value(t); return [s / this.rh + (1 - s) / ROFF, (1 - s) / this.rl + s / ROFF]; }
  stampA(c: Ctx) { const [gh, gl] = this.g(c.t); stG(c, this.hi, this.out, gh); stG(c, this.out, this.lo, gl); }
  /** currents into (hi, out, lo) at the solution */
  currents(c: Ctx, t: number): [number, number, number] {
    const [gh, gl] = this.g(t), ih = gh * (nv(c, this.hi) - nv(c, this.out)), il = gl * (nv(c, this.out) - nv(c, this.lo));
    return [ih, il - ih, -il];
  }
  set(t: number, high: boolean, dc: boolean) { const v = high ? 1 : 0; if (dc) this.edge = new Edge(v, this.edge.tr); else this.edge.go(t, v); }
  setDelayed(t: number, delay: number, high: boolean) { this.edge.goDelayed(t, delay, high ? 1 : 0); }
  high() { return this.edge.target > 0.5; }
}

/** msig.rs SoftDiode: a smooth one-way conductor a -> b, i = pos(v - vf, 0.05) / ron, 1 pS across */
export class SoftDiode {
  ron: number;
  constructor(public a: number, public b: number, public vf: number, ron: number) { this.ron = Math.max(ron, 1e-6); }
  current(c: Ctx) { const v = nv(c, this.a) - nv(c, this.b); return pos(v - this.vf, 0.05) / this.ron + 1e-12 * v; }
  stamp(c: Ctx) {
    const v = nv(c, this.a) - nv(c, this.b), d = v - this.vf, w = 0.05;
    let i: number, gd: number;
    if (d <= 0) { i = 0; gd = 0; } else if (d < w) { i = d * d / (2 * w); gd = d / w; } else { i = d - 0.5 * w; gd = 1; }
    const g = gd / this.ron + 1e-12, ii = i / this.ron + 1e-12 * v;
    stG(c, this.a, this.b, g); stI(c, this.a, this.b, ii - g * v);
  }
}
