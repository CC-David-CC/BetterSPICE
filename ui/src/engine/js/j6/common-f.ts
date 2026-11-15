// The shared pieces of J6 group F (the board parts, the sensors, the RF parts and modules), line for line from
// crates/bs-engine/src/devices/ext/common.rs (Coil, variant_err), sensors.rs (OptLink, Lag) and modules.rs / models_b.rs
// (the supply current i0 tanh(v / w)).
import type { BscPart } from '../../types';
import { nv, stG, stI, at, row, ag0, qhist, recState, VT, type Ctx, type LteRec } from '../devices';
import { num } from '../j1/common';

/** common.rs variant_err: the E_PARAM text of an unknown variant */
export function variantErr(p: BscPart, allowed: string[]) {
  const v = p.variant ?? '';
  return { code: 'E_PARAM', message: `${p.id} (${p.type}) variant ${v} is unknown. Allowed values: ${allowed.join(', ')}.`, fix: `Set ${p.id} variant to one of ${allowed.join(', ')}.`, severity: 'error' as const };
}

/** common.rs Coil: r in series with L as a branch current (the branch row `br`, a system index); the flux L i is the
 *  integration state (a changing L acts as d(L i) / dt), so the history is the flux of the accepted points */
export class Coil {
  br = -1; q1 = 0; q2 = 0; c1 = 0;
  constructor(public a: number, public b: number, public r: number, public l: number) {}
  /** Coil::load_l's matrix part with inductance l */
  stampA(c: Ctx, l = this.l) {
    const br = this.br;
    at(c, row(this.a), br, 1); at(c, row(this.b), br, -1); at(c, br, row(this.a), 1); at(c, br, row(this.b), -1);
    // tiny series resistance keeps an ideal coil well posed at DC
    at(c, br, br, -(Math.max(this.r, 1e-6) + ag0(c) * l));
  }
  /** the flux history on the branch row */
  stampZ(c: Ctx) { c.z[this.br] += qhist(c, this.q1, this.q2, this.c1); }
  i(c: Ctx) { return c.x[this.br]; }
  accept(c: Ctx, l = this.l) {
    const f = l * c.x[this.br];
    if (c.dc) { this.q1 = f; this.q2 = f; this.c1 = 0; return; }
    this.c1 = ag0(c) * f + qhist(c, this.q1, this.q2, this.c1); this.q2 = this.q1; this.q1 = f;
  }
  rec(c: Ctx, o: LteRec, l = this.l) { const f = l * c.x[this.br]; recState(c, o, c.dc ? this.q1 : f, ag0(c) * f + qhist(c, this.q1, this.q2, this.c1), true); }
  save() { return [this.q1, this.q2, this.c1]; }
  restore(s: number[]) { [this.q1, this.q2, this.c1] = s; }
}

/** A flux or charge state of its own (LoadCtx::integrate of a state the part stamps itself): q of the last two accepted
 *  points and the derivative at the last one. dq/dt = ag0 q + hist. */
export class State {
  q1 = 0; q2 = 0; c1 = 0;
  constructor(public flux = true) {}
  hist(c: Ctx) { return qhist(c, this.q1, this.q2, this.c1); }
  accept(c: Ctx, q: number) {
    if (c.dc) { this.q1 = q; this.q2 = q; this.c1 = 0; return; }
    this.c1 = ag0(c) * q + qhist(c, this.q1, this.q2, this.c1); this.q2 = this.q1; this.q1 = q;
  }
  rec(c: Ctx, o: LteRec, q: number) { recState(c, o, c.dc ? this.q1 : q, ag0(c) * q + qhist(c, this.q1, this.q2, this.c1), this.flux); }
  save() { return [this.q1, this.q2, this.c1]; }
  restore(s: number[]) { [this.q1, this.q2, this.c1] = s; }
}

/** modules.rs supply / models_b.rs sup_load: the quiescent current i0 tanh(v / w) between a and b, stamped at the
 *  iterate (models_b.rs adds 1 pS, `gx`) */
export function supStamp(c: Ctx, a: number, b: number, i0: number, w = 0.3, gx = 0) {
  const v = nv(c, a) - nv(c, b), th = Math.tanh(v / w), gg = i0 * (1 - th * th) / w;
  stG(c, a, b, gg + gx); stI(c, a, b, i0 * th - gg * v);
}
export const supI = (c: Ctx, a: number, b: number, i0: number, w = 0.3, gx = 0) => { const v = nv(c, a) - nv(c, b); return i0 * Math.tanh(v / w) + gx * v; };

/** sensors.rs Lag: a first-order lag of a value that changes at discrete times */
export class Lag {
  from: number; to: number; t0 = 0; tau = 1;
  constructor(v: number) { this.from = v; this.to = v; }
  value(t: number) { const dt = Math.max(t - this.t0, 0); return this.to + (this.from - this.to) * Math.exp(-dt / this.tau); }
  set(t: number, v: number, tau: number) { this.from = this.value(t); this.to = v; this.t0 = t; this.tau = Math.max(tau, 1e-12); }
  settle(v: number) { this.from = v; this.to = v; }
  clone() { const l = new Lag(0); Object.assign(l, this); return l; }
}

/** sensors.rs OptLink / models_b.rs Emitter: the linked emitter (its nets appended to the part's, link_nets = 2), its diode
 *  current from its terminal voltage with the series rs solved inline */
export class OptLink {
  a: number; k: number; is: number; vte: number; rs: number; gain: number;
  constructor(p: BscPart, n: number[]) {
    this.a = n[n.length - 2]; this.k = n[n.length - 1];
    this.is = num(p, 'link_is', 1e-18); this.vte = num(p, 'link_n', 2) * VT; this.rs = num(p, 'link_rs', 0); this.gain = num(p, 'link_gain', 1e5);
  }
  static from(p: BscPart, n: number[]): OptLink | null { return num(p, 'link_nets', 0) < 1.5 ? null : new OptLink(p, n); }
  /** (I, dI/dV) of the emitter at terminal voltage v */
  iv(v: number): [number, number] {
    if (v <= 0) return [0, 0];
    let vj = Math.min(v, this.vte * Math.log(1 / this.is));
    for (let k = 0; k < 30; k++) {
      const e = Math.exp(Math.min(vj / this.vte, 80)), i = this.is * (e - 1);
      const f = vj + i * this.rs - v, df = 1 + this.rs * this.is * e / this.vte, dv = f / df;
      vj -= dv;
      if (Math.abs(dv) < 1e-12) break;
    }
    const e = Math.exp(Math.min(vj / this.vte, 80)), i = this.is * (e - 1), gj = this.is * e / this.vte;
    return [Math.max(i, 0), gj / (1 + this.rs * gj)];
  }
  v(c: Ctx) { return nv(c, this.a) - nv(c, this.k); }
}
/** device.rs Vccs::stamp: a current g (V(cp) - V(cn)) from a to b inside the part */
export function vccs(c: Ctx, a: number, b: number, cp: number, cn: number, g: number) {
  const S = c.S, A = c.A;
  const add = (r: number, col: number, v: number) => { if (r > 0 && col > 0) at(c, r - 1, col - 1, v); };
  add(a, cp, g); add(a, cn, -g); add(b, cp, -g); add(b, cn, g);
  void S; void A;
}
