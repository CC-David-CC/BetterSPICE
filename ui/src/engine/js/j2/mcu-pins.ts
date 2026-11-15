// The pins of the models_b.rs chips in the JS live engine (the mcu of mcu.ts and mcu-gpio.ts, the displays of mcu.ts and
// display.ts): the pin classes (supply, ground, reset), common.rs Led as the ESD clamp, models_b.rs Base (supply current,
// clamps, leaks, pulls) and names_of for an mcu.
import type { BscPart } from '../../types';
import { nv, stG, stI, type Ctx } from '../devices';
import { pnjlimL } from '../solver';
import { detectLang, mcuSpecs } from '../../../editor/symbols/mcu-code';
import { EXT_PINS } from '../../../editor/symbols/ext-pins';

export const VT = 1.38064852e-23 / 1.6021766208e-19 * 300.15;
/** diag.rs eng */
export function eng(v: number, unit: string): string {
  if (!isFinite(v)) return `${isNaN(v) ? 'NaN' : v > 0 ? 'inf' : '-inf'} ${unit}`;
  const a = Math.abs(v);
  if (a === 0) return `0 ${unit}`;
  const ex = (d: number) => v.toExponential(d).replace('e+', 'e');
  if (a < 1e-15) return `${ex(2)} ${unit}`;
  if (a >= 1e15) return `${ex(3)} ${unit}`;
  for (const [m, p] of [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']] as [number, string][]) {
    if (a >= m * 0.9995) return `${(v / m).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} ${p}${unit}`;
  }
  return `${v} ${unit}`;
}

// ------------------------------------------------------------------ pin classes (models_b.rs)
export function base(n: string) { const u = n.toUpperCase(), i = u.lastIndexOf('_'); return i >= 0 && /^[0-9]+$/.test(u.slice(i + 1)) ? u.slice(0, i) : u; }
export const isMainSupply = (n: string) => ['VDD', 'VCC', 'DVDD', 'VDDIO', 'VCCIO', 'V3', '3V3', '5V', 'VIN', 'V+'].includes(base(n));
export const isSupply = (n: string) => isMainSupply(n) || ['AVCC', 'AVDD', 'VDDA', 'VCCA', 'VBAT'].includes(base(n));
export const isGround = (n: string) => { const u = base(n); return ['GND', 'VSS', 'AGND', 'DGND', 'VSSA', 'PGND', 'V-', 'EP', 'PAD'].includes(u) || u.startsWith('GND') || u.startsWith('VSS'); };

/** common.rs Led: a junction a -> k with IS and n (the ESD clamps, a backlight), pnjlim against its last load, its own
 *  convergence test */
export class Clamp {
  vte: number; vcrit: number; vd = 0; id = 0; gd = 0;
  constructor(public a: number, public k: number, public is: number, n: number) { this.vte = n * VT; this.vcrit = this.vte * Math.log(this.vte / (Math.SQRT2 * is)); }
  iv(v: number): [number, number] {
    if (v < -5 * this.vte) return [-this.is + 1e-12 * v, 1e-12];
    const x = v / this.vte;
    // num.rs exp_lim: linear above 80
    const e = x > 80 ? Math.exp(80) * (1 + x - 80) : Math.exp(x), de = x > 80 ? Math.exp(80) : e;
    return [this.is * (e - 1) + 1e-12 * v, this.is * de / this.vte + 1e-12];
  }
  limit(c: Ctx): boolean { const [v, l] = pnjlimL(nv(c, this.a) - nv(c, this.k), this.vd, this.vte, this.vcrit); this.vd = v; return l; }
  stamp(c: Ctx) {
    const [i, g] = this.iv(this.vd);
    // cx.gmin (1e-12) across the junction, as LoadCtx gives it
    this.id = i + 1e-12 * this.vd; this.gd = g + 1e-12;
    stG(c, this.a, this.k, this.gd);
    stI(c, this.a, this.k, this.id - this.gd * this.vd);
  }
  converged(c: Ctx) {
    const vd = nv(c, this.a) - nv(c, this.k), ihat = this.id + this.gd * (vd - this.vd);
    return Math.abs(ihat - this.id) <= 1e-3 * Math.max(Math.abs(ihat), Math.abs(this.id)) + 1e-12;
  }
  current(c: Ctx) { return this.iv(nv(c, this.a) - nv(c, this.k))[0]; }
}

/** models_b.rs Base: supply pins draw shares of the supply current (main pins share 1, analog supplies 5 %, VBAT 1e-4),
 *  every other pin has clamps to VDD / GND and 1 GOhm to GND; pull resistors */
export class Base {
  sup: [number, number, number][] = [];
  leak: number[] = [];
  pulls: [number, number, number][] = [];
  clamps: [Clamp, Clamp, number, number, number][] = [];
  gnd: number | null; vdd: number | null;
  constructor(public nets: number[], names: string[], noclamp: number[] = []) {
    const gnds = names.map((_, k) => k).filter(k => isGround(names[k]));
    const sups = names.map((_, k) => k).filter(k => isSupply(names[k]) && !gnds.includes(k));
    const mains = sups.filter(k => isMainSupply(names[k]));
    this.vdd = mains[0] ?? sups[0] ?? null;
    this.gnd = gnds[0] ?? null;
    if (this.gnd !== null) {
      const nm = Math.max(1, mains.length);
      for (const s of sups) this.sup.push([s, this.gnd, mains.includes(s) || !mains.length ? 1 / nm : base(names[s]) === 'VBAT' ? 1e-4 : 0.05]);
    }
    for (let k = 0; k < names.length; k++) {
      if (sups.includes(k) || gnds.includes(k)) continue;
      this.leak.push(k);
      if (noclamp.includes(k)) continue;
      if (this.vdd !== null && this.gnd !== null) this.clamps.push([new Clamp(nets[k], nets[this.vdd], 1e-14, 1), new Clamp(nets[this.gnd], nets[k], 1e-14, 1), k, this.vdd, this.gnd]);
    }
  }
  pull(a: number, b: number, r: number) { if (r > 0 && a !== b) this.pulls.push([a, b, r]); }
  gnet() { return this.gnd === null ? 0 : this.nets[this.gnd]; }
  /** the linear part: leaks and pulls */
  stampLin(c: Ctx) {
    const g = this.gnet();
    for (const k of this.leak) stG(c, this.nets[k], g, 1e-9);
    for (const [a, b, r] of this.pulls) stG(c, this.nets[a], this.nets[b], 1 / r);
  }
  limit(c: Ctx): boolean { let l = false; for (const [u, d] of this.clamps) { if (u.limit(c)) l = true; if (d.limit(c)) l = true; } return l; }
  /** the nonlinear part at the iterate: the supply (exp-free tanh) and the clamps at their limited voltages */
  stampNL(c: Ctx, isup: number) {
    for (const [s, g, w] of this.sup) {
      const a = this.nets[s], b = this.nets[g], i0 = isup * w, v = nv(c, a) - nv(c, b), th = Math.tanh(v / 0.3), gg = i0 * (1 - th * th) / 0.3;
      stG(c, a, b, gg + 1e-12);
      stI(c, a, b, i0 * th - gg * v);
    }
    for (const [u, d] of this.clamps) { u.stamp(c); d.stamp(c); }
  }
  converged(c: Ctx) { for (const [u, d] of this.clamps) if (!u.converged(c) || !d.converged(c)) return false; return true; }
  supI(c: Ctx, s: number, g: number, i0: number) { const v = nv(c, this.nets[s]) - nv(c, this.nets[g]); return i0 * Math.tanh(v / 0.3) + 1e-12 * v; }
  /** adds this block's pin currents to out */
  pinCurrents(c: Ctx, isup: number, out: number[]) {
    for (const [s, g, w] of this.sup) { const i = this.supI(c, s, g, isup * w); out[s] += i; out[g] -= i; }
    for (const k of this.leak) { const i = (nv(c, this.nets[k]) - nv(c, this.gnet())) * 1e-9; out[k] += i; if (this.gnd !== null) out[this.gnd] -= i; }
    for (const [a, b, r] of this.pulls) { const i = (nv(c, this.nets[a]) - nv(c, this.nets[b])) / r; out[a] += i; out[b] -= i; }
    for (const [u, d, k, s, g] of this.clamps) { const iu = u.current(c), id = d.current(c); out[k] += iu - id; out[s] -= iu; out[g] += id; }
  }
  isup(c: Ctx, isup: number) { let s = 0; for (const [a, g, w] of this.sup) s += this.supI(c, a, g, isup * w); return s; }
  vddV(c: Ctx) { return this.vdd !== null && this.gnd !== null ? nv(c, this.nets[this.vdd]) - nv(c, this.nets[this.gnd]) : 0; }
  v(c: Ctx, k: number) { return nv(c, this.nets[k]) - (this.gnd === null ? 0 : nv(c, this.nets[this.gnd])); }
}

/** models_b.rs names_of for an mcu: a program in the MCU language declares VDD, GND and its pins; else the pinout, the
 *  6-pin default or numbers */
export function mcuNames(p: BscPart): string[] {
  const sp = p.p ?? {}, n = p.pins.length;
  if (p.variant && p.variant !== 'generic') {
    // a preset chip: its pin table (tables.rs, the same order as the symbol of ext-pins.ts), numbers past its end
    const def = EXT_PINS.mcu as unknown as { spec?: (v?: string, q?: Record<string, any>) => { pins: { name: string }[] } };
    const t = def.spec ? def.spec(p.variant, sp).pins.map(q => q.name) : [];
    return Array.from({ length: n }, (_, k) => t[k] ?? String(k + 1));
  }
  const code = typeof sp.code === 'string' ? sp.code : '';
  if (code.trim() && detectLang(code, sp.lang) === 'mcu') {
    const v = ['VDD', 'GND', ...mcuSpecs(code).map(s => s.name)];
    if (v.length === n) return v;
  }
  if (typeof sp.pinout === 'string') { const v = sp.pinout.split(/\s+/).filter(Boolean).map((t: string) => { const i = t.lastIndexOf(':'); return i >= 0 ? t.slice(0, i) : t; }); if (v.length === n) return v; }
  if (n === 6) return ['VDD', 'GND', 'PA0', 'PA1', 'PB0', 'PB1'];
  return Array.from({ length: n }, (_, k) => String(k + 1));
}
