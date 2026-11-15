// adc, sh, filter, deadtime, softstart, uvlo and ocp: the mixed-signal building blocks of
// crates/bs-engine/src/devices/blocks.rs (Adc, Sh, Filter with Section, Deadtime, SoftStart, Uvlo, Ocp), line for line.
// Pins (blocks.rs): adc ain, clk, d0..d(bits-1), gnd; sh in, ctrl, out, gnd; filter and uvlo in, out, gnd; deadtime in,
// outA, outB, gnd; softstart en, out, gnd; ocp cs, out, gnd. Every voltage is taken against the block's gnd pin, every
// input has 1 GOhm to gnd, the outputs are levels behind rout with edges of tr (msig.rs LvlOut, powered internally: the
// current returns through gnd). Sample instants, conversion ends and edges are exact breakpoints, input crossings events.
import type { BscPart } from '../../types';
import { Dev, Edge, nv, stG, stGm, fdStamp, fdIter, fdMoved, type Ctx, type LteRec, type FdOut } from '../devices';
import type { DevCtor } from './index';
import { num, str, clampf, reached, nextAfter, Leak, LvlOut, Thresh, Cap2 } from '../j1/common';
import { StaticErr } from '../j2/dac';
import { io, ioThresh, vrel, rround, SampleClock, gt0, ge0, any, range, specOf, nums, jsonParam, type Io } from './common-c';

type Diag = { code: string; message: string; fix: string; severity?: 'error' | 'warning' };
const perr = (message: string, fix: string): Diag => ({ code: 'E_PARAM', message, fix });

/** blocks.rs StaticErr::adc: the input in LSB (x, ideal v / LSB) as the converter sees it, before rounding */
function errAdc(e: StaticErr, x: number, nCodes: number) {
  const y = x * (1 + e.gain) + e.off;
  return y + e.shape(rround(y), x / nCodes);
}
const ADC_SPEC = specOf({ bits: range(1, 32), fs: ge0, vref: gt0, tconv: ge0, osr: range(2, 1e6), vhi: any, vth: any, hyst: ge0, rout: gt0, tr: gt0, ofs_lsb: any, gain_err: any, inl: any, dnl: ge0 });

// ================================================================ adc

/** blocks.rs Adc: a mid-tread quantizer (LSB = vref / 2^bits) sampled at fs (fs = 0: at the rising edges of clk, located as
 *  events), the code on d0.. after tconv; arch sigma_delta (sd): a first-order modulator at fs osr, sinc1 decimation over
 *  osr ticks. The static errors of StaticErr when the part sets one. */
class Adc extends Dev {
  spec = ADC_SPEC;
  err: StaticErr | null = null;
  bits = 8; fs = 1e5; vref = 5; tconv = 0; sd = false; osr = 64;
  o!: Io; outs: LvlOut[] = []; lk: Leak[] = []; clkIn = new Thresh(2.5, 0);
  code = 0; nextSample = 0; pending: [number, number] | null = null; vin = 0;
  integ = 0; bit = false; ones = 0; ticks = 0; t = 0;
  ok = false; built = false;
  setup() {
    const p = this.part, prev = this.built && this.ok ? this.save() : null;
    this.bits = Math.trunc(clampf(rround(num(p, 'bits', 8)), 1, 32));
    this.ok = this.n.length === this.bits + 3;
    if (!this.ok) {
      this.loadDiags = [perr(`${this.id} (adc) has ${this.n.length} pins. With bits = ${this.bits} it needs ${this.bits + 3} (ain, clk, d0..d${this.bits - 1}, gnd).`,
        `Set bits of ${this.id} to ${Math.max(this.n.length - 3, 0)} or re-place it from the library.`)];
      return;
    }
    this.loadDiags = [];
    const o = this.o = io(p);
    this.fs = Math.max(num(p, 'fs', 1e5), 0);
    const arch = str(p, 'arch');
    this.sd = arch === 'sigma_delta' || arch === 'sd';
    const gnd = this.gnd;
    this.outs = Array.from({ length: this.bits }, (_, k) => new LvlOut(this.n[2 + k], gnd, o.rout, o.tr));
    this.err = StaticErr.read(p.p ?? {});
    this.vref = Math.max(num(p, 'vref', o.vhi), 1e-9);
    this.tconv = Math.max(num(p, 'tconv', this.fs > 0 ? 0.5 / this.fs : 0), 0);
    this.osr = Math.trunc(clampf(num(p, 'osr', 64), 2, 1e6));
    this.lk = [new Leak(this.n[0], gnd, 1e9), new Leak(this.n[1], gnd, 1e9)];
    this.clkIn = ioThresh(o);
    this.code = 0; this.nextSample = 0; this.pending = null; this.vin = 0; this.integ = 0; this.bit = false; this.ones = 0; this.ticks = 0; this.t = 0;
    if (prev) this.restore(prev);
    this.built = true;
  }
  get gnd() { return this.n[this.bits + 2]; }
  maxCode() { return Math.pow(2, this.bits) - 1; }
  /** mid-tread: code = floor(v / LSB + 1/2) */
  quantize(v: number) {
    const n = this.maxCode() + 1, lsb = this.vref / n;
    const c = this.err ? Math.floor(errAdc(this.err, v / lsb, n) + 0.5) : Math.floor(v / lsb + 0.5);
    return clampf(c, 0, this.maxCode());
  }
  tickPeriod() { return this.sd ? 1 / (this.fs * this.osr) : 1 / this.fs; }
  publish(t: number, code: number, dc: boolean) {
    if (code === this.code && !dc) return false;
    this.code = code;
    const vhi = this.o.vhi;
    this.outs.forEach((o, k) => o.set(t, Math.floor(code / Math.pow(2, k)) % 2 === 1 ? vhi : 0, dc));
    return true;
  }
  sample(c: Ctx, t: number, dc: boolean) {
    const v = vrel(c, this.n[0], this.gnd);
    this.vin = v;
    if (this.sd) {
      // first-order modulator, sinc1 decimation over osr ticks
      const n = this.maxCode() + 1;
      const u = this.err ? clampf(errAdc(this.err, v / this.vref * n, n) / n, 0, 1) : clampf(v / this.vref, 0, 1);
      this.integ += u - (this.bit ? 1 : 0);
      this.bit = this.integ > 0;
      this.ones += this.bit ? 1 : 0;
      this.ticks += 1;
      if (this.ticks >= this.osr) {
        const code = Math.min(Math.floor((this.ones / this.osr) * n), this.maxCode());
        this.ones = 0; this.ticks = 0;
        return this.publish(t, code, dc);
      }
      return false;
    }
    const code = this.quantize(v);
    if (this.tconv <= 0 || dc) return this.publish(t, code, dc);
    this.pending = [t + this.tconv, code];
    return false;
  }
  stampA(c: Ctx) { if (!this.ok) return; for (const l of this.lk) l.stamp(c); for (const o of this.outs) o.stampA(c); }
  stampZ(c: Ctx) { if (!this.ok) return; for (const o of this.outs) o.stampZ(c); }
  event(c: Ctx) { return this.ok && this.fs <= 0 && this.clkIn.want(vrel(c, this.n[1], this.gnd)) !== this.clkIn.state; }
  accept(c: Ctx) {
    if (!this.ok) return;
    this.t = c.t;
    const dc = !!c.dc;
    let ch = false;
    if (this.pending && reached(c.t, this.pending[0])) { const code = this.pending[1]; this.pending = null; ch = this.publish(c.t, code, dc) || ch; }
    if (this.fs > 0) {
      if (reached(c.t, this.nextSample)) {
        ch = this.sample(c, c.t, dc) || ch;
        const tp = this.tickPeriod(), k = Math.floor((c.t + 1e-12) / tp) + 1;
        this.nextSample = k * tp;
      }
    } else {
      const v = vrel(c, this.n[1], this.gnd);
      if (dc) { this.clkIn.init(v); ch = this.sample(c, c.t, true) || ch; }
      else if (this.clkIn.update(v) === true) ch = this.sample(c, c.t, false) || ch;
    }
    if (ch) this.changed = true;
    this.pins(c);
  }
  pins(c: Ctx) {
    const n = this.n.length, out = new Array<number>(n).fill(0);
    out[0] = this.lk[0].current(c); out[1] = this.lk[1].current(c);
    let ig = -(out[0] + out[1]);
    this.outs.forEach((o, k) => { const i = o.current(c, this.t); out[2 + k] = i; ig -= i; });
    out[n - 1] = ig;
    this.pinI = out;
  }
  nextBreakpoint(t: number) {
    if (!this.ok) return Infinity;
    let b = this.fs > 0 ? nextAfter(t, [this.nextSample, this.nextSample + this.tickPeriod()]) : Infinity;
    if (this.pending && this.pending[0] > t) b = Math.min(b, this.pending[0]);
    for (const o of this.outs) b = Math.min(b, o.edge.nextBreakpoint(t));
    return b;
  }
  digital(out: [string, number, number][]) { if (!this.ok) return; out.push(['d', Math.min(this.bits, 64), this.code]); if (this.sd) out.push(['bs', 1, this.bit ? 1 : 0]); }
  extra() { return this.ok ? { code: this.code, vin: this.vin } : null; }
  save() { return [this.code, this.nextSample, this.integ, this.bit ? 1 : 0, this.ones, this.ticks, this.clkIn.state ? 1 : 0, this.vin]; }
  restore(s: any) {
    if (!this.ok || !Array.isArray(s) || s.length !== 8) return;
    this.code = Math.min(Math.max(Math.trunc(s[0]), 0), this.maxCode());
    this.nextSample = s[1]; this.integ = s[2]; this.bit = s[3] !== 0; this.ones = Math.max(Math.trunc(s[4]), 0); this.ticks = Math.max(Math.trunc(s[5]), 0);
    this.clkIn.state = s[6] !== 0; this.vin = s[7];
    const vhi = this.o.vhi;
    this.outs.forEach((o, k) => o.hold(Math.floor(this.code / Math.pow(2, k)) % 2 === 1 ? vhi : 0));
  }
}

// ================================================================ sample and hold

const CH = 1e-9;
/** blocks.rs Sh: a hold node (CH = 1 nF to gnd) tracked through gt s (V(in) - V(hold)), gt = 7 CH / tacq, s the track edge
 *  (0.05 tacq) driven by ctrl (high = track, a located crossing); the output buffers the hold node through rout; droop pulls
 *  the held voltage towards gnd at droop V/s while holding (k tanh(v / 10 mV)). At the DC point the hold node follows the
 *  input. */
class Sh extends Dev {
  spec = specOf({ tacq: gt0, droop: ge0, rout: gt0, vth: any, hyst: ge0 });
  nInternal = 1; perStep = true;
  gt = 7e3; droop = 0; rout = 1; ctrl = new Thresh(2.5, 0.1); track = new Edge(1, 5e-8);
  private c2: Cap2 | null = null; lk: Leak[] = []; t = 0; held = 0; built = false;
  /** device.rs Cap2 between the hold node and gnd (made once the internal node is numbered, its state kept) */
  get cap(): Cap2 {
    const nh = this.nh, g = this.n[3];
    if (!this.c2 || this.c2.a !== nh || this.c2.b !== g) { const s0 = this.c2?.s; this.c2 = new Cap2(nh, g); if (s0) this.c2.s = s0; }
    return this.c2;
  }
  setup() {
    const p = this.part, prev = this.built ? this.save() : null, o = io(p);
    const tacq = Math.max(num(p, 'tacq', 1e-6), 1e-12);
    this.gt = 7 * CH / tacq;
    this.droop = Math.max(num(p, 'droop', 0), 0);
    this.rout = Math.max(num(p, 'rout', 1), 1e-6);
    this.ctrl = ioThresh(o);
    this.track = new Edge(1, Math.max(0.05 * tacq, 1e-10));
    this.nl = this.iter = this.droop > 0;
    if (prev) this.restore(prev);
    this.built = true;
  }
  get nh() { return this.internal[0]; }
  stampA(c: Ctx) {
    const [inp, ctrl, out, gnd] = this.n, nh = this.nh;
    const s = this.track.value(c.t);
    stGm(c, gnd, nh, inp, nh, this.gt * s + 1e-15);
    stGm(c, out, gnd, out, nh, 1 / this.rout);
    this.cap.stampA(c, CH);
    stG(c, inp, gnd, 1e-9); stG(c, ctrl, gnd, 1e-9);
    // DC: the hold node follows the input when tracking, else keeps a tiny tie to it
    if (c.dc) stGm(c, gnd, nh, inp, nh, 1e-9 * CH);
  }
  stampZ(c: Ctx) { this.cap.stampZ(c, CH); }
  private lv: number[] = []; private lw: number[] = []; private kNow = 0;
  private fd = (v: number[], i: FdOut) => { const d = this.kNow * Math.tanh((v[0] - v[1]) / 0.01); i[0] = d; i[1] = -d; };
  stampNL(c: Ctx) {
    if (this.droop <= 0) return;
    this.kNow = this.droop * CH * (1 - this.track.value(c.t));
    const nd = [this.nh, this.n[3]];
    [this.lv, this.lw] = fdIter(c, nd, this.lv, this.lw);
    fdStamp(c, nd, this.lw, this.fd);
  }
  update(c: Ctx) { return this.droop > 0 ? fdMoved(c, [this.nh, this.n[3]], this.lv) : 0; }
  event(c: Ctx) { return this.ctrl.want(vrel(c, this.n[1], this.n[3])) !== this.ctrl.state; }
  accept(c: Ctx) {
    this.t = c.t;
    const v = vrel(c, this.n[1], this.n[3]);
    if (c.dc) {
      this.ctrl.init(v);
      // DC: hold node equals the input (tracked before t = 0)
      if (this.track.target !== 1) { this.track = new Edge(1, this.track.tr); this.changed = true; }
    } else if (this.ctrl.update(v) !== null) {
      this.track.go(c.t, this.ctrl.state ? 1 : 0);
      this.changed = true;
    }
    this.cap.accept(c, CH);
    const i0 = (nv(c, this.n[0]) - nv(c, this.n[3])) * 1e-9, i1 = (nv(c, this.n[1]) - nv(c, this.n[3])) * 1e-9, ib = (nv(c, this.n[2]) - nv(c, this.nh)) / this.rout;
    this.pinI = [i0, i1, ib, -(i0 + i1 + ib)];
    this.held = nv(c, this.nh) - nv(c, this.n[3]);
  }
  lte(c: Ctx, o: LteRec) { this.cap.rec(c, o, CH); }
  nextBreakpoint(t: number) { return this.track.nextBreakpoint(t); }
  extra() { return { held: this.held, track: this.ctrl.state ? 1 : 0 }; }
  digital(out: [string, number, number][]) { out.push(['track', 1, this.ctrl.state ? 1 : 0]); }
  save() { return [this.ctrl.state ? 1 : 0, this.track.target]; }
  // a rebuilt block would otherwise start tracking (its DC default) while it should hold
  restore(s: any) { if (Array.isArray(s) && s.length === 2) { this.ctrl.state = s[0] !== 0; this.track = new Edge(s[1], this.track.tr); } }
  // the FD block keeps no iteration state: a turned-down step leaves the track edge as it is
  snap() { return 0; }
  unsnap(_s: any) {}
}

// ================================================================ filter

/** blocks.rs Section: one IIR section, direct form II transposed, a[0] = 1 */
class Section {
  b: number[]; a: number[]; z: number[];
  constructor(b: number[], a: number[]) {
    const a0 = a.length ? a[0] : 1;
    this.b = b.map(x => x / a0); this.a = a.map(x => x / a0);
    this.z = new Array<number>(Math.max(b.length, a.length, 1)).fill(0);
  }
  bk(k: number) { return k < this.b.length ? this.b[k] : 0; }
  ak(k: number) { return k < this.a.length ? this.a[k] : 0; }
  step(x: number) {
    const n = this.z.length;
    const y = this.bk(0) * x + (n > 1 ? this.z[0] : 0);
    for (let k = 0; k < Math.max(n - 1, 0); k++) {
      const next = k + 1 < n - 1 ? this.z[k + 1] : 0;
      this.z[k] = this.bk(k + 1) * x - this.ak(k + 1) * y + next;
    }
    return y;
  }
  /** steady-state input x (DC): the state for y = H(1) x */
  settle(x: number) {
    const n = this.z.length;
    let sb = 0, sa = 0, sabs = 0;
    for (const v of this.b) sb += v;
    for (const v of this.a) { sa += v; sabs += Math.abs(v); }
    if (Math.abs(sa) > 1e-9 * Math.max(sabs, 1e-300)) {
      // closed form: y = H(1) x and z[k] = sum over j > k of (b_j x - a_j y)
      const y = sb / sa * x;
      let acc = 0;
      for (let k = Math.max(n - 1, 0) - 1; k >= 0; k--) { acc += this.bk(k + 1) * x - this.ak(k + 1) * y; this.z[k] = acc; }
    } else {
      // an integrator has no steady state: run it
      for (let k = 0; k < Math.max(n * 200, 200); k++) this.step(x);
    }
  }
}

/** blocks.rs Filter: a sampled digital filter (kind fir taps, iir {b, a}, biquad [b0, b1, b2, a1, a2] or a list of them),
 *  the input sampled every 1 / fs, the output the filter's value behind rout with an edge of tr; at the DC point every
 *  section settles to the input. */
class Filter extends Dev {
  spec = specOf({ fs: gt0, rout: gt0, tr: gt0 });
  secs: Section[] = []; clk = new SampleClock(1e4); out!: LvlOut; lk!: Leak; y = 0; t = 0; ok = false; built = false;
  setup() {
    const p = this.part, prev = this.built && this.ok ? this.save() : null;
    const kind = str(p, 'kind') ?? 'fir';
    const bad = (what: string): Diag => perr(`${this.id} (filter, kind ${kind}) coeffs ${what}.`,
      kind === 'fir' ? `Set ${this.id} coeffs to a list of taps, e.g. [0.25, 0.5, 0.25].` : kind === 'iir' ? `Set ${this.id} coeffs to {"b": [...], "a": [1, ...]}.` : `Set ${this.id} coeffs to [b0, b1, b2, a1, a2] or a list of such sections.`);
    const cv = jsonParam(p, 'coeffs');
    let secs: Section[] | null = null, err: Diag | null = null;
    if (cv === undefined) secs = [new Section([1], [1])];
    else if (kind === 'fir') { const t = nums(cv); if (t) secs = [new Section(t, [1])]; else err = bad('must be a list of numbers'); }
    else if (kind === 'iir') {
      let b: number[] | null = null, a: number[] | null = null;
      if (cv && typeof cv === 'object' && !Array.isArray(cv)) { b = nums((cv as any).b); a = nums((cv as any).a); }
      else if (Array.isArray(cv)) { b = cv.length > 0 ? nums(cv[0]) : null; a = cv.length > 1 ? nums(cv[1]) : null; }
      if (b && a && a.length && a[0] !== 0) secs = [new Section(b, a)]; else err = bad('need b and a lists with a[0] != 0');
    } else if (kind === 'biquad') {
      const single = nums(cv);
      const list: number[][] = single ? [single] : Array.isArray(cv) ? cv.map(nums).filter((x): x is number[] => x !== null) : [];
      if (!list.length || list.some(s => s.length !== 5)) err = bad('must be [b0, b1, b2, a1, a2] (or a list of them)');
      else secs = list.map(s => new Section([s[0], s[1], s[2]], [1, s[3], s[4]]));
    } else err = perr(`${this.id} (filter) kind ${kind} is unknown. Allowed values: fir, iir, biquad.`, `Set ${this.id} kind to fir, iir or biquad.`);
    this.ok = !err;
    this.loadDiags = err ? [err] : [];
    if (!secs) return;
    this.secs = secs;
    const fs = num(p, 'fs', 1e4);
    this.clk = new SampleClock(fs);
    this.out = new LvlOut(this.n[1], this.n[2], num(p, 'rout', 1), num(p, 'tr', Math.min(0.01 / Math.max(fs, 1e-9), 1e-7)));
    this.lk = new Leak(this.n[0], this.n[2], 1e9);
    this.y = 0; this.t = 0;
    if (prev) this.restore(prev);
    this.built = true;
  }
  stampA(c: Ctx) { if (this.ok) { this.lk.stamp(c); this.out.stampA(c); } }
  stampZ(c: Ctx) { if (this.ok) this.out.stampZ(c); }
  accept(c: Ctx) {
    if (!this.ok) return;
    this.t = c.t;
    if (this.clk.due(c.t)) {
      let v = vrel(c, this.n[0], this.n[2]);
      for (const s of this.secs) { if (c.dc) s.settle(v); v = s.step(v); }
      this.y = v;
      this.out.set(c.t, v, !!c.dc);
      this.changed = true;
    }
    const a = this.lk.current(c), o = this.out.current(c, this.t);
    this.pinI = [a, o, -(a + o)];
  }
  nextBreakpoint(t: number) { return this.ok ? Math.min(this.clk.nextBp(t), this.out.edge.nextBreakpoint(t)) : Infinity; }
  // a sample every 1 / fs already ends a step
  maxStep() { return this.ok ? 1 / this.clk.fs : Infinity; }
  extra() { return this.ok ? { y: this.y } : null; }
  save() { const v = [this.y, this.clk.next]; for (const s of this.secs) v.push(...s.z); return v; }
  // same filter order: keep the delay line, the output level and the sample grid
  restore(s: any) {
    const n = this.secs.reduce((m, x) => m + x.z.length, 0);
    if (!this.ok || !Array.isArray(s) || s.length !== 2 + n) return;
    this.y = s[0]; this.clk.next = s[1];
    let k = 2;
    for (const sec of this.secs) { for (let j = 0; j < sec.z.length; j++) sec.z[j] = s[k + j]; k += sec.z.length; }
    this.out.hold(this.y);
  }
}

// ================================================================ deadtime

const LOGIC_SPEC = specOf({ vhi: any, vth: any, hyst: ge0, rout: gt0, tr: gt0, n: range(1, 1e9), td: ge0, von: any, voff: any, tpd: ge0, vset: any, tss: gt0, tdis: gt0, tdelay: ge0, tretry: gt0, clk: ge0, inputs: range(0, 64), outputs: range(0, 64) });

/** blocks.rs Deadtime: outA follows the input, outB its complement, each turn-on td after the other's turn-off; the edges
 *  start at the input's crossing interpolated between the last two accepted points. */
class Deadtime extends Dev {
  spec = LOGIC_SPEC;
  td = 1e-7; o!: Io; th = new Thresh(2.5, 0.1); a!: LvlOut; b!: LvlOut; lk!: Leak; t = 0; built = false;
  setup() {
    const p = this.part, prev = this.built ? this.save() : null, o = this.o = io(p), g = this.n[3];
    this.td = Math.max(num(p, 'td', 1e-7), 0);
    this.th = ioThresh(o);
    this.a = new LvlOut(this.n[1], g, o.rout, o.tr);
    this.b = new LvlOut(this.n[2], g, o.rout, o.tr);
    this.lk = new Leak(this.n[0], g, 1e9);
    if (prev) this.restore(prev);
    this.built = true;
  }
  stampA(c: Ctx) { this.lk.stamp(c); this.a.stampA(c); this.b.stampA(c); }
  stampZ(c: Ctx) { this.a.stampZ(c); this.b.stampZ(c); }
  event(c: Ctx) { return this.th.want(vrel(c, this.n[0], this.n[3])) !== this.th.state; }
  accept(c: Ctx) {
    this.t = c.t;
    const v = vrel(c, this.n[0], this.n[3]), vhi = this.o.vhi;
    if (c.dc) {
      this.th.init(v);
      const h = this.th.state, la = h ? vhi : 0, lb = h ? 0 : vhi;
      // a level that moved changes the solution: the operating point is solved again
      const ch = this.a.edge.target !== la || this.b.edge.target !== lb;
      this.a.set(c.t, la, true); this.b.set(c.t, lb, true);
      if (ch) this.changed = true;
    } else {
      const xp = c.xp, tp = c.tp ?? c.t;
      const xv = (n: number) => (n > 0 ? (xp ? xp[n - 1] : NaN) : 0);
      // the edges start at the input's crossing, interpolated between the last two accepted points
      const cross = (lvl: number) => {
        const p = (this.n[0] > 0 ? (xp ? xp[this.n[0] - 1] : NaN) : 0) - xv(this.n[3]);
        if (!Number.isFinite(p) || p === v || (p >= lvl) === (v >= lvl)) return c.t;
        return Math.min(tp + (c.t - tp) * clampf((lvl - p) / (v - p), 0, 1), c.t);
      };
      const u = this.th.update(v);
      if (u === true) {
        const tc = cross(this.th.hi);
        this.b.edge.go(tc, 0);
        this.a.edge.goDelayed(c.t, this.td - (c.t - tc), vhi);
        this.changed = true;
      } else if (u === false) {
        const tc = cross(this.th.lo);
        this.a.edge.go(tc, 0);
        this.b.edge.goDelayed(c.t, this.td - (c.t - tc), vhi);
        this.changed = true;
      }
    }
    const i = this.lk.current(c), ia = this.a.current(c, this.t), ib = this.b.current(c, this.t);
    this.pinI = [i, ia, ib, -(i + ia + ib)];
  }
  nextBreakpoint(t: number) { return Math.min(this.a.edge.nextBreakpoint(t), this.b.edge.nextBreakpoint(t)); }
  digital(out: [string, number, number][]) { out.push(['outA', 1, this.a.edge.target > 0 ? 1 : 0], ['outB', 1, this.b.edge.target > 0 ? 1 : 0]); }
  save() { return [this.th.state ? 1 : 0, this.a.edge.target, this.b.edge.target]; }
  restore(s: any) { if (Array.isArray(s) && s.length === 3) { this.th.state = s[0] !== 0; this.a.hold(s[1]); this.b.hold(s[2]); } }
}

// ================================================================ softstart

/** blocks.rs SoftStart: en high ramps the output from where it is to vset over tss, en low back to 0 over tdis (an edge of
 *  its own length); at the DC point it starts from 0 V at t = 0. While a ramp runs the step is at most a twentieth of it. */
class SoftStart extends Dev {
  spec = LOGIC_SPEC;
  vset = 1; tss = 1e-3; tdis = 1e-5; th = new Thresh(2.5, 0.1); out!: LvlOut; lk!: Leak; t = 0; built = false;
  /** a transient point was accepted: the dynamic step limit (Rust step_limit) applies from there; the first step's size is
   *  set from the max step without it, as engine.rs start_tran */
  running = false;
  setup() {
    const p = this.part, prev = this.built ? this.save() : null, o = io(p);
    this.vset = num(p, 'vset', 1);
    this.tss = Math.max(num(p, 'tss', 1e-3), 1e-12);
    this.tdis = Math.max(num(p, 'tdis', 1e-5), 1e-12);
    this.th = ioThresh(o);
    this.out = new LvlOut(this.n[1], this.n[2], o.rout, o.tr);
    this.lk = new Leak(this.n[0], this.n[2], 1e9);
    if (prev) this.restore(prev);
    this.built = true;
  }
  edge(from: number, target: number, t0: number, tr: number) { const e = new Edge(from, tr); e.target = target; e.t0 = t0; e.tr = tr; return e; }
  ramp(t: number, v: number, tr: number) { this.out.edge = this.edge(this.out.edge.value(t), v, t, tr); }
  stampA(c: Ctx) { this.lk.stamp(c); this.out.stampA(c); }
  stampZ(c: Ctx) { this.out.stampZ(c); }
  event(c: Ctx) { return this.th.want(vrel(c, this.n[0], this.n[2])) !== this.th.state; }
  accept(c: Ctx) {
    this.t = c.t;
    const v = vrel(c, this.n[0], this.n[2]);
    if (c.dc) {
      // starts from 0 V at t = 0 (the ramp begins with the transient)
      this.th.init(v);
      this.out.edge = this.th.state ? this.edge(0, this.vset, 0, this.tss) : new Edge(0, this.tss);
    } else {
      this.running = true;
      const u = this.th.update(v);
      if (u === true) { this.ramp(c.t, this.vset, this.tss); this.changed = true; }
      else if (u === false) { this.ramp(c.t, 0, this.tdis); this.changed = true; }
    }
    const i = this.lk.current(c), o = this.out.current(c, this.t);
    this.pinI = [i, o, -(i + o)];
  }
  nextBreakpoint(t: number) { return this.out.edge.nextBreakpoint(t); }
  // the ramp is resolved with 20 steps while it runs; afterwards the output is flat and the step is free
  maxStep() {
    const e = this.out.edge;
    return this.running && this.t < e.t0 + e.tr && e.from !== e.target ? e.tr / 20 : Infinity;
  }
  save() { const e = this.out.edge; return [this.th.state ? 1 : 0, e.from, e.target, e.t0, e.tr]; }
  // a ramp in progress continues (its start time is absolute)
  restore(s: any) { if (Array.isArray(s) && s.length === 5) { this.th.state = s[0] !== 0; this.out.edge = this.edge(s[1], s[2], s[3], s[4]); } }
}

// ================================================================ uvlo

/** blocks.rs Uvlo: the output vhi while the input is above von (until it falls below voff), tpd after the crossing */
class Uvlo extends Dev {
  spec = LOGIC_SPEC;
  o!: Io; th = Thresh.with(4, 4.5); tpd = 1e-7; out!: LvlOut; lk!: Leak; t = 0; built = false;
  setup() {
    const p = this.part, prev = this.built ? this.save() : null, o = this.o = io(p);
    const von = num(p, 'von', 4.5), voff = num(p, 'voff', von - 0.5);
    this.th = Thresh.with(voff, von);
    this.tpd = Math.max(num(p, 'tpd', 1e-7), 0);
    this.out = new LvlOut(this.n[1], this.n[2], o.rout, o.tr);
    this.lk = new Leak(this.n[0], this.n[2], 1e9);
    if (prev) this.restore(prev);
    this.built = true;
  }
  stampA(c: Ctx) { this.lk.stamp(c); this.out.stampA(c); }
  stampZ(c: Ctx) { this.out.stampZ(c); }
  event(c: Ctx) { return this.th.want(vrel(c, this.n[0], this.n[2])) !== this.th.state; }
  accept(c: Ctx) {
    this.t = c.t;
    const v = vrel(c, this.n[0], this.n[2]), vhi = this.o.vhi;
    if (c.dc) {
      this.th.state = v >= this.th.hi;
      const lv = this.th.state ? vhi : 0;
      if (this.out.edge.target !== lv) this.changed = true;
      this.out.set(c.t, lv, true);
    } else {
      const h = this.th.update(v);
      if (h !== null) { this.out.edge.goDelayed(c.t, this.tpd, h ? vhi : 0); this.changed = true; }
    }
    const i = this.lk.current(c), o = this.out.current(c, this.t);
    this.pinI = [i, o, -(i + o)];
  }
  nextBreakpoint(t: number) { return this.out.edge.nextBreakpoint(t); }
  digital(out: [string, number, number][]) { out.push(['ok', 1, this.th.state ? 1 : 0]); }
  save() { return [this.th.state ? 1 : 0, this.out.edge.target]; }
  restore(s: any) { if (Array.isArray(s) && s.length === 2) { this.th.state = s[0] !== 0; this.out.hold(s[1]); } }
}

// ================================================================ ocp

/** blocks.rs Ocp: a fault once V(cs) has stayed at or above vth for tdelay; latched (latch, the default) or released after
 *  tretry; the output is vhi in a fault (inverted with invert). A parameter change clears a latched fault (Ocp::update). */
class Ocp extends Dev {
  spec = LOGIC_SPEC;
  o!: Io; vth = 0.1; tdelay = 1e-6; latch = true; tretry = 1e-3; invert = false; out!: LvlOut; lk!: Leak;
  overSince: number | null = null; fault = false; retryAt = Infinity; t = 0; built = false;
  setup() {
    const p = this.part, o = this.o = io(p);
    this.vth = num(p, 'vth', 0.1);
    this.tdelay = Math.max(num(p, 'tdelay', 1e-6), 0);
    this.latch = num(p, 'latch', 1) !== 0;
    this.tretry = Math.max(num(p, 'tretry', 1e-3), 1e-9);
    this.invert = num(p, 'invert', 0) !== 0;
    // Ocp::update: a new block in place, the output and its edge kept
    if (!this.built) this.out = new LvlOut(this.n[1], this.n[2], o.rout, o.tr);
    this.lk = new Leak(this.n[0], this.n[2], 1e9);
    this.overSince = null; this.fault = false; this.retryAt = Infinity;
    this.built = true;
  }
  level() { return this.fault !== this.invert ? this.o.vhi : 0; }
  over(c: Ctx) { return vrel(c, this.n[0], this.n[2]) >= this.vth; }
  stampA(c: Ctx) { this.lk.stamp(c); this.out.stampA(c); }
  stampZ(c: Ctx) { this.out.stampZ(c); }
  event(c: Ctx) { return this.over(c) !== (this.overSince !== null); }
  accept(c: Ctx) {
    this.t = c.t;
    const over = this.over(c);
    if (c.dc) this.out.set(c.t, this.level(), true);
    else {
      let ch = false;
      if (over && this.overSince === null) this.overSince = c.t;
      else if (!over && this.overSince !== null) this.overSince = null;
      if (this.overSince !== null && !this.fault && reached(c.t, this.overSince + this.tdelay)) {
        this.fault = true;
        this.retryAt = this.latch ? Infinity : c.t + this.tretry;
        ch = true;
      }
      if (this.fault && reached(c.t, this.retryAt)) {
        this.fault = false; this.retryAt = Infinity;
        this.overSince = over ? c.t : null;
        ch = true;
      }
      if (ch) { this.out.set(c.t, this.level(), false); this.changed = true; }
    }
    const i = this.lk.current(c), o = this.out.current(c, this.t);
    this.pinI = [i, o, -(i + o)];
  }
  nextBreakpoint(t: number) {
    const cand = [Infinity, Infinity];
    if (this.overSince !== null && !this.fault) cand[0] = this.overSince + this.tdelay;
    if (this.fault) cand[1] = this.retryAt;
    return Math.min(nextAfter(t, cand), this.out.edge.nextBreakpoint(t));
  }
  digital(out: [string, number, number][]) { out.push(['fault', 1, this.fault ? 1 : 0]); }
  extra() { return { fault: this.fault ? 1 : 0 }; }
  save() { return [this.overSince ?? NaN, this.fault ? 1 : 0, this.retryAt]; }
  // a topology edit keeps a latched fault (only a parameter change clears it)
  restore(s: any) {
    if (!Array.isArray(s) || s.length !== 3) return;
    this.overSince = Number.isNaN(s[0]) ? null : s[0]; this.fault = s[1] !== 0; this.retryAt = s[2];
    this.out.hold(this.level());
  }
}

export const DEVICES: Record<string, DevCtor> = { adc: Adc, sh: Sh, filter: Filter, deadtime: Deadtime, softstart: SoftStart, uvlo: Uvlo, ocp: Ocp };
/** every block with a discrete state decided in accept (the filter's samples at the DC point included) */
export const DISCRETE: string[] = ['adc', 'sh', 'filter', 'deadtime', 'softstart', 'uvlo', 'ocp'];
/** checks.rs dc_info: every pin of a block in one group */
export function dcGroups(part: BscPart): number[][] | null {
  return part.type in DEVICES ? [Array.from({ length: part.pins.length }, (_, i) => i)] : null;
}
