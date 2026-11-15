// amux: analog switches and multiplexers, crates/bs-engine/src/devices/ext/amux.rs line for line. The select, enable and
// control inputs are read against the family threshold relative to VSS with the VDD supply; a level change is located as
// an event, and at the accepted point the decoded channels move: those that open at once, those that close t_bbm later,
// each over tsw (log-linear in R, common.rs Contact). On resistance ron (ron_vdd / (VDD - VEE))^0.8 (1 + ron_flat u^2),
// u = 2 (V(common) - vmid) / (VDD - VEE). Each switch event injects qinj into the common pin over tsw; channel pins have
// cs and common pins cd to VSS; ESD diodes clamp every analog pin to VDD and VEE; VDD to VSS draws icc. Below the family's
// minimum supply every channel opens (W_SUPPLY).
import type { BscPart } from '../../types';
import { Dev, nv, stG, stI, type Ctx, type LteRec, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, family, FAM, Contact, CLed, Cap2, supplyWarn, type Family } from './common';

const VARIANTS = ['1x8', '1x4', '1x16', '2x4', '3x2', 'spst_quad', 'spst', 'spdt', 'dual_spdt'];
const PINS: Record<string, number> = { '1x4': 10, '1x8': 16, '1x16': 24, '2x4': 16, '3x2': 16, spst_quad: 14, spst: 5, spdt: 6, dual_spdt: 10 };

interface Layout { sections: [number, number[], number[]][]; en: number | null; vdd: number; vss: number; vee: number | null; onoff: boolean }
function layout(v: string | undefined): Layout {
  const r = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
  switch (v) {
    case '1x4': return { sections: [[4, r(0, 4), r(5, 7)]], en: 7, vdd: 8, vss: 9, vee: null, onoff: false };
    case '1x16': return { sections: [[16, r(0, 16), r(17, 21)]], en: 21, vdd: 22, vss: 23, vee: null, onoff: false };
    case '2x4': return { sections: [[8, r(0, 4), r(10, 12)], [9, r(4, 8), r(10, 12)]], en: 12, vdd: 13, vss: 14, vee: 15, onoff: false };
    case '3x2': return { sections: [[6, [0, 1], [9]], [7, [2, 3], [10]], [8, [4, 5], [11]]], en: 12, vdd: 13, vss: 14, vee: 15, onoff: false };
    case 'spst_quad': return { sections: [0, 1, 2, 3].map(k => [3 * k, [3 * k + 1], [3 * k + 2]] as [number, number[], number[]]), en: null, vdd: 12, vss: 13, vee: null, onoff: true };
    case 'spst': return { sections: [[1, [0], [2]]], en: null, vdd: 3, vss: 4, vee: null, onoff: true };
    // spdt: IN low = COM-NC (channel 0), high = COM-NO (channel 1)
    case 'spdt': return { sections: [[2, [1, 0], [3]]], en: null, vdd: 4, vss: 5, vee: null, onoff: false };
    case 'dual_spdt': return { sections: [[2, [1, 0], [3]], [6, [5, 4], [7]]], en: null, vdd: 8, vss: 9, vee: null, onoff: false };
    default: return { sections: [[8, r(0, 8), r(9, 12)]], en: 12, vdd: 13, vss: 14, vee: 15, onoff: false };
  }
}

interface Section { com: number; sel: number[]; ch: Contact[]; chpin: number[]; cur: number | null; injT0: number }

class Amux extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; perStep = true; rust = true;
  ok = true; fam: Family = 'hc'; secs: Section[] = []; onoff = false; nc = false; en: number | null = null; enHigh = false;
  vdd = 0; vss = 0; vee = 0;
  ron = 100; roff = 1e9; ronVdd = 5; tsw = 1e-7; tBbm = 1e-8; qinj = 2e-12; icc = 1e-6; cs = 5e-12; cd = 25e-12;
  caps: [Cap2, number, number][] = []; clamps: [CLed, CLed, number][] = [];
  levels = 0; enOn = false; supOk = false; ronNow = 100; warned = false;
  diags: { code: string; message: string; fix: string; severity: 'warning' }[] = [];
  setup() {
    const p = this.part, v = p.variant;
    this.ok = v === undefined || VARIANTS.includes(v);
    this.loadDiags = this.ok && this.n.length === PINS[v ?? '1x8'] ? [] : [{ code: 'E_MODEL', message: `The JS live engine has no model for amux variant ${v} with ${this.n.length} pins (${this.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' }];
    if (this.loadDiags.length) { this.ok = false; this.open = true; return; }
    const l = layout(v), n = this.n;
    this.ron = num(p, 'ron', 100); this.roff = num(p, 'roff', 1e9); this.tsw = num(p, 'tsw', 1e-7);
    const flat = num(p, 'ron_flat', 0.3);
    this.secs = l.sections.map(([c, ch, sel]) => ({ com: c, sel: sel.slice(), chpin: ch.slice(), cur: null, injT0: -1,
      ch: ch.map(k => { const ct = new Contact(n[c], n[k], this.ron, this.roff, this.tsw, false); ct.flat = flat; return ct; }) }));
    this.vee = l.vee ?? l.vss;
    this.fam = family(p, 'hc'); this.onoff = l.onoff; this.nc = num(p, 'nc', 0) >= 0.5;
    this.en = l.en; this.enHigh = num(p, 'en_high', 0) >= 0.5; this.vdd = l.vdd; this.vss = l.vss;
    this.ronVdd = num(p, 'ron_vdd', 5); this.tBbm = num(p, 't_bbm', 1e-8); this.qinj = num(p, 'qinj', 2e-12);
    this.icc = num(p, 'icc', 1e-6); this.cs = num(p, 'cs', 5e-12); this.cd = num(p, 'cd', 25e-12);
    this.levels = 0; this.enOn = false; this.supOk = false; this.ronNow = this.ron; this.warned = false;
    // Amux::setup: the analog pins (each common pin, then its channel pins) get their capacitor to VSS and the clamps
    this.caps = []; this.clamps = [];
    const vssN = n[this.vss], vddN = n[this.vdd], veeN = n[this.vee];
    for (const s of this.secs) {
      for (const [pin, common] of [[s.com, true], ...s.chpin.map(q => [q, false])] as [number, boolean][]) {
        const nn = n[pin], cap = common ? this.cd : this.cs;
        if (cap > 0) this.caps.push([new Cap2(nn, vssN), cap, pin]);
        this.clamps.push([new CLed(nn, vddN, 1e-14, 1), new CLed(veeN, nn, 1e-14, 1), pin]);
      }
    }
  }
  pv(c: Ctx, pin: number) { return nv(c, this.n[pin]); }
  /** (input level bits, enabled, supply ok) at the solution */
  read(c: Ctx): [number, boolean, boolean] {
    const vss = this.pv(c, this.vss), vcc = this.pv(c, this.vdd) - vss, th = FAM.vth(this.fam, Math.max(vcc, 0));
    let bits = 0, k = 0;
    for (const s of this.secs) for (const q of s.sel) { if (this.pv(c, q) - vss > th) bits |= 1 << k; k++; }
    const en = this.en === null ? true : (this.pv(c, this.en) - vss > th) === this.enHigh;
    return [bits, en, vcc >= FAM.vrange(this.fam)[0]];
  }
  /** the selected channel of each section */
  decode(bits: number, en: boolean, ok: boolean): (number | null)[] {
    let k = 0;
    return this.secs.map(s => {
      let code = 0;
      for (let j = 0; j < s.sel.length; j++) if ((bits >> (k + j) & 1) === 1) code |= 1 << j;
      k += s.sel.length;
      if (!(en && ok)) return null;
      if (this.onoff) return (code === 1) !== this.nc ? 0 : null;
      return Math.min(code, s.ch.length - 1);
    });
  }
  apply(t: number, dc: boolean) {
    const want = this.decode(this.levels, this.enOn, this.supOk);
    let ch = false;
    this.secs.forEach((s, i) => {
      if (s.cur === want[i]) return;
      s.cur = want[i];
      s.ch.forEach((c, k) => {
        const on = want[i] === k;
        if (dc) c.setNow(on);
        else if (on !== c.closed()) c.go(on ? t + this.tBbm : t, on, 0);
      });
      if (!dc) s.injT0 = t;
      ch = true;
    });
    return ch;
  }
  /** the supply-dependent on resistance and the ron(v) centre */
  retune(c: Ctx) {
    const span = Math.max(this.pv(c, this.vdd) - this.pv(c, this.vee), 0.5), vmid = 0.5 * (this.pv(c, this.vdd) + this.pv(c, this.vee));
    const ron = this.ron * Math.pow(this.ronVdd / span, 0.8);
    const re = Math.abs(ron / this.ronNow - 1) > 1e-3;
    if (re) this.ronNow = ron;
    for (const s of this.secs) for (const c2 of s.ch) { if (re) c2.setR(ron, this.roff); c2.vmid = vmid; c2.span = span; }
  }
  stampA(c: Ctx) {
    if (!this.ok) return;
    for (const s of this.secs) for (const ct of s.ch) if (ct.flat === 0) ct.stamp(c);
    for (const [cp, C] of this.caps) cp.stampA(c, C);
  }
  stampZ(c: Ctx) {
    if (!this.ok) return;
    // charge injection into the common pin while the switches move
    for (const s of this.secs) if (this.qinj !== 0 && s.injT0 >= 0 && c.t > s.injT0 && c.t <= s.injT0 + this.tsw) stI(c, 0, this.n[s.com], this.qinj / this.tsw);
    for (const [cp, C] of this.caps) cp.stampZ(c, C);
  }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    for (const s of this.secs) for (const ct of s.ch) if (ct.flat !== 0) ct.stamp(c);
    for (const [u, d] of this.clamps) { u.stamp(c); d.stamp(c); }
    // icc, smooth at low supply
    const a = this.n[this.vdd], b = this.n[this.vss], v = nv(c, a) - nv(c, b), th = Math.tanh(v / 0.2), g = this.icc * (1 - th * th) / 0.2;
    stG(c, a, b, g); stI(c, a, b, this.icc * th - g * v);
  }
  limitLoad(c: Ctx, _pred: boolean) {
    let lim = false;
    for (const [u, d] of this.clamps) { if (u.limit(c)) lim = true; if (d.limit(c)) lim = true; }
    return lim;
  }
  converged(c: Ctx) { return this.clamps.every(([u, d]) => u.converged(c) && d.converged(c)); }
  event(c: Ctx) {
    if (!this.ok || c.dc) return false;
    const [b, e, ok] = this.read(c);
    return b !== this.levels || e !== this.enOn || ok !== this.supOk;
  }
  accept(c: Ctx) {
    if (!this.ok) return;
    const t = c.t;
    this.retune(c);
    const [b, e, ok] = this.read(c);
    if (!ok && !this.warned) {
      this.warned = true;
      const [lo, hi] = FAM.vrange(this.fam);
      this.diags.push(supplyWarn(this.id, this.pv(c, this.vdd) - this.pv(c, this.vss), lo, hi));
    }
    let ch = false;
    if (b !== this.levels || e !== this.enOn || ok !== this.supOk || c.dc) {
      this.levels = b; this.enOn = e; this.supOk = ok;
      if (this.apply(t, !!c.dc)) ch = true;
    }
    for (const s of this.secs) for (const ct of s.ch) if (ct.accept(t)) ch = true;
    for (const [cp, C] of this.caps) cp.accept(c, C);
    if (ch) this.changed = true;
    this.pins(c);
  }
  lte(c: Ctx, o: LteRec) { if (this.ok) for (const [cp, C] of this.caps) cp.rec(c, o, C); }
  pins(c: Ctx) {
    const out = this.n.map(() => 0);
    for (const s of this.secs) s.ch.forEach((ct, k) => { const i = ct.current(c); out[s.com] += i; out[s.chpin[k]] -= i; });
    for (const [cp, , pin] of this.caps) { const i = cp.current(); out[pin] += i; out[this.vss] -= i; }
    for (const [u, d, pin] of this.clamps) { const iu = u.current(c), id = d.current(c); out[pin] += iu - id; out[this.vdd] -= iu; out[this.vee] += id; }
    const i = this.icc * Math.tanh((this.pv(c, this.vdd) - this.pv(c, this.vss)) / 0.2);
    out[this.vdd] += i; out[this.vss] -= i;
    this.pinI = out;
  }
  nextBreakpoint(t: number) {
    let b = Infinity;
    for (const s of this.secs) {
      for (const ct of s.ch) b = Math.min(b, ct.nextBreakpoint(t));
      if (s.injT0 >= 0 && s.injT0 + this.tsw > t) b = Math.min(b, s.injT0 + this.tsw);
    }
    return b;
  }
  /** a turned-down step goes back to the clamps' load points before it (the switches change only at accept) */
  snap() { return this.clamps.map(([u, d]) => [u.vd, d.vd]); }
  unsnap(s: any) { this.clamps.forEach(([u, d], k) => { [u.vd, d.vd] = s[k]; }); }
  takeDiags() { const d = this.diags; this.diags = []; return d; }
  extra() { const o: Record<string, number> = {}; this.secs.forEach((s, i) => { o[this.secs.length === 1 ? 'ch' : `ch${i}`] = s.cur ?? -1; }); return o; }
}

export const DEVICES: Record<string, DevCtor> = { amux: Amux };
export const DISCRETE = ['amux'];
/** amux.rs dc_info: each section's common and channel pins, and the supplies with the select and enable inputs */
export function dcGroups(part: BscPart): number[][] | null {
  if (part.type !== 'amux') return null;
  const l = layout(part.variant), groups: number[][] = [], sup = [l.vdd, l.vss];
  if (l.vee !== null) sup.push(l.vee);
  for (const [c, ch, sel] of l.sections) { groups.push([c, ...ch]); sup.push(...sel); }
  if (l.en !== null) sup.push(l.en);
  groups.push(sup);
  return groups;
}
