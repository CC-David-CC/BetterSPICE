// can: the CAN transceiver, crates/bs-engine/src/devices/ext/iface.rs Can line for line (variants 5v: TXD GND VCC RXD VREF
// CANL CANH S, 3v3: D GND VCC R VREF CANL CANH RS, the same roles). Every output is a common.rs Drive from the part's own
// VCC and GND. TXD and S are read against half the supply, the bus against vth (CANH - CANL), each change located as an
// event. TXD low with S low makes the bus dominant: both lines move over 20 ns, tpd after the input, from 1 / rin to
// 1 / 25 ohm with their source going to VCC / 2 +- v_dom' / 2, where v_dom' = v_dom (60 + 2 x 25) / 60 so that CANH - CANL
// is v_dom into the 60 ohm of a terminated bus. RXD follows the bus (low while dominant) through 50 ohm with a 5 ns edge,
// VREF is VCC / 2 behind 10 kOhm, the supply draws 5 mA tanh(V / 0.2).
import type { BscPart } from '../../types';
import { Dev, Edge, nv, at, row, stG, stI, type Ctx, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num } from '../j1/common';

const VARIANTS = ['5v', '3v3'];
/** iface.rs: the driver resistance of each line and the bus load v_dom is stated into */
const CAN_ROUT = 25, CAN_LOAD = 60;

/** common.rs Drive::load with an offset: i = g (vo - w vh - (1 - w) vl - c) into o, -w i into h, -(1 - w) i into l.
 *  `lin` stamps the matrix, `rhs` the constant part. */
export function driveA(c: Ctx, o: number, h: number, l: number, g: number, w: number) {
  const jr = [g, -g * w, -g * (1 - w)], wr = [1, -w, -(1 - w)], n = [o, h, l];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) at(c, row(n[r]), row(n[k]), wr[r] * jr[k]);
}
export function driveZ(c: Ctx, o: number, h: number, l: number, g: number, w: number, off: number) {
  if (off === 0) return;
  const i0 = -g * off;
  if (o > 0) c.z[o - 1] -= i0;
  if (h > 0) c.z[h - 1] += w * i0;
  if (l > 0) c.z[l - 1] += (1 - w) * i0;
}
/** common.rs Drive::currents: (into o, into h, into l) */
export function driveI(c: Ctx, o: number, h: number, l: number, g: number, w: number, off: number): [number, number, number] {
  const i = g * (nv(c, o) - w * nv(c, h) - (1 - w) * nv(c, l) - off);
  return [i, -w * i, -(1 - w) * i];
}

/** iface.rs Out: one driven output, a level and an enable edge */
class Out {
  lvl: Edge; en: Edge;
  constructor(public o: number, public h: number, public l: number, public pin: number, public r: number, tr: number) { this.lvl = new Edge(0, tr); this.en = new Edge(0, tr); }
  gw(t: number): [number, number] { return [this.en.value(t) / this.r + 1e-12, this.lvl.value(t)]; }
  set(t: number, lvl: boolean, en: boolean, dc: boolean, delay: number): boolean {
    const l = lvl ? 1 : 0, e = en ? 1 : 0;
    if (this.lvl.target === l && this.en.target === e) return false;
    if (dc) { this.lvl = new Edge(l, this.lvl.tr); this.en = new Edge(e, this.en.tr); }
    else { this.lvl.goDelayed(t, delay, l); this.en.goDelayed(t, delay, e); }
    return true;
  }
  bp(t: number) { return Math.min(this.lvl.nextBreakpoint(t), this.en.nextBreakpoint(t)); }
}

class Can extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; perStep = true; rust = true;
  ok = true;
  h!: Out; l!: Out; rx!: Out; vref!: Out;
  vDom = 2; rin = 25e3; vth = 0.7; tpd = 100e-9; bits = 0; tAcc = 0;
  setup() {
    const p = this.part, v = p.variant;
    this.ok = (v === undefined || VARIANTS.includes(v)) && this.n.length === 8;
    if (!this.ok) {
      this.loadDiags = [{ code: 'E_MODEL', message: `The JS live engine has no model for can variant ${v} with ${this.n.length} pins (${this.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' }];
      this.open = true;
      return;
    }
    const n = this.n;
    this.h = new Out(n[6], n[2], n[1], 6, CAN_ROUT, 20e-9);
    this.l = new Out(n[5], n[2], n[1], 5, CAN_ROUT, 20e-9);
    this.rx = new Out(n[3], n[2], n[1], 3, 50, 5e-9);
    this.vref = new Out(n[4], n[2], n[1], 4, 10e3, 1e-9);
    this.rin = num(p, 'rin', 25e3);
    this.vDom = num(p, 'v_dom', 2) * (CAN_LOAD + 2 * CAN_ROUT) / CAN_LOAD;
    this.vth = num(p, 'vth', 0.7);
    this.tpd = num(p, 'tpd', 100e-9);
    this.bits = 0; this.tAcc = 0;
  }
  /** bits: 0 TXD, 1 S, 2 bus dominant (CANH - CANL > vth) */
  read(c: Ctx) {
    const n = this.n, g = nv(c, n[1]), th = 0.5 * (nv(c, n[2]) - g);
    let b = 0;
    if (nv(c, n[0]) - g > th) b |= 1;
    if (nv(c, n[7]) - g > th) b |= 2;
    if (nv(c, n[6]) - nv(c, n[5]) > this.vth) b |= 4;
    return b;
  }
  /** a line's driver (g, offset): the dominant blend d moves g from 1 / rin to 1 / 25 and the offset to +-v_dom' / 2 */
  line(t: number, sign: number): [number, number] {
    const d = this.h.en.value(t);
    return [(1 - d) / this.rin + d / CAN_ROUT, sign * d * 0.5 * this.vDom];
  }
  stampA(c: Ctx) {
    if (!this.ok) return;
    const t = c.t;
    const [gh] = this.line(t, 1), [gl] = this.line(t, -1);
    driveA(c, this.h.o, this.h.h, this.h.l, gh, 0.5);
    driveA(c, this.l.o, this.l.h, this.l.l, gl, 0.5);
    const [g, w] = this.rx.gw(t);
    driveA(c, this.rx.o, this.rx.h, this.rx.l, g, w);
    driveA(c, this.vref.o, this.vref.h, this.vref.l, 1 / 10e3, 0.5);
  }
  stampZ(c: Ctx) {
    if (!this.ok) return;
    const t = c.t;
    const [gh, ch] = this.line(t, 1), [gl, cl] = this.line(t, -1);
    driveZ(c, this.h.o, this.h.h, this.h.l, gh, 0.5, ch);
    driveZ(c, this.l.o, this.l.h, this.l.l, gl, 0.5, cl);
  }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    // iface.rs supply_load: 5 mA tanh(V / 0.2)
    const a = this.n[2], b = this.n[1], v = nv(c, a) - nv(c, b), th = Math.tanh(v / 0.2), gg = 5e-3 * (1 - th * th) / 0.2;
    stG(c, a, b, gg); stI(c, a, b, 5e-3 * th - gg * v);
  }
  event(c: Ctx) { return this.ok && !c.dc && this.read(c) !== this.bits; }
  accept(c: Ctx) {
    if (!this.ok) return;
    const t = c.t;
    this.tAcc = t;
    const b = this.read(c);
    if (b !== this.bits || c.dc) {
      this.bits = b;
      const dominant = (b & 1) === 0 && (b & 2) === 0;
      // the h "en" edge carries the dominant blend for both lines
      let ch = this.h.set(t, true, dominant, !!c.dc, this.tpd);
      if (this.rx.set(t, (b & 4) === 0, true, !!c.dc, this.tpd)) ch = true;
      if (ch) this.changed = true;
    }
    this.pins(c);
  }
  pins(c: Ctx) {
    const out = this.n.map(() => 0), t = this.tAcc;
    for (const [o, s] of [[this.h, 1], [this.l, -1]] as [Out, number][]) {
      const [g, off] = this.line(t, s), [i, ih, il] = driveI(c, o.o, o.h, o.l, g, 0.5, off);
      out[o.pin] += i; out[2] += ih; out[1] += il;
    }
    const [g, w] = this.rx.gw(t);
    let [i, ih, il] = driveI(c, this.rx.o, this.rx.h, this.rx.l, g, w, 0);
    out[3] += i; out[2] += ih; out[1] += il;
    [i, ih, il] = driveI(c, this.vref.o, this.vref.h, this.vref.l, 1 / 10e3, 0.5, 0);
    out[4] += i; out[2] += ih; out[1] += il;
    const is = 5e-3 * Math.tanh((nv(c, this.n[2]) - nv(c, this.n[1])) / 0.2);
    out[2] += is; out[1] -= is;
    this.pinI = out;
    this.vdiff = nv(c, this.n[6]) - nv(c, this.n[5]);
  }
  vdiff = 0;
  /** the discrete state, for the DC rounds' cycle check (JsEngine operatingPoint compares save()) */
  save() { return this.ok ? [this.bits, this.h.en.target, this.rx.lvl.target] : null; }
  /** iface.rs Can keeps no state over an edit (no save / restore): it starts again from its build */
  restore(_s: any) {}
  nextBreakpoint(t: number) { return this.ok ? Math.min(this.h.bp(t), this.rx.bp(t)) : Infinity; }
  extra() { return this.ok ? { vdiff: this.vdiff, dominant: (this.bits >> 2) & 1 } : null; }
}

export const DEVICES: Record<string, DevCtor> = { can: Can };
export const DISCRETE = ['can'];
/** iface.rs dc_info: every pin in one group */
export function dcGroups(part: BscPart): number[][] | null {
  if (part.type !== 'can') return null;
  return [Array.from({ length: Math.min(part.pins.length, 8) }, (_, i) => i)];
}
