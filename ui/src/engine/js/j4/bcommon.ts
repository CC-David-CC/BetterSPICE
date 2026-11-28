// The shared pieces of J4 group B (darr, bridge, gatedrv, the sensor modules), line for line from
// crates/bs-engine/src/devices/ext/common.rs (Npn, Drive, rating), ext/prot.rs (Clamp) and ext/ctrl.rs (Out, Pull, supply).
import { nv, at, stG, stI, Edge, VT, sigmoid, softplus, type Ctx } from '../devices';
import { pnjlimL } from '../solver';
import { DutyMeter } from '../dutyMeter';
import { eng, GMIN } from '../j1/common';

/** a run-time warning of a part (JsEngine drains them through takeDiags) */
export interface Wd { code: string; message: string; fix: string; severity: 'warning'; time?: number }
/** common.rs rating: W_RATING */
export function rating(id: string, what: string, value: number, unit: string, key: string, limit: number, t: number): Wd {
  return { code: 'W_RATING', message: `${id} ${what} ${eng(value, unit)} exceeds ${key} = ${eng(limit, unit)}.`, fix: `Reduce the ${what} of ${id} or pick a part with a higher ${key}.`, severity: 'warning', time: t };
}

/** num.rs exp_lim: exp with its linear continuation above 80, (value, derivative) */
export function expLim(x: number): [number, number] {
  if (x > 80) { const e = Math.exp(80); return [e * (1 + x - 80), e]; }
  const e = Math.exp(x);
  return [e, e];
}

/** common.rs Npn: an Ebers-Moll transport NPN (is, bf, br, no Early, no charge) between nodes c, b, e with SPICE junction
 *  limiting against the last load's junction voltages; converged when the collector current predicted at the solution is
 *  within 1e-3 of the stamped one plus 1 pA. */
export class Npn {
  vcrit: number; gbe = 0; vbe = 0; vbc = 0; ic = 0; ib = 0; gmin = GMIN;
  private ev: number[] = [0, 0, 0, 0, 0, 0];
  constructor(public c: number, public b: number, public e: number, public is: number, public bf: number, public br: number) {
    this.vcrit = VT * Math.log(VT / (Math.SQRT2 * is));
  }
  /** (ic, ib, dic/dvbe, dic/dvbc, dib/dvbe, dib/dvbc) */
  eval(vbe: number, vbc: number, gmin: number): number[] {
    const [ebe, dbe] = expLim(vbe / VT), [ebc, dbc] = expLim(vbc / VT);
    const gf = this.is * dbe / VT, gr = this.is * dbc / VT, o = this.ev;
    o[0] = this.is * (ebe - ebc) - this.is / this.br * (ebc - 1) - gmin * vbc;
    o[1] = this.is / this.bf * (ebe - 1) + this.is / this.br * (ebc - 1) + gmin * (vbe + vbc) + this.gbe * vbe;
    o[2] = gf; o[3] = -gr * (1 + 1 / this.br) - gmin; o[4] = gf / this.bf + gmin + this.gbe; o[5] = gr / this.br + gmin;
    return o;
  }
  /** Npn::load's limiting: the solution's junction voltages limited against the last load's (noncon when limited) */
  limit(c: Ctx): boolean {
    const vb = nv(c, this.b);
    const [v1, l1] = pnjlimL(vb - nv(c, this.e), this.vbe, VT, this.vcrit);
    const [v2, l2] = pnjlimL(vb - nv(c, this.c), this.vbc, VT, this.vcrit);
    this.vbe = v1; this.vbc = v2;
    return l1 || l2;
  }
  /** Npn::load's stamps at the (limited) junction voltages */
  stamp(c: Ctx) {
    const vbe = this.vbe, vbc = this.vbc, [ic, ib, a, b, cc, d] = this.eval(vbe, vbc, GMIN);
    this.ic = ic; this.ib = ib; this.gmin = GMIN;
    const jc = [-b, a + b, -a], jb = [-d, cc + d, -cc], je = [-(jc[0] + jb[0]), -(jc[1] + jb[1]), -(jc[2] + jb[2])];
    const nd = [this.c, this.b, this.e], J = [jc, jb, je], I = [ic, ib, -(ic + ib)];
    // the linearisation point uses the limited voltages: (vb - vbc, vb, vb - vbe)
    const vb = nv(c, this.b), vl = [vb - vbc, vb, vb - vbe];
    for (let r = 0; r < 3; r++) {
      const j = J[r];
      let jv = 0;
      for (let k = 0; k < 3; k++) { at(c, nd[r] - 1, nd[k] - 1, j[k]); jv += j[k] * vl[k]; }
      if (nd[r] > 0) c.z[nd[r] - 1] -= I[r] - jv;
    }
  }
  converged(c: Ctx) {
    const vbe = nv(c, this.b) - nv(c, this.e), vbc = nv(c, this.b) - nv(c, this.c);
    const [ic, , a, b] = this.eval(this.vbe, this.vbc, this.gmin);
    const ihat = ic + a * (vbe - this.vbe) + b * (vbc - this.vbc);
    return Math.abs(ihat - this.ic) <= 1e-3 * Math.max(Math.abs(ihat), Math.abs(this.ic)) + 1e-12;
  }
  /** (ic, ib) into c and b at the solution */
  currents(c: Ctx): [number, number] {
    const vb = nv(c, this.b), o = this.eval(vb - nv(c, this.e), vb - nv(c, this.c), 1e-12);
    return [o[0], o[1]];
  }
}

/** prot.rs Clamp: i = (sp(v - vp) - sp(-v - vn)) / r + g v, sp the smooth relu with corner w (vp / vn infinite turns a side
 *  off), stamped at the iterate (no limiting) */
export class Clamp {
  r: number; g = 1e-12; w = 0.02;
  constructor(public a: number, public b: number, public vp: number, public vn: number, r: number) { this.r = Math.max(r, 1e-6); }
  iv(v: number): [number, number] {
    let i = this.g * v, d = this.g;
    const w = this.w;
    if (Number.isFinite(this.vp)) { const x = (v - this.vp) / w; i += w * softplus(x) / this.r; d += sigmoid(x) / this.r; }
    if (Number.isFinite(this.vn)) { const x = (-v - this.vn) / w; i -= w * softplus(x) / this.r; d += sigmoid(x) / this.r; }
    return [i, d];
  }
  stamp(c: Ctx) {
    const v = nv(c, this.a) - nv(c, this.b), [i, g] = this.iv(v);
    stG(c, this.a, this.b, g); stI(c, this.a, this.b, i - g * v);
  }
  current(c: Ctx) { return this.iv(nv(c, this.a) - nv(c, this.b))[0]; }
}

/** ctrl.rs / modules.rs supply: the quiescent current i0 tanh(v / 0.3) between a and b, stamped at the iterate */
export function supplyStamp(c: Ctx, a: number, b: number, i0: number) {
  const v = nv(c, a) - nv(c, b), th = Math.tanh(v / 0.3), gg = i0 * (1 - th * th) / 0.3;
  stG(c, a, b, gg); stI(c, a, b, i0 * th - gg * v);
}
export const supplyI = (c: Ctx, a: number, b: number, i0: number) => i0 * Math.tanh((nv(c, a) - nv(c, b)) / 0.3);

/** common.rs Drive::load: i = g (vo - w vh - (1 - w) vl - k) into o, returned to h and l in the proportions w and 1 - w
 *  (rows o +i, h -w i, l -(1 - w) i), so the output current comes from the part's own supply pins */
export function driveStamp(c: Ctx, o: number, h: number, l: number, g: number, w: number, k: number) {
  const nd = [o, h, l], jrow = [g, -g * w, -g * (1 - w)], wr = [1, -w, -(1 - w)];
  for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) at(c, nd[r] - 1, nd[q] - 1, wr[r] * jrow[q]);
  const i0 = -g * k;
  if (o > 0) c.z[o - 1] -= i0;
  if (h > 0) c.z[h - 1] += w * i0;
  if (l > 0) c.z[l - 1] += (1 - w) * i0;
}
/** common.rs Drive::currents: (into o, into h, into l) at the solution */
export function driveI(c: Ctx, o: number, h: number, l: number, g: number, w: number, k: number): [number, number, number] {
  const i = g * (nv(c, o) - w * nv(c, h) - (1 - w) * nv(c, l) - k);
  return [i, -w * i, -(1 - w) * i];
}

/** ctrl.rs Out: a gate / logic output, a Norton drive between two supply nodes whose weight follows a smooth edge; pull-up
 *  rs, pull-down rk; the high level clamped to vclamp above the low rail. Pins are the part's pin indices, nodes its nets. */
export class Out {
  e: Edge;
  /** its duty and period, for the readouts (ctrl.rs Out.duty) */
  duty = new DutyMeter();
  constructor(public o: number, public h: number, public l: number, public pin: number, public hpin: number, public lpin: number, public rs: number, public rk: number, tr: number, public vclamp: number) { this.e = new Edge(0, tr); }
  gw(c: Ctx, t: number): [number, number] {
    const w = this.e.value(t), g = w / this.rs + (1 - w) / this.rk, span = nv(c, this.h) - nv(c, this.l);
    const wc = Number.isFinite(this.vclamp) && span > this.vclamp ? w * this.vclamp / span : w;
    return [g, Math.min(Math.max(wc, 0), 1)];
  }
  stamp(c: Ctx) { const [g, w] = this.gw(c, c.t); driveStamp(c, this.o, this.h, this.l, g, w, 0); }
  currents(c: Ctx, t: number, out: number[]) {
    const [g, w] = this.gw(c, t), [io, ih, il] = driveI(c, this.o, this.h, this.l, g, w, 0);
    out[this.pin] += io; out[this.hpin] += ih; out[this.lpin] += il;
  }
  high() { return this.e.target > 0.5; }
  /** to `on` after `delay` (nothing when already heading there), at once at the DC point */
  set(t: number, on: boolean, delay: number, dc: boolean): boolean {
    const v = on ? 1 : 0;
    if (dc) { const ch = this.e.target !== v || this.e.from !== v; this.e = new Edge(v, this.e.tr); this.duty.reset(on); return ch; }
    if (this.e.target === v) return false;
    this.e.goDelayed(t, delay, v);
    this.duty.watch(this.e, false);
    return true;
  }
}

/** ctrl.rs hyst: a comparator with hysteresis, the new state from the present one */
export const hyst = (v: number, th: number, hys: number, prev: boolean) => (prev ? v > th - 0.5 * hys : v > th + 0.5 * hys);
