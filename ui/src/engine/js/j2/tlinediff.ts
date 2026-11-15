// tline_diff: the coupled transmission-line pair, ported from crates/bs-engine/src/devices/ext/tline.rs (TLineDiff, Hist)
// and tline_geom.rs (resolve for the pair: ideal, microstrip by Kirschning-Jansen with the Hammerstad-Jensen thickness
// correction, stripline by Cohn with Wheeler's thickness, twisted and wires by images). Pins A1, A2, B1, B2, refA, refB.
// Modal decomposition: even and odd mode each a lossless delay line of its own impedance and velocity, the conductor
// resistance lumped at the ends (half of (rdc + r) len per end), refA and refB tied by rref (1 mOhm). Branch unknowns
// I1A, I2A, I1B, I2B (into A1, A2, B1, B2); their rows hold the even-A, odd-A, even-B, odd-B mode equations.
import type { BscPart } from '../../types';
import { Dev, nv, stG, stGm, type Ctx, type ParamSpec } from '../devices';
import { engineValue } from '../../format';
import type { DevCtor } from './index';

const C0 = 299_792_458, MU0 = 1.25663706212e-6, ETA0 = MU0 * C0, RHO_CU = 1.72e-8, OZ_CU = 34.79e-6, PI = Math.PI;
const TD_WIRE = 1e-12, MAX_BPS = 20000;
const DIFF = ['ideal', 'microstrip', 'stripline', 'twisted', 'wires'];
interface Mode { z0: number; v: number; rdc: number; r0: number }

const awgD = (n: number) => 0.127e-3 * Math.pow(92, (36 - n) / 39);
function agm(a: number, b: number) {
  if (b === 0) return 0;
  for (let k = 0; k < 60; k++) { const an = 0.5 * (a + b), bn = Math.sqrt(a * b); if (Math.abs(an - bn) <= 1e-16 * an) return an; a = an; b = bn; }
  return a;
}
const kRatio = (k: number, kp: number) => agm(1, k) / agm(1, kp);
const kr = (k: number) => kRatio(k, Math.sqrt(Math.max(0, 1 - k * k)));
function hjZ01(u: number) { const f = 6 + (2 * PI - 6) * Math.exp(-Math.pow(30.666 / u, 0.7528)); return ETA0 / (2 * PI) * Math.log(f / u + Math.sqrt(1 + 4 / (u * u))); }
function hjEeff(u: number, er: number) {
  const a = 1 + Math.log((Math.pow(u, 4) + Math.pow(u / 52, 2)) / (Math.pow(u, 4) + 0.432)) / 49 + Math.log(1 + Math.pow(u / 18.1, 3)) / 18.7;
  const b = 0.564 * Math.pow((er - 0.9) / (er + 3), 0.053);
  return 0.5 * (er + 1) + 0.5 * (er - 1) * Math.pow(1 + 10 / u, -a * b);
}
function hjDw(u: number, th: number, er: number): [number, number] {
  if (th <= 0) return [0, 0];
  const coth = 1 / Math.tanh(Math.sqrt(6.517 * u));
  const du1 = th / PI * Math.log(1 + 4 * Math.E / (th * coth * coth));
  return [du1, 0.5 * (1 + 1 / Math.cosh(Math.sqrt(Math.max(0, er - 1)))) * du1];
}
function kjCoupled(u: number, g: number, er: number): [number, number, number, number] {
  const z0 = hjZ01(u) / Math.sqrt(hjEeff(u, er)), ee0 = hjEeff(u, er);
  const v = u * (20 + g * g) / (10 + g * g) + g * Math.exp(-g);
  const ae = 1 + Math.log((Math.pow(v, 4) + Math.pow(v / 52, 2)) / (Math.pow(v, 4) + 0.432)) / 49 + Math.log(1 + Math.pow(v / 18.1, 3)) / 18.7;
  const be = 0.564 * Math.pow((er - 0.9) / (er + 3), 0.053);
  const eee = 0.5 * (er + 1) + 0.5 * (er - 1) * Math.pow(1 + 10 / v, -ae * be);
  const ao = 0.7287 * (ee0 - 0.5 * (er + 1)) * (1 - Math.exp(-0.179 * u));
  const bo = 0.747 * er / (0.15 + er);
  const co = bo - (bo - 0.207) * Math.exp(-0.414 * u);
  const dd = 0.593 + 0.694 * Math.exp(-0.562 * u);
  const eeo = (0.5 * (er + 1) + ao - ee0) * Math.exp(-co * Math.pow(g, dd)) + ee0;
  const q1 = 0.8695 * Math.pow(u, 0.194);
  const q2 = 1 + 0.7519 * g + 0.189 * Math.pow(g, 2.31);
  const q3 = 0.1975 + Math.pow(16.6 + Math.pow(8.4 / g, 6), -0.387) + Math.log(Math.pow(g, 10) / (1 + Math.pow(g / 3.4, 10))) / 241;
  const q4 = 2 * q1 / q2 / (Math.exp(-g) * Math.pow(u, q3) + (2 - Math.exp(-g)) * Math.pow(u, -q3));
  const q5 = 1.794 + 1.14 * Math.log(1 + 0.638 / (g + 0.517 * Math.pow(g, 2.43)));
  const q6 = 0.2305 + Math.log(Math.pow(g, 10) / (1 + Math.pow(g / 5.8, 10))) / 281.3 + Math.log(1 + 0.598 * Math.pow(g, 1.154)) / 5.1;
  const q7 = (10 + 190 * g * g) / (1 + 82.3 * Math.pow(g, 3));
  const q8 = Math.exp(-6.5 - 0.95 * Math.log(g) - Math.pow(g / 0.15, 5));
  const q9 = Math.log(q7) * (q8 + 1 / 16.5);
  const q10 = (q2 * q4 - q5 * Math.exp(Math.log(u) * q6 * Math.pow(u, -q9))) / q2;
  const s = Math.sqrt(ee0) * z0 / ETA0;
  return [z0 * Math.sqrt(ee0 / eee) / (1 - s * q4), z0 * Math.sqrt(ee0 / eeo) / (1 - s * q10), eee, eeo];
}
function striplineCohn(w: number, b: number, er: number) { const x = PI * w / (2 * b); return ETA0 / (4 * Math.sqrt(er)) * kRatio(1 / Math.cosh(x), Math.tanh(x)); }
function stripline(w: number, b: number, t: number, er: number) {
  let wp = w / (b - t);
  if (t > 0) {
    const x = t / b, m = 2 / (1 + 2 / 3 * x / (1 - x));
    wp += x / (PI * (1 - x)) * (1 - 0.5 * Math.log(Math.pow(x / (2 - x), 2) + Math.pow(0.0796 * x / (w / b + 1.1 * x), m)));
  }
  const a = 8 / (PI * wp);
  return 30 / Math.sqrt(er) * Math.log(1 + 4 / (PI * wp) * (a + Math.sqrt(a * a + 6.27)));
}
function sleeve(x: number, d: number, ins: number, er: number) {
  if (ins <= 0 || er <= 1) return 1;
  const xin = Math.min(Math.log((d + 2 * ins) / d), x);
  return x / (x - xin + xin / er);
}
const DEFAULTS: Record<string, Record<string, number>> = {
  ideal: { z0o: 50, z0e: 70, len: 0.2, vf: 0.5 },
  microstrip: { len: 0.1, w: 0.15e-3, s: 0.2e-3, h: 0.1e-3, t: 35e-6, er: 4.2, tand: 0.02 },
  stripline: { len: 0.1, w: 0.135e-3, s: 0.2e-3, h: 0.2e-3, t: 18e-6, er: 4.2, tand: 0.02 },
  twisted: { len: 1, d: 0.511e-3, ins: 0.2e-3, er: 2.3, ereff: 2, tand: 2e-4, twist: 30, h: 10e-3 },
  wires: { len: 1, d: 0.5e-3, s: 2e-3, h: 5e-3, ins: 0, er: 1, tand: 0 },
};
/** tline_geom.rs P::get: numbers, SI text, booleans */
function pget(pm: Record<string, any>, k: string): number | undefined {
  const v = pm[k];
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') { const x = engineValue(v); return isNaN(x) ? undefined : x; }
  return undefined;
}
/** tline_geom.rs resolve for a pair: (odd, even, len) or the message naming the bad key */
export function resolvePair(variant: string | undefined, pm: Record<string, any>): { odd: Mode; even: Mode; len: number } | string {
  const geom = variant ?? 'ideal';
  if (!DIFF.includes(geom)) return `variant ${geom} is unknown. Allowed values: ${DIFF.join(', ')}`;
  const dft = DEFAULTS[geom];
  const need = (k: string): number | string => { const v = pget(pm, k) ?? dft[k]; if (v === undefined) return `parameter ${k} is missing`; if (!(v > 0) || !isFinite(v)) return `parameter ${k} = ${v} must be > 0`; return v; };
  const opt = (k: string, d: number) => pget(pm, k) ?? dft[k] ?? d;
  const len = need('len'); if (typeof len === 'string') return len;
  const rho = pget(pm, 'rho') ?? RHO_CU; if (!(rho > 0)) return `parameter rho = ${rho} must be > 0`;
  const floss = pget(pm, 'floss') ?? 100e6; if (!(floss > 0)) return `parameter floss = ${floss} must be > 0`;
  const thick = () => { const oz = pget(pm, 'oz'); return oz !== undefined && oz > 0 ? oz * OZ_CU : Math.max(0, opt('t', 35e-6)); };
  const erOf = (): number | string => { const er = opt('er', 1); return er >= 1 ? er : `parameter er = ${er} must be >= 1`; };
  const mode = (z0: number, ee: number, rdc: number): Mode => ({ z0, v: C0 / Math.sqrt(ee), rdc, r0: 0 });
  let odd: Mode, even: Mode;
  if (geom === 'ideal') {
    const z0o = need('z0o'); if (typeof z0o === 'string') return z0o;
    const z0e = need('z0e'); if (typeof z0e === 'string') return z0e;
    const vf = opt('vf', 0.5), vfo = pget(pm, 'vfo') ?? vf, vfe = pget(pm, 'vfe') ?? vf;
    for (const [k, x] of [['vf', vf], ['vfo', vfo], ['vfe', vfe]] as [string, number][]) if (!(x > 0 && x <= 1)) return `parameter ${k} = ${x} must be in (0, 1]`;
    const r0 = Math.max(0, pget(pm, 'r') ?? 0);
    odd = { z0: z0o, v: vfo * C0, rdc: 0, r0 }; even = { z0: z0e, v: vfe * C0, rdc: 0, r0 };
  } else if (geom === 'microstrip' || geom === 'stripline') {
    const w = need('w'); if (typeof w === 'string') return w;
    const s = need('s'); if (typeof s === 'string') return s;
    const h = need('h'); if (typeof h === 'string') return h;
    const t = thick(), er = erOf(); if (typeof er === 'string') return er;
    const rdc = t > 0 ? rho / (w * t) : 0;
    if (geom === 'microstrip') {
      const [, dur] = hjDw(w / h, t / h, er);
      const we = w + dur * h, se = Math.max(s - dur * h, 0.05 * s);
      const [z0e, z0o, eee, eeo] = kjCoupled(we / h, se / h, er);
      odd = mode(z0o, eeo, rdc); even = mode(z0e, eee, rdc);
    } else {
      const b = 2 * h + t, x1 = PI * w / (2 * b), x2 = PI * (w + s) / (2 * b);
      const ke = Math.tanh(x1) * Math.tanh(x2), ko = Math.tanh(x1) / Math.tanh(x2), zz = ETA0 / (4 * Math.sqrt(er));
      let z0e = zz / kr(ke), z0o = zz / kr(ko);
      if (t > 0) { const corr = stripline(w, b, t, er) / striplineCohn(w, b, er); z0e *= corr; z0o *= corr; }
      odd = mode(z0o, er, rdc); even = mode(z0e, er, rdc);
    }
  } else {
    let d: number;
    const a2 = pget(pm, 'mm2');
    if (a2 !== undefined) { if (!(a2 > 0 && isFinite(a2))) return `parameter mm2 = ${a2} must be greater than 0`; d = 2 * Math.sqrt(a2 * 1e-6 / PI); }
    else {
      const n = pget(pm, 'awg');
      if (n !== undefined) { if (!(isFinite(n) && n >= -3 && n <= 60)) return `parameter awg = ${n} is out of range. Allowed values: -3 (0000) to 60`; d = awgD(n); }
      else { const x = need('d'); if (typeof x === 'string') return x; d = x; }
    }
    const ins = Math.max(0, opt('ins', 0)), er = erOf(); if (typeof er === 'string') return er;
    const h = need('h'); if (typeof h === 'string') return h;
    let s: number;
    const sg = pget(pm, 's');
    if (sg !== undefined) s = sg; else if (geom === 'twisted') s = d + 2 * ins; else { const x = need('s'); if (typeof x === 'string') return x; s = x; }
    if (s <= d) return `s = ${s} m must be more than the wire diameter d = ${d} m`;
    if (2 * h <= d) return `h = ${h} m must be more than d/2 = ${d / 2} m`;
    const ereffO = pget(pm, 'ereff') ?? dft.ereff;
    const ereff = ereffO !== undefined && ereffO >= 1 ? ereffO : undefined;
    const x11 = Math.acosh(2 * h / d), x12 = 0.5 * Math.log(1 + Math.pow(2 * h / s, 2));
    const xo = Math.acosh(s / d) - 0.5 * Math.log(1 + Math.pow(s / (2 * h), 2)), xe = x11 + x12;
    const eo = ereff ?? sleeve(xo, d, ins, er), ee = ereff ?? sleeve(xe, d, ins, er);
    const zp = ETA0 / (2 * PI), rw = 4 * rho / (PI * d * d);
    odd = mode(zp * xo / Math.sqrt(eo), eo, rw); even = mode(zp * xe / Math.sqrt(ee), ee, rw);
    if (geom === 'twisted') {
      const tw = Math.max(0, opt('twist', 30)), k = 1 / Math.cos(Math.atan(PI * s * tw));
      for (const m of [odd, even]) { m.v /= k; m.rdc *= k; }
    }
  }
  return { odd, even, len };
}

/** tline.rs Hist: the accepted outgoing waves of one mode at both ends, and the breakpoints their corners schedule */
class Hist {
  buf: [number, number, number][] = [];
  bps: number[] = [];
  tActive = -Infinity;
  constructor(public td: number, public scale: number) {}
  tail() { return this.buf.length ? this.buf[this.buf.length - 1] : null; }
  active(t: number) { return this.td >= TD_WIRE && t - this.tActive < 4 * this.scale; }
  seed(t: number, w0: number, w1: number) { this.buf = [[t, w0, w1]]; this.bps = []; this.tActive = -Infinity; }
  at(t: number): [number, number] {
    const b = this.buf, n = b.length;
    if (n === 0) return [0, 0];
    if (t <= b[0][0]) return [b[0][1], b[0][2]];
    if (t >= b[n - 1][0]) return [b[n - 1][1], b[n - 1][2]];
    let lo = 0, hi = n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (b[m][0] <= t) lo = m + 1; else hi = m; }
    const [t0, a0, c0] = b[lo - 1], [t1, a1, c1] = b[lo], a = (t - t0) / (t1 - t0);
    return [a0 + a * (a1 - a0), c0 + a * (c1 - c0)];
  }
  push(t: number, w0: number, w1: number) {
    const b = this.buf, last = b[b.length - 1];
    if (last && t <= last[0]) { b[b.length - 1] = [last[0], w0, w1]; return; }
    b.push([t, w0, w1]);
    const n = b.length, w = [w0, w1];
    if (n >= 2) {
      const p = b[n - 2];
      for (let k = 0; k < 2; k++) if (Math.abs(w[k] - p[1 + k]) / (t - p[0]) * this.scale > 1e-3 * (Math.max(Math.abs(w[k]), Math.abs(p[1 + k])) + 1e-3)) { this.tActive = t; break; }
    }
    if (n >= 3) {
      const q0 = b[n - 3], q1 = b[n - 2], q2 = b[n - 1];
      const hmax = Math.max(q2[0] - q1[0], q1[0] - q0[0]);
      let corner = false;
      for (let k = 1; k <= 2 && !corner; k++) {
        const s1 = (q1[k] - q0[k]) / (q1[0] - q0[0]), s2 = (q2[k] - q1[k]) / (q2[0] - q1[0]), ds = Math.abs(s2 - s1);
        const mag = Math.max(Math.abs(q0[k]), Math.abs(q1[k]), Math.abs(q2[k]));
        corner = ds > 0.2 * Math.max(Math.abs(s1), Math.abs(s2)) && ds * hmax > 1e-4 * mag + 1e-6;
      }
      const bp = q1[0] + this.td;
      if (corner && this.td >= TD_WIRE && bp > q2[0] * (1 + 1e-12) + 1e-18 && this.bps.length < MAX_BPS && (!this.bps.length || bp > this.bps[this.bps.length - 1])) this.bps.push(bp);
    }
    const tq = t - this.td;
    let drop = 0;
    while (b.length - drop > 3 && b[drop + 1][0] <= tq) drop++;
    if (drop) b.splice(0, drop);
    let k = 0;
    while (k < this.bps.length && this.bps[k] <= t) k++;
    if (k) this.bps.splice(0, k);
  }
  nextBp(t: number) { for (const x of this.bps) if (x > t) return x; return Infinity; }
}

/** tline.rs modal: coefficients over (A1, A2, B1, B2, refA, refB) of the voltage and over (I1A, I2A, I1B, I2B) of the
 *  current of mode m (0 even, 1 odd) at end e (0 A, 1 B) */
function modal(m: number, e: number): [number[], number[]] {
  const sgn = m === 0 ? 1 : -1, v = [0, 0, 0, 0, 0, 0], i = [0, 0, 0, 0];
  v[2 * e] = 0.5; v[2 * e + 1] = 0.5 * sgn;
  if (m === 0) v[4 + e] = -1;
  i[2 * e] = 0.5; i[2 * e + 1] = 0.5 * sgn;
  return [v, i];
}
const MODAL = [[modal(0, 0), modal(0, 1)], [modal(1, 0), modal(1, 1)]];

class TLineDiff extends Dev {
  spec: ParamSpec = {};
  perStep = true;
  ok = false;
  z = [50, 50]; r = 0; rref = 1e-3;
  hist = [new Hist(1e-9, 1e-9), new Hist(1e-9, 1e-9)];
  lastT = 0;
  setup() {
    const sp = this.part.p ?? {};
    this.ok = false; this.nBranch = 0;
    const ln = resolvePair(this.part.variant, sp);
    const fin = (m: Mode) => isFinite(m.z0) && m.z0 > 0 && isFinite(m.v) && m.v > 0 && isFinite(m.rdc) && isFinite(m.r0);
    let msg = typeof ln === 'string' ? ln : '';
    if (typeof ln !== 'string') {
      const td = ln.len / ln.odd.v;
      if (!(fin(ln.odd) && fin(ln.even) && isFinite(ln.len) && isFinite(td) && td > 0)) msg = 'the geometry gives no finite impedance and delay (a dimension near 1e308 or 1e-308)';
    }
    if (msg || typeof ln === 'string') {
      this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} (tline_diff ${this.part.variant ?? 'ideal'}): ${msg}.`, fix: `Fix the ${this.id} parameters (see DEVICES_EXT.md B16).` }];
      return;
    }
    this.ok = true; this.nBranch = 4;
    this.z = [ln.even.z0, ln.odd.z0];
    this.r = 0.5 * (ln.odd.rdc + ln.odd.r0) * ln.len;
    const rr = pget(sp, 'rref');
    this.rref = Math.max(0, rr ?? 1e-3);
    const te = ln.len / ln.even.v, to = ln.len / ln.odd.v, sc = Math.max(te, to);
    for (const [m, td] of [[0, te], [1, to]] as [number, number][]) {
      const h = this.hist[m];
      if (h.td !== td || h.scale !== sc) { const nh = new Hist(td, sc); nh.buf = h.buf; nh.tActive = h.tActive; this.hist[m] = nh; }
    }
  }
  /** the pin and branch voltages (cols 0..5 pins, 6..9 branches) */
  col(c: Ctx, k: number) { return k < 6 ? nv(c, this.n[k]) : c.x[this.br + k - 6]; }
  /** outgoing modal waves (end A, end B) of mode m: Vport + Z Im, Vport = V - r Im */
  waves(c: Ctx, m: number): [number, number] {
    const z = this.z[m], out: [number, number] = [0, 0];
    for (let e = 0; e < 2; e++) {
      const [cv, ci] = MODAL[m][e];
      let v = 0, i = 0;
      for (let k = 0; k < 6; k++) v += cv[k] * nv(c, this.n[k]);
      for (let k = 0; k < 4; k++) i += ci[k] * c.x[this.br + k];
      out[e] = v + (z - this.r) * i;
    }
    return out;
  }
  /** one matrix entry: row r (a node 1.. or a branch row as its system row + 1) by col (the same) */
  ent(c: Ctx, row: number, col: number, v: number) { if (v !== 0) stGm(c, row, 0, col, 0, v); }
  /** the system row + 1 of a pin or branch index (cols order) */
  rc(k: number) { return k < 6 ? this.n[k] : this.br + k - 6 + 1; }
  interpA(c: Ctx, m: number): number | null {
    const h = this.hist[m], tl = h.tail(), tq = c.t - h.td;
    if (tl && tq > tl[0] && c.t > tl[0]) return Math.min(1, Math.max(0, (tq - tl[0]) / (c.t - tl[0])));
    return null;
  }
  stampA(c: Ctx) {
    if (!this.ok) return;
    if (!this.hist[0].buf.length) for (let m = 0; m < 2; m++) { const [w0, w1] = this.waves(c, m); this.hist[m].seed(c.tp ?? c.t, w0, w1); }
    const B = (k: number) => this.br + k + 1, P = (k: number) => this.n[k];
    // KCL: I1A into A1 out of refA, I2A into A2 out of refA, I1B into B1 out of refB, I2B into B2 out of refB
    for (const [r, cc, v] of [[P(0), B(0), 1], [P(4), B(0), -1], [P(1), B(1), 1], [P(4), B(1), -1], [P(2), B(2), 1], [P(5), B(2), -1], [P(3), B(3), 1], [P(5), B(3), -1]]) this.ent(c, r, cc, v);
    if (this.rref > 0) stG(c, P(4), P(5), 1 / this.rref);
    for (let m = 0; m < 2; m++) {
      const z = this.z[m];
      for (let e = 0; e < 2; e++) {
        const row = B(2 * e + m), [cv, ci] = MODAL[m][e];
        if (c.dc) {
          // end A row: VmA - r ImA - VmB + r ImB = 0; end B row: ImA + ImB = 0
          const [cva, cia] = MODAL[m][0], [cvb, cib] = MODAL[m][1];
          if (e === 0) {
            for (let k = 0; k < 6; k++) this.ent(c, row, this.rc(k), cva[k] - cvb[k]);
            for (let k = 0; k < 4; k++) this.ent(c, row, this.rc(6 + k), -this.r * (cia[k] - cib[k]));
          } else for (let k = 0; k < 4; k++) this.ent(c, row, this.rc(6 + k), cia[k] + cib[k]);
          continue;
        }
        // Vm - (z + r) Im = E
        for (let k = 0; k < 6; k++) this.ent(c, row, this.rc(k), cv[k]);
        for (let k = 0; k < 4; k++) this.ent(c, row, this.rc(6 + k), -(z + this.r) * ci[k]);
        const a = this.interpA(c, m);
        if (a !== null) {
          // a step longer than the delay: E interpolates towards the present wave of the other end
          const [cvo, cio] = MODAL[m][1 - e];
          for (let k = 0; k < 6; k++) this.ent(c, row, this.rc(k), -a * cvo[k]);
          for (let k = 0; k < 4; k++) this.ent(c, row, this.rc(6 + k), -a * (z - this.r) * cio[k]);
        }
      }
    }
  }
  stampZ(c: Ctx) {
    if (!this.ok || c.dc) return;
    for (let m = 0; m < 2; m++) {
      const a = this.interpA(c, m);
      if (a !== null) {
        const tl = this.hist[m].tail()!;
        // row 2e + m gets (1 - a) times the tail wave of the other end
        c.z[this.br + m] += (1 - a) * tl[2];
        c.z[this.br + 2 + m] += (1 - a) * tl[1];
        continue;
      }
      const w = this.hist[m].at(c.t - this.hist[m].td);
      // end A sees the wave that left end B one delay ago, and vice versa
      c.z[this.br + m] += w[1];
      c.z[this.br + 2 + m] += w[0];
    }
  }
  accept(c: Ctx) {
    if (!this.ok) { this.pinI.fill(0); return; }
    for (let m = 0; m < 2; m++) { const [w0, w1] = this.waves(c, m); if (c.dc || !this.hist[m].buf.length) this.hist[m].seed(c.t, w0, w1); else this.hist[m].push(c.t, w0, w1); }
    this.lastT = c.t;
    const b = this.br, x = c.x;
    const tie = this.rref > 0 ? (nv(c, this.n[4]) - nv(c, this.n[5])) / this.rref : 0;
    this.pinI[0] = x[b]; this.pinI[1] = x[b + 1]; this.pinI[2] = x[b + 2]; this.pinI[3] = x[b + 3];
    this.pinI[4] = -x[b] - x[b + 1] + tie; this.pinI[5] = -x[b + 2] - x[b + 3] - tie;
  }
  nextBreakpoint(t: number) { return this.ok ? Math.min(this.hist[0].nextBp(t), this.hist[1].nextBp(t)) : Infinity; }
  /** tline.rs step_limit: the shorter mode delay while waves travel */
  maxStep() { return this.ok && (this.hist[0].active(this.lastT) || this.hist[1].active(this.lastT)) ? Math.max(Math.min(this.hist[0].td, this.hist[1].td), TD_WIRE) : Infinity; }
  save() { return this.hist.map(h => ({ b: h.buf.map(x => x.slice()), bps: h.bps.slice(), ta: h.tActive })); }
  restore(s: any) {
    if (!Array.isArray(s) || s.length !== 2) return;
    s.forEach((q: any, m: number) => { if (q && Array.isArray(q.b)) { this.hist[m].buf = q.b.map((x: number[]) => x.slice()); this.hist[m].bps = q.bps.slice(); this.hist[m].tActive = q.ta; } });
  }
}

export const DEVICES: Record<string, DevCtor> = { tline_diff: TLineDiff };
export const DISCRETE: string[] = [];
/** tline.rs dc_info: A1 to B1, A2 to B2, and refA to refB through rref */
export function dcGroups(part: BscPart): number[][] | null {
  if (part.type !== 'tline_diff') return null;
  const rr = pget(part.p ?? {}, 'rref');
  const g = [[0, 2], [1, 3]];
  if ((rr ?? 1e-3) > 0) g.push([4, 5]);
  return g;
}
