// The shared pieces of J1's ports, line for line from crates/bs-engine/src/devices/msig.rs (Thresh, SupOut, LvlOut,
// SoftDiode, Leak, at_instant, reached, next_after) and circuit.rs Part::num / has / str: the parameter reads of the Rust
// parts, so a port reads every value as its Rust part does (a missing or unreadable value gives the default).
import type { BscPart } from '../../types';
import { partNum } from '../../format';
import { stG, stI, nv, at, Edge, VT, JCapState, type Ctx, type LteRec } from '../devices';
import { pnjlimL } from '../solver';

/** circuit.rs Part::num */
export const num = (p: BscPart, k: string, d: number) => partNum(p.p?.[k], d, p.type, k);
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

/** the engine's device gmin (engine.rs LoadCtx gmin, Opts::default 1e-12) */
export const GMIN = 1e-12;
/** common.rs Led: a junction i = is (exp(v / (n Vt)) - 1) (exp_lim's linear continuation above 80) with 1 pS across, flat
 *  below -5 n Vt, plus the engine's gmin; pnjlim against the last load's voltage, converged when the current predicted at
 *  the solution is within 1e-3 of the stamped one plus 1 pA. The ESD clamps of the logic chips and switches. */
export class CLed {
  is: number; vte: number; vcrit: number; vd = 0; id = 0; gd = 0;
  constructor(public a: number, public k: number, is: number, n: number) {
    this.vte = n * VT; this.is = is;
    this.vcrit = this.vte * Math.log(this.vte / (Math.SQRT2 * is));
  }
  iv(v: number): [number, number] {
    if (v < -5 * this.vte) return [-this.is + 1e-12 * v, 1e-12];
    const x = v / this.vte, e = x > 80 ? Math.exp(80) * (1 + x - 80) : Math.exp(x), de = x > 80 ? Math.exp(80) : e;
    return [this.is * (e - 1) + 1e-12 * v, this.is * de / this.vte + 1e-12];
  }
  /** Led::load's limiting: the solution's voltage limited against the last load's (noncon when limited) */
  limit(c: Ctx): boolean {
    const [l, lim] = pnjlimL(nv(c, this.a) - nv(c, this.k), this.vd, this.vte, this.vcrit);
    this.vd = l;
    return lim;
  }
  stamp(c: Ctx) {
    const [i0, g0] = this.iv(this.vd), id = i0 + GMIN * this.vd, gd = g0 + GMIN;
    this.id = id; this.gd = gd;
    stG(c, this.a, this.k, gd); stI(c, this.a, this.k, id - gd * this.vd);
  }
  converged(c: Ctx) {
    const v = nv(c, this.a) - nv(c, this.k), ihat = this.id + this.gd * (v - this.vd);
    return Math.abs(ihat - this.id) <= 1e-3 * Math.max(Math.abs(ihat), Math.abs(this.id)) + 1e-12;
  }
  current(c: Ctx) { return this.iv(nv(c, this.a) - nv(c, this.k))[0]; }
}

/** common.rs Contact: a contact between a and b whose conductance moves exponentially (linear in log g, C1 smoothstep)
 *  between goff and gon over tsw, future moves (bounce, a delayed make) queued; with `flat` the on resistance follows the
 *  voltage of a: ron (1 + flat u^2), u = 2 (V(a) - vmid) / span (analog switches). */
const CQN = 8;
export class Contact {
  lon: number; loff: number; edge: Edge; q: [number, number][] = []; tAcc = 0; flat = 0; vmid = 0; span = 1;
  constructor(public a: number, public b: number, ron: number, roff: number, tsw: number, closed: boolean) {
    this.lon = -Math.log(ron); this.loff = -Math.log(roff); this.edge = new Edge(closed ? 1 : 0, tsw);
  }
  setR(ron: number, roff: number) { this.lon = -Math.log(ron); this.loff = -Math.log(roff); }
  gAt(t: number) { const s = this.edge.value(t); return Math.exp(this.loff + s * (this.lon - this.loff)); }
  /** (g, dg / dV(a)) with the signal-dependent on resistance */
  gx(t: number, va: number): [number, number] {
    if (this.flat === 0) return [this.gAt(t), 0];
    const s = this.edge.value(t), u = 2 * (va - this.vmid) / this.span, w = 1 + this.flat * u * u;
    const lon = this.lon - Math.log(w), dlon = -(this.flat * 2 * u * 2 / this.span) / w;
    const g = Math.exp(this.loff + s * (lon - this.loff));
    return [g, g * s * dlon];
  }
  /** Contact::load: the conductance at c.t, with flat its Jacobian in V(a) at the iterate */
  stamp(c: Ctx) {
    if (this.flat === 0) { stG(c, this.a, this.b, this.gAt(c.t)); return; }
    const va = nv(c, this.a), vab = va - nv(c, this.b), [g, dg] = this.gx(c.t, va);
    stG(c, this.a, this.b, g);
    const j = vab * dg;
    if (this.a > 0) { at(c, this.a - 1, this.a - 1, j); if (this.b > 0) at(c, this.b - 1, this.a - 1, -j); }
    stI(c, this.a, this.b, -j * va);
  }
  /** the current a -> b at the last accepted point */
  current(c: Ctx) { const va = nv(c, this.a); return (va - nv(c, this.b)) * this.gx(this.tAcc, va)[0]; }
  closed() { return this.finalTarget() > 0.5; }
  finalTarget() { return this.q.length ? this.q[this.q.length - 1][1] : this.edge.target; }
  setNow(closed: boolean) { this.q = []; this.edge = new Edge(closed ? 1 : 0, this.edge.tr); }
  cancel() { this.q = []; }
  push(t: number, v: number) { if (this.q.length < CQN) this.q.push([t, v]); }
  /** a move to `closed` from t; a closing move with bounce > 0 chatters for bounce seconds, then stays closed */
  go(t: number, closed: boolean, bounce: number) {
    this.q = [];
    const v = closed ? 1 : 0;
    if (!closed || bounce <= 0) { this.push(t, v); return; }
    for (const [f, x] of [[0, 1], [0.1, 0], [0.25, 1], [0.45, 0], [0.55, 1], [0.75, 0], [0.8, 1]]) this.push(t + f * bounce, x);
  }
  /** the due moves at the accepted time t; true = the state changed */
  accept(t: number): boolean {
    this.tAcc = t;
    let ch = false, k = 0;
    const eps = 1e-15 + Math.abs(t) * 1e-13;
    while (k < this.q.length && this.q[k][0] <= t + eps) { const v = this.q[k][1]; if (v !== this.edge.target) { this.edge.go(t, v); ch = true; } k++; }
    if (k > 0) this.q.splice(0, k);
    return ch;
  }
  nextBreakpoint(t: number) {
    let b = this.edge.nextBreakpoint(t);
    if (this.q.length && this.q[0][0] > t && this.q[0][0] < b) b = this.q[0][0];
    return b;
  }
  closure() { return this.edge.value(this.tAcc); }
  /** the state a turned-down step goes back to (the edge in progress and the queue) */
  snap(): [Edge, [number, number][], number] { return [this.edge.clone(), this.q.map(x => [x[0], x[1]] as [number, number]), this.tAcc]; }
  unsnap(s: [Edge, [number, number][], number]) { this.edge = s[0].clone(); this.q = s[1].map(x => [x[0], x[1]] as [number, number]); this.tAcc = s[2]; }
}

/** common.rs Family: the logic families' levels, output resistances, edges, delays, supply current and range */
export type Family = 'hc' | 'hct' | 'ahc' | 'lvc' | 'cd4000' | 'ls';
export const FAMILIES: Family[] = ['hc', 'hct', 'ahc', 'lvc', 'cd4000', 'ls'];
export const family = (p: BscPart, def: Family): Family => { const s = str(p, 'family'); return s !== undefined && (FAMILIES as string[]).includes(s) ? s as Family : def; };
export const FAM = {
  levels(f: Family, vcc: number): [number, number] {
    if (f === 'hc' || f === 'ahc' || f === 'cd4000') return [0.3 * vcc, 0.7 * vcc];
    if (f === 'lvc' && vcc < 2.7) return [0.35 * vcc, 0.65 * vcc];
    return [0.8, 2.0];
  },
  vth(f: Family, vcc: number) { const [l, h] = FAM.levels(f, vcc); return 0.5 * (l + h); },
  rout(f: Family, vcc: number): [number, number] {
    switch (f) {
      case 'hc': case 'hct': return [50, 40];
      case 'ahc': return [25, 20];
      case 'lvc': return [15, 12];
      case 'cd4000': { const r = 500 * 5 / Math.max(vcc, 1); return [r, r]; }
      default: return [100, 25];
    }
  },
  tr(f: Family, vcc: number) { return f === 'hc' || f === 'hct' ? 6e-9 : f === 'ahc' ? 3e-9 : f === 'lvc' ? 2e-9 : f === 'cd4000' ? 50e-9 * 5 / Math.max(vcc, 1) : 8e-9; },
  tpd(f: Family, vcc: number) { return f === 'hc' ? 9e-9 : f === 'hct' ? 12e-9 : f === 'ahc' ? 5e-9 : f === 'lvc' ? 4e-9 : f === 'cd4000' ? 100e-9 * 5 / Math.max(vcc, 1) : 10e-9; },
  icc(f: Family) { return f === 'hc' || f === 'hct' || f === 'ahc' ? 2e-6 : f === 'ls' ? 4e-3 : 1e-6; },
  tolerant(f: Family) { return f === 'lvc' || f === 'ls'; },
  vrange(f: Family): [number, number] {
    switch (f) { case 'hc': return [2, 6]; case 'hct': return [4.5, 5.5]; case 'ahc': return [2, 5.5]; case 'lvc': return [1.65, 5.5]; case 'cd4000': return [3, 18]; default: return [4.75, 5.25]; }
  },
};

/** diag.rs eng(v, unit): three decimals in the engineering prefix, trailing zeros dropped */
export function eng(v: number, unit: string): string {
  const a = Math.abs(v);
  if (!Number.isFinite(v)) return `${v} ${unit}`;
  if (a === 0) return `0 ${unit}`;
  for (const [m, p] of [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']] as [number, string][]) {
    if (a >= m * 0.9995) return `${(v / m).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} ${p}${unit}`;
  }
  return `${v.toExponential(2)} ${unit}`;
}
/** common.rs supply_warn: W_SUPPLY when a part's supply is outside its range */
export function supplyWarn(id: string, v: number, lo: number, hi: number) {
  const below = v < lo, lim = below ? lo : hi;
  return { code: 'W_SUPPLY', message: `${id} supply is ${eng(v, 'V')}, ${below ? 'below its minimum' : 'above its maximum'} ${eng(lim, 'V')}.`, fix: `Power ${id} from ${eng(lo, 'V')} to ${eng(hi, 'V')}.`, severity: 'warning' as const };
}

/** device.rs Cap2 on the JS integrator (the capacitor state of the Gate part, devices.ts JCapState): C between a and b */
export class Cap2 {
  s = new JCapState();
  constructor(public a: number, public b: number) {}
  v(c: Ctx) { return nv(c, this.a) - nv(c, this.b); }
  stampA(c: Ctx, C: number) { stG(c, this.a, this.b, this.s.k(c) * C); }
  stampZ(c: Ctx, C: number) { stI(c, this.a, this.b, this.s.hist(c, C * this.s.v)); }
  accept(c: Ctx, C: number) { const v = this.v(c); if (!c.dc) this.s.accept(c, C * v, C * this.s.v, v); else { this.s.v = v; this.s.i = 0; } }
  rec(c: Ctx, o: LteRec, C: number) { this.s.rec(c, o, C * this.v(c), C * this.s.v); }
  /** the current into a at the last accepted point */
  current() { return this.s.i; }
}
