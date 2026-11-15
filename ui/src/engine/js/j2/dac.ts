// dac and lut of the mixed-signal building blocks, ported from crates/bs-engine/src/devices/blocks.rs (Dac, Lut) with the
// msig.rs pieces they use (Thresh, Leak, LvlOut). Pins (blocks.rs): dac d0..d(bits-1), out, gnd; lut in, out, gnd. Every
// voltage is taken against the block's gnd pin, every input has 1 GOhm to gnd.
import type { BscPart } from '../../types';
import { Dev, Edge, nv, stG, stI, fdStamp, fdIter, fdMoved, type Ctx, type ParamSpec, type FdOut } from '../devices';
import type { DevCtor } from './index';

/** msig.rs Thresh: a digital input with hysteresis, high at hi and up, low at lo and down. */
export class Thresh {
  hi: number; lo: number; state = false;
  constructor(vth: number, hyst: number) { const h = Math.max(hyst, 0); this.hi = vth + 0.5 * h; this.lo = vth - 0.5 * h; }
  want(v: number) { return this.state ? v > this.lo : v >= this.hi; }
  /** the level changed (Some(rising) in Rust): true when it changed */
  update(v: number): boolean { const w = this.want(v); if (w !== this.state) { this.state = w; return true; } return false; }
  /** from a DC point, no hysteresis memory */
  init(v: number) { this.state = v >= 0.5 * (this.hi + this.lo); }
}
/** blocks.rs Io: vhi 5 V, vth vhi / 2, hyst 2 % of |vhi|, rout 50 ohm, tr 10 ns */
export function blockIo(sp: Record<string, any>) {
  const num = (k: string, d: number) => { const v = sp[k]; return v === undefined || v === null || v === '' || !isFinite(Number(v)) ? d : Number(v); };
  const vhi = num('vhi', 5);
  return { vhi, vth: num('vth', 0.5 * vhi), hyst: Math.max(0, num('hyst', 0.02 * Math.abs(vhi))), rout: Math.max(1e-6, num('rout', 50)), tr: Math.max(1e-12, num('tr', 1e-8)) };
}
const pnum = (sp: Record<string, any>, k: string, d: number) => { const v = sp[k]; return v === undefined || v === null || v === '' || !isFinite(Number(v)) ? d : Number(v); };
/** msig.rs json_param: a list given as JSON text or as the list itself */
export function jsonParam(sp: Record<string, any>, k: string): unknown {
  const v = sp[k];
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return undefined; } }
  return v;
}

/** curve.rs Curve::read on linear axes: the finite [x, y] pairs of a part's list, sorted by x, a repeated x keeping the
 *  later point; null when the key holds no list or no such pair. at: linear between the points, flat beyond the ends. */
export class Curve {
  constructor(public pts: [number, number][]) {}
  static read(sp: Record<string, any>, key: string): Curve | null {
    const a = sp[key];
    if (!Array.isArray(a)) return null;
    const v: [number, number][] = [];
    for (const q of a) {
      if (!Array.isArray(q) || q.length < 2 || typeof q[0] !== 'number' || typeof q[1] !== 'number') continue;
      if (Number.isFinite(q[0]) && Number.isFinite(q[1])) v.push([q[0], q[1]]);
    }
    // a stable sort by x, as Vec::sort_by
    v.sort((x, y) => x[0] - y[0]);
    const out: [number, number][] = [];
    for (const q of v) { const l = out[out.length - 1]; if (l && l[0] === q[0]) out[out.length - 1] = q; else out.push(q); }
    return out.length ? new Curve(out) : null;
  }
  at(x: number): number {
    const p = this.pts, n = p.length;
    if (x <= p[0][0]) return p[0][1];
    if (x >= p[n - 1][0]) return p[n - 1][1];
    let k = 1;
    while (p[k][0] < x) k++;
    const [x0, y0] = p[k - 1], [x1, y1] = p[k];
    return y0 + (x - x0) / (x1 - x0) * (y1 - y0);
  }
}
/** Part::has: the key is there, not null and not an empty text */
const has = (sp: Record<string, any>, k: string) => sp[k] !== undefined && sp[k] !== null && !(typeof sp[k] === 'string' && !sp[k].trim());

/** blocks.rs StaticErr: the static errors of a converter (ofs_lsb, gain_err in %, inl, inl_curve, dnl), all off until the
 *  part sets one. The transfer in LSB is code (1 + gain) + offset + INL(code / full scale) + DNL(code): INL a sine bow of
 *  inl LSB peak plus the stored curve ([code / full scale, LSB] points), DNL a fixed pseudo-random code error of at most
 *  dnl / 2 LSB either way. */
export class StaticErr {
  off = 0; gain = 0; inl = 0; curve: Curve | null = null; dnl = 0;
  static read(sp: Record<string, any>): StaticErr | null {
    if (!['ofs_lsb', 'gain_err', 'inl', 'inl_curve', 'dnl'].some(k => has(sp, k))) return null;
    const e = new StaticErr();
    e.off = pnum(sp, 'ofs_lsb', 0); e.gain = pnum(sp, 'gain_err', 0) * 0.01; e.inl = pnum(sp, 'inl', 0);
    e.curve = Curve.read(sp, 'inl_curve'); e.dnl = Math.abs(pnum(sp, 'dnl', 0));
    return e;
  }
  /** INL plus the DNL error at a code and its fraction of full scale, in LSB */
  shape(code: number, frac: number): number {
    let e = 0;
    const f = Math.min(Math.max(frac, 0), 1);
    if (this.inl !== 0) e += this.inl * Math.sin(Math.PI * f);
    if (this.curve) e += this.curve.at(f);
    if (this.dnl !== 0) {
      // a fixed hash of the code, in -1 .. 1
      const h = Math.sin(code * 12.9898 + 78.233) * 43758.5453;
      e += 0.5 * this.dnl * (2 * (h - Math.floor(h)) - 1);
    }
    return e;
  }
  /** DAC: the output in LSB for a code */
  dac(code: number, nCodes: number) { return code * (1 + this.gain) + this.off + this.shape(code, code / nCodes); }
}

/** blocks.rs Dac: the code of the inputs (d0 the LSB, each a Thresh at vth with hyst) drives out through rout (1 ohm) to
 *  code vref / 2^bits (with the static errors of StaticErr when the part sets one), an edge of tsettle (1 us) from the
 *  located change of an input. */
class Dac extends Dev {
  spec: ParamSpec = {};
  bits = 8; vref = 5; rout = 1;
  th: Thresh[] = [];
  edge = new Edge(0, 1e-6);
  code = 0;
  err: StaticErr | null = null;
  setup() {
    const sp = this.part.p ?? {};
    const io = blockIo(sp);
    this.bits = Math.min(32, Math.max(1, Math.round(pnum(sp, 'bits', 8))));
    if (this.n.length !== this.bits + 2) {
      this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} (dac) has ${this.n.length} pins. With bits = ${this.bits} it needs ${this.bits + 2} (d0..d${this.bits - 1}, out, gnd).`, fix: `Set bits of ${this.id} to ${Math.max(0, this.n.length - 2)} or re-place it from the library.` }];
      return;
    }
    this.err = StaticErr.read(sp);
    this.rout = Math.max(1e-6, pnum(sp, 'rout', 1));
    this.vref = pnum(sp, 'vref', io.vhi);
    // a converter with an offset starts at the level of code 0, not at 0 V (blocks.rs Dac::new out.hold)
    this.edge = new Edge(this.err ? this.level(0) : 0, pnum(sp, 'tsettle', 1e-6));
    this.th = Array.from({ length: this.bits }, () => new Thresh(io.vth, io.hyst));
  }
  gnd() { return this.n[this.bits + 1]; }
  level(code: number) {
    const n = Math.pow(2, this.bits);
    return this.err ? this.err.dac(code, n) * this.vref / n : code * this.vref / n;
  }
  stampA(c: Ctx) {
    if (this.open || this.loadDiags.length) return;
    const g = this.gnd();
    for (let k = 0; k < this.bits; k++) stG(c, this.n[k], g, 1e-9);
    stG(c, this.n[this.bits], g, 1 / this.rout);
  }
  stampZ(c: Ctx) {
    if (this.open || this.loadDiags.length) return;
    const e = this.edge.value(c.t);
    if (e) stI(c, this.n[this.bits], this.gnd(), -e / this.rout);
  }
  event(c: Ctx) {
    if (this.open) return false;
    const vg = nv(c, this.gnd());
    for (let k = 0; k < this.bits; k++) if (this.th[k].want(nv(c, this.n[k]) - vg) !== this.th[k].state) return true;
    return false;
  }
  accept(c: Ctx) {
    if (this.open || this.loadDiags.length) return;
    const vg = nv(c, this.gnd());
    let code = 0, ig = 0;
    for (let k = 0; k < this.bits; k++) {
      const v = nv(c, this.n[k]) - vg, th = this.th[k];
      if (c.dc) th.init(v); else th.update(v);
      if (th.state) code += Math.pow(2, k);
      this.pinI[k] = v * 1e-9; ig -= this.pinI[k];
    }
    if (code !== this.code || c.dc) {
      // blocks.rs: a change of the code, or at the DC point an output not at the code's level (an offset at code 0 is
      // held from the start, so it needs no second solve)
      const ch = code !== this.code || (c.dc && this.edge.target !== this.level(code));
      this.code = code;
      const lv = this.level(code);
      if (c.dc) this.edge = new Edge(lv, this.edge.tr); else this.edge.go(c.t, lv);
      if (ch) this.changed = true;
    }
    const io = (nv(c, this.n[this.bits]) - vg - this.edge.value(c.t)) / this.rout;
    this.pinI[this.bits] = io; this.pinI[this.bits + 1] = ig - io;
  }
  nextBreakpoint(t: number) { return this.edge.nextBreakpoint(t); }
  extra() { return { code: this.code, vout: this.level(this.code) }; }
  /** blocks.rs Dac digital: the input code as a bus of bits */
  digital(out: [string, number, number][]) { if (!this.open && !this.loadDiags.length) out.push(['d', this.bits, this.code]); }
  save() { return [this.code]; }
  restore(s: any) {
    if (!Array.isArray(s) || s.length !== 1 || this.open) return;
    const m = this.bits >= 53 ? Number.MAX_SAFE_INTEGER : Math.pow(2, this.bits) - 1;
    this.code = Math.min(Math.max(0, Math.trunc(s[0])), m);
    this.edge = new Edge(this.level(this.code), this.edge.tr);
    for (let k = 0; k < this.bits; k++) this.th[k].state = Math.floor(this.code / Math.pow(2, k)) % 2 === 1;
  }
  snap() { return [this.code, this.edge.clone(), this.th.map(t => t.state)]; }
  unsnap(s: any) { this.code = s[0]; this.edge = s[1].clone(); s[2].forEach((v: boolean, k: number) => { this.th[k].state = v; }); }
}

/** blocks.rs Lut: out = table(in) behind rout (1 ohm), linear, cubic (Fritsch-Carlson monotone slopes) or step (a 1 %
 *  smooth transition before each knot); the value is held outside the table. An FD block on in, out, gnd. */
class Lut extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true;
  xs: number[] = []; ys: number[] = []; ms: number[] = [];
  interp: 'linear' | 'cubic' | 'step' = 'linear';
  rout = 1;
  setup() {
    const sp = this.part.p ?? {};
    const tbl = jsonParam(sp, 'table');
    let pts: [number, number][];
    if (!Array.isArray(tbl)) pts = [[0, 0], [1, 1]];
    else pts = tbl.filter(q => Array.isArray(q) && typeof q[0] === 'number' && typeof q[1] === 'number').map(q => [q[0], q[1]] as [number, number]);
    if (pts.length < 2 || pts.some((q, k) => k > 0 && !(q[0] > pts[k - 1][0]))) {
      this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} (lut) table must be at least two [x, y] pairs with x strictly rising.`, fix: `Set ${this.id} table, e.g. [[0, 0], [1, 2], [2, 3]].` }];
      return;
    }
    const it = sp.interp === undefined || sp.interp === null ? 'linear' : String(sp.interp);
    if (it === 'linear') this.interp = 'linear';
    else if (it === 'cubic' || it === 'spline') this.interp = 'cubic';
    else if (it === 'step') this.interp = 'step';
    else { this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} (lut) interp ${it} is unknown. Allowed values: linear, cubic, step.`, fix: `Set ${this.id} interp to linear, cubic or step.` }]; return; }
    this.xs = pts.map(q => q[0]); this.ys = pts.map(q => q[1]);
    const n = this.xs.length, xs = this.xs, ys = this.ys;
    const d: number[] = [];
    for (let k = 0; k < n - 1; k++) d.push((ys[k + 1] - ys[k]) / (xs[k + 1] - xs[k]));
    this.ms = new Array(n).fill(0);
    this.ms[0] = d[0]; this.ms[n - 1] = d[n - 2];
    for (let k = 1; k < n - 1; k++) this.ms[k] = d[k - 1] * d[k] > 0 ? 2 / (1 / d[k - 1] + 1 / d[k]) : 0;
    this.rout = Math.max(1e-6, pnum(sp, 'rout', 1));
  }
  eval(x: number) {
    const xs = this.xs, ys = this.ys, n = xs.length;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    // partition_point(v <= x) - 1
    let lo = 0, hi = n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m + 1; else hi = m; }
    const k = lo - 1, h = xs[k + 1] - xs[k], u = (x - xs[k]) / h;
    if (this.interp === 'linear') return ys[k] + (ys[k + 1] - ys[k]) * u;
    if (this.interp === 'step') { const w = 0.01, s = smoothstep((u - (1 - w)) / w); return ys[k] + (ys[k + 1] - ys[k]) * s; }
    const h00 = 2 * u * u * u - 3 * u * u + 1, h10 = u * u * u - 2 * u * u + u, h01 = -2 * u * u * u + 3 * u * u, h11 = u * u * u - u * u;
    return h00 * ys[k] + h10 * h * this.ms[k] + h01 * ys[k + 1] + h11 * h * this.ms[k + 1];
  }
  private f = (v: number[], i: FdOut) => { const y = this.eval(v[0] - v[2]), io = (v[1] - v[2] - y) / this.rout; i[0] = 0; i[1] = io; i[2] = -io; };
  private lv: number[] = []; private lw: number[] = [];
  stampA(c: Ctx) { if (!this.loadDiags.length) stG(c, this.n[0], this.n[2], 1e-9); }
  stampNL(c: Ctx) {
    if (this.loadDiags.length) return;
    [this.lv, this.lw] = fdIter(c, this.n, this.lv, this.lw);
    fdStamp(c, this.n, this.lw, this.f);
  }
  update(c: Ctx) { return this.loadDiags.length ? 0 : fdMoved(c, this.n, this.lv); }
  accept(c: Ctx) {
    if (this.loadDiags.length) return;
    const vg = nv(c, this.n[2]), a = (nv(c, this.n[0]) - vg) * 1e-9;
    const o = (nv(c, this.n[1]) - vg - this.eval(nv(c, this.n[0]) - vg)) / this.rout;
    this.pinI[0] = a; this.pinI[1] = o; this.pinI[2] = -(a + o);
  }
}
/** num.rs smoothstep */
const smoothstep = (x: number) => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };

export const DEVICES: Record<string, DevCtor> = { dac: Dac, lut: Lut };
export const DISCRETE: string[] = ['dac'];
export function dcGroups(_part: BscPart): number[][] | null { return null; }
