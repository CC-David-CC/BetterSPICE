// Device models for the JS live engine. Backward-Euler companion models, Newton for junctions.
// Pin currents are reported INTO the part (docs/DEVICES.md).
import type { BscPart } from '../types';
import { gndDomain, regKind } from '../types';
import { pnjlim } from './solver';
import { funcShape, shapeValue, type FuncShape } from '../funcgen';
import { squareShape, batteryVoc, batR, pwlRepeat, pwlLocal, otherWaveAt } from '../sourcewave';
import { wireGeom } from '../wiregeom';
import { Script, ScriptError } from './rhai';

// the thermal voltage at 300.15 K, the Rust engine's num::VT (k / q x 300.15): 0.025852 (300 K) put every junction about 0.05 % off
export const VT = 1.38064852e-23 / 1.6021766208e-19 * 300.15;

export interface Ctx {
  S: number;
  A: Float64Array;
  z: Float64Array;
  x: Float64Array;
  t: number;
  dt: number;
  /** trapezoidal integration for C and L (else backward Euler) */
  trap?: boolean;
  /** a step of the DC operating point (Rust Mode::Dc / AcceptCtx dc) */
  dc?: boolean;
  /** the live max step (Rust LoadCtx max_step) */
  ms?: number;
  /** the solution and time at the start of this step (Rust AcceptCtx x_prev, t_prev) */
  xp?: Float64Array;
  tp?: number;
}

export const nv = (c: Ctx, n: number) => (n > 0 ? c.x[n - 1] : 0);
/** Conductance g between nodes a and b. */
export function stG(c: Ctx, a: number, b: number, g: number) {
  const S = c.S, A = c.A;
  if (a > 0) A[(a - 1) * S + a - 1] += g;
  if (b > 0) A[(b - 1) * S + b - 1] += g;
  if (a > 0 && b > 0) { A[(a - 1) * S + b - 1] -= g; A[(b - 1) * S + a - 1] -= g; }
}
/** Current i flowing from a to b inside the element (leaves node a, enters node b). */
export function stI(c: Ctx, a: number, b: number, i: number) {
  if (a > 0) c.z[a - 1] -= i;
  if (b > 0) c.z[b - 1] += i;
}
/** Transconductance: current gm*(V(cp)-V(cn)) flowing from a to b inside the element. */
export function stGm(c: Ctx, a: number, b: number, cp: number, cn: number, gm: number) {
  const S = c.S, A = c.A;
  const add = (r: number, col: number, v: number) => { if (r > 0 && col > 0) A[(r - 1) * S + col - 1] += v; };
  add(a, cp, gm); add(a, cn, -gm); add(b, cp, -gm); add(b, cn, gm);
}
/** Matrix entry by raw row/col index (0-based system rows). */
const at = (c: Ctx, r: number, col: number, v: number) => { if (r >= 0 && col >= 0) c.A[r * c.S + col] += v; };
const row = (n: number) => n - 1; // node -> system row (-1 for ground)

export type ParamSpec = Record<string, { def: any; min?: number; max?: number; gt?: number; str?: boolean; unit?: string }>;

export abstract class Dev {
  /** stamps the matrix on every Newton iteration */
  nl = false;
  /** needs Newton iterations (rhs depends on the solution) */
  iter = false;
  /** matrix depends on state that changes between steps */
  perStep = false;
  nBranch = 0;
  br = -1;
  nInternal = 0;
  internal: number[] = [];
  pinI: number[];
  p: Record<string, any> = {};
  /** set by models that change their matrix in accept() */
  matrixChanged = false;
  events: string[] = [];
  /** extra diagnostics found while loading (e.g. E_SCRIPT compile errors) */
  loadDiags: { code: string; message: string; fix: string; severity?: 'error' | 'warning' }[] = [];
  /** set when the device cannot continue (runtime script error); the engine halts with this diag */
  fatal: { code: string; message: string; fix: string } | null = null;
  abstract spec: ParamSpec;

  constructor(public part: BscPart, public n: number[]) {
    this.pinI = n.map(() => 0);
  }
  get id() { return this.part.id; }

  init(): string[] {
    const errs: string[] = [];
    const src = this.part.p || {};
    for (const [k, s] of Object.entries(this.spec)) {
      let v = src[k] !== undefined ? src[k] : s.def;
      if (!s.str && typeof v === 'boolean') v = v ? 1 : 0;
      if (!s.str && v !== undefined && v !== null && typeof v !== 'number' && !Array.isArray(v)) {
        const f = Number(v);
        if (isNaN(f)) { errs.push(`${this.id}: ${k} = ${JSON.stringify(v)} is not a number.`); v = s.def; } else v = f;
      }
      if (typeof v === 'number') {
        const bad = !isFinite(v) && v !== Infinity ? true
          : (s.gt !== undefined && !(v > s.gt)) || (s.min !== undefined && v < s.min) || (s.max !== undefined && v > s.max);
        if (bad || isNaN(v)) {
          const range = s.gt !== undefined ? `${k} > ${s.gt}` : [s.min !== undefined ? `${k} ≥ ${s.min}` : '', s.max !== undefined ? `${k} ≤ ${s.max}` : ''].filter(Boolean).join(' and ');
          errs.push(`${this.id}: ${k} = ${v} is invalid. Allowed range: ${range}.`);
          v = s.def;
        }
      }
      this.p[k] = v;
    }
    this.setup();
    return errs;
  }
  setup() {}
  stampA(_c: Ctx) {}
  stampZ(_c: Ctx) {}
  stampNL(_c: Ctx) {}
  /** After a Newton solve: update iteration variables, return the size of the change (0 = converged). */
  update(_c: Ctx): number { return 0; }
  accept(_c: Ctx) {}
  /** Whether accept() would change a discrete state for the solution in c.x (Rust Device::event): the engine then cuts
   *  the step until it ends within EVENT_TOL of the crossing, so the state changes there and not at the end of the step. */
  event(_c: Ctx): boolean { return false; }
  /** Set by accept() when a discrete state changed (Rust accept returning true): the engine restarts the integration. */
  changed = false;
  /** accept() at the DC operating point (Rust AcceptCtx dc: true): no clock edges, no heating. */
  dcAccept(c: Ctx) { this.accept(c); }
  /** The next corner of this part's waveform after t (Rust Device::next_breakpoint): a step ends exactly there. */
  nextBreakpoint(_t: number): number { return Infinity; }
  /** The largest step this part allows (Rust Device::max_step). */
  maxStep(): number { return Infinity; }
  save(): any { return null; }
  restore(_s: any) {}
  /** Description of the iteration state for E_NEWTON messages. */
  nlDesc(c: Ctx): string { return this.n.map((n, i) => `pin ${i + 1} ${nv(c, n).toFixed(3)} V`).join(', '); }
  extra(): Record<string, number> | null { return null; }
}

/* ------------------------------------------------------------ passives */
class Res extends Dev {
  spec: ParamSpec = { r: { def: 1000, gt: 0 } };
  stampA(c: Ctx) { stG(c, this.n[0], this.n[1], 1 / this.p.r); }
  accept(c: Ctx) { const i = (nv(c, this.n[0]) - nv(c, this.n[1])) / this.p.r; this.pinI[0] = i; this.pinI[1] = -i; }
}
/** First symbol of an isolated ground domain: r_iso in parallel with c_iso (backward Euler) to the main ground.
 *  JsEngine creates it for one symbol per domain. */
export class IsoGnd extends Dev {
  spec: ParamSpec = { r_iso: { def: 1e9, gt: 0 }, c_iso: { def: 1e-11, min: 0 } };
  vprev = 0;
  geq(c: Ctx) { return this.p.c_iso / c.dt; }
  stampA(c: Ctx) { stG(c, this.n[0], 0, 1 / this.p.r_iso + this.geq(c)); }
  stampZ(c: Ctx) { stI(c, this.n[0], 0, -this.geq(c) * this.vprev); }
  accept(c: Ctx) { const v = nv(c, this.n[0]); this.pinI[0] = v / this.p.r_iso + this.geq(c) * (v - this.vprev); this.vprev = v; }
  save() { return [this.vprev]; }
  restore(s: any) { if (Array.isArray(s)) this.vprev = s[0]; }
}
class Pot extends Dev {
  spec: ParamSpec = { r: { def: 10000, gt: 0 }, pos: { def: 0.5, min: 0, max: 1 }, r_end: { def: undefined } };
  r1 = 0; r2 = 0;
  // Rust passive.rs pot_split: the taper of the variant (log, rlog, else linear) and the end resistance r_end (0.5 % of r
  // by default) on both sides; the JS split had no end resistance, so a 10 k pot at 0.7 was 7000 / 3000 ohm, not 7050 / 3050
  setup() {
    const pos = Math.min(1, Math.max(0, this.p.pos)), r = this.p.r;
    const log = (x: number) => (Math.pow(10, 2 * x) - 1) / 99;
    const v = this.part.variant, f = v === 'log' ? log(pos) : v === 'rlog' ? 1 - log(1 - pos) : pos;
    const re = Number(this.p.r_end), rEnd = Number.isFinite(re) && this.p.r_end !== undefined && this.p.r_end !== null && this.p.r_end !== '' ? Math.max(0, re) : 0.005 * r;
    this.r1 = Math.max(r * f + rEnd, 1e-3); this.r2 = Math.max(r * (1 - f) + rEnd, 1e-3);
  }
  stampA(c: Ctx) { stG(c, this.n[0], this.n[2], 1 / this.r1); stG(c, this.n[2], this.n[1], 1 / this.r2); }
  accept(c: Ctx) {
    const va = nv(c, this.n[0]), vb = nv(c, this.n[1]), vw = nv(c, this.n[2]);
    const i1 = (va - vw) / this.r1, i2 = (vw - vb) / this.r2;
    this.pinI[0] = i1; this.pinI[1] = -i2; this.pinI[2] = i2 - i1;
  }
}
class Cap extends Dev {
  spec: ParamSpec = { c: { def: 1e-6, gt: 0 }, ic: { def: undefined }, esr: { def: 0, min: 0 } };
  /** vprev: the voltage of the capacitance itself (behind the ESR), iprev: its current */
  vprev = 0; iprev = 0;
  /** `ic` seeds the voltage once: a later value edit (setParam re-runs setup) keeps the voltage the part holds. */
  seeded = false;
  setup() { this.p.c = capValue(this.part, this.p.c); if (!this.seeded && typeof this.p.ic === 'number') this.vprev = this.p.ic; this.seeded = true; }
  // trapezoidal with or without ESR (the ESR is in series: v = esr i + vc), as the Rust engine integrates every capacitor;
  // backward Euler only when the circuit asks for it (an ESR used to switch this part to backward Euler, which damps
  // ringing: an LC tank with a 0.1 ohm loss decayed in a few cycles instead of hundreds)
  k(c: Ctx) { return c.trap ? c.dt / (2 * this.p.c) : c.dt / this.p.c; }
  geq(c: Ctx) { return 1 / (this.k(c) + this.p.esr); }
  hist(c: Ctx) { return this.vprev + (c.trap ? this.k(c) * this.iprev : 0); }
  stampA(c: Ctx) { stG(c, this.n[0], this.n[1], this.geq(c)); }
  stampZ(c: Ctx) { stI(c, this.n[0], this.n[1], -this.geq(c) * this.hist(c)); }
  accept(c: Ctx) {
    const v = nv(c, this.n[0]) - nv(c, this.n[1]), k = this.k(c);
    const i = this.geq(c) * (v - this.hist(c));
    this.vprev += k * (i + (c.trap ? this.iprev : 0));
    this.iprev = i;
    this.pinI[0] = this.iprev; this.pinI[1] = -this.iprev;
  }
  save() { return [this.vprev, this.iprev]; }
  restore(s: any) { if (Array.isArray(s)) { this.vprev = s[0]; this.iprev = s[1]; } else if (typeof s === 'number') this.vprev = s; }
}
class Ind extends Dev {
  spec: ParamSpec = { l: { def: 1e-3, gt: 0 }, ic: { def: undefined }, dcr: { def: 0, min: 0 } };
  /** iprev: the current, vprev: the voltage across the inductance itself (without the DCR drop) */
  iprev = 0; vprev = 0;
  /** `ic` seeds the current once: a later value edit (setParam re-runs setup) keeps the current the part carries. */
  seeded = false;
  setup() { if (!this.seeded && typeof this.p.ic === 'number') this.iprev = this.p.ic; this.seeded = true; }
  // trapezoidal with or without DCR (v = dcr i + L di/dt), as the Rust engine; backward Euler only when asked for
  k(c: Ctx) { return c.trap ? c.dt / (2 * this.p.l) : c.dt / this.p.l; }
  geq(c: Ctx) { const k = this.k(c); return k / (1 + k * this.p.dcr); }
  hist(c: Ctx) { const k = this.k(c); return (this.iprev + (c.trap ? k * this.vprev : 0)) / (1 + k * this.p.dcr); }
  stampA(c: Ctx) { stG(c, this.n[0], this.n[1], this.geq(c)); }
  stampZ(c: Ctx) { stI(c, this.n[0], this.n[1], this.hist(c)); }
  accept(c: Ctx) {
    const v = nv(c, this.n[0]) - nv(c, this.n[1]);
    const i = this.hist(c) + this.geq(c) * v;
    this.iprev = i; this.vprev = v - this.p.dcr * i; this.pinI[0] = i; this.pinI[1] = -i;
  }
  save() { return [this.iprev, this.vprev]; }
  restore(s: any) { if (Array.isArray(s)) { this.iprev = s[0]; this.vprev = s[1]; } else if (typeof s === 'number') this.iprev = s; }
}
class Xfmr extends Dev {
  spec: ParamSpec = { lp: { def: 1e-3, gt: 0 }, ratio: { def: 1, gt: 0 }, k: { def: 0.999, min: 0, max: 0.99999 } };
  nBranch = 2;
  i1 = 0; i2 = 0;
  L1 = 0; L2 = 0; M = 0;
  setup() { this.L1 = this.p.lp; this.L2 = this.p.lp * this.p.ratio * this.p.ratio; this.M = this.p.k * Math.sqrt(this.L1 * this.L2); }
  stampA(c: Ctx) {
    const [p1, p2, s1, s2] = this.n.map(row), r1 = this.br, r2 = this.br + 1;
    at(c, p1, r1, 1); at(c, p2, r1, -1); at(c, s1, r2, 1); at(c, s2, r2, -1);
    at(c, r1, p1, 1); at(c, r1, p2, -1); at(c, r1, r1, -this.L1 / c.dt); at(c, r1, r2, -this.M / c.dt);
    at(c, r2, s1, 1); at(c, r2, s2, -1); at(c, r2, r2, -this.L2 / c.dt); at(c, r2, r1, -this.M / c.dt);
  }
  stampZ(c: Ctx) {
    c.z[this.br] += -(this.L1 * this.i1 + this.M * this.i2) / c.dt;
    c.z[this.br + 1] += -(this.L2 * this.i2 + this.M * this.i1) / c.dt;
  }
  accept(c: Ctx) {
    this.i1 = c.x[this.br]; this.i2 = c.x[this.br + 1];
    this.pinI = [this.i1, -this.i1, this.i2, -this.i2];
  }
  save() { return [this.i1, this.i2]; }
  restore(s: any) { if (Array.isArray(s)) { this.i1 = s[0]; this.i2 = s[1]; } }
}
class Switch extends Dev {
  spec: ParamSpec = { closed: { def: 1 }, ron: { def: 0.01, gt: 0 }, roff: { def: 1e9, gt: 0 } };
  g() { return this.p.closed ? 1 / this.p.ron : 1 / this.p.roff; }
  stampA(c: Ctx) { stG(c, this.n[0], this.n[1], this.g()); }
  accept(c: Ctx) { const i = (nv(c, this.n[0]) - nv(c, this.n[1])) * this.g(); this.pinI[0] = i; this.pinI[1] = -i; }
}
class Fuse extends Dev {
  spec: ParamSpec = { r: { def: undefined }, itrip: { def: undefined }, irated: { def: 1, gt: 0 }, i2t: { def: undefined }, imag: { def: undefined },
    k_body: { def: undefined }, tau_body: { def: undefined }, blown: { def: 0 }, replaced: { def: 0 }, r_hot: { def: undefined }, roff: { def: 1e9, gt: 0 }, t_arc: { def: 0, min: 0 } };
  blown = false;
  /** thermal.rs: the element's conductance follows an edge (1 closed, 0 open) over T_EDGE (1 us) or the arcing time t_arc,
   *  in log(g) between 1 / r_now and 1 / roff; r_now rises from r to r_hot x r (4) with the melting energy */
  edge = new Edge(1, 1e-6);
  rHot = 4;
  perStep = true;
  // Rust thermal.rs Fuse: a fuse with a variant follows its rating, irated, and its family (fuse_family): itrip
  // (very fast 1.6, fast 1.9, slow 1.9, breaker 1.3 x irated), melting I2t (0.15, 0.7, 6.5, 20 x irated^2), a time-lag
  // fuse's body node (k_body 0.3, tau_body 200 s); cold resistance 0.1 / irated^1.3; one thermal node: melting energy
  // W with tau = i2t / itrip^2 (never blows below itrip); without a variant (older documents) a fixed 10 mOhm that
  // blows at once above itrip (1 A). Replace fuse / Reset breaker counts `replaced` up: a blown fuse closes, cold.
  legacy = true; thermal = false; w = 0; wb = 0; i2 = 0; tau = 1; i2t = 1; imag = Infinity; k = 0; taub = 0;
  replaced: number | null = null; startsBlown = false;
  setup() {
    const v = this.part.variant, ir = this.p.irated;
    this.legacy = !v; this.thermal = v === 'thermal' || v === 'thermostat';
    const set = (k: string) => this.p[k] !== undefined && this.p[k] !== null;
    const fam = v === 'veryfast' ? [1.6, 0.15, 0, 0] : v === 'fast' ? [1.9, 0.7, 0, 0] : v === 'slow' ? [1.9, 6.5, 0.3, 200] : v === 'breaker' ? [1.3, 20, 0, 0] : [1.5, 20, 0, 0];
    if (!set('r')) this.p.r = this.legacy ? 0.01 : 0.1 / ir ** 1.3;
    if (!set('itrip')) this.p.itrip = this.legacy ? 1 : fam[0] * ir;
    this.i2t = set('i2t') ? this.p.i2t : fam[1] * ir * ir;
    this.tau = this.i2t / (this.p.itrip * this.p.itrip);
    this.imag = v === 'breaker' ? (set('imag') ? this.p.imag : 10 * ir) : Infinity;
    this.taub = set('tau_body') ? this.p.tau_body : fam[3];
    this.k = this.legacy || this.thermal || !(this.taub > 0) ? 0 : Math.min(0.95, Math.max(0, set('k_body') ? this.p.k_body : fam[2]));
    const rep = Number(this.p.replaced) || 0, sb = Number(this.p.blown) >= 0.5;
    const tr = this.p.t_arc > 1e-6 ? this.p.t_arc : 1e-6;
    if (this.replaced === null) { this.blown = sb; this.edge = new Edge(sb ? 0 : 1, tr); }
    // a blown fuse is closed by Replace fuse (`replaced` counted up) or by taking "Starts blown" off, not by any other edit of the part
    else if ((rep !== this.replaced || (this.startsBlown && !sb)) && this.blown) { this.blown = false; this.w = 0; this.wb = 0; this.i2 = 0; this.matrixChanged = true; this.edge = new Edge(1, tr); }
    this.edge.tr = tr;
    this.replaced = rep; this.startsBlown = sb;
    this.rHot = this.legacy ? 1 : this.p.r_hot ?? 4;
  }
  rNow() { return this.p.r * (1 + (this.rHot - 1) * Math.min(this.w / this.i2t, 1)); }
  /** the conductance at time t (thermal.rs g_at) */
  g(t: number) { const s = this.edge.value(t), lon = -Math.log(this.rNow()), loff = -Math.log(this.p.roff); return Math.exp(loff + s * (lon - loff)); }
  stampA(c: Ctx) { stG(c, this.n[0], this.n[1], this.g(c.t)); }
  nextBreakpoint(t: number) { return this.edge.nextBreakpoint(t); }
  /** element (w = C1 th1) and body (wb) after h s with the mean i^2 u as the source, exact two-node response */
  step2(h: number, u: number) {
    const k = this.k, f = 1 - k, c1 = this.tau, c2 = this.taub / k;
    const a11 = -1 / (c1 * f), a12 = 1 / (c1 * f), a21 = 1 / (c2 * f), a22 = -(1 / f + 1 / k) / c2;
    const d1 = this.w / c1 - u, d2 = this.wb - k * u, tr = a11 + a22, det = a11 * a22 - a12 * a21;
    const disc = Math.sqrt(Math.max(0, 0.25 * tr * tr - det)), l1 = 0.5 * tr + disc, l2 = 0.5 * tr - disc, dl = l1 - l2;
    const e1 = Math.exp(l1 * h), e2 = Math.exp(l2 * h);
    const m11 = (e1 * (a11 - l2) - e2 * (a11 - l1)) / dl, m12 = (e1 - e2) * a12 / dl, m21 = (e1 - e2) * a21 / dl, m22 = (e1 * (a22 - l2) - e2 * (a22 - l1)) / dl;
    this.w = c1 * (u + m11 * d1 + m12 * d2); this.wb = k * u + m21 * d1 + m22 * d2;
  }
  /** thermal.rs Fuse::event: the current over itrip (legacy), the melting energy reaching i2t or a breaker's magnetic trip */
  event(c: Ctx) {
    if (this.blown || this.thermal) return false;
    const i = (nv(c, this.n[0]) - nv(c, this.n[1])) * this.g(c.t);
    if (this.legacy) return Math.abs(i) > this.p.itrip;
    if (Math.abs(i) >= this.imag) return true;
    const s = [this.w, this.wb];
    this.heatStep(c, i * i);
    const w = this.w;
    this.w = s[0]; this.wb = s[1];
    return w >= this.i2t;
  }
  dcAccept(c: Ctx) {
    const i = (nv(c, this.n[0]) - nv(c, this.n[1])) * this.g(c.t);
    this.pinI[0] = i; this.pinI[1] = -i;
    if (this.blown || this.thermal || this.legacy) { this.i2 = this.blown ? 0 : i * i; return; }
    const w = this.tau * i * i;
    if (w >= this.i2t * (1 - 1e-9) || Math.abs(i) >= this.imag) {
      // thermal.rs: no steady state holds over the fusing current: the operating point is the instant the overload starts,
      // the element still cold, and the transient melts it after its I2t
      if (this.w !== 0 || this.wb !== 0) this.changed = true;
      this.w = 0; this.wb = 0;
    } else {
      if (Math.abs(w - this.w) > 1e-9 * this.i2t) this.changed = true;
      this.w = w; this.wb = this.k * i * i;
    }
    this.i2 = i * i;
  }
  heatStep(c: Ctx, i2: number) {
    const h = Math.max(0, c.dt);
    if (this.k > 0) this.step2(h, 0.5 * (this.i2 + i2));
    else { const d = Math.exp(-h / this.tau); this.w = this.w * d + 0.5 * (this.i2 + i2) * this.tau * (1 - d); }
  }
  accept(c: Ctx) {
    const i = (nv(c, this.n[0]) - nv(c, this.n[1])) * this.g(c.t);
    this.pinI[0] = i; this.pinI[1] = -i;
    if (this.thermal) return;
    // a blown element cools (thermal.rs: w with i^2 = 0)
    if (this.blown) { if (!this.legacy) { this.heatStep(c, 0); } this.i2 = 0; return; }
    const i2 = i * i;
    if (!this.legacy) this.heatStep(c, i2);
    this.i2 = i2;
    const blow = this.legacy ? Math.abs(i) > this.p.itrip : Math.abs(i) >= this.imag || this.w >= this.i2t * (1 - 1e-9);
    if (blow) {
      this.blown = true; this.matrixChanged = true; this.changed = true;
      this.edge.go(c.t, 0);
      this.events.push(this.legacy ? `${this.id} blew at ${Math.abs(i).toPrecision(3)} A (itrip ${this.p.itrip} A).`
        : `${this.id} ${this.part.variant === 'breaker' ? 'tripped' : 'blew'} at ${Math.abs(i).toPrecision(3)} A (I²t ${this.w.toPrecision(3)} A²s).`);
    }
  }
  save() { return [this.blown, this.w, this.i2, this.wb, this.replaced]; }
  restore(s: any) {
    if (Array.isArray(s)) {
      // a rebuild after Replace fuse (`replaced` counted up since the state was kept): the new fuse, cold
      if (s.length > 4 && s[4] !== this.replaced) return;
      this.blown = !!s[0]; this.w = +s[1] || 0; this.i2 = +s[2] || 0; this.wb = +s[3] || 0;
    } else this.blown = !!s;
    this.edge = new Edge(this.blown ? 0 : 1, this.edge.tr);
  }
  extra() { return { blown: this.blown ? 1 : 0, w: Math.min(1, this.w / this.i2t) }; }
}
class VSwitch extends Dev {
  spec: ParamSpec = { von: { def: 1 }, voff: { def: 0 }, ron: { def: 0.01, gt: 0 }, roff: { def: 1e9, gt: 0 } };
  // passive.rs VSwitch: smooth in log(g) between voff and von, solved by Newton with the control voltage (its g and
  // dg/dvc in the same solve). The conductance used to be taken from the last accepted step, so the switch moved a step late.
  nl = true; iter = true;
  /** the voltages of the last linearisation (across, control) */
  lv = [NaN, NaN];
  /** (g, dg/dvc) at control voltage vc */
  g(vc: number): [number, number] {
    let span = this.p.von - this.p.voff;
    if (Math.abs(span) < 1e-9) span = span + 1e-30 < 0 ? -1e-9 : 1e-9;
    const u = (vc - this.p.voff) / span, x = Math.max(0, Math.min(1, u)), sm = x * x * (3 - 2 * x);
    const ds = u >= 0 && u <= 1 ? 6 * u * (1 - u) / span : 0;
    const lon = -Math.log(this.p.ron), loff = -Math.log(this.p.roff);
    const g = Math.exp(loff + sm * (lon - loff));
    return [g, g * (lon - loff) * ds];
  }
  stampNL(c: Ctx) {
    const [a, b, cp, cn] = this.n;
    const vab = nv(c, a) - nv(c, b), vc = nv(c, cp) - nv(c, cn);
    const [g, dg] = this.g(vc), gm = dg * vab;
    stG(c, a, b, g);
    stGm(c, a, b, cp, cn, gm);
    stI(c, a, b, -gm * vc);
    this.lv = [vab, vc];
  }
  update(c: Ctx) {
    const vab = nv(c, this.n[0]) - nv(c, this.n[1]), vc = nv(c, this.n[2]) - nv(c, this.n[3]);
    // the Rust engine's Newton tolerance on both voltages: reltol 1e-3 of the larger value plus vntol 1 uV
    const d = Math.max(Math.abs(vab - this.lv[0]) / (1e-6 + 1e-3 * Math.max(Math.abs(vab), Math.abs(this.lv[0]))), Math.abs(vc - this.lv[1]) / (1e-6 + 1e-3 * Math.max(Math.abs(vc), Math.abs(this.lv[1]))));
    return d > 1 ? d : 0;
  }
  accept(c: Ctx) {
    const vab = nv(c, this.n[0]) - nv(c, this.n[1]), i = vab * this.g(nv(c, this.n[2]) - nv(c, this.n[3]))[0];
    this.pinI = [i, -i, 0, 0];
  }
}

/* ------------------------------------------------------------ sources */
/** A periodic source whose frequency (or period) is edited while running goes on from where it is in its cycle: its time is
 *  shifted so the angle (or the place in the period) stays, the same as Rust Wave::continue_from. Never edited: shift 0. */
function retuneShift(p: Record<string, number>, shift: number, key: string, nv: number, t: number): number {
  const old = p[key];
  if (!(old > 0) || !(nv > 0) || old === nv || !isFinite(old + nv + t) || !(t > (p.delay || 0))) return shift;
  return key === 'freq' ? old * (t + shift) / nv - t : nv / old * (t + shift) - t;
}
/** The next corner of a pulse after t (sources.rs Wave::next_breakpoint, Pulse). */
function pulseBp(p: { delay: number; rise: number; fall: number; width: number; period: number }, t: number): number {
  const { delay, rise, fall, width, period } = p;
  if (t < delay) return delay;
  if (!(period > 0)) return Infinity;
  const base = delay + Math.floor((t - delay) / period) * period;
  for (const off of [0, rise, rise + width, rise + width + fall, period, period + rise]) { const b = base + off; if (b > t) return b; }
  return base + 2 * period;
}
/** The next corner of a PWL list after t (sources.rs Wave::next_breakpoint, Pwl). */
function pwlBp(pts: [number, number][], td: number, rep: number | undefined, t: number): number {
  const u = t - td, last = pts[pts.length - 1][0];
  if (rep !== undefined && u >= last) {
    const per = last - rep, base = last + Math.floor((u - last) / per) * per;
    for (const q of pts) { if (q[0] < rep) continue; const b = base + (q[0] - rep) + td; if (b > t && q[0] > rep) return b; }
    return base + per + td;
  }
  for (const q of pts) if (q[0] > u) return q[0] + td;
  return rep !== undefined ? last + td : Infinity;
}
/** The corners and the step limit of a function-generator shape (a pulse, or a sine from its delay on). */
const shapeBp = (sh: FuncShape, t: number) => (sh.kind === 'pulse' ? pulseBp(sh, t) : t < sh.delay ? sh.delay : Infinity);
const shapeMax = (sh: FuncShape) => (sh.kind === 'pulse' ? (sh.period > 0 ? sh.period : Infinity) : sh.freq > 0 ? 1 / (20 * sh.freq) : Infinity);
abstract class VSrc extends Dev {
  tshift = 0;
  retune(key: string, nv: number, t: number) { this.tshift = retuneShift(this.p, this.tshift, key, nv, t); }
  nBranch = 1;
  abstract value(t: number): number;
  /** series resistance `rs` of a real source (0 = ideal): v(+) - v(-) - rs i = V */
  rs() { const v = Number(this.part.p?.rs); return isFinite(v) && v > 0 ? v : 0; }
  stampA(c: Ctx) {
    const a = row(this.n[0]), b = row(this.n[1]), r = this.br;
    at(c, a, r, 1); at(c, r, a, 1); at(c, b, r, -1); at(c, r, b, -1);
    const rs = this.rs();
    if (rs) at(c, r, r, -rs);
  }
  stampZ(c: Ctx) { c.z[this.br] += this.value(c.t + this.tshift); }
  accept(c: Ctx) { const i = c.x[this.br]; this.pinI[0] = i; this.pinI[1] = -i; }
  /** the wave's own corner after its local time u (none for a DC source) */
  waveBp(_u: number): number { return Infinity; }
  nextBreakpoint(t: number) { return this.waveBp(t + this.tshift) - this.tshift; }
}
class Vdc extends VSrc { spec: ParamSpec = { v: { def: 5 } }; value() { return this.p.v; } }
// sine from `delay` on, holding its starting value before (Rust Wave::Sin)
const sinAt = (p: Record<string, number>, t: number) => p.theta
  ? p.offset + p.amp * Math.exp(-p.theta * Math.max(0, t - p.delay)) * Math.sin(2 * Math.PI * p.freq * Math.max(0, t - p.delay) + p.phase * Math.PI / 180)
  : p.offset + p.amp * Math.sin(2 * Math.PI * p.freq * Math.max(0, t - p.delay) + p.phase * Math.PI / 180);
const otherWave = (part: BscPart): string | null => { const w = part.p?.wave; return w === 'exp' || w === 'sffm' || w === 'am' ? w : null; };
/** sources.rs Wave breakpoints and step limits of a sine source: a sine's delay; an EXP's td1 and td2; SFFM / AM and a
 *  sine at 20 steps per period of their fastest frequency */
function sinBp(part: BscPart, p: Record<string, any>, u: number): number {
  const w = otherWave(part), q = part.p ?? {};
  if (w === 'exp') { const td1 = Math.max(0, Number(q.td1 ?? 0) || 0), td2 = Math.max(td1, q.td2 !== undefined ? Number(q.td2) : td1 + 1e-3); return td1 > u ? td1 : td2 > u ? td2 : Infinity; }
  if (w) return Infinity;
  return u < p.delay ? p.delay : Infinity;
}
function sinMax(part: BscPart, p: Record<string, any>): number {
  const w = otherWave(part), q = part.p ?? {}, f = (k: string, d: number) => (q[k] !== undefined && isFinite(Number(q[k])) ? Number(q[k]) : d);
  if (w === 'exp') return Infinity;
  if (w === 'sffm') { const fc = f('freq', 1e3); return fc > 0 ? 1 / (20 * Math.max(fc, f('fs', 100))) : Infinity; }
  if (w === 'am') { const fc = f('freq', 1e3); return fc > 0 ? 1 / (20 * Math.max(fc, f('fm', 100))) : Infinity; }
  return p.freq > 0 ? 1 / (20 * p.freq) : Infinity;
}
class Vsin extends VSrc {
  spec: ParamSpec = { amp: { def: 5 }, freq: { def: 50, min: 0 }, offset: { def: 0 }, phase: { def: 0 }, delay: { def: 0, min: 0 }, theta: { def: 0 } };
  value(t: number) { const w = otherWave(this.part); return w ? otherWaveAt(w, this.part.p ?? {}, t) : sinAt(this.p, t); }
  waveBp(u: number) { return sinBp(this.part, this.p, u); }
  maxStep() { return sinMax(this.part, this.p); }
}
function pulse(p: Record<string, number>, t: number) {
  const { v1, v2, delay, rise, fall, width, period } = p;
  if (t < delay) return v1;
  let u = t - delay;
  if (period > 0) u = u % period;
  if (u < rise) return v1 + (v2 - v1) * u / rise;
  if (u < rise + width) return v2;
  if (u < rise + width + fall) return v2 + (v1 - v2) * (u - rise - width) / fall;
  return v1;
}
class Vpulse extends VSrc {
  spec: ParamSpec = { v1: { def: 0 }, v2: { def: 5 }, delay: { def: 0, min: 0 }, rise: { def: 1e-9, gt: 0 }, fall: { def: 1e-9, gt: 0 }, width: { def: 5e-6, min: 0 }, period: { def: 1e-5, gt: 0 } };
  value(t: number) { return pulse(this.p, t); }
  waveBp(u: number) { return pulseBp(this.p as any, u); }
  maxStep() { return this.p.period; }
}
// function generator: the waveform comes from engine/funcgen.ts (shared with the inspector preview and the Rust engine)
const FUNC_SPEC = (current: boolean): ParamSpec => ({
  wave: { def: 'square', str: true }, levels: { def: 'from0', str: true }, freq: { def: 1e3, gt: 0 },
  [current ? 'ipp' : 'vpp']: { def: current ? 2e-3 : 5 }, offset: { def: 0 }, duty: { def: 0.5, min: 0 },
  rise: { def: 1e-9, min: 0 }, fall: { def: 1e-9, min: 0 }, phase: { def: 0 }, delay: { def: 0, min: 0 },
});
// plain wire: an inductor with series resistance, both from the geometry (engine/wiregeom.ts = Rust wireseg.rs)
class Wireseg extends Ind {
  spec: ParamSpec = { len: { def: 1, gt: 0 }, mm2: { def: undefined }, awg: { def: undefined }, d: { def: undefined }, material: { def: 'cu', str: true }, temp: { def: 20 }, l: { def: 1e-6 }, dcr: { def: 0 }, ic: { def: undefined } };
  setup() { const g = wireGeom(this.part.p ?? {}); if (g.ok) { this.p.l = g.l; this.p.dcr = g.r; } super.setup(); }
}
// rise / fall unset keep the generator's own defaults (sources.rs Wave::func: a square's 1 ns edges, a sawtooth's fall of
// period / 1000): the spec's 1 ns default made every sawtooth fall in 1 ns
class Vfunc extends VSrc {
  spec = FUNC_SPEC(false);
  private sh: FuncShape | null = null; private shp: unknown = null;
  // init() runs again after a live edit (the same p object): the shape is rebuilt then
  setup() { this.shp = null; }
  shape() { if (this.shp !== this.p) { this.shp = this.p; this.sh = funcShape({ ...this.part.p, ...this.p, wave: this.part.p?.wave, rise: this.part.p?.rise, fall: this.part.p?.fall }, this.part.variant); } return this.sh!; }
  value(t: number) { return shapeValue(this.shape(), t); }
  waveBp(u: number) { return shapeBp(this.shape(), u); }
  maxStep() { return shapeMax(this.shape()); }
}
function pwl(points: any, t: number): number {
  if (!Array.isArray(points) || !points.length) return 0;
  if (t <= points[0][0]) return +points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [t1, v1] = points[i];
    if (t <= t1) { const [t0, v0] = points[i - 1]; return t1 > t0 ? v0 + (v1 - v0) * (t - t0) / (t1 - t0) : v1; }
  }
  return +points[points.length - 1][1];
}
class Vpwl extends VSrc {
  spec: ParamSpec = { points: { def: [[0, 0]], str: true }, td: { def: 0 }, r: { def: undefined } };
  private list: [number, number][] = [[0, 0]];
  private rep: number | undefined;
  setup() {
    const a = Array.isArray(this.p.points) ? this.p.points.filter((q: any) => Array.isArray(q) && q.length >= 2).map((q: any) => [+q[0], +q[1]] as [number, number]) : [];
    this.list = a.length ? a.sort((x: [number, number], y: [number, number]) => x[0] - y[0]) : [[0, 0]];
    this.rep = pwlRepeat(this.list, this.p.r);
  }
  value(t: number) { return pwl(this.list, pwlLocal(t, this.list, +this.p.td || 0, this.rep)); }
  waveBp(u: number) { return pwlBp(this.list, +this.p.td || 0, this.rep, u); }
}
class Battery extends Dev {
  spec: ParamSpec = { v: { def: undefined }, r: { def: undefined }, soc: { def: undefined }, cells: { def: undefined }, capacity_ah: { def: 2, gt: 0 }, r1: { def: undefined }, c1: { def: undefined } };
  // without a chemistry (variant): a fixed `v` (3.7 V) behind `r` (Rust: a voltage source). With one, board.rs Battery: the
  // open-circuit voltage of the chemistry table (or the part's `ocv` curve) at the state of charge, which the current
  // moves (capacity_ah), behind r and the polarisation network r1 || c1 (exact over a step); `v` pins the voltage.
  chem = false; r = 0.05; r1 = 0.02; c1 = 2000; capAs = 7200; soc = 0.8; socParam: number | undefined = undefined; vFixed: number | null = null;
  vp = 0; iAcc = 0; gLast = 0; emfLast = 0;
  setup() {
    const { v, soc, cells, r } = this.p, variant = this.part.variant;
    this.chem = variant !== undefined;
    this.r = Math.max(1e-4, r ?? batR(variant));
    if (!this.chem) { this.p.v = batteryVoc(variant, { v, soc, cells, ocv: this.part.p?.ocv }).v; this.p.r = this.r; return; }
    this.r1 = Math.max(0, this.p.r1 ?? 0.02); this.c1 = Math.max(0, this.p.c1 ?? 2000);
    this.capAs = this.p.capacity_ah * 3600;
    this.vFixed = v !== undefined && v !== null && v !== '' ? Number(v) : null;
    // a live edit of another key keeps the charge (board.rs update: only an edited soc sets it)
    const sp = soc ?? 0.8;
    if (sp !== this.socParam) { this.socParam = sp; this.soc = Math.min(1, Math.max(0, sp)); }
  }
  ocv(s: number) {
    if (this.vFixed !== null) return this.vFixed;
    const { cells } = this.p;
    return batteryVoc(this.part.variant, { soc: Math.min(1, Math.max(0, s)), cells, ocv: this.part.p?.ocv }).v;
  }
  decay(h: number) { const tau = this.r1 * this.c1; return h > 0 && tau > 0 ? Math.exp(-h / tau) : 0; }
  ge(c: Ctx) { const e = c.dc ? 0 : this.decay(c.dt); return [1 / (this.r + this.r1 * (1 - e)), e]; }
  // Norton equivalent: emf / r in parallel with r
  stampA(c: Ctx) { stG(c, this.n[0], this.n[1], this.chem ? this.ge(c)[0] : 1 / this.p.r); }
  stampZ(c: Ctx) {
    if (!this.chem) { stI(c, this.n[1], this.n[0], this.p.v / this.p.r); return; }
    const [g, e] = this.ge(c), emf = this.ocv(this.soc) + this.vp * e;
    this.gLast = g; this.emfLast = emf;
    stI(c, this.n[1], this.n[0], g * emf);
  }
  accept(c: Ctx) {
    if (!this.chem) { const i = (nv(c, this.n[0]) - nv(c, this.n[1]) - this.p.v) / this.p.r; this.pinI[0] = i; this.pinI[1] = -i; return; }
    // current into + (charging positive), of the solution's branch
    const i = (nv(c, this.n[0]) - nv(c, this.n[1]) - this.emfLast) * this.gLast, h = c.dt;
    const e = c.dc ? 0 : this.decay(h);
    this.vp = this.vp * e + i * this.r1 * (1 - e);
    if (!c.dc && h > 0 && this.vFixed === null) this.soc = Math.min(1, Math.max(0, this.soc + 0.5 * (i + this.iAcc) * h / this.capAs));
    this.iAcc = i;
    this.pinI[0] = i; this.pinI[1] = -i;
  }
  save() { return [this.soc, this.iAcc, this.vp]; }
  restore(s: any) { if (Array.isArray(s) && s.length >= 3) { [this.soc, this.iAcc, this.vp] = s; } }
  extra() { return this.chem ? { soc: this.soc } : null; }
}
abstract class ISrc extends Dev {
  tshift = 0;
  retune(key: string, nv: number, t: number) { this.tshift = retuneShift(this.p, this.tshift, key, nv, t); }
  abstract value(t: number): number;
  cur = 0;
  /** parallel (output) resistance `rp` of a real current source (0 = ideal) */
  rp() { const v = Number(this.part.p?.rp); return isFinite(v) && v > 0 ? v : 0; }
  stampA(c: Ctx) { const rp = this.rp(); if (rp) stG(c, this.n[0], this.n[1], 1 / rp); }
  // current leaves the + pin into the circuit: flows - -> + inside the source
  stampZ(c: Ctx) { this.cur = this.value(c.t + this.tshift); stI(c, this.n[1], this.n[0], this.cur); }
  waveBp(_u: number): number { return Infinity; }
  nextBreakpoint(t: number) { return this.waveBp(t + this.tshift) - this.tshift; }
  accept(c: Ctx) {
    const rp = this.rp(), ig = rp ? (nv(c, this.n[0]) - nv(c, this.n[1])) / rp : 0;
    this.pinI[0] = ig ? -this.cur + ig : -this.cur; this.pinI[1] = ig ? this.cur - ig : this.cur;
  }
}
class Idc extends ISrc { spec: ParamSpec = { i: { def: 1e-3 } }; value() { return this.p.i; } }
class Isin extends ISrc {
  spec: ParamSpec = { amp: { def: 1e-3 }, freq: { def: 50, min: 0 }, offset: { def: 0 }, phase: { def: 0 }, delay: { def: 0, min: 0 }, theta: { def: 0 } };
  value(t: number) { const w = otherWave(this.part); return w ? otherWaveAt(w, this.part.p ?? {}, t, true) : sinAt(this.p, t); }
  waveBp(u: number) { return sinBp(this.part, this.p, u); }
  maxStep() { return sinMax(this.part, this.p); }
}
class Vsquare extends VSrc {
  spec: ParamSpec = { vlo: { def: 0 }, vhi: { def: 5 }, freq: { def: 1e3, gt: 0 }, duty: { def: 0.5, min: 0 }, rise: { def: 1e-9, min: 0 }, fall: { def: 1e-9, min: 0 }, delay: { def: 0, min: 0 } };
  private sh: FuncShape | null = null; private shp: unknown = null;
  // rise / fall unset keep the 1 ns edge (the spec's default would otherwise count as set); init() runs again after a live edit
  setup() { this.shp = null; }
  shape() { if (this.shp !== this.p) { this.shp = this.p; this.sh = squareShape({ ...this.p, rise: this.part.p?.rise, fall: this.part.p?.fall }); } return this.sh!; }
  value(t: number) { return shapeValue(this.shape(), t); }
  waveBp(u: number) { return shapeBp(this.shape(), u); }
  maxStep() { return shapeMax(this.shape()); }
}
class Ifunc extends ISrc {
  spec = FUNC_SPEC(true);
  private sh: FuncShape | null = null; private shp: unknown = null;
  // init() runs again after a live edit (the same p object): the shape is rebuilt then
  setup() { this.shp = null; }
  shape() { if (this.shp !== this.p) { this.shp = this.p; this.sh = funcShape({ ...this.part.p, ...this.p, wave: this.part.p?.wave, rise: this.part.p?.rise, fall: this.part.p?.fall }, this.part.variant, true); } return this.sh!; }
  value(t: number) { return shapeValue(this.shape(), t); }
  waveBp(u: number) { return shapeBp(this.shape(), u); }
  maxStep() { return shapeMax(this.shape()); }
}
/** output limits of a controlled source (keys `lo` / `hi`: vmin vmax, or imin imax); null when it sets neither */
function outLimits(sp: Record<string, any>, lo: string, hi: string): [number, number] | null {
  const has = (k: string) => sp[k] !== undefined && sp[k] !== null && sp[k] !== '' && isFinite(Number(sp[k]));
  if (!has(lo) && !has(hi)) return null;
  const a = has(lo) ? Number(sp[lo]) : -Infinity, b = has(hi) ? Number(sp[hi]) : Infinity;
  return [Math.min(a, b), Math.max(a, b)];
}
class Vcvs extends Dev {
  spec: ParamSpec = { gain: { def: 1 } };
  nBranch = 1;
  lim: [number, number] | null = null; sat = 0;
  setup() { this.lim = outLimits(this.part.p ?? {}, 'vmin', 'vmax'); this.nl = this.iter = !!this.lim; }
  stampA(c: Ctx) {
    const [p, m, cp, cm] = this.n.map(row), r = this.br, g = this.p.gain;
    at(c, p, r, 1); at(c, m, r, -1);
    at(c, r, p, 1); at(c, r, m, -1);
    if (!this.lim) { at(c, r, cp, -g); at(c, r, cm, g); }
  }
  // limited: the gain terms (in range) or the bound (saturated) are chosen from the last iterate
  stampNL(c: Ctx) {
    const [, , cp, cm] = this.n.map(row), g = this.p.gain;
    if (this.sat === 0) { at(c, this.br, cp, -g); at(c, this.br, cm, g); } else c.z[this.br] += this.sat > 0 ? this.lim![1] : this.lim![0];
  }
  update(c: Ctx) {
    const lin = this.p.gain * (nv(c, this.n[2]) - nv(c, this.n[3]));
    const s = lin > this.lim![1] ? 1 : lin < this.lim![0] ? -1 : 0, d = s !== this.sat ? 1 : 0;
    this.sat = s;
    return d;
  }
  accept(c: Ctx) { const i = c.x[this.br]; this.pinI = [i, -i, 0, 0]; }
}
class Vccs extends Dev {
  spec: ParamSpec = { gm: { def: 1e-3 } };
  lim: [number, number] | null = null; sat = 0;
  setup() { this.lim = outLimits(this.part.p ?? {}, 'imin', 'imax'); this.nl = this.iter = !!this.lim; }
  stampA(c: Ctx) { if (!this.lim) stGm(c, this.n[0], this.n[1], this.n[2], this.n[3], this.p.gm); }
  stampNL(c: Ctx) {
    if (this.sat === 0) stGm(c, this.n[0], this.n[1], this.n[2], this.n[3], this.p.gm);
    else stI(c, this.n[0], this.n[1], this.sat > 0 ? this.lim![1] : this.lim![0]);
  }
  update(c: Ctx) {
    const lin = this.p.gm * (nv(c, this.n[2]) - nv(c, this.n[3]));
    const s = lin > this.lim![1] ? 1 : lin < this.lim![0] ? -1 : 0, d = s !== this.sat ? 1 : 0;
    this.sat = s;
    return d;
  }
  accept(c: Ctx) { let i = this.p.gm * (nv(c, this.n[2]) - nv(c, this.n[3])); if (this.lim) i = Math.min(this.lim[1], Math.max(this.lim[0], i)); this.pinI = [i, -i, 0, 0]; }
}
/** CCVS (H): V(+, −) = rt · I(sense); the sense port s+ -> s− is a 0 V branch (bs-engine sources.rs Ccvs). */
class Ccvs extends Dev {
  spec: ParamSpec = { rt: { def: 1000 } };
  nBranch = 2;
  stampA(c: Ctx) {
    const [p, m, sp, sm] = this.n.map(row), rs = this.br, ro = this.br + 1;
    at(c, sp, rs, 1); at(c, sm, rs, -1); at(c, rs, sp, 1); at(c, rs, sm, -1);
    at(c, p, ro, 1); at(c, m, ro, -1); at(c, ro, p, 1); at(c, ro, m, -1); at(c, ro, rs, -this.p.rt);
  }
  accept(c: Ctx) { const io = c.x[this.br + 1], is = c.x[this.br]; this.pinI = [io, -io, is, -is]; }
}
/** CCCS (F): gain · I(sense) flows into + through the part to − (as a VCCS); the sense port is a 0 V branch. */
class Cccs extends Dev {
  spec: ParamSpec = { gain: { def: 1 } };
  nBranch = 1;
  stampA(c: Ctx) {
    const [p, m, sp, sm] = this.n.map(row), rs = this.br, g = this.p.gain;
    at(c, sp, rs, 1); at(c, sm, rs, -1); at(c, rs, sp, 1); at(c, rs, sm, -1);
    at(c, p, rs, g); at(c, m, rs, -g);
  }
  accept(c: Ctx) { const is = c.x[this.br], i = this.p.gain * is; this.pinI = [i, -i, is, -is]; }
}
/* ------------------------------------------------------------ POLY sources (bs-engine devices/poly.rs) */
const SI: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, k: 1e3, meg: 1e6, g: 1e9, t: 1e12 };
/** The coefficients of a `poly` value: a list of numbers or text separated by spaces and commas (SI suffixes allowed). */
export function polyCoef(raw: unknown): number[] | null {
  const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,;]+/).filter(Boolean) : typeof raw === 'number' ? [raw] : null;
  if (!items) return null;
  const out: number[] = [];
  for (const it of items) {
    let v = typeof it === 'number' ? it : NaN;
    if (typeof it === 'string') { const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(meg|[fpnuµmkgt])?$/i.exec(it.trim()); if (m) v = parseFloat(m[1]) * (m[2] ? SI[m[2].toLowerCase()] : 1); }
    if (!isFinite(v)) return null;
    out.push(v);
  }
  return out;
}
/** Exponents of the first `count` monomials of `dim` variables in ngspice's order. */
function polyTerms(dim: number, count: number): number[][] {
  const exps = (n: number, d: number): number[][] => {
    if (n === 1) return [[d]];
    const out: number[][] = [];
    for (let e = d; e >= 0; e--) for (const r of exps(n - 1, d - e)) out.push([e, ...r]);
    return out;
  };
  const out: number[][] = [];
  for (let d = 0; out.length < count; d++) out.push(...exps(dim, d));
  return out.slice(0, count);
}
const polyWants = (sp: Record<string, any>) => sp.poly !== undefined && sp.poly !== null && String(sp.poly).trim() !== '';
/** E, G, F, H with `poly` coefficients of one to four controls (the extra controls are the extra pin pairs): the output is the
 *  polynomial of the control voltages (E, G) or sense currents (F, H), linearised at the last iterate. */
class PolySrc extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true;
  coef: number[] = [];
  terms: number[][] = [];
  dim = 1;
  xl: number[] = [];
  g: number[] = [];
  c0 = 0;
  setup() {
    const t = this.part.type;
    this.dim = Math.max(1, Math.min(4, Math.floor((this.n.length - 2) / 2)));
    this.coef = polyCoef(this.part.p?.poly) ?? [];
    this.terms = polyTerms(this.dim, this.coef.length);
    this.xl = new Array(this.dim).fill(0);
    this.g = new Array(this.dim).fill(0);
    this.nBranch = (t === 'vcvs' ? 1 : t === 'vccs' ? 0 : t === 'cccs' ? this.dim : this.dim + 1);
  }
  private sensed() { return this.part.type === 'ccvs' || this.part.type === 'cccs'; }
  private volt() { return this.part.type === 'vcvs' || this.part.type === 'ccvs'; }
  private ctl(c: Ctx, k: number) { return this.sensed() ? c.x[this.br + k] : nv(c, this.n[2 + 2 * k]) - nv(c, this.n[3 + 2 * k]); }
  private eval(x: number[]) {
    let f = 0; this.g.fill(0);
    this.coef.forEach((cf, i) => {
      const e = this.terms[i];
      let t = cf; for (let k = 0; k < this.dim; k++) t *= Math.pow(x[k], e[k]);
      f += t;
      for (let k = 0; k < this.dim; k++) {
        if (!e[k]) continue;
        let d = cf * e[k] * Math.pow(x[k], e[k] - 1);
        for (let j = 0; j < this.dim; j++) if (j !== k) d *= Math.pow(x[j], e[j]);
        this.g[k] += d;
      }
    });
    return f;
  }
  stampA(c: Ctx) {
    const [p, m] = this.n.map(row);
    const ro = this.sensed() ? this.br + this.dim : this.br;
    if (this.volt()) { at(c, p, ro, 1); at(c, m, ro, -1); at(c, ro, p, 1); at(c, ro, m, -1); }
    if (this.sensed()) for (let k = 0; k < this.dim; k++) {
      const sp = row(this.n[2 + 2 * k]), sm = row(this.n[3 + 2 * k]), rs = this.br + k;
      at(c, sp, rs, 1); at(c, sm, rs, -1); at(c, rs, sp, 1); at(c, rs, sm, -1);
    }
  }
  stampNL(c: Ctx) {
    const f = this.eval(this.xl);
    const c0 = f - this.g.reduce((s, gk, k) => s + gk * this.xl[k], 0);
    const [p, m] = this.n.map(row);
    const ro = this.sensed() ? this.br + this.dim : this.br;
    if (this.volt()) c.z[ro] += c0; else stI(c, this.n[0], this.n[1], c0);
    for (let k = 0; k < this.dim; k++) {
      const gk = this.g[k];
      if (this.sensed()) {
        const rs = this.br + k;
        if (this.volt()) at(c, ro, rs, -gk); else { at(c, p, rs, gk); at(c, m, rs, -gk); }
      } else {
        const cp = row(this.n[2 + 2 * k]), cn = row(this.n[3 + 2 * k]);
        if (this.volt()) { at(c, ro, cp, -gk); at(c, ro, cn, gk); } else { at(c, p, cp, gk); at(c, p, cn, -gk); at(c, m, cp, -gk); at(c, m, cn, gk); }
      }
    }
  }
  update(c: Ctx) {
    let d = 0;
    for (let k = 0; k < this.dim; k++) { const x = this.ctl(c, k); d = Math.max(d, Math.abs(x - this.xl[k]) - 1e-9 - 1e-6 * Math.abs(x)); this.xl[k] = x; }
    return d > 0 ? d : 0;
  }
  accept(c: Ctx) {
    const x = Array.from({ length: this.dim }, (_, k) => this.ctl(c, k));
    const f = this.eval(x);
    const i = this.volt() ? c.x[this.br + (this.sensed() ? this.dim : 0)] : f;
    this.pinI = this.n.map(() => 0);
    this.pinI[0] = i; this.pinI[1] = -i;
    if (this.sensed()) for (let k = 0; k < this.dim; k++) { this.pinI[2 + 2 * k] = x[k]; this.pinI[3 + 2 * k] = -x[k]; }
  }
}

/** y of a stored curve (array of [x, y], any order) at x: linear, flat beyond the ends (Rust devices/curve.rs `Curve::at`) */
function curveAt(raw: unknown, x: number): number {
  const pts = (Array.isArray(raw) ? raw : []).filter((q: any) => Array.isArray(q) && isFinite(+q[0]) && isFinite(+q[1])).map((q: any) => [+q[0], +q[1]] as [number, number]).sort((a, b) => a[0] - b[0]);
  if (!pts.length) return NaN;
  if (x <= pts[0][0]) return pts[0][1];
  if (x >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  let k = 1; while (pts[k][0] < x) k++;
  const [x0, y0] = pts[k - 1], [x1, y1] = pts[k];
  return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
}
/** the temperature factor of an output voltage: 1 + 1e-6 (tc dT + tc2 dT^2), times the voltage-against-temperature curve (ics.rs Vref::read) */
function tempFactor(p: any): number {
  const dt = (p.temp ?? 25) - (p.tnom ?? 25);
  let tf = p.tc || p.tc2 ? 1 + 1e-6 * ((p.tc ?? 0) * dt + (p.tc2 ?? 0) * dt * dt) : 1;
  if (Array.isArray(p.vt_curve) && p.vt_curve.length) { const a = curveAt(p.vt_curve, p.temp ?? 25), b = curveAt(p.vt_curve, p.tnom ?? 25); if (b && isFinite(a) && isFinite(b)) tf *= a / b; }
  return tf;
}
class Vref extends Dev {
  spec: ParamSpec = {
    v: { def: 2.5 }, rout: { def: 0.1, gt: 0 }, tc: { def: 0 }, tc2: { def: 0 }, temp: { def: 25 }, tnom: { def: 25 }, vt_curve: { def: undefined, str: true },
    zka: { def: undefined, gt: 0 }, iref: { def: 0 }, vkmin: { def: 1 }, ikmin: { def: 1e-5, gt: 0 }, ilim: { def: undefined, gt: 0 },
  };
  veff() { return this.p.v * tempFactor(this.p); }
  // shunt variant (TL431 style: cathode, anode, ref): it sinks cathode -> anode until ref - anode = v (Rust ics.rs
  // Vref::shunt_currents). It used to be a 2.5 V source from cathode to anode, ignoring the ref divider.
  shunt = false;
  vka = 0; vra = 0;
  setup() { this.shunt = this.part.variant === 'shunt' && this.n.length >= 3; this.nl = this.iter = this.shunt; }
  /** cathode -> anode current and its derivatives against vka and vra */
  ika(vka: number, vra: number): [number, number, number] {
    const gm = this.p.zka ? 1 / this.p.zka : 50, x = gm * (vra - this.veff()), w = this.p.ikmin;
    const ps = x <= 0 ? 0 : x < w ? (x * x) / (2 * w) : x - 0.5 * w, dps = x <= 0 ? 0 : x < w ? x / w : 1;
    const s = 1 / (1 + Math.exp(-(vka - this.p.vkmin) / 0.1)), ds = (s * (1 - s)) / 0.1;
    const e = Math.exp(Math.min(-vka / 0.0259, 80)), rev = 1e-12 * (e - 1), drev = (-1e-12 * e) / 0.0259;
    // cathode current limit: x / (1 + (x / ilim)^4)^(1/4), slope (1 + u)^(-5/4)
    let f = ps * s, df = 1;
    if (this.p.ilim) { const u = Math.pow(f / this.p.ilim, 4); f = f / Math.pow(1 + u, 0.25); df = Math.pow(1 + u, -1.25); }
    return [f + 1e-9 * vka - rev, df * ps * ds + 1e-9 - drev, df * dps * gm * s];
  }
  stampA(c: Ctx) { if (!this.shunt) stG(c, this.n[0], this.n[1], 1 / this.p.rout); }
  stampZ(c: Ctx) {
    if (!this.shunt) stI(c, this.n[1], this.n[0], this.veff() / this.p.rout);
    else if (this.p.iref) stI(c, this.n[2], this.n[1], this.p.iref); // the ref pin draws its bias current, out of the anode
  }
  stampNL(c: Ctx) {
    if (!this.shunt) return;
    const [k, a, r] = this.n, [i, gk, gr] = this.ika(this.vka, this.vra);
    stG(c, k, a, gk);
    stGm(c, k, a, r, a, gr);
    stI(c, k, a, i - gk * this.vka - gr * this.vra);
  }
  update(c: Ctx) {
    if (!this.shunt) return 0;
    const [k, a, r] = this.n;
    const vka = nv(c, k) - nv(c, a), vra = nv(c, r) - nv(c, a);
    // the reverse diode: limit the step like a junction
    const lim = vka < 0 ? pnjlim(-vka, -this.vka, 0.0259, 0.6) : vka;
    const nk = vka < 0 ? -lim : lim, d = Math.max(Math.abs(nk - this.vka), Math.abs(vra - this.vra));
    this.vka = nk; this.vra = vra;
    return d > 1e-6 + 1e-4 * Math.max(Math.abs(nk), Math.abs(vra)) ? d : 0;
  }
  accept(c: Ctx) {
    if (this.shunt) {
      const [k, a, r] = this.n, [i] = this.ika(nv(c, k) - nv(c, a), nv(c, r) - nv(c, a));
      this.pinI[0] = i; this.pinI[1] = -i - this.p.iref; this.pinI[2] = this.p.iref;
      return;
    }
    const i = (nv(c, this.n[0]) - nv(c, this.n[1]) - this.veff()) / this.p.rout; this.pinI[0] = i; this.pinI[1] = -i;
  }
  save() { return [this.vka, this.vra]; }
  restore(s: any) { if (Array.isArray(s)) [this.vka, this.vra] = s; }
}

/* ------------------------------------------------------------ junctions */
class Junction {
  is = 1e-14; nvt = VT; vcrit = 0.6; bv = Infinity;
  /** reverse current at v = -bv (SPICE IBV: the zener voltage is where the breakdown current reaches ibv) */
  ibv = 1e-3;
  vd = 0;
  set(is: number, n: number, bv: number, ibv = 1e-3) {
    this.is = is; this.nvt = n * VT; this.bv = bv; this.ibv = Math.max(is, ibv > 0 ? ibv : 1e-3);
    this.vcrit = this.nvt * Math.log(this.nvt / (Math.SQRT2 * is));
  }
  limit(vnew: number): number {
    let v = pnjlim(vnew, this.vd, this.nvt, this.vcrit);
    if (isFinite(this.bv) && v < -this.bv + 10 * this.nvt) {
      const vr = pnjlim(-(v + this.bv), -(this.vd + this.bv), this.nvt, this.vcrit);
      v = -(vr + this.bv);
    }
    return v;
  }
  /** current and conductance at v */
  ig(v: number): [number, number] {
    const e = Math.exp(Math.min(v / this.nvt, 80));
    let i = this.is * (e - 1), g = this.is * e / this.nvt;
    if (isFinite(this.bv)) {
      const eb = Math.exp(Math.min(-(v + this.bv) / this.nvt, 80));
      i -= this.ibv * eb; g += this.ibv * eb / this.nvt;
    }
    return [i, g + 1e-12];
  }
}
class Diode extends Dev {
  spec: ParamSpec = { is: { def: 1e-14, gt: 0 }, n: { def: 1, gt: 0 }, rs: { def: 0, min: 0 }, bv: { def: Infinity, gt: 0 }, ibv: { def: 1e-3 }, cj0: { def: 0 }, tt: { def: 0 } };
  nl = true; iter = true;
  j = new Junction();
  vlast = 0;
  /** datasheet reverse leakage `ir` (A): the Rust engine uses the recombination current ISR, flat in reverse; here the same flat
   *  current, smoothed over 3 Vt, as an extra junction branch */
  gleak = 0;
  setup() {
    const sp = this.part.p ?? {};
    let is = this.p.is;
    // datasheet Vf at a test current sets IS when it is not given (devices/semi/datasheet.rs); the LED does its own in Led.setup
    if (this.part.type === 'diode' && sp.is === undefined && sp.js === undefined && Number(sp.vf) > 0) {
      const it = Number(sp.if_test) > 0 ? Number(sp.if_test) : 0.01, vj = Number(sp.vf) - it * (this.p.rs || 0);
      if (vj > 0) is = it / (Math.exp(vj / (this.p.n * VT)) - 1);
    }
    this.gleak = this.part.type === 'diode' && Number(sp.ir) > 0 ? Number(sp.ir) : 0;
    this.j.set(is, this.p.n, this.p.bv, this.p.ibv);
    this.nInternal = this.p.rs > 0 ? 1 : 0;
    // junction charge (semi/diode.rs, SPICE): depletion cjo, vj, m with the linear extension above fc vj, diffusion tt i(v)
    const num = (k: string[], d: number) => { for (const x of k) { const v = Number(sp[x]); if (sp[x] !== undefined && sp[x] !== null && isFinite(v)) return v; } return d; };
    this.cjo = Math.max(0, num(['cjo', 'cj0', 'cj'], 0)); this.vjn = Math.max(0.01, num(['vj', 'pb'], 1));
    this.mj = Math.min(0.9, Math.max(0.01, num(['m', 'mj'], 0.5))); this.fcj = Math.min(0.95, Math.max(0, num(['fc'], 0.5)));
    this.tt = Math.max(0, Number(this.p.tt) || 0);
  }
  /** the junction capacitance and transit time (D49: without them a bridge's AC nodes, held only by the reverse-biased
   *  junctions, sat 38 to 41 % of their range away from the WASM engine's) */
  cjo = 0; vjn = 1; mj = 0.5; fcj = 0.5; tt = 0;
  qs = new JCapState();
  /** junction charge and capacitance at v */
  qc(v: number): [number, number] {
    let q = 0, cap = 0;
    if (this.cjo > 0) {
      const { vjn: vj, mj: m, fcj: fc, cjo } = this;
      if (v < fc * vj) { const a = 1 - v / vj; q = cjo * vj / (1 - m) * (1 - Math.pow(a, 1 - m)); cap = cjo * Math.pow(a, -m); }
      else {
        const f1 = vj / (1 - m) * (1 - Math.pow(1 - fc, 1 - m)), f2 = Math.pow(1 - fc, 1 + m), f3 = 1 - fc * (1 + m), v0 = fc * vj;
        q = cjo * (f1 + (f3 * (v - v0) + m / (2 * vj) * (v * v - v0 * v0)) / f2); cap = cjo / f2 * (f3 + m * v / vj);
      }
    }
    if (this.tt > 0) { const [i, g] = this.j.ig(v); q += this.tt * i; cap += this.tt * g; }
    return [q, cap];
  }
  hasQ() { return this.cjo > 0 || this.tt > 0; }
  ja() { return this.nInternal ? this.internal[0] : this.n[0]; }
  stampA(c: Ctx) {
    if (this.nInternal) stG(c, this.n[0], this.internal[0], 1 / this.p.rs);
  }
  stampNL(c: Ctx) {
    const [i, g] = this.j.ig(this.j.vd);
    if (this.gleak) {
      // -ir (1 - exp(v / 3 vt)) for v < 0
      const v = Math.min(0, this.j.vd), e = Math.exp(v / (3 * this.j.nvt)), il = -this.gleak * (1 - e), gl = this.gleak * e / (3 * this.j.nvt);
      stG(c, this.ja(), this.n[1], gl);
      stI(c, this.ja(), this.n[1], il - gl * this.j.vd);
    }
    stG(c, this.ja(), this.n[1], g);
    stI(c, this.ja(), this.n[1], i - g * this.j.vd);
    if (this.hasQ()) {
      const [q, cap] = this.qc(this.j.vd), k = this.qs.k(c);
      stG(c, this.ja(), this.n[1], k * cap);
      stI(c, this.ja(), this.n[1], k * q + this.qs.hist(c, this.qc(this.qs.v)[0]) - k * cap * this.j.vd);
    }
  }
  update(c: Ctx) {
    const vnew = nv(c, this.ja()) - nv(c, this.n[1]);
    const lim = this.j.limit(vnew);
    const d = Math.abs(lim - this.j.vd);
    this.vlast = d;
    this.j.vd = lim;
    return d > 1e-6 + 1e-4 * Math.abs(lim) ? d : 0;
  }
  accept(c: Ctx) {
    const v = nv(c, this.ja()) - nv(c, this.n[1]);
    const [i0] = this.j.ig(v);
    let i = this.gleak ? i0 - this.gleak * (1 - Math.exp(Math.min(0, v) / (3 * this.j.nvt))) : i0;
    if (this.hasQ()) { this.qs.accept(c, this.qc(v)[0], this.qc(this.qs.v)[0], v); i += this.qs.i; }
    this.pinI[0] = i; this.pinI[1] = -i;
  }
  save() { return this.hasQ() ? [this.j.vd, this.qs.v, this.qs.i] : this.j.vd; }
  restore(s: any) { if (typeof s === 'number') this.j.vd = s; else if (Array.isArray(s)) { this.j.vd = s[0]; this.qs.v = s[1]; this.qs.i = s[2]; } }
  nlDesc(c: Ctx) { return `anode ${nv(c, this.n[0]).toFixed(3)} V, cathode ${nv(c, this.n[1]).toFixed(3)} V`; }
}
/** LED IS, N, RS by colour when not set (about 1.9 / 2.0 / 2.2 / 3.2 V at 20 mA; Rust DiodeModel::from_part). */
function ledDefaults(color: unknown): [number, number, number] {
  switch (String(color ?? 'red').toLowerCase()) {
    case 'orange': case 'yellow': case 'amber': return [1e-19, 1.9, 2];
    case 'green': return [1e-20, 2.0, 2];
    case 'blue': case 'white': case 'uv': case 'violet': case 'pink': return [1e-22, 2.6, 2];
    case 'ir': case 'infrared': return [1e-16, 1.6, 1];
    default: return [1e-18, 1.9, 2];
  }
}
class Led extends Diode {
  spec: ParamSpec = { is: { def: 1e-18, gt: 0 }, n: { def: 1.9, gt: 0 }, rs: { def: 2, min: 0 }, color: { def: 'red', str: true }, bv: { def: Infinity, gt: 0 } };
  setup() {
    // a white or blue LED is not a red one: the colour picks the defaults of the parameters left unset
    const [is, n, rs] = ledDefaults(this.p.color), src = this.part.p || {};
    const unset = (k: string) => src[k] === undefined || src[k] === null || src[k] === '';
    if (unset('is')) this.p.is = is;
    if (unset('n')) this.p.n = n;
    if (unset('rs')) this.p.rs = rs;
    // datasheet Vf at a test current, or the IV curve, sets IS (and N) when IS is not given (devices/semi/datasheet.rs)
    if (unset('is') && unset('js')) {
      const rsv = Number(this.p.rs) || 0;
      const pts = pcurveOf(src, 'iv').filter(q => q[1] > 0).map(q => [q[0] - q[1] * rsv, Math.log(q[1])]);
      if (pts.length >= 2) {
        const nn = pts.length, mx = pts.reduce((a, q) => a + q[0], 0) / nn, my = pts.reduce((a, q) => a + q[1], 0) / nn;
        if (!unset('n')) this.p.is = Math.exp(pts.reduce((a, q) => a + q[1] - q[0] / (this.p.n * VT), 0) / nn);
        else {
          const sxx = pts.reduce((a, q) => a + (q[0] - mx) ** 2, 0), sxy = pts.reduce((a, q) => a + (q[0] - mx) * (q[1] - my), 0);
          if (sxx > 0 && sxy > 0) { const b = sxy / sxx; this.p.n = 1 / (b * VT); this.p.is = Math.exp(my - b * mx); }
        }
      } else if (Number(src.vf) > 0) {
        const it = Number(src.if_test) > 0 ? Number(src.if_test) : 0.02, vj = Number(src.vf) - it * rsv;
        if (vj > 0) this.p.is = it / (Math.exp(vj / (this.p.n * VT)) - 1);
      }
    }
    super.setup();
  }
}

/** ngspice bjtload.c jdiode as bs-engine bjt.rs: exponential above -3 nVt, the cubic reverse tail below. */
function bjtDiode(v: number, is: number, vtn: number): [number, number] {
  if (v >= -3 * vtn) { const e = Math.exp(Math.min(v / vtn, 80)); return [is * (e - 1), is * e / vtn]; }
  let a = 3 * vtn / (v * Math.E); a = a * a * a;
  return [-is * (1 + a), is * 3 * a / v];
}
/** Depletion charge and capacitance of a junction (bjt.rs: SPICE with the linear extension above fc pot). */
function depletion(v: number, cz: number, pot: number, mj: number, fc: number): [number, number] {
  if (!(cz > 0)) return [0, 0];
  const fv = fc * pot;
  if (v < fv) { const arg = 1 - v / pot, sarg = Math.exp(-mj * Math.log(arg)); return [pot * cz * (1 - arg * sarg) / (1 - mj), cz * sarg]; }
  const f1 = pot * (1 - Math.pow(1 - fc, 1 - mj)) / (1 - mj), f2 = Math.pow(1 - fc, 1 + mj), f3 = 1 - fc * (1 + mj);
  return [cz * f1 + cz / f2 * (f3 * (v - fv) + (mj / (2 * pot)) * (v * v - fv * fv)), cz / f2 * (f3 + mj * v / pot)];
}
class Bjt extends Dev {
  // The Gummel-Poon subset of the Rust engine (devices/semi/bjt.rs, ngspice bjtload.c) at the nominal temperature:
  // IS, BF, BR, NF, NR, VAF, VAR, IKF, IKR, ISE / NE, ISC / NC, RB, RE, RC, depletion charges CJE / VJE / MJE and
  // CJC / VJC / MJC with FC, transit times TF and TR, gmin across both junctions. The JS model before had no Early
  // effect, no high injection, no series resistances and constant junction capacitances (VAF is set on 90 of the 106
  // example transistors).
  spec: ParamSpec = {
    is: { def: 1e-14, gt: 0 }, bf: { def: 100, gt: 0 }, br: { def: 1, gt: 0 }, nf: { def: 1, gt: 0 }, nr: { def: 1, gt: 0 },
    vaf: { def: Infinity, gt: 0 }, var: { def: Infinity, gt: 0 }, ikf: { def: Infinity, gt: 0 }, ikr: { def: Infinity, gt: 0 },
    ise: { def: 0, min: 0 }, ne: { def: 1.5, gt: 0 }, isc: { def: 0, min: 0 }, nc: { def: 2, gt: 0 },
    rb: { def: 0, min: 0 }, re: { def: 0, min: 0 }, rc: { def: 0, min: 0 },
    cje: { def: 0, min: 0 }, vje: { def: 0.75, gt: 0 }, mje: { def: 0.33, min: 0 }, cjc: { def: 0, min: 0 }, vjc: { def: 0.75, gt: 0 }, mjc: { def: 0.33, min: 0 },
    fc: { def: 0.5, min: 0 }, tf: { def: 0, min: 0 }, tr: { def: 0, min: 0 },
  };
  nl = true; iter = true;
  pol = 1;
  be = new Junction(); bc = new Junction();
  cbe = new JCapState(); cbc = new JCapState();
  ivaf = 0; ivar = 0; iikf = 0; iikr = 0;
  /** charges at the last accepted point (polarity frame) */
  qprev: [number, number] = [0, 0];
  setup() {
    this.pol = this.part.type === 'pnp' ? -1 : 1;
    const inv = (x: number) => (Number.isFinite(x) && x !== 0 && Math.abs(x) < 1e30 ? 1 / x : 0);
    this.ivaf = inv(this.p.vaf); this.ivar = inv(this.p.var); this.iikf = inv(this.p.ikf); this.iikr = inv(this.p.ikr);
    this.p.fc = Math.min(this.p.fc, 0.9999);
    this.be.set(this.p.is, this.p.nf, Infinity); this.bc.set(this.p.is, this.p.nr, Infinity);
    this.nInternal = (this.p.rc > 0 ? 1 : 0) + (this.p.rb > 0 ? 1 : 0) + (this.p.re > 0 ? 1 : 0);
  }
  /** the intrinsic collector, base and emitter (internal nodes behind RC, RB, RE) */
  nodes(): [number, number, number] {
    let k = 0;
    const c = this.p.rc > 0 ? this.internal[k++] : this.n[0];
    const b = this.p.rb > 0 ? this.internal[k++] : this.n[1];
    const e = this.p.re > 0 ? this.internal[k++] : this.n[2];
    return [c, b, e];
  }
  /** bjt.rs eval: collector and base currents, their derivatives and the charges at the junction voltages (polarity frame) */
  op(vbe: number, vbc: number) {
    const p = this.p, gmin = 1e-12;
    const [cbe, gbe] = bjtDiode(vbe, p.is, p.nf * VT);
    let [cben, gben] = p.ise > 0 ? bjtDiode(vbe, p.ise, p.ne * VT) : [0, 0];
    gben += gmin; cben += gmin * vbe;
    const [cbc, gbc] = bjtDiode(vbc, p.is, p.nr * VT);
    let [cbcn, gbcn] = p.isc > 0 ? bjtDiode(vbc, p.isc, p.nc * VT) : [0, 0];
    gbcn += gmin; cbcn += gmin * vbc;
    const q1 = 1 / (1 - this.ivaf * vbc - this.ivar * vbe);
    let qb: number, dqbdve: number, dqbdvc: number;
    if (this.iikf === 0 && this.iikr === 0) { qb = q1; dqbdve = q1 * qb * this.ivar; dqbdvc = q1 * qb * this.ivaf; }
    else {
      const q2 = this.iikf * cbe + this.iikr * cbc, arg = Math.max(1 + 4 * q2, 0), sq = arg !== 0 ? Math.sqrt(arg) : 1;
      qb = q1 * (1 + sq) / 2;
      dqbdve = q1 * (qb * this.ivar + this.iikf * gbe / sq); dqbdvc = q1 * (qb * this.ivaf + this.iikr * gbc / sq);
    }
    const cc = (cbe - cbc) / qb - cbc / p.br - cbcn, cb = cbe / p.bf + cben + cbc / p.br + cbcn;
    const gpi = gbe / p.bf + gben, gmu = gbc / p.br + gbcn;
    const go = (gbc + (cbe - cbc) * dqbdvc / qb) / qb, gm = (gbe - (cbe - cbc) * dqbdve / qb) / qb - go;
    // charges: transit (TF on the forward current over qb, TR on the reverse) and depletion
    let qde = 0, cde = 0;
    if (p.tf > 0) { if (vbe > 0) { qde = p.tf * cbe / qb; cde = p.tf * (gbe - cbe / qb * dqbdve) / qb; } else { qde = p.tf * cbe; cde = p.tf * gbe; } }
    const [qje, cje] = depletion(vbe, p.cje, p.vje, p.mje, p.fc), [qjc, cjc] = depletion(vbc, p.cjc, p.vjc, p.mjc, p.fc);
    return { cc, cb, gpi, gmu, gm, go, qbe: qde + qje, capbe: cde + cje, qbc: p.tr * cbc + qjc, capbc: p.tr * gbc + cjc };
  }
  hasQ() { return this.p.cje > 0 || this.p.cjc > 0 || this.p.tf > 0 || this.p.tr > 0; }
  stampA(c: Ctx) {
    const [ci, bi, ei] = this.nodes();
    if (this.p.rc > 0) stG(c, this.n[0], ci, 1 / this.p.rc);
    if (this.p.rb > 0) stG(c, this.n[1], bi, 1 / this.p.rb);
    if (this.p.re > 0) stG(c, this.n[2], ei, 1 / this.p.re);
  }
  stampNL(c: Ctx) {
    const [nc, nb, ne] = this.nodes(), P = this.pol;
    const vbe = this.be.vd, vbc = this.bc.vd;
    const o = this.op(vbe, vbc);
    const S = c.S, A = c.A;
    const add = (r: number, col: number, v: number) => { if (r > 0 && col > 0) A[(r - 1) * S + col - 1] += v; };
    // current into the part at `node` = sign P (I0 + dvbe (vbe - vbe0) + dvbc (vbc - vbc0)), vbe = P (Vb - Ve), vbc = P (Vb - Vc)
    const stampCur = (node: number, sign: number, I0: number, dvbe: number, dvbc: number) => {
      const ieq = I0 - dvbe * vbe - dvbc * vbc;
      add(node, nb, sign * (dvbe + dvbc));
      add(node, ne, sign * -dvbe);
      add(node, nc, sign * -dvbc);
      if (node > 0) c.z[node - 1] -= sign * P * ieq;
    };
    // charges: the integrated current k (q(v) - q_prev) + history, linearised at the junction voltage
    let ibe0 = 0, gbeq = 0, ibc0 = 0, gbcq = 0;
    if (this.hasQ()) {
      const k = this.cbe.k(c);
      ibe0 = k * o.qbe + this.cbe.hist(c, this.qprev[0]); gbeq = k * o.capbe;
      ibc0 = k * o.qbc + this.cbc.hist(c, this.qprev[1]); gbcq = k * o.capbc;
    }
    // collector: cc minus the b-c charge current; base: cb plus both charge currents; emitter: the rest
    stampCur(nc, 1, o.cc - ibc0, o.gm + o.go, -o.go - o.gmu - gbcq);
    stampCur(nb, 1, o.cb + ibe0 + ibc0, o.gpi + gbeq, o.gmu + gbcq);
    stampCur(ne, -1, o.cc + o.cb + ibe0, o.gm + o.go + o.gpi + gbeq, -o.go);
  }
  update(c: Ctx) {
    const [nc, nb, ne] = this.nodes(), P = this.pol;
    const vbe = this.be.limit(P * (nv(c, nb) - nv(c, ne)));
    const vbc = this.bc.limit(P * (nv(c, nb) - nv(c, nc)));
    const d = Math.max(Math.abs(vbe - this.be.vd), Math.abs(vbc - this.bc.vd));
    this.be.vd = vbe; this.bc.vd = vbc;
    return d > 1e-6 + 1e-4 * Math.abs(vbe) ? d : 0;
  }
  accept(c: Ctx) {
    const [nc, nb, ne] = this.nodes(), P = this.pol;
    const vbe = P * (nv(c, nb) - nv(c, ne)), vbc = P * (nv(c, nb) - nv(c, nc));
    const o = this.op(vbe, vbc);
    let ibe = 0, ibc = 0;
    if (this.hasQ()) {
      this.cbe.accept(c, o.qbe, this.qprev[0], vbe); this.cbc.accept(c, o.qbc, this.qprev[1], vbc);
      this.qprev = [o.qbe, o.qbc]; ibe = this.cbe.i; ibc = this.cbc.i;
    }
    // pin currents into the part (the series resistances carry the same currents)
    this.pinI = [P * (o.cc - ibc), P * (o.cb + ibe + ibc), -P * (o.cc + o.cb + ibe)];
  }
  save() { return [this.be.vd, this.bc.vd, this.cbe.v, this.cbe.i, this.cbc.v, this.cbc.i, this.qprev[0], this.qprev[1]]; }
  restore(s: any) {
    if (!Array.isArray(s)) return;
    this.be.vd = s[0]; this.bc.vd = s[1];
    if (s.length >= 6) [this.cbe.v, this.cbe.i, this.cbc.v, this.cbc.i] = s.slice(2, 6);
    if (s.length >= 8) this.qprev = [s[6], s[7]];
    else { const o = this.op(this.be.vd, this.bc.vd); this.qprev = [o.qbe, o.qbc]; }
  }
}

/** ngspice DEVfetlim / DEVlimvds (bs-engine num.rs fetlim, limvds; BSD-3). */
function fetlim(vnew: number, vold: number, vto: number): number {
  const vtsthi = Math.abs(2 * (vold - vto)) + 2, vtstlo = 0.5 * vtsthi + 2, vtox = vto + 3.5, delv = vnew - vold;
  let v = vnew;
  if (vold >= vto) {
    if (vold >= vtox) {
      if (delv <= 0) { if (vnew >= vtox) { if (-delv > vtstlo) v = vold - vtstlo; } else v = Math.max(vnew, vto + 2); }
      else if (delv >= vtsthi) v = vold + vtsthi;
    } else if (delv <= 0) v = Math.max(vnew, vto - 0.5);
    else v = Math.min(vnew, vto + 4);
  } else if (delv <= 0) { if (-delv > vtsthi) v = vold - vtsthi; }
  else { const vtemp = vto + 0.5; if (vnew <= vtemp) { if (delv > vtstlo) v = vold + vtstlo; } else v = vtemp; }
  return v;
}
function limvds(vnew: number, vold: number): number {
  if (vold >= 3.5) { if (vnew > vold) return Math.min(vnew, 3 * vold + 2); if (vnew < 3.5) return Math.max(vnew, 2); return vnew; }
  return vnew > vold ? Math.min(vnew, 4) : Math.max(vnew, -0.5);
}
class Mos extends Dev {
  spec: ParamSpec = { vto: { def: 2 }, kp: { def: 0.1, gt: 0 }, lambda: { def: 0.01, min: 0 }, bodyDiode: { def: 0 }, cgs: { def: 0 }, cgd: { def: 0 }, rds_on: { def: undefined } };
  nl = true; iter = true;
  pol = 1; vto = 2;
  vgs = 0; vds = 0;
  body = new Junction();
  hasBody = false;
  /** the fixed gate capacitances cgs and cgd (mos.rs cgs_ext / cgd_ext, Cap2 between the pins): they were in the spec but
   *  never stamped, so a gate behind a resistor switched with no delay and drew no charge current */
  ccgs = new JCapState(); ccgd = new JCapState();
  stampA(c: Ctx) {
    const [nd, ng, ns] = this.n;
    if (this.p.cgs > 0) stG(c, ng, ns, this.ccgs.k(c) * this.p.cgs);
    if (this.p.cgd > 0) stG(c, ng, nd, this.ccgd.k(c) * this.p.cgd);
  }
  stampZ(c: Ctx) {
    const [nd, ng, ns] = this.n;
    if (this.p.cgs > 0) stI(c, ng, ns, this.ccgs.hist(c, this.p.cgs * this.ccgs.v));
    if (this.p.cgd > 0) stI(c, ng, nd, this.ccgd.hist(c, this.p.cgd * this.ccgd.v));
  }
  setup() {
    this.pol = this.part.type === 'pmos' ? -1 : 1;
    const variant = this.part.variant;
    let vto = this.part.p && this.part.p.vto !== undefined ? this.p.vto : (this.pol > 0 ? 2 : -2);
    // datasheet Rds(on) at a gate voltage sets KP, also over a given KP (a placed part carries its preset's; the Rust
    // engine keeps that KP and puts the rest into RD, which this model has not), and with a second figure the threshold:
    // devices/semi/datasheet.rs
    const sp = this.part.p ?? {};
    if (Number(sp.rdson) > 0) {
      const r1 = Number(sp.rdson), v1 = Math.abs(Number(sp.vgs_rds) || 10), r2 = Number(sp.rdson2), v2 = Math.abs(Number(sp.vgs_rds2) || 4.5);
      let vt = sp.vto !== undefined ? Math.abs(this.p.vto) : NaN;
      if (isNaN(vt) && r2 > r1 && v1 > v2) { const v = (r1 * v1 - r2 * v2) / (r1 - r2); if (v > 0 && v < v2) { vt = v; vto = this.pol > 0 ? v : -v; } }
      const vth = isNaN(vt) ? 2 : vt;
      if (v1 > vth) this.p.kp = 1 / (r1 * (v1 - vth));
    }
    if (variant === 'dep') vto = -vto;
    this.vto = this.pol * vto; // normalised: positive for enhancement
    this.hasBody = !!this.p.bodyDiode || (variant === 'power' && (this.part.p?.bodyDiode ?? 1) !== 0);
    this.body.set(1e-12, 1, Infinity);
  }
  ids(vgs: number, vds: number): [number, number, number] {
    // normalised frame, vds >= 0 assumed handled by caller
    const vov = vgs - this.vto, k = this.p.kp, lam = this.p.lambda;
    if (vov <= 0) return [0, 0, 0];
    if (vds < vov) {
      const i = k * (vov * vds - vds * vds / 2) * (1 + lam * vds);
      const gm = k * vds * (1 + lam * vds);
      const gds = k * (vov - vds) * (1 + lam * vds) + k * (vov * vds - vds * vds / 2) * lam;
      return [i, gm, gds];
    }
    const i = k / 2 * vov * vov * (1 + lam * vds);
    return [i, k * vov * (1 + lam * vds), k / 2 * vov * vov * lam];
  }
  stampNL(c: Ctx) {
    const P = this.pol;
    let [nd, ng, ns] = this.n;
    let vgs = this.vgs, vds = this.vds;
    if (vds < 0) { [nd, ns] = [ns, nd]; vgs = vgs - vds; vds = -vds; }
    const [i, gm, gds] = this.ids(vgs, vds);
    // current i flows d -> s (normalised). Real: P*i from nd to ns.
    stG(c, nd, ns, gds + 1e-12);
    stGm(c, nd, ns, ng, ns, gm);
    stI(c, nd, ns, P * (i - gm * vgs - gds * vds));
    if (this.hasBody) {
      const [ib, gb] = this.body.ig(this.body.vd);
      // body diode anode = source (n-ch), cathode = drain
      const a = P > 0 ? this.n[2] : this.n[0], k = P > 0 ? this.n[0] : this.n[2];
      stG(c, a, k, gb); stI(c, a, k, ib - gb * this.body.vd);
    }
  }
  update(c: Ctx) {
    const P = this.pol, [nd, ng, ns] = this.n;
    let vgs = P * (nv(c, ng) - nv(c, ns)), vds = P * (nv(c, nd) - nv(c, ns));
    // ngspice's FET limiting as mos.rs does it (DEVfetlim on vgs or vgd, DEVlimvds on vds): the simple step limit before
    // let a CMOS full adder and a NOR latch built from transistors halt at an input edge (E_NEWTON, E_SINGULAR)
    let vgd = vgs - vds;
    const vgdo = this.vgs - this.vds, von = this.vto;
    if (this.vds >= 0) { vgs = fetlim(vgs, this.vgs, von); vds = vgs - vgd; vds = limvds(vds, this.vds); }
    else { vgd = fetlim(vgd, vgdo, von); vds = vgs - vgd; vds = -limvds(-vds, -this.vds); vgs = vgd + vds; }
    let d = Math.max(Math.abs(vgs - this.vgs), Math.abs(vds - this.vds));
    this.vgs = vgs; this.vds = vds;
    if (this.hasBody) {
      const vb = this.body.limit(P > 0 ? nv(c, this.n[2]) - nv(c, this.n[0]) : nv(c, this.n[0]) - nv(c, this.n[2]));
      d = Math.max(d, Math.abs(vb - this.body.vd));
      this.body.vd = vb;
    }
    return d > 1e-6 + 1e-4 * Math.abs(vds) ? d : 0;
  }
  accept(c: Ctx) {
    const P = this.pol, [nd, ng, ns] = this.n;
    let vgs = P * (nv(c, ng) - nv(c, ns)), vds = P * (nv(c, nd) - nv(c, ns));
    let sgn = 1;
    if (vds < 0) { vgs -= vds; vds = -vds; sgn = -1; }
    let id = P * sgn * this.ids(vgs, vds)[0];
    if (this.hasBody) {
      const vb = P > 0 ? nv(c, ns) - nv(c, nd) : nv(c, nd) - nv(c, ns);
      const ib = this.body.ig(vb)[0];
      id -= P * ib;
    }
    let igs = 0, igd = 0;
    if (this.p.cgs > 0) { const v = nv(c, ng) - nv(c, ns); this.ccgs.accept(c, this.p.cgs * v, this.p.cgs * this.ccgs.v, v); igs = this.ccgs.i; }
    if (this.p.cgd > 0) { const v = nv(c, ng) - nv(c, nd); this.ccgd.accept(c, this.p.cgd * v, this.p.cgd * this.ccgd.v, v); igd = this.ccgd.i; }
    this.pinI = this.n.length > 3 ? [id - igd, igs + igd, -id - igs, 0] : [id - igd, igs + igd, -id - igs];
  }
  save() { return [this.vgs, this.vds, this.body.vd, this.ccgs.v, this.ccgs.i, this.ccgd.v, this.ccgd.i]; }
  restore(s: any) { if (Array.isArray(s)) { this.vgs = s[0]; this.vds = s[1]; this.body.vd = s[2]; if (s.length >= 7) [this.ccgs.v, this.ccgs.i, this.ccgd.v, this.ccgd.i] = s.slice(3, 7); } }
  nlDesc(c: Ctx) { return `drain ${nv(c, this.n[0]).toFixed(3)} V, gate ${nv(c, this.n[1]).toFixed(3)} V, source ${nv(c, this.n[2]).toFixed(3)} V`; }
}

/* ------------------------------------------------------------ JFET (semi/jfet.rs, ngspice jfet with the Parker-Skellern b) */
const J_CHARGE = 1.6021766208e-19, J_BOLTZ = 1.38064852e-23, J_KOQ = J_BOLTZ / J_CHARGE, J_CTOK = 273.15, J_REFTEMP = 27 + J_CTOK;
const expC = (x: number) => Math.exp(Math.min(x, 709));
class Jfet extends Dev {
  spec: ParamSpec = {
    vto: { def: undefined }, vt0: { def: undefined }, beta: { def: 1e-3 }, lambda: { def: 0 }, rd: { def: 0, min: 0 }, rs: { def: 0, min: 0 }, cgs: { def: 0, min: 0 }, cgd: { def: 0, min: 0 },
    pb: { def: 1 }, is: { def: 1e-14 }, n: { def: 1 }, fc: { def: 0.5 }, b: { def: 1 }, tcv: { def: 0 }, vtotc: { def: undefined }, bex: { def: 0 }, betatce: { def: undefined },
    xti: { def: undefined }, eg: { def: 1.11 }, area: { def: 1 }, mult: { def: 1 }, tnom: { def: undefined }, tref: { def: undefined }, temp: { def: undefined }, dtemp: { def: 0 },
  };
  nl = true; iter = true;
  ty = 1; vto = -2; fc = 0.5;
  T: any = {};
  vgs = -1; vgd = -1;
  qgs = new JFlux(); qgd = new JFlux();
  get dp() { return this.p.rd !== 0 ? this.internal[0] : this.n[0]; }
  get sp() { return this.p.rs !== 0 ? this.internal[this.p.rd !== 0 ? 1 : 0] : this.n[2]; }
  setup() {
    const p = this.p, pjf = this.part.type === 'pjf';
    this.ty = pjf ? -1 : 1;
    const v = p.vto ?? p.vt0 ?? (pjf ? 2 : -2);
    this.vto = pjf ? -v : v;
    this.fc = Math.min(p.fc, 0.95);
    this.nInternal = (p.rd !== 0 ? 1 : 0) + (p.rs !== 0 ? 1 : 0);
    // semi/jfet.rs temp_update (ngspice jfettemp.c)
    const tn = p.tnom ?? p.tref, tnom = tn !== undefined ? tn + J_CTOK : J_REFTEMP, temp = p.temp !== undefined ? p.temp + J_CTOK : J_REFTEMP + p.dtemp;
    const vtnom = J_KOQ * tnom, fact1 = tnom / J_REFTEMP, kt1 = J_BOLTZ * tnom;
    const egfet1 = 1.16 - (7.02e-4 * tnom * tnom) / (tnom + 1108);
    const arg1 = -egfet1 / (kt1 + kt1) + 1.1150877 / (J_BOLTZ * (J_REFTEMP + J_REFTEMP));
    const pbfact1 = -2 * vtnom * (1.5 * Math.log(fact1) + J_CHARGE * arg1);
    const pbo = (p.pb - pbfact1) / fact1, gmaold = (p.pb - pbo) / pbo, cjfact = 1 / (1 + 0.5 * (4e-4 * (tnom - J_REFTEMP) - gmaold));
    const xfc = Math.log(1 - this.fc), bfac = (1 - p.b) / (p.pb - this.vto);
    const vt = temp * J_KOQ, vtn = vt * p.n, fact2 = temp / J_REFTEMP, ratio1 = temp / tnom - 1;
    const tsat = p.xti !== undefined ? p.is * Math.exp(ratio1 * p.eg / vtn) * Math.pow(ratio1 + 1, p.xti) : p.is * Math.exp(ratio1 * p.eg / vtn);
    const kt = J_BOLTZ * temp, egfet = 1.16 - (7.02e-4 * temp * temp) / (temp + 1108);
    const arg = -egfet / (kt + kt) + 1.1150877 / (J_BOLTZ * (J_REFTEMP + J_REFTEMP));
    const pbfact = -2 * vt * (1.5 * Math.log(fact2) + J_CHARGE * arg), tpot = fact2 * pbo + pbfact;
    const gmanew = (tpot - pbo) / pbo, cjfact1 = 1 + 0.5 * (4e-4 * (temp - J_REFTEMP) - gmanew);
    this.T = {
      vt, tsat, tcgs: p.cgs * cjfact * cjfact1, tcgd: p.cgd * cjfact * cjfact1, tpot, cordep: this.fc * tpot,
      f1: tpot * (1 - Math.exp((1 - 0.5) * xfc)) / (1 - 0.5), f2: Math.exp((1 + 0.5) * xfc), f3: 1 - this.fc * (1 + 0.5),
      vcrit: vt * Math.log(vt / (Math.SQRT2 * tsat)),
      tthr: p.vtotc !== undefined ? this.vto + p.vtotc * (temp - tnom) : this.vto - p.tcv * (temp - tnom),
      tbeta: p.betatce !== undefined ? p.beta * Math.pow(1.01, p.betatce * (temp - tnom)) : p.beta * Math.pow(temp / tnom, p.bex), bfac,
    };
  }
  gateJ(v: number, gmin = 1e-12): [number, number] {
    const csat = this.T.tsat * this.p.area, vtn = this.T.vt * this.p.n;
    if (v < -3 * vtn) { let a = 3 * vtn / (v * Math.E); a = a * a * a; return [-csat * (1 + a) + gmin * v, csat * 3 * a / v + gmin]; }
    const e = expC(v / vtn);
    return [csat * (e - 1) + gmin * v, csat * e / vtn + gmin];
  }
  /** jfet.rs ids: (cdrain, gm, gds) */
  ids(vgs: number, vgd: number): [number, number, number] {
    const T = this.T, vds = vgs - vgd, vto = T.tthr, beta = T.tbeta * this.p.area, l = this.p.lambda, b = this.p.b;
    if (vds >= 0) {
      const vgst = vgs - vto;
      if (vgst <= 0) return [0, 0, 0];
      const betap = beta * (1 + l * vds);
      let bfac = T.bfac;
      if (vgst >= vds) {
        const apart = 2 * b + 3 * bfac * (vgst - vds), cpart = vds * (vds * (bfac * vds - b) + vgst * apart);
        return [betap * cpart, betap * vds * (apart + 3 * bfac * vgst), betap * (vgst - vds) * apart + beta * l * cpart];
      }
      bfac *= vgst;
      const cpart = vgst * vgst * (b + bfac);
      return [betap * cpart, betap * vgst * (2 * b + 3 * bfac), l * beta * cpart];
    }
    const vgdt = vgd - vto;
    if (vgdt <= 0) return [0, 0, 0];
    const betap = beta * (1 - l * vds);
    let bfac = T.bfac;
    if (vgdt + vds >= 0) {
      const apart = 2 * b + 3 * bfac * (vgdt + vds), cpart = vds * (-vds * (-bfac * vds - b) + vgdt * apart);
      const gm = betap * vds * (apart + 3 * bfac * vgdt);
      return [betap * cpart, gm, betap * (vgdt + vds) * apart - beta * l * cpart - gm];
    }
    bfac *= vgdt;
    const gm = -betap * vgdt * (2 * b + 3 * bfac), cpart = vgdt * vgdt * (b + bfac);
    return [-betap * cpart, gm, l * beta * cpart - gm];
  }
  /** jfet.rs charge: (q, capacitance) of a gate junction */
  charge(v: number, cz: number): [number, number] {
    const T = this.T, twop = T.tpot + T.tpot;
    if (v < T.cordep) { const sarg = Math.sqrt(1 - v / T.tpot); return [twop * cz * (1 - sarg), cz / sarg]; }
    const czf2 = cz / T.f2, fcpb2 = T.cordep * T.cordep;
    return [cz * T.f1 + czf2 * (T.f3 * (v - T.cordep) + (v * v - fcpb2) / (twop + twop)), czf2 * (T.f3 + v / twop)];
  }
  stampA(c: Ctx) {
    const a = this.p.area, m = this.p.mult;
    if (this.p.rd !== 0) stG(c, this.n[0], this.dp, m * a / this.p.rd);
    if (this.p.rs !== 0) stG(c, this.n[2], this.sp, m * a / this.p.rs);
  }
  stampNL(c: Ctx) {
    const ty = this.ty, m = this.p.mult, g = this.n[1], dp = this.dp, sp = this.sp, vgs = this.vgs, vgd = this.vgd, vds = vgs - vgd;
    let [cgs, ggs] = this.gateJ(vgs), [cgd, ggd] = this.gateJ(vgd);
    const [cdr, gm, gds] = this.ids(vgs, vgd);
    const [qs, capgs] = this.charge(vgs, this.T.tcgs * this.p.area), [qd, capgd] = this.charge(vgd, this.T.tcgd * this.p.area);
    const k = this.qgs.k(c), iqs = k * qs + this.qgs.hist(c), iqd = k * qd + this.qgd.hist(c);
    ggs += k * capgs; cgs += iqs; ggd += k * capgd; cgd += iqd;
    // the gate junctions (g -> source', g -> drain') and the channel (drain' -> source'), each linearised at the iterate
    stG(c, g, sp, m * ggs); stI(c, g, sp, m * ty * (cgs - ggs * vgs));
    stG(c, g, dp, m * ggd); stI(c, g, dp, m * ty * (cgd - ggd * vgd));
    stG(c, dp, sp, m * gds); stGm(c, dp, sp, g, sp, m * gm); stI(c, dp, sp, m * ty * (cdr - gm * vgs - gds * vds));
  }
  update(c: Ctx) {
    const ty = this.ty, g = nv(c, this.n[1]);
    let vgs = ty * (g - nv(c, this.sp)), vgd = ty * (g - nv(c, this.dp));
    const T = this.T;
    vgs = pnjlim(vgs, this.vgs, T.vt, T.vcrit); vgd = pnjlim(vgd, this.vgd, T.vt, T.vcrit);
    vgs = fetlim(vgs, this.vgs, T.tthr); vgd = fetlim(vgd, this.vgd, T.tthr);
    const d = Math.max(Math.abs(vgs - this.vgs), Math.abs(vgd - this.vgd));
    this.vgs = vgs; this.vgd = vgd;
    return d > 1e-6 + 1e-4 * Math.abs(vgs - vgd) ? d : 0;
  }
  accept(c: Ctx) {
    const ty = this.ty, m = this.p.mult, g = nv(c, this.n[1]);
    const vgs = ty * (g - nv(c, this.sp)), vgd = ty * (g - nv(c, this.dp));
    const [cgs] = this.gateJ(vgs), [cgd] = this.gateJ(vgd), [cdr] = this.ids(vgs, vgd);
    this.qgs.accept(c, this.charge(vgs, this.T.tcgs * this.p.area)[0]);
    this.qgd.accept(c, this.charge(vgd, this.T.tcgd * this.p.area)[0]);
    const id = m * ty * (cdr - cgd - this.qgd.v), ig = m * ty * (cgs + cgd + this.qgs.v + this.qgd.v);
    this.pinI = [id, ig, -id - ig];
  }
  save() { return [this.vgs, this.vgd, this.qgs.q, this.qgs.v, this.qgd.q, this.qgd.v]; }
  restore(s: any) { if (Array.isArray(s) && s.length >= 6) [this.vgs, this.vgd, this.qgs.q, this.qgs.v, this.qgd.q, this.qgd.v] = s; }
  nlDesc(c: Ctx) { return `drain ${nv(c, this.n[0]).toFixed(3)} V, gate ${nv(c, this.n[1]).toFixed(3)} V, source ${nv(c, this.n[2]).toFixed(3)} V`; }
}

/* ------------------------------------------------------------ analog ICs (behavioural) */
/** num.rs sigmoid, softplus, sclamp */
const sigmoid = (x: number) => (x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x)));
const softplus = (x: number) => (x > 30 ? x : x < -30 ? Math.exp(x) : Math.log1p(Math.exp(x)));
const sclamp = (x: number, lo: number, hi: number, w: number) => (hi <= lo ? 0.5 * (lo + hi) : smin2(smax2(x, lo, Math.min(w, 0.25 * (hi - lo))), hi, Math.min(w, 0.25 * (hi - lo))));
/** device.rs FdBlock: an N-node block stamped by its linearisation at the iterate (the Jacobian by forward differences).
 *  `f(v, out)` gives the current into the block at each node; returns the currents at v. */
function fdStamp(c: Ctx, nodes: number[], v: number[], f: (v: number[], out: number[]) => void): number[] {
  const n = nodes.length, i0 = new Array(n).fill(0), i1 = new Array(n).fill(0), jv = new Array(n).fill(0);
  f(v, i0);
  for (let col = 0; col < n; col++) {
    const cn = nodes[col];
    if (cn === 0) continue;
    const vc = v[col], d = 1e-6 * Math.max(Math.abs(vc), 1);
    v[col] = vc + d; i1.fill(0); f(v, i1); v[col] = vc;
    for (let r = 0; r < n; r++) {
      const j = (i1[r] - i0[r]) / d;
      if (j === 0) continue;
      const rn = nodes[r];
      if (rn > 0) c.A[(rn - 1) * c.S + cn - 1] += j;
      jv[r] += j * vc;
    }
  }
  for (let r = 0; r < n; r++) { const rn = nodes[r]; if (rn > 0) c.z[rn - 1] -= i0[r] - jv[r]; }
  return i0;
}
/** a node moved since the block was linearised there by more than the Rust engine's Newton tolerance (reltol 1e-3 of the
 *  larger value plus vntol 1 uV, engine.rs): this block has not converged yet */
function fdMoved(c: Ctx, nodes: number[], v: number[]): number {
  let d = 0;
  for (let k = 0; k < nodes.length; k++) { const x = nv(c, nodes[k]); d = Math.max(d, Math.abs(x - v[k]) / (1e-6 + 1e-3 * Math.max(Math.abs(x), Math.abs(v[k])))); }
  return d > 1 ? d : 0;
}
class OpAmp extends Dev {
  spec: ParamSpec = {
    gain: { def: 1e5, gt: 0 }, gbw: { def: 1e6, gt: 0 }, slew: { def: 1e6, gt: 0 }, vos: { def: 0 }, rail: { def: 0, min: 0 }, iq: { def: 1e-3, min: 0 }, rout: { def: 50, gt: 0 },
    // datasheet extras (Rust ics.rs OpampX): drift, bias, rejection, swing to each rail, short-circuit current, input range,
    // the second pole (pm) and the input capacitance. The noise is not in this engine.
    vos_tc: { def: 0 }, temp: { def: 25 }, tnom: { def: 25 }, ib: { def: 0 }, ios: { def: 0 }, cmrr_db: { def: undefined }, psrr_db: { def: undefined }, vs_nom: { def: 5 },
    rail_hi: { def: undefined, min: 0 }, rail_lo: { def: undefined, min: 0 }, isc: { def: undefined, gt: 0 }, icmr_hi: { def: undefined }, icmr_lo: { def: undefined },
    pm: { def: undefined }, cin: { def: undefined, min: 0 },
  };
  // ics.rs Opamp: a slew-limited transconductance ilim tanh(gain vd / ilim) into a dominant-pole node (1 ohm, gain / (2 pi gbw)
  // farad), an anti-windup soft clamp 0.2 V beyond the output range, a second pole node when pm is set, and the output
  // sclamp(pole, rail_lo, rail_hi) through rout (the supply current iq plus the load current from the rail that sources it).
  // One Newton stamp of the whole block by forward differences (FdBlock). (Before: a single-pole model whose slew and rail
  // limits switched the stamp to a fixed target, so the loop's slewing and saturation recovery were not the Rust engine's.)
  nl = true; iter = true;
  internalRails = true; sd = false; two = false; fp2 = 0; cpole = 1; ilim = 1; x = false;
  cap = new JCapState(); cap2 = new JCapState(); cinP = new JCapState(); cinN = new JCapState();
  lv: number[] = [];
  setup() {
    const p = this.p, sp = this.part.p ?? {};
    const has = (k: string) => sp[k] !== undefined && sp[k] !== null && sp[k] !== '';
    this.internalRails = this.n.length < 5;
    this.sd = this.part.variant === 'sd' && this.n.length >= 6;
    this.cpole = p.gain / (2 * Math.PI * p.gbw);
    this.ilim = p.slew * this.cpole;
    const pm = has('pm') ? Number(p.pm) : 90;
    this.two = has('pm') && pm > 0 && pm < 89.9;
    this.fp2 = this.two ? p.gbw / Math.tan((90 - pm) * Math.PI / 180) : 0;
    this.x = ['ib', 'ios', 'cmrr_db', 'psrr_db', 'isc', 'icmr_hi', 'icmr_lo', 'en', 'inoise'].some(has);
    this.nInternal = this.two ? 2 : 1;
  }
  get ni() { return this.internal[0]; }
  get ni2() { return this.internal[1]; }
  cin() { return this.p.cin > 0 ? this.p.cin : 0; }
  vnegNode() { return this.internalRails ? 0 : this.n[4]; }
  nodes(): number[] {
    const nd = this.internalRails ? this.n.slice(0, 3) : this.n.slice(0, 5);
    if (this.sd) nd.push(this.n[5]);
    nd.push(this.ni);
    if (this.two) nd.push(this.ni2);
    return nd;
  }
  vos() { const p = this.p, sp = this.part.p ?? {}; return p.vos + (sp.vos_tc !== undefined ? p.vos_tc * 1e-6 * (p.temp - p.tnom) : 0); }
  /** ics.rs Opamp::currents: currents into [in+, in-, out, (v+, v-), (en), pole, (pole2)] at v */
  currents(v: number[], i: number[]) {
    const p = this.p, sp = this.part.p ?? {};
    const [vp, vn, vo] = v;
    const [vpos, vneg] = this.internalRails ? [15, -15] : [v[3], v[4]];
    const k = this.two ? v.length - 2 : v.length - 1, vni = v[k];
    let vd = vp - vn + this.vos(), gate = 1;
    if (this.x) {
      if (p.cmrr_db != null) vd += (0.5 * (vp + vn) - 0.5 * (vpos + vneg)) * Math.pow(10, -p.cmrr_db / 20);
      if (p.psrr_db != null && !this.internalRails) vd += (vpos - vneg - p.vs_nom) * Math.pow(10, -p.psrr_db / 20);
      const vcm = 0.5 * (vp + vn);
      if (p.icmr_hi != null) gate *= sigmoid((vpos - p.icmr_hi - vcm) / 0.05);
      if (p.icmr_lo != null) gate *= sigmoid((vcm - vneg - p.icmr_lo) / 0.05);
    }
    const ilim = Math.max(this.ilim, 1.05 * Math.max(Math.abs(vpos), Math.abs(vneg)));
    let drive = ilim * Math.tanh(p.gain * vd / ilim);
    if (gate !== 1) drive *= gate;
    const rh = sp.rail_hi !== undefined ? p.rail_hi : p.rail, rl = sp.rail_lo !== undefined ? p.rail_lo : p.rail;
    const hi = vpos - rh, lo = vneg + rl;
    const s = 0.01, gcl = ilim / s;
    const over = s * softplus((vni - (hi + 0.2)) / s) - s * softplus(((lo - 0.2) - vni) / s);
    i[k] = vni - drive + gcl * over;
    const w = Math.min(Math.max(0.5 * 0.5 * (rh + rl), 1e-3), 0.02 * Math.max(Math.abs(hi - lo), 0.1));
    const vt = sclamp(this.two ? v[k + 1] : vni, lo, hi, w);
    let g = 1 / p.rout;
    if (this.sd) { g = g * sigmoid((v[5] - (vneg + 0.8)) / 0.05) + 1e-9; i[5] = 0; }
    let iout = g * (vo - vt);
    if (this.x && p.isc != null) { const r = iout / p.isc; iout /= Math.sqrt(Math.sqrt(1 + r * r * r * r)); }
    i[2] = iout; i[0] = 0; i[1] = 0;
    if (this.two) i[k + 1] = v[k + 1] - vni;
    let ibsum = 0;
    if (this.x) { const ibp = p.ib + 0.5 * p.ios, ibn = p.ib - 0.5 * p.ios; i[0] = ibp; i[1] = ibn; ibsum = ibp + ibn; }
    if (!this.internalRails) {
      const isrc = -iout, u = Math.max(0, Math.min(1, vpos - vneg - 0.5)), iq = p.iq * u * u * (3 - 2 * u), up = posW(isrc, 1e-6);
      i[3] = iq + up; i[4] = -(iq + up - isrc);
      if (ibsum !== 0) i[4] -= ibsum;
    }
  }
  stampA(c: Ctx) {
    stG(c, this.ni, 0, this.cap.k(c) * this.cpole);
    if (this.two) stG(c, this.ni2, 0, this.cap2.k(c) / (2 * Math.PI * this.fp2));
    const ci = this.cin();
    if (ci > 0) { stG(c, this.n[0], this.vnegNode(), this.cinP.k(c) * ci); stG(c, this.n[1], this.vnegNode(), this.cinN.k(c) * ci); }
  }
  stampZ(c: Ctx) {
    stI(c, this.ni, 0, this.cap.hist(c, this.cpole * this.cap.v));
    if (this.two) { const c2 = 1 / (2 * Math.PI * this.fp2); stI(c, this.ni2, 0, this.cap2.hist(c, c2 * this.cap2.v)); }
    const ci = this.cin();
    if (ci > 0) { stI(c, this.n[0], this.vnegNode(), this.cinP.hist(c, ci * this.cinP.v)); stI(c, this.n[1], this.vnegNode(), this.cinN.hist(c, ci * this.cinN.v)); }
  }
  stampNL(c: Ctx) {
    const nd = this.nodes();
    this.lv = nd.map(k => nv(c, k));
    fdStamp(c, nd, this.lv.slice(), (v, o) => this.currents(v, o));
  }
  update(c: Ctx) { return fdMoved(c, this.nodes(), this.lv); }
  accept(c: Ctx) {
    const nd = this.nodes(), v = nd.map(k => nv(c, k)), i = new Array(nd.length).fill(0);
    this.currents(v, i);
    const vni = nv(c, this.ni);
    this.cap.accept(c, this.cpole * vni, this.cpole * this.cap.v, vni);
    if (this.two) { const c2 = 1 / (2 * Math.PI * this.fp2), v2 = nv(c, this.ni2); this.cap2.accept(c, c2 * v2, c2 * this.cap2.v, v2); }
    const pin = this.n.map(() => 0), np = this.internalRails ? 3 : 5;
    for (let k = 0; k < np; k++) pin[k] = i[k];
    const ci = this.cin();
    if (ci > 0) {
      const vneg = nv(c, this.vnegNode()), up = nv(c, this.n[0]) - vneg, un = nv(c, this.n[1]) - vneg;
      this.cinP.accept(c, ci * up, ci * this.cinP.v, up); this.cinN.accept(c, ci * un, ci * this.cinN.v, un);
      pin[0] += this.cinP.i; pin[1] += this.cinN.i;
      if (!this.internalRails) pin[4] -= this.cinP.i + this.cinN.i;
    }
    this.pinI = pin;
  }
  save() { return [this.cap.v, this.cap.i, this.cap2.v, this.cap2.i, this.cinP.v, this.cinP.i, this.cinN.v, this.cinN.i]; }
  restore(s: any) { if (Array.isArray(s) && s.length >= 8) [this.cap.v, this.cap.i, this.cap2.v, this.cap2.i, this.cinP.v, this.cinP.i, this.cinN.v, this.cinN.i] = s; }
  nlDesc(c: Ctx) { return `in+ ${nv(c, this.n[0]).toFixed(3)} V, in− ${nv(c, this.n[1]).toFixed(3)} V, out ${nv(c, this.n[2]).toFixed(3)} V`; }
}
/** device.rs Edge: a digital output's smooth transition from `from` to `target` over `tr`, starting at `t0` (C1
 *  smoothstep); its start and end are breakpoints. */
export class Edge {
  from: number; target: number; t0 = -1; tr: number;
  constructor(v: number, tr: number) { this.from = v; this.target = v; this.tr = Math.max(tr, 1e-12); }
  value(t: number) {
    if (t <= this.t0) return this.from;
    if (t >= this.t0 + this.tr) return this.target;
    const u = Math.min(1, Math.max(0, (t - this.t0) / this.tr));
    return this.from + (this.target - this.from) * u * u * (3 - 2 * u);
  }
  /** a transition to v starting at t, continuous from the present value */
  go(t: number, v: number) { if (v === this.target) return; this.from = this.value(t); this.target = v; this.t0 = t; }
  nextBreakpoint(t: number) { return t < this.t0 - 1e-18 ? this.t0 : t < this.t0 + this.tr - 1e-18 ? this.t0 + this.tr : Infinity; }
  moving(t: number) { return t < this.t0 + this.tr; }
  /** a transition to v that begins `delay` after t (device.rs Edge::go_delayed) */
  goDelayed(t: number, delay: number, v: number) { if (v === this.target && !this.moving(t)) return; this.from = this.value(t); this.target = v; this.t0 = t + Math.max(0, delay); }
}
class Comparator extends Dev {
  spec: ParamSpec = {
    hyst: { def: 0, min: 0 }, tpd: { def: 1e-7, min: 0 }, tpd_f: { def: undefined, min: 0 }, opendrain: { def: 0 },
    // datasheet extras (ics.rs Comparator); the delay curve against overdrive (tpd_od) is not in this engine
    vos: { def: 0 }, vos_tc: { def: 0 }, temp: { def: 25 }, tnom: { def: 25 }, rout: { def: undefined, gt: 0 }, iq: { def: 1e-4, min: 0 }, ib: { def: 0 },
  };
  high = false;
  // ics.rs Comparator: the output is rout to v- + (v+ - v-) s, s the output edge (0 low, 1 high, a smoothstep over tpd, the
  // fall over tpd_f, from the located crossing); an open drain pulls to v- with (1 - s) / rout + 1 nS. The current the
  // output sources comes from v+, the rest returns to v- (one Newton stamp, FdBlock). (D12: the low level was 0 V and
  // rout 50 ohm.)
  nl = true; iter = true;
  rout = 10;
  edge = new Edge(0, 1e-7);
  lv: number[] = [];
  /** the edge value the block is solved with (at the step's time) */
  sNow = 0;
  setup() { this.rout = this.p.rout != null ? Math.max(1e-3, this.p.rout) : 10; this.edge.tr = Math.max(1e-10, this.high || this.p.tpd_f == null ? this.p.tpd : this.p.tpd_f); }
  nextBreakpoint(t: number) { return this.edge.nextBreakpoint(t); }
  /** ics.rs Comparator::currents: into [in+, in-, out, v+, v-] at v with edge value s */
  currents(s: number, v: number[], i: number[]) {
    const [, , vo, vpos, vneg] = v, rout = this.rout;
    const iout = this.p.opendrain ? ((1 - s) / rout + 1e-9) * (vo - vneg) : (vo - (vneg + (vpos - vneg) * s)) / rout;
    i[0] = 0; i[1] = 0; i[2] = iout;
    const isrc = -iout, u = Math.max(0, Math.min(1, vpos - vneg - 0.5)), iq = this.p.iq * u * u * (3 - 2 * u), up = posW(isrc, 1e-6);
    i[3] = iq + up; i[4] = -(iq + up - isrc);
    if (this.p.ib) { i[0] = this.p.ib; i[1] = this.p.ib; i[4] -= 2 * this.p.ib; }
  }
  stampNL(c: Ctx) {
    const s = this.edge.value(c.t);
    this.lv = this.n.map(k => nv(c, k));
    fdStamp(c, this.n, this.lv.slice(), (v, o) => this.currents(s, v, o));
  }
  update(c: Ctx) { return fdMoved(c, this.n, this.lv); }
  /** ics.rs Comparator::want */
  want(c: Ctx) {
    const sp = this.part.p ?? {};
    const vd = nv(c, this.n[0]) - nv(c, this.n[1]) + this.p.vos + (sp.vos_tc !== undefined ? this.p.vos_tc * 1e-6 * (this.p.temp - this.p.tnom) : 0), h = this.p.hyst / 2;
    return this.high ? vd > -h : vd > h;
  }
  event(c: Ctx) { return this.want(c) !== this.high; }
  accept(c: Ctx) { this.take(c, false); }
  dcAccept(c: Ctx) { this.take(c, true); }
  take(c: Ctx, dc: boolean) {
    const nh = this.want(c);
    const i = [0, 0, 0, 0, 0];
    this.currents(this.edge.value(c.t), this.n.map(k => nv(c, k)), i);
    this.pinI = i;
    if (nh !== this.high) {
      this.high = nh; this.changed = true;
      if (dc) this.edge = new Edge(+nh, this.edge.tr);
      else { this.edge.go(c.t, +nh); this.edge.tr = Math.max(1e-10, nh || this.p.tpd_f == null ? this.p.tpd : this.p.tpd_f); }
    }
  }
  save() { return this.high; }
  restore(s: any) { this.high = !!s; this.edge = new Edge(+this.high, this.edge.tr); }
}
class Timer555 extends Dev {
  // datasheet values (ics.rs Timer555): divider rdiv each, the output high vcc - voh_drop (smooth at 0), low vol, rout,
  // the discharge rdis, the supply current iq (faded in from 1.2 to 2.2 V of supply), the output edge tpd, the reset level
  // and the threshold / trigger fractions of the control voltage, the threshold and trigger pin currents
  spec: ParamSpec = {
    rdiv: { def: 5000, gt: 0 }, voh_drop: { def: 1.7, min: 0 }, vol: { def: 0.1 }, rout: { def: 10, gt: 0 }, rdis: { def: 10, gt: 0 },
    vreset: { def: 0.7 }, kthr: { def: 1, gt: 0 }, ktrig: { def: 0.5, gt: 0 }, iq: { def: 3e-3, min: 0 }, tpd: { def: 1e-7, min: 0 }, ithr: { def: 0 }, itrig: { def: 0 },
  };
  q = false;
  /** ics.rs Timer555: the output and the discharge follow the edge s (a smoothstep over tpd after the located crossing):
   *  the output is lo + (hi - lo) s through rout (the current it sources from vcc), the discharge (1 - s) / rdis + 1 nS.
   *  One Newton stamp of [gnd, out, dis, vcc] (FdBlock); the divider is linear. */
  nl = true; iter = true;
  edge = new Edge(0, 1e-7);
  lv: number[] = [];
  setup() { this.edge.tr = Math.max(1e-12, this.p.tpd); }
  nextBreakpoint(t: number) { return this.edge.nextBreakpoint(t); }
  fdNodes() { return [this.n[0], this.n[2], this.n[6], this.n[7]]; }
  /** currents into [gnd, out, dis, vcc] at v with edge value s (ics.rs Timer555::currents) */
  currents(s: number, v: number[], i: number[]) {
    const [vg, vo, vd, vcc] = v, p = this.p;
    const hi = vg + smax2(vcc - vg - p.voh_drop, 0, 0.05), lo = vg + p.vol, vt = lo + (hi - lo) * s;
    const iout = (vo - vt) / p.rout, gdis = (1 - s) / p.rdis + 1e-9, idis = gdis * (vd - vg);
    const u = Math.max(0, Math.min(1, vcc - vg - 1.2)), iq = p.iq * u * u * (3 - 2 * u), isrc = -iout;
    i[1] = iout; i[2] = idis; i[3] = iq + posW(isrc, 1e-6); i[0] = -(i[1] + i[2] + i[3]);
  }
  // pins: gnd, trig, out, reset, ctrl, thr, dis, vcc; the divider vcc - ctrl rdiv, ctrl - gnd 2 rdiv (ctrl - mid - gnd)
  stampA(c: Ctx) {
    const [gnd, , , , ctrl, , , vcc] = this.n;
    stG(c, vcc, ctrl, 1 / this.p.rdiv); stG(c, ctrl, gnd, 1 / (2 * this.p.rdiv));
  }
  stampZ(c: Ctx) {
    const [gnd, trig, , , , thr] = this.n;
    if (this.p.ithr) stI(c, thr, gnd, this.p.ithr);
    if (this.p.itrig) stI(c, trig, gnd, this.p.itrig);
  }
  stampNL(c: Ctx) {
    const s = this.edge.value(c.t), nd = this.fdNodes();
    this.lv = nd.map(k => nv(c, k));
    fdStamp(c, nd, this.lv.slice(), (v, o) => this.currents(s, v, o));
  }
  update(c: Ctx) { return fdMoved(c, this.fdNodes(), this.lv); }
  /** ics.rs Timer555::want: reset first, then the trigger, then the threshold */
  want(c: Ctx) {
    const [gnd, trig, , reset, ctrl, thr] = this.n;
    const vg = nv(c, gnd), vc = nv(c, ctrl) - vg;
    if (nv(c, reset) - vg < this.p.vreset) return false;
    if (nv(c, trig) - vg < this.p.ktrig * vc) return true;
    if (nv(c, thr) - vg > this.p.kthr * vc) return false;
    return this.q;
  }
  event(c: Ctx) { return this.want(c) !== this.q; }
  accept(c: Ctx) { this.take(c, false); }
  dcAccept(c: Ctx) { this.take(c, true); }
  take(c: Ctx, dc: boolean) {
    const [gnd, trig, , , ctrl, thr, , vcc] = this.n;
    const i = [0, 0, 0, 0];
    this.currents(this.edge.value(c.t), this.fdNodes().map(k => nv(c, k)), i);
    const vg = nv(c, gnd), g = 1 / this.p.rdiv;
    const i1 = (nv(c, vcc) - nv(c, ctrl)) * g, i3 = (nv(c, ctrl) - vg) * g / 2;
    const pin = [i[0] - i3, 0, i[1], 0, -i1 + i3, 0, i[2], i[3] + i1];
    if (this.p.ithr || this.p.itrig) { pin[5] += this.p.ithr; pin[1] += this.p.itrig; pin[0] -= this.p.ithr + this.p.itrig; }
    void trig; void thr;
    this.pinI = pin;
    const q = this.want(c);
    if (q !== this.q) {
      this.q = q; this.changed = true;
      if (dc) this.edge = new Edge(+q, this.edge.tr); else this.edge.go(c.t, +q);
    }
  }
  save() { return this.q; }
  restore(s: any) { this.q = !!s; this.edge = new Edge(+this.q, this.edge.tr); }
  extra() { return { q: this.q ? 1 : 0 }; }
}

/* ------------------------------------------------------------ power blocks */
/** Smooth min / max of a and b with corner width w, and the smooth positive part (bs-engine num.rs smin, smax, pos). */
const smin2 = (a: number, b: number, w: number) => 0.5 * (a + b - Math.sqrt((a - b) * (a - b) + w * w));
const smax2 = (a: number, b: number, w: number) => 0.5 * (a + b + Math.sqrt((a - b) * (a - b) + w * w));
const posW = (x: number, w: number) => (x <= 0 ? 0 : x < w ? x * x / (2 * w) : x - 0.5 * w);
class Reg extends Dev {
  spec: ParamSpec = {
    kind: { def: 'ldo', str: true }, vset: { def: 5 }, vdo: { def: 0.3, min: 0 }, rout: { def: 0.05, gt: 0 }, iq: { def: 1e-3, min: 0 },
    ilim: { def: 1, gt: 0 }, psrr_db: { def: 60 }, noise_vrms: { def: 0, min: 0 }, eff: { def: 0.9, gt: 0, max: 1 }, fsw: { def: 5e5, gt: 0 },
    ripple: { def: 0.02, min: 0 }, tau: { def: 2e-5, gt: 0 }, uvlo: { def: 1 }, mult: { def: undefined },
    // datasheet extras (ics.rs Reg): line regulation, tempco, soft start, foldback. The output-capacitor loop (fu) and the
    // noise are not in this engine.
    lnr: { def: 0 }, vin_nom: { def: undefined }, tc: { def: 0 }, tc2: { def: 0 }, temp: { def: 25 }, tnom: { def: 25 },
    tss: { def: 0, min: 0 }, ifold: { def: undefined, min: 0 },
    // the isolated form (kind iso, 4 pins in, out, gnd, gnd2): the barrier between the two grounds
    r_iso: { def: 1e9, gt: 0 }, c_iso: { def: 1e-11, min: 0 },
  };
  // ics.rs Reg: the target (vset, held below vin - vdo in dropout, times the supply factor of uvlo) drives an internal lag
  // node (1 S to the target, tau farad to the output return: a first-order response tau, every kind); the output is
  // (lag + ripple / psrr terms - vout) / rout through the smooth current limit x / (1 + (x / ilim)^4)^(1/4). The whole block
  // is a Newton stamp by forward differences (FdBlock). The lag node keeps the output from following a target that jumps
  // with the input in dropout within one Newton iteration (the heat-dropper halted with E_NEWTON at the load switch-on).
  iter = true; nl = true;
  nInternal = 1;
  kind = 'ldo';
  /** the lag node's capacitor (tau F to the output return) */
  lag = new JCapState();
  /** barrier capacitor voltage gnd - gnd2 at the last accepted step (4-pin form) */
  vbar = 0;
  /** the output return: gnd2 on the 4-pin isolated form, else gnd (the output, its target and current are referenced to it) */
  get og() { return this.n.length > 3 ? this.n[3] : this.n[2]; }
  get nt() { return this.internal[0]; }
  /** the block's nodes: in, out, gnd, lag (, gnd2) */
  nodes() { return this.n.length > 3 ? [this.n[0], this.n[1], this.n[2], this.nt, this.n[3]] : [this.n[0], this.n[1], this.n[2], this.nt]; }
  bar(c: Ctx) { return 1 / this.p.r_iso + this.p.c_iso / c.dt; }
  T = 0; Tl = 0;     // lag node voltage the last linearisation saw (this iteration / last iteration)
  vinLp = NaN;       // low-passed input for PSRR (ics.rs vin_lp)
  tOn = -Infinity; wasOn = false;
  iout = 0; iin = 0; iinN = 0;
  setup() { this.kind = regKind(this.part); }
  vin(c: Ctx) { return nv(c, this.n[0]) - nv(c, this.n[2]); }
  /** supply factor 0..1 (exactly 0 below uvlo - 0.5 V): num.rs powered(vin, uvlo, 0.5) */
  pw(vin: number) { const u = Math.max(0, Math.min(1, (vin - (Math.max(0.5, this.p.uvlo) - 0.5)) / 0.5)); return u * u * (3 - 2 * u); }
  /** ics.rs Reg::target */
  target(vin: number): number {
    const p = this.p, w = 0.02, on = this.pw(vin);
    const vs0 = p.vset * tempFactor(p);
    const vset = p.lnr ? vs0 + p.lnr * 1e-3 * (vin - (p.vin_nom ?? p.vset + p.vdo + 1)) : vs0;
    const mult = p.mult ?? (this.part.p?.kind === 'doubler' || (!this.part.p?.kind && this.part.variant === 'doubler') ? 2 : -1);
    switch (this.kind) {
      case 'buck': return smax2(smin2(vset, 0.95 * vin, w), 0, w) * on;
      case 'boost': return smax2(vset, vin - 0.4, w) * on + Math.max(0, vin - 0.4) * (1 - on);
      case 'buckboost': case 'iso': return vset * on;
      case 'chargepump': case 'inverter': case 'doubler': return mult * vin * on;
      case 'ref': return this.part.p?.vdo !== undefined ? smax2(smin2(vset, vin - p.vdo, w), 0, w) * on : vset * on;
      default: return smax2(smin2(vset, vin - p.vdo, w), 0, w) * on;
    }
  }
  switcher() { return this.kind === 'buck' || this.kind === 'boost' || this.kind === 'buckboost' || this.kind === 'iso'; }
  ldo() { return !this.switcher() && this.kind !== 'ref' && this.kind !== 'chargepump' && this.kind !== 'inverter' && this.kind !== 'doubler'; }
  /** ics.rs Reg::currents: currents into [in, out, gnd, lag (, gnd2)] at node voltages v; returns the lag target used */
  currents(c: Ctx, v: number[], out: number[]): number {
    const p = this.p, iso = v.length > 4, og = iso ? 4 : 2;
    const vin = v[0] - v[2], vr = v[og], vout = v[1] - vr, on = this.pw(vin);
    const T = this.target(vin);
    out[3] = p.tss > 0 ? (v[3] - vr) - T * Math.max(0, Math.min(1, (c.t - this.tOn) / p.tss)) : (v[3] - vr) - T;
    let tgt = v[3] - vr;
    if (this.switcher() && p.ripple > 0 && (c.ms ?? c.dt) <= 0.1 / p.fsw) {
      const q = c.t * p.fsw, ph = q - Math.floor(q);
      tgt += p.ripple * (2 * Math.abs(2 * ph - 1) - 1) * on;
    }
    if (this.ldo() && !c.dc && Number.isFinite(this.vinLp)) tgt += Math.pow(10, -p.psrr_db / 20) * (vin - this.vinLp) * on;
    const x = (tgt - vout) / p.rout;
    const ilim = p.ifold != null ? p.ifold + (p.ilim - p.ifold) * Math.max(0, Math.min(1, vout / p.vset)) : p.ilim;
    const r = x / ilim;
    let xs = x / Math.sqrt(Math.sqrt(1 + r * r * r * r));
    // an unpowered block cannot sink: the output goes high impedance
    const src = posW(xs, 1e-6);
    xs = src + (xs - src) * on + 1e-9 * (tgt - vout);
    const iin = this.kind === 'ldo' || this.kind === 'ref' || !(this.switcher() || this.kind === 'chargepump' || this.kind === 'inverter' || this.kind === 'doubler')
      ? posW(xs, 1e-6) + p.iq * on
      : posW(vout * xs, 1e-6) / (p.eff * smax2(Math.abs(vin), 0.5, 0.05)) * on + p.iq * on;
    out[0] = iin; out[1] = -xs;
    if (!iso) out[2] = -iin + xs - out[3];
    else { out[2] = -iin; out[og] = xs - out[3]; }
    return tgt;
  }
  stampA(c: Ctx) {
    if (this.n.length > 3) stG(c, this.n[2], this.n[3], this.bar(c));
    stG(c, this.nt, this.og, this.lag.k(c) * this.p.tau);
  }
  /** the input and output voltages the block was last linearised at, each moved at most 1 V per Newton iteration and
   *  bracketed (bs-engine FdLim, dv0 1 V): an iterate Newton leaves upwards is a lower bound, one it leaves downwards an
   *  upper bound (and so is one where Newton turns back), and once both exist the midpoint is taken. In current limit the output current is flat, and Newton's
   *  jump from a flat region bounced between the source and the sink limit forever (0 V -> +16.7 V -> -16.7 V ...) */
  lin = [{ last: NaN, lo: -Infinity, hi: Infinity, step: 0 }, { last: NaN, lo: -Infinity, hi: Infinity, step: 0 }];
  kt = NaN; kdt = NaN;
  limit(k: number, d: number): number {
    const L = this.lin[k];
    let dl = d;
    if (Number.isFinite(L.last)) {
      // also a step that turns back (Newton cycling between the source and the sink limit with steps under 1 V)
      const step = d - L.last, inside = d > L.lo && d < L.hi, back = step * L.step < 0 && Math.abs(step) > 1e-3;
      L.step = step;
      if (Math.abs(step) > 1 || !inside || back) {
        if (step > 0) L.lo = Math.max(L.lo, L.last); else L.hi = Math.min(L.hi, L.last);
        dl = Number.isFinite(L.lo) && Number.isFinite(L.hi) ? 0.5 * (L.lo + L.hi) : Math.abs(step) > 1 ? L.last + Math.sign(step) : d;
        if (L.hi - L.lo < 1e-9) { L.lo = -Infinity; L.hi = Infinity; }
      } else { L.lo = -Infinity; L.hi = Infinity; }
    }
    L.last = dl;
    return dl;
  }
  stampNL(c: Ctx) {
    const nodes = this.nodes(), n = nodes.length, v = nodes.map(k => nv(c, k)), f0 = new Array(n).fill(0), f1 = new Array(n).fill(0);
    const og = n > 4 ? 4 : 2;
    // a new step or a new try of one (FdLim: cx.init) starts without a bracket
    if (c.t !== this.kt || c.dt !== this.kdt) { this.kt = c.t; this.kdt = c.dt; for (const L of this.lin) { L.lo = -Infinity; L.hi = Infinity; L.step = 0; } }
    v[0] = v[2] + this.limit(0, v[0] - v[2]);
    v[1] = v[og] + this.limit(1, v[1] - v[og]);
    this.T = this.currents(c, v, f0);
    this.iinN = f0[0];
    // the Jacobian by forward differences at the limited voltages
    const J: number[][] = f0.map(() => new Array(n).fill(0));
    for (let col = 0; col < n; col++) {
      if (nodes[col] === 0) continue;
      const d = 1e-6 * Math.max(1, Math.abs(v[col])), vv = v.slice(); vv[col] += d;
      f1.fill(0);
      this.currents(c, vv, f1);
      for (let rr = 0; rr < n; rr++) J[rr][col] = (f1[rr] - f0[rr]) / d;
    }
    for (let rr = 0; rr < n; rr++) {
      const row = nodes[rr]; if (row === 0) continue;
      let jv = 0;
      for (let col = 0; col < n; col++) { const cn = nodes[col]; if (cn === 0) continue; c.A[(row - 1) * c.S + cn - 1] += J[rr][col]; jv += J[rr][col] * v[col]; }
      // current into the part at row: f0 + J (v - v0) -> the row's right side gets -(f0 - J v0)
      c.z[row - 1] -= f0[rr] - jv;
    }
  }
  stampZ(c: Ctx) {
    const p = this.p;
    if (this.n.length > 3) stI(c, this.n[2], this.n[3], -(p.c_iso / c.dt) * this.vbar);
    stI(c, this.nt, this.og, this.lag.hist(c, p.tau * this.lag.v));
  }
  update(c: Ctx) {
    const vo = nv(c, this.n[1]) - nv(c, this.og);
    const vi = this.vin(c), lag = (Number.isFinite(this.lin[0].last) ? Math.abs(vi - this.lin[0].last) : 0) + (Number.isFinite(this.lin[1].last) ? Math.abs(vo - this.lin[1].last) : 0);
    const d = Math.abs(this.T - this.Tl) + Math.abs(this.iinN - this.iin) * this.p.rout + lag;
    this.Tl = this.T; this.iin = this.iinN;
    return d > 1e-6 ? d : 0;
  }
  accept(c: Ctx) {
    const nodes = this.nodes(), v = nodes.map(k => nv(c, k)), f = new Array(nodes.length).fill(0);
    const vin = this.vin(c), vt = nv(c, this.nt) - nv(c, this.og);
    this.lin = [{ last: vin, lo: -Infinity, hi: Infinity, step: 0 }, { last: nv(c, this.n[1]) - nv(c, this.og), lo: -Infinity, hi: Infinity, step: 0 }];
    // the currents at the accepted point with the input low-pass the solve used
    this.currents(c, v, f);
    this.iin = f[0]; this.iinN = f[0]; this.iout = -f[1];
    this.lag.accept(c, this.p.tau * vt, this.p.tau * this.lag.v, vt);
    if (this.p.tss > 0) {
      // a soft start counts from the moment the input first brings the block on
      const up = this.pw(vin) >= 0.5;
      if (c.dc) this.tOn = -Infinity; else if (up && !this.wasOn) this.tOn = c.t;
      this.wasOn = up;
    }
    if (c.dc || !Number.isFinite(this.vinLp)) this.vinLp = vin;
    else this.vinLp += (vin - this.vinLp) * Math.min(1, c.dt / 1e-3);
    if (this.n.length > 3) {
      // isolated: the input current returns through gnd, the output current through gnd2, the barrier current flows gnd to gnd2
      const vb = nv(c, this.n[2]) - nv(c, this.n[3]);
      const ib = vb / this.p.r_iso + (this.p.c_iso / c.dt) * (vb - this.vbar);
      this.vbar = vb;
      this.pinI = [this.iin, -this.iout, ib - this.iin, this.iout - ib];
    } else this.pinI = [this.iin, -this.iout, this.iout - this.iin];
  }
  save() { return { T: this.T, lv: this.lag.v, li: this.lag.i, vinLp: this.vinLp, iin: this.iin, vbar: this.vbar, tOn: this.tOn, wasOn: this.wasOn }; }
  restore(s: any) {
    if (!s) return;
    this.T = s.T ?? 0; this.Tl = this.T; this.vinLp = s.vinLp ?? NaN; this.iin = s.iin ?? 0; this.vbar = s.vbar ?? 0;
    if (s.lv !== undefined) { this.lag.v = s.lv; this.lag.i = s.li ?? 0; }
    if (s.tOn !== undefined) { this.tOn = s.tOn; this.wasOn = !!s.wasOn; }
  }
  extra() {
    const vout = this.lag.v - this.iout * this.p.rout;
    return { target: this.lag.v, out: vout, iout: this.iout, iin: this.iin };
  }
}

/* ------------------------------------------------------------ mixed signal */
class PwmGen extends Dev {
  spec: ParamSpec = { freq: { def: 1e5, gt: 0 }, vramp_lo: { def: 0 }, vramp_hi: { def: 1 }, vhi: { def: 5 }, rout: { def: 10, gt: 0 }, tr: { def: 1e-8, min: 0 } };
  high = false;
  duty = 0;
  // pins: ctrl, out, gnd. Output: Norton (vhi or 0) through rout. mixed.rs PwmGen: the output goes high at the start of
  // each period (a breakpoint) when the duty is above 0, and low where the sawtooth phase reaches the duty (an event, located).
  edge = new Edge(0, 1e-8);
  setup() { this.edge.tr = Math.max(1e-12, this.p.tr); }
  stampA(c: Ctx) { stG(c, this.n[1], this.n[2], 1 / this.p.rout); }
  stampZ(c: Ctx) { const s = this.edge.value(c.t); if (s) stI(c, this.n[2], this.n[1], this.p.vhi * s / this.p.rout); }
  dutyOf(c: Ctx) {
    const p = this.p, span = p.vramp_hi - p.vramp_lo, v = nv(c, this.n[0]) - nv(c, this.n[2]);
    if (Math.abs(span) < 1e-12) return v > p.vramp_lo ? 1 : 0;
    return Math.max(0, Math.min(1, (v - p.vramp_lo) / span));
  }
  phase(t: number) { const q = t * this.p.freq, f = q - Math.floor(q); return f > 1 - 1e-9 ? 0 : f; }
  event(c: Ctx) { const ph = this.phase(c.t); return this.high && ph >= this.dutyOf(c) && ph > 1e-9; }
  nextBreakpoint(t: number) { const f = this.p.freq; let nb = (Math.floor(t * f) + 1) / f; if (nb <= t) nb += 1 / f; return Math.min(nb, this.edge.nextBreakpoint(t)); }
  accept(c: Ctx) { this.take(c, false); }
  dcAccept(c: Ctx) { this.take(c, true); }
  take(c: Ctx, dc: boolean) {
    const p = this.p;
    this.duty = this.dutyOf(c);
    const vo = nv(c, this.n[1]) - nv(c, this.n[2]);
    const iout = (p.vhi * this.edge.value(c.t) - vo) / p.rout;
    this.pinI = [0, -iout, iout];
    const ph = this.phase(c.t);
    const want = ph < 1e-9 ? this.duty > 1e-9 : this.high && ph < this.duty;
    if (want !== this.high) {
      this.high = want; this.changed = true;
      if (dc) this.edge = new Edge(+want, this.edge.tr); else this.edge.go(c.t, +want);
    }
  }
  save() { return this.high; }
  restore(s: any) { this.high = !!s; this.edge = new Edge(+this.high, this.edge.tr); }
  extra() { return { duty: this.duty, out_duty: this.duty }; }
}

/* ------------------------------------------------------------ programmable controller (Rhai subset) */
type OutCh = { mode: 'off' | 'pwm' | 'dout' | 'dac'; freq: number; duty: number; v: number; inv?: number };
class Ctrl extends Dev {
  spec: ParamSpec = {
    inputs: { def: 2, min: 0, max: 16 }, outputs: { def: 2, min: 0, max: 16 }, fs: { def: 1e5, gt: 0 }, bits: { def: 12, min: 1, max: 24 },
    vref: { def: 3.3, gt: 0 }, vhi: { def: 3.3 }, rout: { def: 50, gt: 0 }, tr: { def: 1e-8, min: 0 }, code: { def: '', str: true },
  };
  N = 2; M = 2;
  script: Script | null = null;
  state: Record<string, any> = {};
  outs: OutCh[] = [];
  nextSample = 0;
  lastCode: string | null = null;
  started = false;
  logs = 0;
  setup() {
    this.N = Math.round(this.p.inputs); this.M = Math.round(this.p.outputs);
    while (this.outs.length < this.M) this.outs.push({ mode: 'off', freq: 0, duty: 0, v: 0 });
    this.outs.length = this.M;
    const code = String(this.p.code || '');
    if (code === this.lastCode) return;
    this.lastCode = code;
    this.loadDiags = [];
    this.script = null; this.started = false; this.state = {}; this.nextSample = 0;
    try {
      this.script = new Script(code, { builtins: this.builtins(), budget: 100000 });
      if (!this.script.has('step')) this.loadDiags.push({ code: 'E_SCRIPT', message: `${this.id}: the code has no fn step(s, t, ain).`, fix: 'Add fn step(s, t, ain) { ... } that sets the outputs.' });
    } catch (e) {
      const se = e as ScriptError;
      this.loadDiags.push({ code: 'E_SCRIPT', message: `${this.id} line ${se.line} col ${se.col}: ${se.message}`, fix: `Fix the code of ${this.id} in the inspector (Code tab).` });
    }
  }
  builtins(): Record<string, (...a: any[]) => any> {
    const ch = (k: any) => {
      const i = Math.round(Number(k));
      if (!(i >= 0 && i < this.M)) throw new Error(`output channel ${k} does not exist (outputs = ${this.M})`);
      return this.outs[i];
    };
    const num = (x: any) => { if (typeof x !== 'number') throw new Error(`expected a number, got ${typeof x === 'boolean' ? 'bool' : typeof x}`); return x; };
    const unsupported = (name: string) => () => { throw new Error(`'${name}' is not supported by the JS live engine. It runs on the WASM engine`); };
    const say = (m: any) => { if (this.logs++ < 50) console.info(`[${this.id}] ${m}`); };
    return {
      pwm: (k, f, d) => { const o = ch(k); o.mode = 'pwm'; o.freq = num(f); o.duty = Math.max(0, Math.min(1, num(d))); o.inv = 0; },
      timer_pwm: (k, f, d, opts) => {
        const o = ch(k); o.mode = 'pwm'; o.freq = num(f); o.duty = Math.max(0, Math.min(1, num(d))); o.inv = 0;
        if (opts && typeof opts.complementary === 'number') { const c = ch(opts.complementary); c.mode = 'pwm'; c.freq = o.freq; c.duty = o.duty; c.inv = 1; }
      },
      dout: (k, b) => { const o = ch(k); o.mode = 'dout'; o.v = b ? 1 : 0; },
      dac: (k, v) => { const o = ch(k); o.mode = 'dac'; o.v = num(v); },
      clamp: (x, lo, hi) => Math.max(num(lo), Math.min(num(hi), num(x))),
      min: (a, b) => Math.min(num(a), num(b)), max: (a, b) => Math.max(num(a), num(b)), abs: x => Math.abs(num(x)),
      sqrt: x => Math.sqrt(num(x)), exp: x => Math.exp(num(x)), ln: x => Math.log(num(x)), log10: x => Math.log10(num(x)),
      sin: x => Math.sin(num(x)), cos: x => Math.cos(num(x)), tan: x => Math.tan(num(x)),
      atan: (y, x) => (x === undefined ? Math.atan(num(y)) : Math.atan2(num(y), num(x))),
      floor: x => Math.floor(num(x)), ceil: x => Math.ceil(num(x)), round: x => Math.round(num(x)), sign: x => Math.sign(num(x)),
      to_float: x => Number(x), to_int: x => Math.trunc(Number(x)), pi: () => Math.PI, range: (a, b) => ({ __range: true, a, b }),
      log: say, print: say,
      adc_config: unsupported('adc_config'), comp_config: unsupported('comp_config'), timer_every: unsupported('timer_every'),
    };
  }
  outV(o: OutCh, t: number): number {
    const vhi = this.p.vhi;
    if (o.mode === 'pwm') { const hi = o.freq > 0 && ((t * o.freq) % 1) < o.duty; return (o.inv ? !hi : hi) ? vhi : 0; }
    if (o.mode === 'dout') return o.v ? vhi : 0;
    if (o.mode === 'dac') return Math.max(0, Math.min(vhi, o.v));
    return 0;
  }
  gndNode() { return this.n[this.N + this.M]; }
  stampA(c: Ctx) {
    const g = this.gndNode();
    for (let k = 0; k < this.N; k++) stG(c, this.n[k], g, 1e-6);
    for (let j = 0; j < this.M; j++) stG(c, this.n[this.N + j], g, 1 / this.p.rout);
  }
  stampZ(c: Ctx) {
    const g = this.gndNode();
    for (let j = 0; j < this.M; j++) { const v = this.outV(this.outs[j], c.t); if (v) stI(c, g, this.n[this.N + j], v / this.p.rout); }
  }
  run(fnName: string, args: any[], t: number): boolean {
    if (!this.script || this.fatal) return false;
    try { this.script.call(fnName, args); return true; } catch (e) {
      const se = e instanceof ScriptError ? e : new ScriptError(String(e), 0, 0);
      const ms = t >= 1e-3 ? (t * 1e3).toPrecision(3) + ' ms' : (t * 1e6).toPrecision(3) + ' µs';
      this.fatal = /^exceeded/.test(se.message)
        ? { code: 'E_SCRIPT', message: `${this.id}: ${fnName}() ${se.message} at t = ${ms}.`, fix: 'Remove the endless loop or do less work per step.' }
        : { code: 'E_SCRIPT', message: `${this.id} line ${se.line} col ${se.col}: ${se.message} (in ${fnName}() at t = ${ms}).`, fix: `Fix the code of ${this.id}.` };
      return false;
    }
  }
  accept(c: Ctx) {
    const g = this.gndNode(), vg = nv(c, g);
    const pin = this.n.map(() => 0);
    let ig = 0;
    for (let k = 0; k < this.N; k++) { const i = (nv(c, this.n[k]) - vg) * 1e-6; pin[k] = i; ig -= i; }
    for (let j = 0; j < this.M; j++) {
      const i = -(this.outV(this.outs[j], c.t) - (nv(c, this.n[this.N + j]) - vg)) / this.p.rout;
      pin[this.N + j] = i; ig -= i;
    }
    pin[this.N + this.M] = ig;
    this.pinI = pin;
    // the output levels at this point: a change restarts the integration (ctrl.rs accept returns changed)
    const lvl = this.outs.map(o => this.outV(o, c.t));
    if (lvl.some((v, j) => v !== this.lastLvl[j])) { this.changed = this.lastLvl.length > 0; this.lastLvl = lvl; }
    if (!this.script) return;
    const before = JSON.stringify(this.outs);
    if (!this.started) { this.started = true; if (this.script.has('init')) this.run('init', [this.state], c.t); }
    const Ts = 1 / this.p.fs;
    let guard = 0;
    while (c.t + 1e-15 >= this.nextSample && guard++ < 1000 && !this.fatal) {
      const q = Math.pow(2, Math.round(this.p.bits)) - 1;
      const ain: number[] = [];
      for (let k = 0; k < this.N; k++) {
        const v = Math.max(0, Math.min(this.p.vref, nv(c, this.n[k]) - vg));
        ain.push(Math.round((v / this.p.vref) * q) / q * this.p.vref);
      }
      this.run('step', [this.state, this.nextSample, ain], c.t);
      this.nextSample += Ts;
    }
    if (guard >= 1000) this.nextSample = c.t + Ts;
    if (JSON.stringify(this.outs) !== before) { this.changed = true; this.lastLvl = this.outs.map(o => this.outV(o, c.t)); }
  }
  lastLvl: number[] = [];
  /** ctrl.rs next_breakpoint: the next sample, and the edges of the PWM outputs (this engine's PWM runs from t = 0) */
  nextBreakpoint(t: number) {
    const Ts = 1 / this.p.fs;
    let b = this.nextSample > t ? this.nextSample : this.nextSample + Ts;
    for (const o of this.outs) {
      if (o.mode !== 'pwm' || !(o.freq > 0) || o.duty <= 0 || o.duty >= 1) continue;
      const per = 1 / o.freq, k = Math.floor(t * o.freq);
      for (const x of [k * per + o.duty * per, (k + 1) * per, (k + 1) * per + o.duty * per]) if (x > t && x < b) b = x;
    }
    return b;
  }
  save() { return { state: this.state, outs: this.outs, nextSample: this.nextSample, started: this.started, code: this.lastCode }; }
  restore(s: any) { if (s && s.code === this.lastCode) { this.state = s.state; this.outs = s.outs.slice(0, this.M); this.nextSample = s.nextSample; this.started = s.started; } }
  extra() {
    const e: Record<string, number> = {};
    this.outs.forEach((o, j) => { if (o.mode === 'pwm') e[`out${j}_duty`] = o.inv ? 1 - o.duty : o.duty; });
    return e;
  }
}

/* ------------------------------------------------------------ digital (behavioural, step-lagged) */
class Logic extends Dev {
  // datasheet extras (logic.rs): output levels voh / vol and input thresholds vil / vih with hysteresis, the rising and
  // falling delays tplh / tphl (tpd). Each output follows an edge that starts half its delay after the located input
  // crossing and takes the delay to go across (logic.rs accept, go_delayed). The input capacitance is not in this engine.
  spec: ParamSpec = { vdd: { def: 5, gt: 0 }, tpd: { def: 1e-8, min: 0 }, tplh: { def: undefined, min: 0 }, tphl: { def: undefined, min: 0 }, voh: { def: undefined }, vol: { def: undefined }, vil: { def: undefined }, vih: { def: undefined } };
  inb: boolean[] = [];
  level(hi: boolean): number { return hi ? this.p.voh ?? this.p.vdd : this.p.vol ?? 0; }
  /** logic.rs level: the output's source voltage for an edge value 0..1 */
  levelE(e: number): number { const lo = this.p.vol ?? 0, hi = this.p.voh ?? this.p.vdd; return this.p.voh == null && this.p.vol == null ? this.p.vdd * e : lo + (hi - lo) * e; }
  edges: Edge[] = [];
  tdir(up: boolean) { const tpd = Math.max(1e-11, this.p.tpd); return Math.max(1e-11, (up ? this.p.tplh : this.p.tphl) ?? tpd); }
  nextBreakpoint(t: number) { let b = Infinity; for (const e of this.edges) b = Math.min(b, e.nextBreakpoint(t)); return b; }
  /** logic.rs crossing: the time the input that changed the outputs crossed the mid level in this step, linear between
   *  the step's two points (the clock on a rising edge, else the last input to cross); the step's end when none did */
  crossing(c: Ctx, rising: boolean): number {
    if (!c.xp || c.tp === undefined) return c.t;
    const vth = this.p.vil != null || this.p.vih != null ? 0.5 * ((this.p.vil ?? this.p.vdd / 2) + (this.p.vih ?? this.p.vdd / 2)) : 0.5 * this.p.vdd;
    const at = (k: number) => {
      const n = this.n[k]; if (!(n > 0)) return null;
      const a = c.xp![n - 1], b = c.x[n - 1];
      if ((a > vth) === (b > vth) || a === b) return null;
      return c.tp! + (c.t - c.tp!) * Math.min(1, Math.max(0, (vth - a) / (b - a)));
    };
    const t = this.part.type;
    let r: number | null = null;
    if (rising) r = at(t === 'dff' || t === 'jkff' || t === 'tff' ? 1 : 0);
    else { const nin = this.n.length - this.outPins.length; for (let k = 0; k < nin; k++) { const x = at(k); if (x !== null && (r === null || x > r)) r = x; } }
    return Math.min(r ?? c.t, c.t);
  }
  perStep = true;
  out: boolean[] = [];
  outPins: number[] = [];
  state = 0;
  lastClk = false;
  rout = 50;
  setup() {
    const t = this.part.type;
    this.outPins = t === 'dff' || t === 'dlatch' || t === 'srlatch' ? [2, 3] : t === 'jkff' ? [5, 6] : t === 'tff' ? [4, 5] : t === 'counter4' ? [1, 2, 3, 4] : [this.n.length - 1];
    if (this.out.length !== this.outPins.length) this.out = this.outPins.map(() => false);
    if (this.outPins.length === 2) this.out[1] = !this.out[0];
    if (this.edges.length !== this.outPins.length) this.edges = this.out.map(b => new Edge(+b, this.tdir(b)));
  }
  stampA(c: Ctx) { for (const k of this.outPins) stG(c, this.n[k], 0, 1 / this.rout); }
  stampZ(c: Ctx) { this.outPins.forEach((k, j) => { const l = this.levelE(this.edges[j].value(c.t)); if (l) stI(c, 0, this.n[k], l / this.rout); }); }
  /** The outputs, stored bit and clock level the solution in c.x gives (no side effects): accept() takes them, event()
   *  compares them as logic.rs Logic::event does (a clocked part: the rising clock edge; a JK / T flip-flop also an
   *  asynchronous set or reset that changes the outputs; any other part: outputs that change). */
  want(c: Ctx): { next: boolean[]; state: number; lastClk: boolean; rise: boolean } {
    const th = this.p.vil != null || this.p.vih != null;
    const hi = (k: number) => {
      const v = nv(c, this.n[k]);
      if (!th) return v > this.p.vdd / 2;
      const il = this.p.vil ?? this.p.vdd / 2, ih = this.p.vih ?? this.p.vdd / 2;
      return v > Math.max(il, ih) ? true : v < Math.min(il, ih) ? false : !!this.inb[k];
    };
    const t = this.part.type;
    let next: boolean[] = this.out.slice(), state = this.state, lastClk = this.lastClk, rise = false;
    switch (t) {
      case 'not': next = [!hi(0)]; break;
      case 'and': next = [hi(0) && hi(1)]; break;
      case 'or': next = [hi(0) || hi(1)]; break;
      case 'nand': next = [!(hi(0) && hi(1))]; break;
      case 'nor': next = [!(hi(0) || hi(1))]; break;
      case 'xor': next = [hi(0) !== hi(1)]; break;
      case 'dff': { const clk = hi(1); rise = clk && !this.lastClk; if (rise) next = [hi(0), !hi(0)]; lastClk = clk; break; }
      // sequential parts (logic.rs): state = stored bit; set / reset asynchronous, active high
      case 'jkff': case 'tff': {
        const jk = t === 'jkff', s = hi(jk ? 3 : 2), r = hi(jk ? 4 : 3), clk = hi(1);
        rise = clk && !this.lastClk;
        let m = !!this.state;
        if (s !== r) m = s;
        else if (!s && rise) m = jk ? (hi(0) && hi(2) ? !m : hi(0) ? true : hi(2) ? false : m) : (hi(0) ? !m : m);
        state = +m; lastClk = clk;
        next = s && r ? [true, true] : [m, !m];
        break;
      }
      case 'dlatch': { const m = hi(1) ? hi(0) : !!this.state; state = +m; next = [m, !m]; break; }
      case 'srlatch': {
        const s = hi(0), r = hi(1);
        if (s && r) { state = 0; next = [false, false]; break; }
        const m = s ? true : r ? false : !!this.state; state = +m; next = [m, !m];
        break;
      }
      case 'counter4': {
        const clk = hi(0);
        rise = clk && !this.lastClk;
        if (rise) state = (this.state + 1) & 15;
        lastClk = clk;
        next = [0, 1, 2, 3].map(b => !!(state & (1 << b)));
        break;
      }
    }
    return { next, state, lastClk, rise };
  }
  dcAccept(c: Ctx) {
    const t = this.part.type;
    // logic.rs accept with dc: the clock level is taken, no edge acted on (rising needs !a.dc)
    if (t === 'dff' || t === 'jkff' || t === 'tff' || t === 'counter4') { this.lastClk = true; const w = this.want(c); this.lastClk = w.lastClk; }
    this.accept(c);
  }
  event(c: Ctx) {
    const t = this.part.type, w = this.want(c);
    const outs = () => w.next.some((b, j) => b !== this.out[j]);
    if (t === 'jkff' || t === 'tff') return w.rise || outs();
    if (t === 'dff' || t === 'counter4') return w.rise;
    return outs();
  }
  accept(c: Ctx) {
    const th = this.p.vil != null || this.p.vih != null;
    const w = this.want(c);
    this.state = w.state; this.lastClk = w.lastClk;
    this.pinI = this.n.map(() => 0);
    this.outPins.forEach((k, j) => { this.pinI[k] = -(this.levelE(this.edges[j].value(c.t)) - nv(c, this.n[k])) / this.rout; });
    let cross: number | null = null;
    w.next.forEach((b, j) => {
      if (b === this.out[j]) return;
      const td = this.tdir(b);
      if (c.dc) { this.edges[j] = new Edge(+b, td); return; }
      cross ??= this.crossing(c, w.rise);
      this.edges[j].goDelayed(c.t, Math.max(0, cross + 0.5 * td - c.t), +b);
      this.edges[j].tr = td;
    });
    if (th) {
      const il = this.p.vil ?? this.p.vdd / 2, ih = this.p.vih ?? this.p.vdd / 2;
      this.inb = this.n.map((n, k) => { const v = nv(c, n); return v > Math.max(il, ih) ? true : v < Math.min(il, ih) ? false : !!this.inb[k]; });
    }
    if (w.next.some((b, j) => b !== this.out[j])) this.changed = true;
    this.out = w.next; // output conductances are constant; only the rhs changes
  }
  save() { return { out: this.out, state: this.state, lastClk: this.lastClk }; }
  restore(s: any) { if (s && Array.isArray(s.out) && s.out.length === this.out.length) { this.out = s.out; this.state = s.state; this.lastClk = s.lastClk; this.edges = this.out.map(b => new Edge(+b, this.tdir(b))); } }
}

/* ------------------------------------------------------------ transformers with windings (xfmr_wdg.rs, analog.rs XfmrMulti) */
/** a flux (or charge) state: q at the last accepted point and its derivative there; dq/dt = k q + hist (trapezoidal or
 *  backward Euler, the engine's rule for this step) */
class JFlux {
  q = 0; v = 0;
  k(c: Ctx) { return c.trap ? 2 / c.dt : 1 / c.dt; }
  hist(c: Ctx) { return -this.k(c) * this.q - (c.trap ? this.v : 0); }
  accept(c: Ctx, q: number) { this.v = this.k(c) * (q - this.q) - (c.trap ? this.v : 0); this.q = q; }
}
const jnum = (v: any): number | undefined => (typeof v === 'number' ? v : typeof v === 'boolean' ? +v : typeof v === 'string' && v.trim() !== '' && isFinite(Number(v)) ? Number(v) : undefined);
const jbool = (v: any) => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : typeof v === 'string' ? ['1', 'true', 'yes'].includes(v.trim().toLowerCase()) : false);
type XSec = { a: number; b: number; ratio: number; r: number; l: number; rs: number; ls: number };
/** xfmr_wdg.rs Model::from_part: sections of every winding, the core (lp / al / geom), saturation, core loss, eddy and
 *  skin branches and the winding capacitances. Errors in the same words. */
function xfmrModel(sp: Record<string, any>): { err: string[]; m?: any } {
  const err: string[] = [];
  let defs: any[];
  const wv = sp.windings;
  if (wv === undefined || wv === null) defs = [{ name: 'Pri', pins: ['P1', 'P2'], turns: [20] }, { name: 'Sec', pins: ['S1', 'S2'], turns: [20] }];
  else if (!Array.isArray(wv)) return { err: ['windings must be a list of winding objects'] };
  else if (!wv.length) return { err: ['windings is empty: a transformer needs at least one winding'] };
  else defs = wv;
  const num = (k: string, d: number) => { const x = jnum(sp[k]); return x === undefined ? d : x; };
  const W = defs.map((o: any, j: number) => {
    const name = typeof o?.name === 'string' && o.name.trim() ? o.name.trim() : `W${j + 1}`;
    const turns: number[] = Array.isArray(o?.turns) ? o.turns.map((t: any) => jnum(t) ?? NaN) : [];
    const pins: string[] = Array.isArray(o?.pins) ? o.pins.map((x: any) => String(x ?? '').trim()) : [];
    if (!turns.length) err.push(`winding ${name} has no sections: give turns, e.g. [20] (one number per section between taps)`);
    const bad = turns.findIndex(t => !(isFinite(t) && t > 0));
    if (bad >= 0) err.push(`winding ${name}: section ${bad + 1} has turns ${o.turns[bad]} but needs a number above 0`);
    if (pins.length !== turns.length + 1) err.push(`winding ${name} has ${turns.length} sections so it needs ${turns.length + 1} pins, but lists ${pins.length}`);
    const f = (k: string) => jnum(o?.[k]);
    return { name, pins, turns, rev: turns.map((_, k) => jbool(Array.isArray(o?.rev) ? o.rev[k] : false)), flip: jbool(o?.flip), r: f('r'), awg: f('awg'), dwire: f('dwire'), mlt: f('mlt'),
      par: (f('par') ?? 1) >= 1 ? f('par') ?? 1 : 1, llk: f('llk'), cw: Math.max(0, f('cw') ?? 0), cint: Math.max(0, f('cint') ?? 0) };
  });
  if (err.length) return { err };
  const nref = W[0].turns.reduce((a: number, b: number) => a + b, 0);
  const core = String(sp.core ?? '').trim().toLowerCase();
  const k = num('k', 0.999), lp = num('lp', 1e-3);
  const ae = num('ae', 0), le = num('le', 0), mur = num('mur', 0), lg = num('lg', 0), fringe = num('fringe', 1);
  let lm: number;
  if (core === 'al') { const al = num('al', 0); if (!(al > 0)) err.push('core = al needs the inductance factor al (H per turn squared, e.g. 1u for 1000 nH)'); lm = al * nref * nref; }
  else if (core === 'geom') {
    if (!(ae > 0 && le > 0 && mur > 0)) err.push('core = geom needs ae (m^2), le (m) and mur');
    const MU0 = 4e-7 * Math.PI, rel = Math.max(le, 1e-30) / (MU0 * Math.max(mur, 1e-30) * Math.max(ae, 1e-30)) + lg / (MU0 * Math.max(ae, 1e-30) * Math.max(fringe, 1e-3));
    lm = nref * nref / rel;
  } else lm = W[0].llk !== undefined ? lp - W[0].llk : k * lp;
  if (!(isFinite(lm) && lm > 0)) err.push(`the magnetising inductance of winding ${W[0].name} comes out as ${lm.toExponential()} H: the leakage must be below Lp`);
  const temp = num('temp', 20), rsk = num('rsk', 0), fsk = num('fsk', 0), rce = num('rce', 0), fce = num('fce', 0);
  if (rsk > 0 && !(fsk > 0)) err.push('rsk (the rise of the winding resistance at high frequency) needs fsk, the frequency (Hz) where it sets in');
  if (rce > 0 && !(fce > 0)) err.push('rce (the eddy-current loss resistance) needs fce, the frequency (Hz) above which that loss stops growing');
  if (err.length) return { err };
  const secs: XSec[] = [], caps: [number, number, number][] = [], wm: { first: number; n: number; cw: number; cint: number }[] = [];
  let first = 0;
  for (const d of W) {
    const nj = d.turns.reduce((a: number, b: number) => a + b, 0), lmj = lm * (nj / nref) * (nj / nref);
    const llk = d.llk ?? lmj * (1 - k) / k;
    const dia = d.awg !== undefined ? 0.127e-3 * Math.pow(92, (36 - d.awg) / 39) : d.dwire !== undefined ? d.dwire * 1e-3 : undefined;
    const rw = d.r !== undefined ? d.r : dia !== undefined && d.mlt !== undefined ? 1.724e-8 * (1 + 0.00393 * (temp - 20)) * nj * d.mlt / (Math.PI * dia * dia / 4 * Math.max(1, d.par)) : 0;
    const r = Math.max(rw, 1e-6);
    d.turns.forEach((n: number, i: number) => {
      const sg = (d.flip ? -1 : 1) * (d.rev[i] ? -1 : 1), rk = r * n / nj, rs = rk * rsk;
      secs.push({ a: first + i, b: first + i + 1, ratio: sg * n / nref, r: rk, l: llk * n / nj, rs, ls: rs > 0 ? rs / (2 * Math.PI * fsk) : 0 });
    });
    wm.push({ first, n: d.pins.length, cw: d.cw, cint: d.cint });
    first += d.pins.length;
  }
  const bsat = num('bsat', 0), satOn = num('sat', 1) !== 0 && bsat > 0 && ae > 0;
  let lamC = 0, lSat = 0, i0 = 0;
  if (satOn) { lamC = nref * bsat * ae; lSat = Math.min(0.9, Math.max(1e-4, num('lsat', 0.02))) * lm; i0 = lamC / (lm - lSat); }
  const knee = Math.min(40, Math.max(1, num('knee', 4)));
  let rc = 0;
  if (sp.rc !== undefined) rc = num('rc', 0);
  else if (sp.pv !== undefined && ae > 0 && le > 0 && sp.pv_f !== undefined && sp.pv_b !== undefined) { const vr = 2 * Math.PI * num('pv_f', 0) * nref * ae * num('pv_b', 0) / Math.SQRT2; rc = vr * vr / (num('pv', 0) * ae * le); }
  const gCore = rc > 0 && isFinite(rc) ? 1 / rc : 0;
  wm.forEach((w, j) => {
    const f = w.first, l = w.first + w.n - 1;
    if (w.cw > 0) caps.push([f, l, w.cw]);
    if (j > 0 && w.cint > 0) { caps.push([f, wm[0].first, w.cint / 2]); caps.push([l, wm[0].first + wm[0].n - 1, w.cint / 2]); }
  });
  const [re, leE] = rce > 0 ? [rce, rce / (2 * Math.PI * fce)] : [0, 0];
  return { err, m: { secs, npins: first, lm, lSat, lamC, i0, knee, gCore, caps, re, le: leE } };
}
class XfmrWdg extends Dev {
  spec: ParamSpec = {};
  // xfmr_wdg.rs: every section is a branch V(a) - V(b) = ratio vm + (r + L d/dt) i (+ the skin branch rs || ls), the core
  // the pair vm (internal node) and im (branch): im + vm / Rc (+ eddy) - sum ratio_k i_k = 0 and vm = d lambda(im) / dt,
  // lambda linear (Lm im) or saturating (L_sat im + lam_c x / (1 + |x|^knee)^(1/knee), x = im / i0). No inductance matrix.
  nl = true; iter = true;
  m: any = null; nSk = 0;
  st: JFlux[] = []; sk: JFlux[] = []; core = new JFlux(); ed = new JFlux(); cst: JCapState[] = [];
  skIdx: number[] = [];
  lim = 0;
  setup() {
    const r = xfmrModel(this.part.p ?? {});
    if (r.err.length) { this.m = null; this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} ${r.err.join(', ')}.`, fix: `Fix the windings or the core settings of ${this.id}.` }]; return; }
    const m = r.m;
    if (m.npins !== this.n.length) { this.m = null; this.loadDiags = [{ code: 'E_MODEL', message: `${this.id} has ${this.n.length} pins but its windings define ${m.npins}.`, fix: `Change the windings of ${this.id} back, or re-place it from the library.` }]; return; }
    this.loadDiags = [];
    const same = this.m && this.m.secs.length === m.secs.length;
    this.m = m;
    this.nInternal = 1;
    this.skIdx = []; let ns = 0;
    for (const sc of m.secs) this.skIdx.push(sc.rs > 0 ? ns++ : -1);
    this.nSk = ns;
    this.nBranch = 1 + m.secs.length + ns + (m.re > 0 ? 1 : 0);
    if (!same) { this.st = m.secs.map(() => new JFlux()); this.sk = Array.from({ length: ns }, () => new JFlux()); this.cst = m.caps.map(() => new JCapState()); }
  }
  get vm() { return this.internal[0]; }
  lambda(im: number): [number, number] {
    const m = this.m;
    if (m.lamC === 0) return [m.lm * im, m.lm];
    const x = im / m.i0, n = m.knee, q = 1 + Math.pow(Math.abs(x), n);
    const q1n = Math.pow(q, 1 / n), dh = Math.pow(q, -(n + 1) / n);
    return [m.lSat * im + m.lamC * x / q1n, m.lSat + (m.lm - m.lSat) * dh];
  }
  stampNL(c: Ctx) {
    const m = this.m;
    if (!m) return;
    const vmr = this.vm - 1, imr = this.br;
    m.secs.forEach((sc: XSec, k: number) => {
      const br = this.br + 1 + k, a = this.n[sc.a] - 1, b = this.n[sc.b] - 1;
      at(c, a, br, 1); at(c, b, br, -1); at(c, br, a, 1); at(c, br, b, -1);
      at(c, br, vmr, -sc.ratio); at(c, imr, br, -sc.ratio);
      if (sc.l > 0) { const f = this.st[k], ag0 = f.k(c); at(c, br, br, -(sc.r + ag0 * sc.l)); c.z[br] += f.hist(c); }
      else at(c, br, br, -sc.r);
      const s = this.skIdx[k];
      if (s >= 0) {
        // (rs || ls) in series: v = rs (i - iL), ls diL/dt = v
        const ib = this.br + 1 + m.secs.length + s, f = this.sk[s], ag0 = f.k(c);
        at(c, br, br, -sc.rs); at(c, br, ib, sc.rs); at(c, ib, br, sc.rs);
        at(c, ib, ib, -(sc.rs + ag0 * sc.ls)); c.z[ib] += f.hist(c);
      }
    });
    if (m.re > 0) {
      const ie = this.br + 1 + m.secs.length + this.nSk, ag0 = this.ed.k(c);
      at(c, imr, ie, 1); at(c, ie, vmr, 1); at(c, ie, ie, -(m.re + ag0 * m.le)); c.z[ie] += this.ed.hist(c);
    }
    at(c, imr, imr, 1); at(c, imr, vmr, m.gCore); at(c, vmr, vmr, 1);
    const im = c.x[imr], [lam, dl] = this.lambda(im), ag0 = this.core.k(c);
    // vm - d lambda / dt = 0, linearised at the iterate: d lambda/dt = ag0 lambda + hist
    at(c, vmr, imr, -ag0 * dl);
    c.z[vmr] += ag0 * lam + this.core.hist(c) - ag0 * dl * im;
    this.lim = im;
    m.caps.forEach(([a, b, cv]: [number, number, number], k: number) => {
      const st = this.cst[k]; stG(c, this.n[a], this.n[b], st.k(c) * cv); stI(c, this.n[a], this.n[b], st.hist(c, cv * st.v));
    });
  }
  update(c: Ctx) {
    if (!this.m || this.m.lamC === 0) return 0;
    const im = c.x[this.br], d = Math.abs(im - this.lim) / (1e-12 + 1e-3 * Math.max(Math.abs(im), Math.abs(this.lim)));
    return d > 1 ? d : 0;
  }
  accept(c: Ctx) {
    const m = this.m, pin = this.n.map(() => 0);
    if (!m) { this.pinI = pin; return; }
    m.secs.forEach((sc: XSec, k: number) => {
      const i = c.x[this.br + 1 + k];
      pin[sc.a] += i; pin[sc.b] -= i;
      if (sc.l > 0) this.st[k].accept(c, sc.l * i);
      const s = this.skIdx[k];
      if (s >= 0) this.sk[s].accept(c, sc.ls * c.x[this.br + 1 + m.secs.length + s]);
    });
    if (m.re > 0) this.ed.accept(c, m.le * c.x[this.br + 1 + m.secs.length + this.nSk]);
    this.core.accept(c, this.lambda(c.x[this.br])[0]);
    m.caps.forEach(([a, b, cv]: [number, number, number], k: number) => {
      const v = nv(c, this.n[a]) - nv(c, this.n[b]), st = this.cst[k];
      st.accept(c, cv * v, cv * st.v, v); pin[a] += st.i; pin[b] -= st.i;
    });
    this.pinI = pin;
  }
  save() { return { st: this.st.map(f => [f.q, f.v]), sk: this.sk.map(f => [f.q, f.v]), core: [this.core.q, this.core.v], ed: [this.ed.q, this.ed.v], c: this.cst.map(x => [x.v, x.i]) }; }
  restore(s: any) {
    if (!s || !Array.isArray(s.st) || s.st.length !== this.st.length) return;
    s.st.forEach((x: number[], k: number) => { [this.st[k].q, this.st[k].v] = x; });
    if (Array.isArray(s.sk) && s.sk.length === this.sk.length) s.sk.forEach((x: number[], k: number) => { [this.sk[k].q, this.sk[k].v] = x; });
    [this.core.q, this.core.v] = s.core; [this.ed.q, this.ed.v] = s.ed;
    if (Array.isArray(s.c) && s.c.length === this.cst.length) s.c.forEach((x: number[], k: number) => { [this.cst[k].v, this.cst[k].i] = x; });
  }
}
/** analog.rs windings: (pin a, pin b, turns ratio to the first) per variant */
function multiWindings(variant: string | undefined, p: Record<string, number>): [number, number, number][] {
  const r = p.ratio;
  switch (variant) {
    case 'ct_pri': return [[0, 1, 0.5], [1, 2, 0.5], [3, 4, r]];
    case 'dual': return [[0, 1, 1], [2, 3, r], [4, 5, p.ratio2 ?? r]];
    case 'flyback': return [[0, 1, 1], [2, 3, p.ratio_aux], [4, 5, r]];
    case 'current': return [[0, 1, 1], [2, 3, p.n]];
    default: return [[0, 1, 1], [2, 3, 0.5 * r], [3, 4, 0.5 * r]];
  }
}
class XfmrMulti extends Dev {
  spec: ParamSpec = { lp: { def: 1e-3, gt: 0 }, ratio: { def: 1, gt: 0 }, ratio2: { def: undefined, gt: 0 }, ratio_aux: { def: 0.2, gt: 0 }, k: { def: undefined, min: 0, max: 1 }, rp: { def: 0, min: 0 }, rs: { def: 0, min: 0 }, n: { def: 100, gt: 0 } };
  // analog.rs XfmrMulti: coupled windings, L_i = lp n_i^2, M_ij = k sqrt(L_i L_j) (k 0.999, flyback 0.98), each a branch with
  // its resistance (rp on the first, rs on the others, at least 1 uOhm) and its flux sum_j M_ij i_j
  w: [number, number, number][] = []; M: number[][] = []; fx: JFlux[] = [];
  setup() {
    this.w = multiWindings(this.part.variant, this.p);
    const k = this.p.k ?? (this.part.variant === 'flyback' ? 0.98 : 0.999), L = this.w.map(x => this.p.lp * x[2] * x[2]);
    this.M = L.map((li, i) => L.map((lj, j) => (i === j ? li : k * Math.sqrt(li * lj))));
    this.nBranch = this.w.length;
    if (this.fx.length !== this.w.length) this.fx = this.w.map(() => new JFlux());
  }
  stampA(c: Ctx) {
    this.w.forEach(([a, b], i) => {
      const br = this.br + i, ra = this.n[a] - 1, rb = this.n[b] - 1, kk = this.fx[i].k(c);
      at(c, ra, br, 1); at(c, rb, br, -1); at(c, br, ra, 1); at(c, br, rb, -1);
      at(c, br, br, -Math.max(i === 0 ? this.p.rp : this.p.rs, 1e-6));
      this.w.forEach((_, j) => at(c, br, this.br + j, -kk * this.M[i][j]));
    });
  }
  stampZ(c: Ctx) { this.w.forEach((_, i) => { c.z[this.br + i] += this.fx[i].hist(c); }); }
  accept(c: Ctx) {
    const pin = this.n.map(() => 0);
    this.w.forEach(([a, b], i) => {
      const cur = c.x[this.br + i]; pin[a] += cur; pin[b] -= cur;
      this.fx[i].accept(c, this.w.reduce((s, _, j) => s + this.M[i][j] * c.x[this.br + j], 0));
    });
    this.pinI = pin;
  }
  save() { return this.fx.map(f => [f.q, f.v]); }
  restore(s: any) { if (Array.isArray(s) && s.length === this.fx.length) s.forEach((x: number[], k: number) => { [this.fx[k].q, this.fx[k].v] = x; }); }
}

/* ------------------------------------------------------------ single gate units (digital.rs Chip, type gate)
 * The combinational `gate` variants without supply pins (and2..and8, nand, or, nor, xor2, xnor2, buf, inv, the Schmitt
 * buf_st / inv_st, tri_buf / tri_inv with an active-low oe), as digital.rs Chip builds them with the HC family: the inputs
 * switch at vcc / 2 (Schmitt: +- 0.075 vcc), 3.5 pF each to ground; the output follows after tpd (9 ns, inertial: a pulse
 * shorter than tpd never reaches it) with a 6 ns edge, 50 ohm to the internal vcc (5 V) when high and 40 ohm to ground
 * when low (od = 1: no high side). Variants with supply pins (_p) and the flip-flop, counter and table units are not in
 * this engine: they are left open and named (E_MODEL). */
const GATE_BASES = ['and2', 'and3', 'and4', 'and8', 'nand2', 'nand3', 'nand4', 'nand8', 'or2', 'or3', 'or4', 'or8', 'nor2', 'nor3', 'nor4', 'nor8', 'xor2', 'xnor2', 'buf', 'inv', 'buf_st', 'inv_st', 'tri_buf', 'tri_inv'];
class Gate extends Dev {
  spec: ParamSpec = { vcc: { def: 5 }, tpd: { def: undefined, min: 0 }, od: { def: 0 }, rout: { def: undefined, gt: 0 }, schmitt: { def: 0 } };
  ok = true; base = 'nand2'; nin = 2; schmitt = false;
  rh = 50; rl = 40; tpd = 9e-9;
  lvl = new Edge(0, 6e-9); oe = new Edge(1, 6e-9);
  lv = 0; outNow = 0; oeNow = 1;
  q: [number, number, number][] = [];
  cin: JCapState[] = [];
  perStep = true;
  setup() {
    const v = this.part.variant ?? 'nand2';
    this.ok = GATE_BASES.includes(v);
    this.loadDiags = this.ok ? [] : [{ code: 'E_MODEL', message: `The JS live engine has no model for type "gate" variant ${v} (${this.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' }];
    this.base = v;
    this.nin = this.part.pins.length - 1;
    this.schmitt = this.p.schmitt >= 0.5 || v.includes('_st');
    if (this.p.rout != null) { this.rh = Math.max(1e-3, this.p.rout); this.rl = this.rh; } else { this.rh = 50; this.rl = 40; }
    this.tpd = this.p.tpd != null ? this.p.tpd : 9e-9;
    while (this.cin.length < this.nin) this.cin.push(new JCapState());
  }
  /** input levels at the solution (hysteretic for Schmitt inputs) */
  read(c: Ctx) {
    const vcc = Math.max(0, this.p.vcc), th = 0.5 * vcc, h = this.schmitt ? 0.075 * vcc : 0;
    let b = 0;
    for (let k = 0; k < this.nin; k++) {
      const v = nv(c, this.n[k]), was = (this.lv >> k & 1) === 1;
      if (was ? v > th - h : v > th + h) b |= 1 << k;
    }
    return b;
  }
  /** outputs and enables for input levels i */
  evalOut(i: number): [number, number] {
    const v = this.base, bit = (k: number) => (i >> k & 1) === 1, m = (1 << this.nin) - 1;
    if (v.startsWith('tri')) return [+(bit(0) !== v.endsWith('inv')), bit(1) ? 0 : 1];
    if (v === 'buf' || v === 'buf_st') return [+bit(0), 1];
    if (v === 'inv' || v === 'inv_st') return [+!bit(0), 1];
    if (v === 'xor2') return [+(bit(0) !== bit(1)), 1];
    if (v === 'xnor2') return [+(bit(0) === bit(1)), 1];
    const and = (i & m) === m, or = (i & m) !== 0;
    if (v.startsWith('nand')) return [+!and, 1];
    if (v.startsWith('and')) return [+and, 1];
    if (v.startsWith('nor')) return [+!or, 1];
    return [+or, 1];
  }
  /** (high-side g to vcc, low-side g to ground) at time t */
  g(t: number): [number, number] {
    const s = this.lvl.value(t), e = this.oe.value(t);
    return [(this.p.od >= 0.5 ? 0 : e * s / this.rh) + 1e-9, e * (1 - s) / this.rl + 1e-9];
  }
  stampA(c: Ctx) {
    if (!this.ok) return;
    const [gh, gl] = this.g(c.t), out = this.n[this.nin];
    stG(c, out, 0, gh + gl);
    for (let k = 0; k < this.nin; k++) stG(c, this.n[k], 0, this.cin[k].k(c) * 3.5e-12);
  }
  stampZ(c: Ctx) {
    if (!this.ok) return;
    const [gh] = this.g(c.t);
    stI(c, 0, this.n[this.nin], gh * this.p.vcc);
    for (let k = 0; k < this.nin; k++) stI(c, this.n[k], 0, this.cin[k].hist(c, 3.5e-12 * this.cin[k].v));
  }
  event(c: Ctx) { return this.ok && !c.dc && this.read(c) !== this.lv; }
  nextBreakpoint(t: number) {
    let b = this.q.length && this.q[0][0] > t ? this.q[0][0] : Infinity;
    return Math.min(b, this.lvl.nextBreakpoint(t), this.oe.nextBreakpoint(t));
  }
  apply(t: number, o: number, e: number, now: boolean) {
    let ch = false;
    if (now) {
      if (this.lvl.target !== o || this.oe.target !== e) ch = true;
      this.lvl = new Edge(o, this.lvl.tr); this.oe = new Edge(e, this.oe.tr);
    } else {
      if (this.lvl.target !== o) { this.lvl.go(t, o); ch = true; }
      if (this.oe.target !== e) { this.oe.go(t, e); ch = true; }
    }
    this.outNow = o; this.oeNow = e;
    return ch;
  }
  accept(c: Ctx) { this.take(c, !!c.dc); }
  dcAccept(c: Ctx) { this.take(c, true); }
  take(c: Ctx, dc: boolean) {
    if (!this.ok) return;
    const t = c.t;
    // pin currents of the solution: the input capacitors and the output stage
    const [gh, gl] = this.g(t), out = this.n[this.nin], vo = nv(c, out);
    const pin = this.n.map(() => 0);
    for (let k = 0; k < this.nin; k++) {
      const v = nv(c, this.n[k]);
      if (!dc) this.cin[k].accept(c, 3.5e-12 * v, 3.5e-12 * this.cin[k].v, v); else { this.cin[k].v = v; this.cin[k].i = 0; }
      pin[k] = this.cin[k].i;
    }
    pin[this.nin] = gh * (vo - this.p.vcc) + gl * vo;
    this.pinI = pin;
    let ch = false;
    const lv = this.read(c);
    if (lv !== this.lv || dc) {
      this.lv = lv;
      const [o, e] = this.evalOut(lv);
      if (dc) { this.q = []; ch = this.apply(t, o, e, true) || ch; }
      else {
        const last = this.q.length ? [this.q[this.q.length - 1][1], this.q[this.q.length - 1][2]] : [this.outNow, this.oeNow];
        if (o === this.outNow && e === this.oeNow && this.q.length) { this.q = []; ch = true; } // inertial delay
        else if (o !== last[0] || e !== last[1]) { this.q.push([t + this.tpd, o, e]); if (this.q.length > 8) this.q.shift(); ch = true; }
      }
    }
    const eps = 1e-15 + t * 1e-13;
    while (this.q.length && this.q[0][0] <= t + eps) { const [, o, e] = this.q.shift()!; ch = this.apply(t, o, e, false) || ch; }
    if (ch) this.changed = true;
  }
  save() { return { lv: this.lv, o: this.outNow, e: this.oeNow, q: this.q.map(x => x.slice()) }; }
  restore(s: any) { if (s && typeof s.lv === 'number') { this.lv = s.lv; this.apply(0, s.o, s.e, true); this.q = (s.q ?? []).map((x: number[]) => x.slice()); } }
}

/* ------------------------------------------------------------ datasheet parameters of passives (0.6.1)
 * The same keys and numbers as crates/bs-engine/src/devices/passive_x.rs (docs/DEVICES.md): temperature coefficients,
 * a resistor's voltage coefficient, ESL and parallel capacitance, a capacitor's leakage and DC-bias curve, an inductor's
 * SRF, parallel R and saturation curve. A part that sets none of them keeps the plain models above. */
/** 1 + tc1 dT + tc2 dT^2 when the part sets a temperature coefficient, else 1 */
function tcFactor(sp: Record<string, any>): number {
  const t1 = Number(sp.tc1) || 0, t2 = Number(sp.tc2) || 0;
  if (!t1 && !t2) return 1;
  const dt = (sp.temp !== undefined && sp.temp !== '' ? Number(sp.temp) : 27) - (sp.tnom !== undefined && sp.tnom !== '' ? Number(sp.tnom) : 27);
  return 1 + t1 * dt + t2 * dt * dt;
}
const posNum = (sp: Record<string, any>, k: string) => { const v = Number(sp?.[k]); return isFinite(v) && v > 0 ? v : 0; };
const anyNum = (sp: Record<string, any>, k: string) => { const v = Number(sp?.[k]); return isFinite(v) ? v : 0; };
/** a stored [[x, y], ...] curve: finite pairs sorted by x (devices/curve.rs `points`) */
function pcurveOf(sp: Record<string, any>, k: string): [number, number][] {
  const a = sp?.[k];
  if (!Array.isArray(a)) return [];
  const v = a.filter((q: any) => Array.isArray(q) && isFinite(Number(q[0])) && isFinite(Number(q[1]))).map((q: any) => [Number(q[0]), Number(q[1])] as [number, number]).sort((x, y) => x[0] - y[0]);
  return v.filter((q, i) => i === v.length - 1 || v[i + 1][0] !== q[0]);
}
function pcurveAt(c: [number, number][], x: number): number {
  const n = c.length;
  if (x <= c[0][0]) return c[0][1];
  if (x >= c[n - 1][0]) return c[n - 1][1];
  let k = 1;
  while (c[k][0] < x) k++;
  const [x0, y0] = c[k - 1], [x1, y1] = c[k];
  return y0 + (x - x0) / (x1 - x0) * (y1 - y0);
}
/** The small-signal ratio law of devices/passive_x.rs `Ratio`: the stored curve, else the closed forms of DEVICES_EXT B1
 *  (ceramic `dc_bias` with `vrated`, inductor `isat`). `at(a)` is the ratio at |v| or |i|, `int(a)` its integral from 0. */
type Law = { at: (a: number) => number; int: (a: number) => number } | null;
const curveLaw = (c: [number, number][]): Law => (c.length ? { at: (a: number) => pcurveAt(c, a), int: (a: number) => curveInt(c, a) } : null);
function capLaw(sp: Record<string, any>): Law {
  const cv = curveLaw(pcurveOf(sp, 'cbias'));
  if (cv) return cv;
  const k = Math.min(posNum(sp, 'dc_bias'), 0.95), vr = sp.vrated !== undefined && sp.vrated !== '' ? posNum(sp, 'vrated') : 50;
  if (!(k > 0 && vr > 0)) return null;
  return {
    at: (a: number) => { const u = Math.min(a, vr) / vr; return 1 - k * u * u; },
    int: (a: number) => { const u = Math.min(a, vr); return u - k * u * u * u / (3 * vr * vr) + (1 - k) * (a - u); },
  };
}
function indLaw(sp: Record<string, any>): Law {
  const cv = curveLaw(pcurveOf(sp, 'lisat'));
  if (cv) return cv;
  const s = posNum(sp, 'isat');
  if (!(s > 0 && isFinite(s))) return null;
  return { at: (a: number) => 1 / (1 + (a / s) * (a / s)), int: (a: number) => s * Math.atan(a / s) };
}
/** passive_x.rs `cap_value`: a trimmer with `cmax` is cmin + pos (cmax - cmin), pos 0.5 and clamped to 0..1, else `c` */
function capValue(part: BscPart, c: number): number {
  const sp = part.p ?? {};
  if (part.variant === 'trimmer' && sp.cmax !== undefined && sp.cmax !== '') {
    const lo = Number(sp.cmin) || 0, hi = Number(sp.cmax), ps = sp.pos !== undefined && sp.pos !== '' ? Math.min(1, Math.max(0, Number(sp.pos))) : 0.5;
    const v = lo + ps * (hi - lo);
    if (v > 0 && isFinite(v)) return v;
  }
  return c;
}
/** integral of the curve from 0 to x (x >= 0; flat beyond the ends) */
function curveInt(c: [number, number][], x: number): number {
  if (x <= 0) return 0;
  const prim = (u: number) => {
    const [x0, y0] = c[0];
    if (u <= x0) return y0 * (u - x0);
    let acc = 0;
    for (let k = 1; k < c.length; k++) {
      const [xa, ya] = c[k - 1], [xb, yb] = c[k];
      if (u <= xa) break;
      const hi = Math.min(u, xb), yhi = ya + (yb - ya) * (hi - xa) / (xb - xa);
      acc += 0.5 * (ya + yhi) * (hi - xa);
    }
    const [xl, yl] = c[c.length - 1];
    return u > xl ? acc + yl * (u - xl) : acc;
  };
  return prim(x) - prim(0);
}
/** the integration state of a coil: current and voltage of the last step */
class JCoil {
  i = 0; v = 0;
  k(c: Ctx, L: number) { return c.trap ? 2 * L / c.dt : L / c.dt; }
  stampA(c: Ctx, a: number, b: number, br: number, L: number) {
    at(c, row(a), br, 1); at(c, row(b), br, -1); at(c, br, row(a), 1); at(c, br, row(b), -1); at(c, br, br, -this.k(c, L));
  }
  stampZ(c: Ctx, br: number, L: number) { c.z[br] += c.trap ? -(this.k(c, L) * this.i + this.v) : -this.k(c, L) * this.i; }
  accept(c: Ctx, a: number, b: number, br: number) { this.v = nv(c, a) - nv(c, b); this.i = c.x[br]; }
}
/** a capacitor with charge q(v): state is the last voltage and current (an edit of C keeps the voltage) */
class JCapState {
  v = 0; i = 0;
  k(c: Ctx) { return c.trap ? 2 / c.dt : 1 / c.dt; }
  /** history current of the Norton form i = k q(v) + hist */
  hist(c: Ctx, qprev: number) { return -this.k(c) * qprev - (c.trap ? this.i : 0); }
  accept(c: Ctx, q: number, qprev: number, v: number) { this.i = this.k(c) * (q - qprev) - (c.trap ? this.i : 0); this.v = v; }
}

class ResX extends Dev {
  spec: ParamSpec = { r: { def: 1000, gt: 0 } };
  r = 1000; vc1 = 0; vc2 = 0; esl = 0; cp = 0; vr = 0;
  coil = new JCoil(); cps = new JCapState();
  setup() {
    const sp = this.part.p ?? {};
    this.r = Math.max(this.p.r * tcFactor(sp), 1e-9);
    this.vc1 = anyNum(sp, 'vc1'); this.vc2 = anyNum(sp, 'vc2');
    this.esl = posNum(sp, 'esl'); this.cp = posNum(sp, 'cp');
    this.nl = this.iter = !!(this.vc1 || this.vc2);
    this.nBranch = this.esl > 0 ? 1 : 0; this.nInternal = this.esl > 0 ? 1 : 0;
  }
  top() { return this.esl > 0 ? this.internal[0] : this.n[0]; }
  f(v: number): [number, number] {
    let s = 1 + this.vc1 * v + this.vc2 * v * v, ds = this.vc1 + 2 * this.vc2 * v;
    if (s < 1e-3) { s = 1e-3; ds = 0; }
    return [v / (this.r * s), (s - v * ds) / (this.r * s * s)];
  }
  stampA(c: Ctx) {
    if (this.esl > 0) this.coil.stampA(c, this.n[0], this.top(), this.br, this.esl);
    if (!this.nl) stG(c, this.top(), this.n[1], 1 / this.r);
    if (this.cp > 0) stG(c, this.n[0], this.n[1], this.cps.k(c) * this.cp);
  }
  stampNL(c: Ctx) { const [i, g] = this.f(this.vr); stG(c, this.top(), this.n[1], g); stI(c, this.top(), this.n[1], i - g * this.vr); }
  stampZ(c: Ctx) {
    if (this.esl > 0) this.coil.stampZ(c, this.br, this.esl);
    if (this.cp > 0) stI(c, this.n[0], this.n[1], this.cps.hist(c, this.cp * this.cps.v));
  }
  update(c: Ctx) {
    const vn = nv(c, this.top()) - nv(c, this.n[1]);
    const d = Math.abs(vn - this.vr);
    this.vr = vn;
    return d > 1e-6 + 1e-4 * Math.abs(vn) ? d : 0;
  }
  accept(c: Ctx) {
    const vr = nv(c, this.top()) - nv(c, this.n[1]);
    let i = this.esl > 0 ? c.x[this.br] : this.f(vr)[0];
    if (this.esl > 0) this.coil.accept(c, this.n[0], this.top(), this.br);
    if (this.cp > 0) { const v = nv(c, this.n[0]) - nv(c, this.n[1]); this.cps.accept(c, this.cp * v, this.cp * this.cps.v, v); i += this.cps.i; }
    this.pinI[0] = i; this.pinI[1] = -i;
  }
  save() { return [this.coil.i, this.coil.v, this.cps.v, this.cps.i, this.vr]; }
  restore(s: any) { if (Array.isArray(s)) { [this.coil.i, this.coil.v, this.cps.v, this.cps.i, this.vr] = s; } }
}

class CapX extends Dev {
  spec: ParamSpec = { c: { def: 1e-6, gt: 0 }, ic: { def: undefined }, esr: { def: 0, min: 0 } };
  C = 1e-6; esl = 0; rleak = 0; bias: Law = null; vi = 0;
  coil = new JCoil(); st = new JCapState();
  seeded = false;
  setup() {
    const sp = this.part.p ?? {};
    this.C = capValue(this.part, this.p.c) * tcFactor(sp);
    this.esl = posNum(sp, 'esl'); this.rleak = posNum(sp, 'rleak'); this.bias = capLaw(sp);
    this.nl = this.iter = this.bias !== null;
    const esr = this.p.esr > 0 ? 1 : 0;
    this.nInternal = (this.esl > 0 ? 1 : 0) + esr;
    this.nBranch = this.esl > 0 ? 1 : 0;
    if (!this.seeded && typeof this.p.ic === 'number') this.st.v = this.p.ic;
    this.seeded = true;
  }
  /** nodes: pin a - ESL - ESR - (C || Rleak) - pin b */
  afterL() { return this.esl > 0 ? this.internal[0] : this.n[0]; }
  top() { return this.p.esr > 0 ? this.internal[this.esl > 0 ? 1 : 0] : this.afterL(); }
  qc(v: number): [number, number] {
    if (!this.bias) return [this.C * v, this.C];
    return [this.C * Math.sign(v || 1) * this.bias.int(Math.abs(v)), this.C * this.bias.at(Math.abs(v))];
  }
  stampA(c: Ctx) {
    if (this.esl > 0) this.coil.stampA(c, this.n[0], this.afterL(), this.br, this.esl);
    if (this.p.esr > 0) stG(c, this.afterL(), this.top(), 1 / this.p.esr);
    if (this.rleak > 0) stG(c, this.top(), this.n[1], 1 / this.rleak);
    if (!this.nl) stG(c, this.top(), this.n[1], this.st.k(c) * this.C);
  }
  stampNL(c: Ctx) {
    const v0 = this.vi, [q0, c0] = this.qc(v0), k = this.st.k(c);
    stG(c, this.top(), this.n[1], k * c0);
    stI(c, this.top(), this.n[1], k * (q0 - c0 * v0) + this.st.hist(c, this.qc(this.st.v)[0]));
  }
  stampZ(c: Ctx) {
    if (this.esl > 0) this.coil.stampZ(c, this.br, this.esl);
    if (!this.nl) stI(c, this.top(), this.n[1], this.st.hist(c, this.qc(this.st.v)[0]));
  }
  update(c: Ctx) {
    const vn = nv(c, this.top()) - nv(c, this.n[1]);
    const d = Math.abs(vn - this.vi);
    this.vi = vn;
    return d > 1e-6 + 1e-4 * Math.abs(vn) ? d : 0;
  }
  accept(c: Ctx) {
    const v = nv(c, this.top()) - nv(c, this.n[1]);
    this.st.accept(c, this.qc(v)[0], this.qc(this.st.v)[0], v);
    let i = this.st.i + (this.rleak > 0 ? v / this.rleak : 0);
    if (this.esl > 0) { this.coil.accept(c, this.n[0], this.afterL(), this.br); i = c.x[this.br]; }
    this.pinI[0] = i; this.pinI[1] = -i;
  }
  save() { return [this.st.v, this.st.i, this.coil.i, this.coil.v, this.vi]; }
  restore(s: any) { if (Array.isArray(s)) { [this.st.v, this.st.i, this.coil.i, this.coil.v, this.vi] = s; } }
}

class IndX extends Dev {
  spec: ParamSpec = { l: { def: 1e-3, gt: 0 }, ic: { def: undefined }, dcr: { def: 0, min: 0 } };
  nBranch = 1;
  L = 1e-3; cp = 0; rp = Infinity; sat: Law = null; i0 = 0;
  iprev = 0; vL = 0; cps = new JCapState(); seeded = false;
  setup() {
    const sp = this.part.p ?? {};
    this.L = this.p.l * tcFactor(sp);
    this.sat = indLaw(sp);
    this.cp = sp.cp !== undefined && sp.cp !== '' ? posNum(sp, 'cp') : (posNum(sp, 'srf') > 0 ? 1 / (this.p.l * (2 * Math.PI * posNum(sp, 'srf')) ** 2) : 0);
    const rp = Number(sp.rp);
    this.rp = isFinite(rp) && rp > 0 ? rp : Infinity;
    this.nl = this.iter = this.sat !== null;
    if (!this.seeded && typeof this.p.ic === 'number') this.iprev = this.p.ic;
    this.seeded = true;
  }
  fl(i: number): [number, number] {
    if (!this.sat) return [this.L * i, this.L];
    return [this.L * Math.sign(i || 1) * this.sat.int(Math.abs(i)), this.L * this.sat.at(Math.abs(i))];
  }
  kk(c: Ctx) { return c.trap ? 2 / c.dt : 1 / c.dt; }
  stampA(c: Ctx) {
    const a = row(this.n[0]), b = row(this.n[1]), r = this.br;
    at(c, a, r, 1); at(c, b, r, -1); at(c, r, a, 1); at(c, r, b, -1);
    at(c, r, r, -this.p.dcr);
    if (!this.nl) at(c, r, r, -this.kk(c) * this.L);
    if (this.cp > 0) stG(c, this.n[0], this.n[1], this.cps.k(c) * this.cp);
    if (isFinite(this.rp)) stG(c, this.n[0], this.n[1], 1 / this.rp);
  }
  hist(c: Ctx) { return -this.kk(c) * this.fl(this.iprev)[0] - (c.trap ? this.vL : 0); }
  stampNL(c: Ctx) {
    const i0 = this.i0, [f0, ld] = this.fl(i0), k = this.kk(c);
    at(c, this.br, this.br, -k * ld);
    c.z[this.br] += k * (f0 - ld * i0) + this.hist(c);
  }
  stampZ(c: Ctx) {
    if (!this.nl) c.z[this.br] += this.hist(c);
    if (this.cp > 0) stI(c, this.n[0], this.n[1], this.cps.hist(c, this.cp * this.cps.v));
  }
  update(c: Ctx) {
    const i = c.x[this.br], d = Math.abs(i - this.i0);
    this.i0 = i;
    return d > 1e-9 + 1e-4 * Math.abs(i) ? d : 0;
  }
  accept(c: Ctx) {
    const i = c.x[this.br], v = nv(c, this.n[0]) - nv(c, this.n[1]);
    this.vL = v - this.p.dcr * i; this.iprev = i; this.i0 = i;
    let it = i;
    if (this.cp > 0) { this.cps.accept(c, this.cp * v, this.cp * this.cps.v, v); it += this.cps.i; }
    if (isFinite(this.rp)) it += v / this.rp;
    this.pinI[0] = it; this.pinI[1] = -it;
  }
  save() { return [this.iprev, this.vL, this.cps.v, this.cps.i, this.i0]; }
  restore(s: any) { if (Array.isArray(s)) { [this.iprev, this.vL, this.cps.v, this.cps.i, this.i0] = s; } }
}

const resWants = (sp: Record<string, any>) => !!(Number(sp.tc1) || Number(sp.tc2)) || !!(anyNum(sp, 'vc1') || anyNum(sp, 'vc2')) || posNum(sp, 'esl') > 0 || posNum(sp, 'cp') > 0;
const capWants = (sp: Record<string, any>) => !!(Number(sp.tc1) || Number(sp.tc2)) || posNum(sp, 'rleak') > 0 || posNum(sp, 'esl') > 0 || capLaw(sp) !== null;
const indWants = (sp: Record<string, any>) => !!(Number(sp.tc1) || Number(sp.tc2)) || indLaw(sp) !== null || posNum(sp, 'srf') > 0 || posNum(sp, 'cp') > 0 || (isFinite(Number(sp.rp)) && Number(sp.rp) > 0);
/** a constructor that builds the extended model when the part sets one of the datasheet keys, else the plain one */
function pickModel(Plain: new (part: BscPart, n: number[]) => Dev, Ext: new (part: BscPart, n: number[]) => Dev, wants: (sp: Record<string, any>) => boolean) {
  return function (part: BscPart, n: number[]) { return new ((wants(part.p ?? {}) ? Ext : Plain))(part, n); } as unknown as new (part: BscPart, n: number[]) => Dev;
}
/** keys whose change adds or removes nodes or branches, or switches the model: the engine rebuilds (state kept) */
export const PASSIVE_STRUCT_KEYS = new Set(['tc1', 'tc2', 'vc1', 'vc2', 'esl', 'esr', 'cp', 'rp', 'rleak', 'cbias', 'lisat', 'srf', 'ic', 'dc_bias', 'isat']);
export const PASSIVE_TYPES = new Set(['res', 'cap', 'ind']);

/* ------------------------------------------------------------ registry */
type DevCtor = new (part: BscPart, n: number[]) => Dev;
export const DEVICES: Record<string, DevCtor> = {
  res: pickModel(Res, ResX, resWants), pot: Pot, cap: pickModel(Cap, CapX, capWants), ind: pickModel(Ind, IndX, indWants), wireseg: Wireseg, xfmr: Xfmr, switch: Switch, fuse: Fuse, vswitch: VSwitch,
  vdc: Vdc, vsin: Vsin, vpulse: Vpulse, vpwl: Vpwl, vfunc: Vfunc, vsquare: Vsquare, battery: Battery, idc: Idc, isin: Isin, ifunc: Ifunc, vcvs: pickModel(Vcvs, PolySrc, polyWants), vccs: pickModel(Vccs, PolySrc, polyWants), ccvs: pickModel(Ccvs, PolySrc, polyWants), cccs: pickModel(Cccs, PolySrc, polyWants),
  diode: Diode, led: Led, npn: Bjt, pnp: Bjt, nmos: Mos, pmos: Mos,
  opamp: OpAmp, comparator: Comparator, vref: Vref, timer555: Timer555, reg: Reg, pwmgen: PwmGen, ctrl: Ctrl,
  gate: Gate, xfmr_wdg: XfmrWdg, xfmr_multi: XfmrMulti, njf: Jfet, pjf: Jfet,
  not: Logic, and: Logic, or: Logic, nand: Logic, nor: Logic, xor: Logic, dff: Logic, counter4: Logic, jkff: Logic, tff: Logic, dlatch: Logic, srlatch: Logic,
};

/** Types whose two pins act as an ideal voltage source (for E_VSRC_LOOP / E_VSRC_SHORT). */
export const VSRC_TYPES = new Set(['vdc', 'vsin', 'vpulse', 'vpwl', 'vfunc', 'vsquare', 'vcvs', 'ccvs']);
export const ISRC_TYPES = new Set(['idc', 'isin', 'ifunc', 'vccs', 'cccs']);

/** Pin groups that conduct at DC (for E_FLOATING_NET). -1 in a group means "ground". */
export function dcGroups(part: BscPart): number[][] {
  const n = part.pins.length;
  switch (part.type) {
    case 'gnd': return gndDomain(part.p) ? [[0, -1]] : [];
    case 'cap': case 'idc': case 'isin': case 'ifunc': return [];
    case 'vccs': case 'vcvs': return [[0, 1]];
    case 'ccvs': case 'cccs': return Array.from({ length: Math.max(1, Math.floor(n / 2)) }, (_, k) => [2 * k, 2 * k + 1]);
    case 'xfmr': return [[0, 1], [2, 3]];
    case 'xfmr_wdg': {
      // xfmr_wdg.rs dc_groups: the pins of each winding are joined
      const w = part.p?.windings;
      if (!Array.isArray(w)) return [[0, 1], [2, 3]];
      const g: number[][] = []; let f = 0;
      for (const o of w) { const k = Array.isArray(o?.pins) ? o.pins.length : 0; g.push(Array.from({ length: k }, (_, j) => f + j)); f += k; }
      return f === n ? g : [Array.from({ length: n }, (_, i) => i)];
    }
    case 'vswitch': return [[0, 1]];
    case 'nmos': case 'pmos': return n > 3 ? [[0, 2, 3]] : [[0, 2]];
    case 'njf': case 'pjf': return [[0, 1, 2]];
    case 'igbt': return [[0, 2]];
    case 'opamp': return n >= 5 ? [[2, -1], [3, -1], [4, -1]] : [[2, -1]];
    case 'comparator': return [[2, -1], [3, -1], [4, -1]];
    case 'timer555': return [[0, 2, 4, 6, 7, -1]];
    case 'not': case 'and': case 'or': case 'nand': case 'nor': case 'xor': return [[n - 1, -1]];
    case 'dff': case 'dlatch': case 'srlatch': return [[2, -1], [3, -1]];
    case 'jkff': return [[5, -1], [6, -1]];
    case 'tff': return [[4, -1], [5, -1]];
    case 'counter4': return [[1, 2, 3, 4, -1]];
    case 'pwmgen': return [[1, 2]];
    case 'ctrl': return [Array.from({ length: n }, (_, i) => i)];
    case 'vref': return part.variant === 'shunt' ? [[0, 1]] : [[0, 1]];
    default: return [Array.from({ length: n }, (_, i) => i)];
  }
}
