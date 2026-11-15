// The light and field sensors of crates/bs-engine/src/devices/ext/sensors.rs, line for line: photodiode (a common.rs Led
// junction of is = i_dark, n = 1, its capacitance cj0 and the photocurrent s_lux lux from cathode to anode), phototr (a
// common.rs Npn of is 1e-14, bf, br 1, 1 nS base leak, the base current (s_lux lux + i_dark) / bf from collector to base,
// lux following a set value through an exact first-order lag of tr / 2.2), ldr (R(lux) = min(r_dark, r10 (lux / 10)^-gamma),
// log R lagging over t_rise / t_fall) and hall (switch, latch, omni with hysteresis between brp and bop, the output pulled
// low by 25 ohm over a 100 ns edge, push-pull 50 ohm high unless open drain; linear: VCC / 2 + sens B VCC / 5 V behind
// 100 ohm, clamped 0.2 V from the rails; the supply icc tanh(V / 0.2)). A value set while running applies as the Rust
// part's update does (at the next accepted point).
// An optical link (photodiode / phototr `link` naming an led or diode) needs that part's nets appended to the sensor's (Rust
// engine.rs with_link): this engine builds every part from its own pins, so a link reads as no link here (link_nets unset).
import type { BscPart } from '../../types';
import { Dev, Edge, nv, stG, stI, type Ctx, type LteRec, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, has, CLed, Cap2 } from '../j1/common';
import { Npn } from '../j4/bcommon';
import { Lag, OptLink, variantErr, vccs } from './common-f';

export const PD_VARIANTS = ['pin', 'ir', 'uv'];
export const PT_VARIANTS = ['2pin', '3pin'];
export const HALL_VARIANTS = ['switch', 'latch', 'omni', 'linear'];

/** common.rs fmt: a parameter value in a message */
export function rfmt(x: number): string {
  if (x === 0 || (Math.abs(x) >= 1e-3 && Math.abs(x) < 1e6)) return String(Math.round(x * 1e9) / 1e9);
  return x.toExponential().replace('e+', 'e');
}

/** sensors.rs Photodiode */
class Photodiode extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; rust = true;
  d!: CLed; cj!: Cap2; cj0 = 70e-12; sLux = 5e-8; lux = 100; link: OptLink | null = null; ok = true;
  setup() {
    const p = this.part;
    this.lux = num(p, 'lux', 100);
    if (this.d) return;
    if (p.variant !== undefined && !PD_VARIANTS.includes(p.variant)) { this.ok = false; this.loadDiags = [variantErr(p, PD_VARIANTS)]; return; }
    this.link = OptLink.from(p, this.n);
    this.d = new CLed(this.n[0], this.n[1], num(p, 'i_dark', 2e-9), 1);
    this.cj = new Cap2(this.n[0], this.n[1]);
    this.cj0 = num(p, 'cj0', 70e-12); this.sLux = num(p, 's_lux', 5e-8);
  }
  iph() { return this.sLux * this.lux; }
  iphLink(c: Ctx): [number, number, number] {
    if (!this.link) return [0, 0, 0];
    const v = this.link.v(c), [i, g] = this.link.iv(v);
    return [this.sLux * this.link.gain * i, this.sLux * this.link.gain * g, v];
  }
  stampA(c: Ctx) { if (this.ok) this.cj.stampA(c, this.cj0); }
  stampZ(c: Ctx) {
    if (!this.ok) return;
    this.cj.stampZ(c, this.cj0);
    // photocurrent flows cathode -> anode inside the part
    stI(c, this.n[0], this.n[1], -this.iph());
  }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    this.d.stamp(c);
    if (this.link) {
      const [i, g, v] = this.iphLink(c);
      vccs(c, this.n[0], this.n[1], this.link.a, this.link.k, -g);
      stI(c, this.n[0], this.n[1], -(i - g * v));
    }
  }
  limitLoad(c: Ctx) { return this.ok ? this.d.limit(c) : false; }
  converged(c: Ctx) { return this.ok ? this.d.converged(c) : true; }
  accept(c: Ctx) {
    if (!this.ok) return;
    this.cj.accept(c, this.cj0);
    const i = this.d.current(c) + this.cj.current() - this.iph() - this.iphLink(c)[0];
    this.pinI = this.n.map(() => 0); this.pinI[0] = i; this.pinI[1] = -i;
    this.ex = { lux: this.lux + (this.link ? this.link.gain * this.link.iv(this.link.v(c))[0] : 0), i_ph: this.iph() + this.iphLink(c)[0] };
  }
  ex: Record<string, number> = {};
  lte(c: Ctx, o: LteRec) { if (this.ok) this.cj.rec(c, o, this.cj0); }
  extra() { return this.ok ? this.ex : null; }
  snap() { return this.ok ? this.d.vd : 0; }
  unsnap(s: any) { if (this.ok) this.d.vd = s; }
}

/** sensors.rs Phototr (2pin: an internal base) */
class Phototr extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; rust = true;
  q!: Npn; sLux = 1e-6; bf = 500; iDark = 1e-7; tr = 15e-6; lux = new Lag(100); want: number | null = null; tAcc = 0; link: OptLink | null = null; own = 2; ok = true;
  setup() {
    const p = this.part;
    if (this.q) { this.want = num(p, 'lux', 100); return; }
    if (p.variant !== undefined && !PT_VARIANTS.includes(p.variant)) { this.ok = false; this.loadDiags = [variantErr(p, PT_VARIANTS)]; return; }
    this.link = OptLink.from(p, this.n);
    this.own = this.n.length - Math.trunc(num(p, 'link_nets', 0));
    this.nInternal = this.own > 2 ? 0 : 1;
    this.bf = num(p, 'bf', 500);
    this.q = new Npn(this.n[0], -1, this.n[1], 1e-14, this.bf, 1);
    this.q.gbe = 1e-9;
    this.sLux = num(p, 's_lux', 1e-6); this.iDark = num(p, 'i_dark', 1e-7); this.tr = num(p, 'tr', 15e-6);
    this.lux = new Lag(num(p, 'lux', 100));
  }
  b() { return this.own > 2 ? this.n[2] : this.internal[0]; }
  ib(t: number) { return (this.sLux * this.lux.value(t) + this.iDark) / this.bf; }
  ibLink(c: Ctx): [number, number, number] {
    if (!this.link) return [0, 0, 0];
    const v = this.link.v(c), [i, g] = this.link.iv(v), k = this.sLux * this.link.gain / this.bf;
    return [k * i, k * g, v];
  }
  stampZ(c: Ctx) { if (this.ok) stI(c, this.n[0], this.b(), this.ib(c.t)); }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    this.q.b = this.b();
    this.q.stamp(c);
    if (this.link) {
      const [i, g, v] = this.ibLink(c);
      vccs(c, this.n[0], this.b(), this.link.a, this.link.k, g);
      stI(c, this.n[0], this.b(), i - g * v);
    }
  }
  limitLoad(c: Ctx) { if (!this.ok) return false; this.q.b = this.b(); return this.q.limit(c); }
  converged(c: Ctx) { return this.ok ? this.q.converged(c) : true; }
  accept(c: Ctx) {
    if (!this.ok) return;
    this.tAcc = c.t;
    if (this.want !== null) {
      const l = this.want; this.want = null;
      if (c.dc) this.lux.settle(l); else this.lux.set(c.t, l, this.tr / 2.2);
      this.changed = true;
    }
    this.q.b = this.b();
    const [ic, ib] = this.q.currents(c), ip = this.ib(this.tAcc) + this.ibLink(c)[0];
    this.pinI = this.n.map(() => 0);
    this.pinI[0] = ic + ip; this.pinI[1] = -(ic + ib);
    if (this.pinI.length > 2) this.pinI[2] = ib - ip;
    this.icNow = ic;
  }
  icNow = 0;
  extra() { return this.ok ? { lux: this.lux.to, ic: this.icNow } : null; }
  save() { return this.ok ? [this.lux.from, this.lux.to, this.lux.t0, this.lux.tau] : null; }
  restore(s: any) { if (this.ok && Array.isArray(s) && s.length === 4) [this.lux.from, this.lux.to, this.lux.t0, this.lux.tau] = s; }
  snap() { return this.ok ? [this.q.vbe, this.q.vbc, this.save(), this.want] : null; }
  unsnap(s: any) { if (this.ok && s) { this.q.vbe = s[0]; this.q.vbc = s[1]; this.restore(s[2]); this.want = s[3]; } }
}

/** sensors.rs Ldr */
class Ldr extends Dev {
  spec: ParamSpec = {};
  perStep = true;
  r10 = 15e3; gamma = 0.7; rDark = 1e6; tRise = 20e-3; tFall = 30e-3; lnr = new Lag(0); lux = 100; want: number | null = null; tAcc = 0; built = false;
  setup() {
    const p = this.part;
    if (this.built) { this.want = num(p, 'lux', 100); return; }
    this.r10 = num(p, 'r10', 15e3); this.gamma = num(p, 'gamma', 0.7); this.rDark = num(p, 'r_dark', 1e6);
    this.tRise = num(p, 't_rise', 20e-3); this.tFall = num(p, 't_fall', 30e-3); this.lux = num(p, 'lux', 100);
    this.lnr = new Lag(Math.log(this.rOf(this.lux)));
    this.built = true;
  }
  /** R(lux) = min(r_dark, r10 (lux / 10)^-gamma) */
  rOf(lux: number) { return Math.min(this.r10 * Math.pow(Math.max(lux, 1e-6) / 10, -this.gamma), this.rDark); }
  stampA(c: Ctx) { stG(c, this.n[0], this.n[1], Math.exp(-this.lnr.value(c.t))); }
  accept(c: Ctx) {
    this.tAcc = c.t;
    if (this.want !== null) {
      const l = this.want; this.want = null;
      this.lux = l;
      const target = Math.log(this.rOf(l));
      if (c.dc) this.lnr.settle(target);
      else this.lnr.set(c.t, target, target > this.lnr.value(c.t) ? this.tFall : this.tRise);
      this.changed = true;
    }
    const i = (nv(c, this.n[0]) - nv(c, this.n[1])) * Math.exp(-this.lnr.value(this.tAcc));
    this.pinI = [i, -i];
  }
  extra() { return { lux: this.lux, r: Math.exp(this.lnr.value(this.tAcc)) }; }
  snap() { return [this.lnr.clone(), this.lux, this.want, this.tAcc]; }
  unsnap(s: any) { this.lnr = s[0].clone(); this.lux = s[1]; this.want = s[2]; this.tAcc = s[3]; }
}

type HallKind = 'switch' | 'latch' | 'omni' | 'linear';
/** sensors.rs Hall (pins VCC, GND, OUT) */
class Hall extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; rust = true; perStep = true;
  kind: HallKind = 'switch'; outEdge = new Edge(0, 1e-7); b = 0; bop = 10; brp = 7; sens = 14; icc = 4e-3; od = true; on = false; k = 0.5; want = false; ok = true; built = false;
  setup() {
    const p = this.part;
    if (this.built) { if (this.ok) { this.b = num(p, 'b', 0); this.want = true; } return; }
    this.built = true;
    const v = p.variant;
    if (v !== undefined && !HALL_VARIANTS.includes(v)) { this.ok = false; this.loadDiags = [variantErr(p, HALL_VARIANTS)]; return; }
    this.kind = (v ?? 'switch') as HallKind;
    this.bop = num(p, 'bop', 10);
    this.b = num(p, 'b', 0);
    this.brp = num(p, 'brp', this.kind === 'latch' ? -this.bop : 7);
    this.sens = num(p, 'sens', 14); this.icc = num(p, 'icc', 4e-3);
    this.od = num(p, 'od', this.kind === 'omni' ? 0 : 1) >= 0.5;
    if (v === undefined || v === 'switch' || v === 'omni') {
      const lo = num(p, 'brp', 7), hi = num(p, 'bop', 10);
      if (lo >= hi) { this.ok = false; this.loadDiags = [{ code: 'E_PARAM', message: `${p.id} (${p.type}) parameter brp = ${rfmt(lo)} must be below bop = ${rfmt(hi)}.`, fix: `Set ${p.id} brp below ${rfmt(hi)}.`, severity: 'error' }]; return; }
    }
    this.on = this.nextState(false);
    this.outEdge = new Edge(this.on ? 1 : 0, 1e-7);
  }
  nextState(on: boolean) { const b = this.kind === 'omni' ? Math.abs(this.b) : this.b; return b >= this.bop ? true : b <= this.brp ? false : on; }
  stampA(c: Ctx) {
    if (!this.ok) return;
    const [v, g, o] = this.n;
    if (this.kind === 'linear') { const gg = 1 / 100; stG(c, o, v, gg * this.k); stG(c, o, g, gg * (1 - this.k)); }
    else {
      const s = this.outEdge.value(c.t);
      stG(c, o, g, s / 25 + 1e-9);
      if (!this.od) stG(c, o, v, (1 - s) / 50 + 1e-9);
    }
  }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    const [vc, g] = this.n, v = nv(c, vc) - nv(c, g), th = Math.tanh(v / 0.2), gs = this.icc * (1 - th * th) / 0.2;
    stG(c, vc, g, gs); stI(c, vc, g, this.icc * th - gs * v);
  }
  accept(c: Ctx) {
    if (!this.ok) return;
    const [vc, g, o] = this.n;
    if (this.kind === 'linear') {
      const vcc = Math.max(nv(c, vc) - nv(c, g), 0.5);
      const k = Math.min(Math.max(Math.min(Math.max(0.5 + this.sens * 1e-3 * this.b / 5, 0.2 / vcc), 1 - 0.2 / vcc), 0), 1);
      if (Math.abs(k - this.k) > 1e-9) { this.k = k; this.changed = true; }
    } else if (this.want) {
      this.want = false;
      const on = this.nextState(this.on);
      if (on !== this.on) {
        this.on = on;
        const v = on ? 1 : 0;
        if (c.dc) this.outEdge = new Edge(v, 1e-7); else this.outEdge.go(c.t, v);
        this.changed = true;
      }
    }
    // the pin currents of the solution, the output conductances at the edge's target (sensors.rs pin_currents)
    const is = this.icc * Math.tanh((nv(c, vc) - nv(c, g)) / 0.2);
    let glo: number, ghi: number;
    if (this.kind === 'linear') { glo = 0.01 * (1 - this.k); ghi = 0.01 * this.k; }
    else { const s = this.outEdge.target; glo = s / 25 + 1e-9; ghi = this.od ? 0 : (1 - s) / 50 + 1e-9; }
    const il = (nv(c, o) - nv(c, g)) * glo, ih = (nv(c, o) - nv(c, vc)) * ghi;
    this.pinI = [-ih + is, -il - is, il + ih];
  }
  nextBreakpoint(t: number) { return this.ok ? this.outEdge.nextBreakpoint(t) : Infinity; }
  extra() { return this.ok ? { b: this.b, state: this.on ? 1 : 0 } : null; }
  save() { return this.ok ? [this.on ? 1 : 0, this.k, this.outEdge.from, this.outEdge.target, this.outEdge.t0] : null; }
  restore(s: any) { if (this.ok && Array.isArray(s) && s.length >= 5) { this.on = s[0] !== 0; this.k = s[1]; this.outEdge.from = s[2]; this.outEdge.target = s[3]; this.outEdge.t0 = s[4]; } }
  snap() { return this.ok ? [this.save(), this.want] : null; }
  unsnap(s: any) { if (this.ok && s) { this.restore(s[0]); this.want = s[1]; } }
}

export const DEVICES: Record<string, DevCtor> = { photodiode: Photodiode, phototr: Phototr, ldr: Ldr, hall: Hall };
export const DISCRETE: string[] = ['phototr', 'ldr', 'hall'];
/** sensors.rs dc_info: every pin in one group */
export function dcGroups(part: BscPart): number[][] | null {
  return part.type in DEVICES ? [Array.from({ length: part.pins.length }, (_, i) => i)] : null;
}
void has;
