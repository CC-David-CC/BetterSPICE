// lvlshift, rs485, rs232 and isolator: the interface ICs of crates/bs-engine/src/devices/ext/iface.rs line for line (can is
// J4's j4/can.ts). Every output is a common.rs Drive referenced to the part's own supply pins, so the output current comes
// from VCC / GND (V+ / V- for the RS-232 drivers); the logic inputs are read against the threshold of their own side and
// every change is located as an event; an output follows its input tpd later over a smooth edge (device.rs Edge).
// - lvlshift 1t45 / 2t45: DIR high drives B from A (B from VCCB), low A from B, 15 ohm, 2 ns edges, inputs at the LVC
//   threshold of their side. txs2 / txs8: a pass FET per channel, i = g (va - vb), g = OE / 20 ohm sigmoid((VCCA - 0.6 -
//   smin(va, vb)) / 50 mV) + 1 nS, the OE level on an internal node, r_pu pull-ups to each side's supply.
// - rs485: DE enables A / B (25 ohm, the source vod (54 + 2 rout) / 54 so A - B is vod into the 54 ohm test load), DI sets
//   their sign around VCC / 2, the receiver A - B against +-vth / 2 (failsafe: 0.1 V lower) drives RO (50 ohm) unless nRE,
//   12 kOhm bias to both rails on A and B, 0.3 mA supply.
// - rs232: the charge pumps V+ = 2 VCC - 1 and V- = -(2 VCC - 1) (or +-v_pump) behind rout_pump, the drivers V+ - 1 or
//   V- + 1 behind 300 ohm (inverting, 1 us edges), the receivers vth +- 0.25 V hysteresis into rin, RO 100 ns later
//   (inverting), 4 mA supply.
// - isolator 2ch / 4ch: INx at half its side's supply to OUTx on the other side (50 ohm, EN2 on the 4ch), i2c: open-drain
//   both ways, side 1 driving to 0.65 V through 200 ohm (read at 0.45 V), side 2 to 0 V through 10 ohm (read at 0.3 VCC2).
import type { BscPart } from '../../types';
import { Dev, Edge, nv, stG, stI, fdStamp, fdIter, sigmoid, smin2, type Ctx, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, FAM } from '../j1/common';
import { driveA, driveZ, driveI } from '../j4/can';

const LS_VARIANTS = ['1t45', '2t45', 'txs2', 'txs8'];
const RS232_VARIANTS = ['max232', 'max3232'];
const ISO_VARIANTS = ['2ch', '4ch', 'i2c'];
const P_1T45 = ['VCCA', 'GND', 'A', 'B', 'DIR', 'VCCB'];
const P_2T45 = ['VCCA', 'A1', 'A2', 'GND', 'DIR', 'B2', 'B1', 'VCCB'];
const P_TXS2 = ['VCCA', 'VCCB', 'OE', 'GND', 'A1', 'A2', 'B1', 'B2'];
const P_TXS8 = ['VCCA', 'VCCB', 'OE', 'GND', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8'];
const P_485 = ['RO', 'nRE', 'DE', 'DI', 'GND', 'A', 'B', 'VCC'];
const P_232 = ['C1+', 'V+', 'C1-', 'C2+', 'C2-', 'V-', 'T2OUT', 'R2IN', 'R2OUT', 'T2IN', 'T1IN', 'R1OUT', 'R1IN', 'T1OUT', 'GND', 'VCC'];
const P_ISO2 = ['VCC1', 'INA', 'INB', 'GND1', 'GND2', 'OUTB', 'OUTA', 'VCC2'];
const P_ISO4 = ['VCC1', 'GND1', 'INA', 'INB', 'INC', 'IND', 'EN2', 'GND2', 'OUTD', 'OUTC', 'OUTB', 'OUTA', 'VCC2'];
const P_ISOI2C = ['VCC1', 'SDA1', 'SCL1', 'GND1', 'GND2', 'SCL2', 'SDA2', 'VCC2'];
/** iface.rs pin_names */
function pinNames(kind: string, v: string | undefined): string[] | null {
  switch (kind) {
    case 'lvlshift': return v === '1t45' ? P_1T45 : v === '2t45' ? P_2T45 : v === 'txs8' ? P_TXS8 : P_TXS2;
    case 'rs485': return P_485;
    case 'rs232': return P_232;
    case 'isolator': return v === '4ch' ? P_ISO4 : v === 'i2c' ? P_ISOI2C : P_ISO2;
    default: return null;
  }
}
/** the TIA-485 test load the RS-485 vod is stated into */
const RS485_LOAD = 54;

/** iface.rs Out: one driven output (common.rs Drive between o and its supply nodes h and l) with a level and an enable edge */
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
  /** Drive::load: the matrix part (stampA) and the offset (stampZ) */
  stampA(c: Ctx, g: number, w: number) { driveA(c, this.o, this.h, this.l, g, w); }
  stampZ(c: Ctx, g: number, w: number, off: number) { driveZ(c, this.o, this.h, this.l, g, w, off); }
  currents(c: Ctx, g: number, w: number, off: number) { return driveI(c, this.o, this.h, this.l, g, w, off); }
}

/** iface.rs supply_load: icc tanh(V / 0.2) between a and b, stamped at the iterate */
function supplyStamp(c: Ctx, a: number, b: number, icc: number) {
  const v = nv(c, a) - nv(c, b), th = Math.tanh(v / 0.2), gg = icc * (1 - th * th) / 0.2;
  stG(c, a, b, gg); stI(c, a, b, icc * th - gg * v);
}
const supplyI = (c: Ctx, a: number, b: number, icc: number) => icc * Math.tanh((nv(c, a) - nv(c, b)) / 0.2);

/** the variant / pin-count check every type here shares: an unknown variant is the Rust build's E_PARAM (an error), a pin
 *  count the type does not have is left open (E_MODEL) */
function checkBuild(d: Dev, allowed: string[] | null): boolean {
  const p = d.part, v = p.variant;
  d.loadDiags = [];
  if (allowed && v !== undefined && !allowed.includes(v)) {
    d.loadDiags = [{ code: 'E_PARAM', message: `${d.id} (${p.type}) variant ${v} is unknown. Allowed values: ${allowed.join(', ')}.`, fix: `Set ${d.id} variant to one of ${allowed.join(', ')}.` }];
    d.open = true; return false;
  }
  if (d.n.length !== pinNames(p.type, v)!.length) {
    d.loadDiags = [{ code: 'E_MODEL', message: `The JS live engine has no model for ${p.type} with ${d.n.length} pins (${d.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' }];
    d.open = true; return false;
  }
  d.open = false;
  return true;
}

/** the parts here: the outputs' edges move with time, the supplies and pass FETs are nonlinear, the Rust device interface */
abstract class Iface extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; perStep = true; rust = true;
  ok = true; bits = 0; tAcc = 0;
  abstract outs(): Out[];
  abstract read(c: Ctx): number;
  abstract apply(t: number, b: number, dc: boolean): boolean;
  abstract pins(c: Ctx): void;
  event(c: Ctx) { return this.ok && !c.dc && this.read(c) !== this.bits; }
  accept(c: Ctx) {
    if (!this.ok) return;
    this.tAcc = c.t;
    const b = this.read(c);
    if (b !== this.bits || c.dc) { this.bits = b; if (this.apply(c.t, b, !!c.dc)) this.changed = true; }
    this.pins(c);
  }
  nextBreakpoint(t: number) { let m = Infinity; if (this.ok) for (const o of this.outs()) m = Math.min(m, o.bp(t)); return m; }
  /** the discrete state, for the DC rounds' cycle check (JsEngine operatingPoint compares save()) */
  save(): any { return this.ok ? [this.bits, ...this.outs().flatMap(o => [o.lvl.target, o.en.target])] : null; }
  /** iface.rs keeps no state over an edit (no save / restore): it starts again from its build */
  restore(_s: any) {}
}

// --------------------------------------------------------------- lvlshift
class LvlShift extends Iface {
  ch: [number, number][] = []; vcca = 0; vccb = 0; gnd = 0; ctl = 0; txs = false;
  os: Out[] = []; rpu = 10e3; tpd = 5e-9; enPass = new Edge(1, 2e-9);
  lv: number[] = []; wv: number[] = [];
  /** the pass FETs' node lists [A, B, VCCA, en] */
  pass: number[][] = [];
  outs() { return this.txs ? [] : this.os; }
  setup() {
    this.ok = checkBuild(this, LS_VARIANTS);
    if (!this.ok) return;
    const v = this.part.variant ?? 'txs2', names = pinNames('lvlshift', v)!, idx = (s: string) => names.indexOf(s), n = this.n;
    const nch = v === '1t45' ? 1 : v === '2t45' || v === 'txs2' ? 2 : 8;
    this.ch = nch === 1 ? [[idx('A'), idx('B')]] : Array.from({ length: nch }, (_, k) => [idx(`A${k + 1}`), idx(`B${k + 1}`)] as [number, number]);
    this.txs = v.startsWith('txs');
    [this.vcca, this.vccb, this.gnd] = [idx('VCCA'), idx('VCCB'), idx('GND')];
    this.ctl = this.txs ? idx('OE') : idx('DIR');
    this.os = [];
    if (!this.txs) for (const [a, b] of this.ch) { this.os.push(new Out(n[a], n[this.vcca], n[this.gnd], a, 15, 2e-9), new Out(n[b], n[this.vccb], n[this.gnd], b, 15, 2e-9)); }
    this.nInternal = this.txs ? 1 : 0;
    this.rpu = num(this.part, 'r_pu', 10e3); this.tpd = num(this.part, 'tpd', 5e-9);
    this.bits = 0; this.tAcc = 0; this.enPass = new Edge(1, 2e-9);
  }
  v(c: Ctx, pin: number) { return nv(c, this.n[pin]) - nv(c, this.n[this.gnd]); }
  /** bits: 0 = DIR / OE, then per channel the A level (2k + 1) and the B level (2k + 2) */
  read(c: Ctx) {
    const fa = FAM.vth('lvc', Math.max(this.v(c, this.vcca), 0)), fb = FAM.vth('lvc', Math.max(this.v(c, this.vccb), 0));
    let b = 0;
    if (this.v(c, this.ctl) > fa) b |= 1;
    this.ch.forEach(([a, bb], k) => { if (this.v(c, a) > fa) b |= 1 << (2 * k + 1); if (this.v(c, bb) > fb) b |= 1 << (2 * k + 2); });
    return b;
  }
  apply(t: number, b: number, dc: boolean) {
    const ctl = (b & 1) === 1;
    if (this.txs) {
      const v = ctl ? 1 : 0;
      if (this.enPass.target === v) return false;
      if (dc) this.enPass = new Edge(v, 2e-9); else this.enPass.go(t, v);
      return true;
    }
    let ch = false;
    // DIR high: A -> B
    for (let k = 0; k < this.ch.length; k++) {
      const la = ((b >> (2 * k + 1)) & 1) === 1, lb = ((b >> (2 * k + 2)) & 1) === 1;
      if (this.os[2 * k + 1].set(t, la, ctl, dc, this.tpd)) ch = true;
      if (this.os[2 * k].set(t, lb, !ctl, dc, this.tpd)) ch = true;
    }
    return ch;
  }
  nodes() {
    const n = this.n, en = this.internal[0];
    if (this.pass.length !== this.ch.length) this.pass = this.ch.map(([a, b]) => [n[a], n[b], n[this.vcca], en]);
    return this.pass;
  }
  stampA(c: Ctx) {
    if (!this.ok) return;
    for (const o of this.os) { const [g, w] = o.gw(c.t); o.stampA(c, g, w); }
    if (this.txs) {
      const n = this.n, gpu = 1 / this.rpu;
      for (const [a, b] of this.ch) { stG(c, n[a], n[this.vcca], gpu); stG(c, n[b], n[this.vccb], gpu); }
      // the enable node holds the OE level (0..1) as a voltage: 1 S to ground with the source e
      stG(c, this.internal[0], 0, 1);
    }
  }
  stampZ(c: Ctx) {
    if (!this.ok || !this.txs) return;
    stI(c, this.internal[0], 0, -this.enPass.value(c.t));
  }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    const n = this.n;
    supplyStamp(c, n[this.vcca], n[this.gnd], 1e-6);
    supplyStamp(c, n[this.vccb], n[this.gnd], 1e-6);
    if (this.txs) for (const nd of this.nodes()) { [this.lv, this.wv] = fdIter(c, nd, this.lv, this.wv); fdStamp(c, nd, this.wv, txsPass); }
  }
  nextBreakpoint(t: number) { return this.ok ? Math.min(super.nextBreakpoint(t), this.enPass.nextBreakpoint(t)) : Infinity; }
  pins(c: Ctx) {
    const out = this.n.map(() => 0), n = this.n, t = this.tAcc;
    const ia = supplyI(c, n[this.vcca], n[this.gnd], 1e-6), ib = supplyI(c, n[this.vccb], n[this.gnd], 1e-6);
    out[this.vcca] += ia; out[this.vccb] += ib; out[this.gnd] -= ia + ib;
    for (const o of this.os) {
      const [g, w] = o.gw(t), [i, ih, il] = o.currents(c, g, w, 0);
      out[o.pin] += i;
      out[o.h === n[this.vcca] ? this.vcca : this.vccb] += ih;
      out[this.gnd] += il;
    }
    if (this.txs) {
      const gpu = 1 / this.rpu, e = this.enPass.value(t), iv = [0, 0];
      for (const [a, b] of this.ch) {
        for (const [p, q] of [[a, this.vcca], [b, this.vccb]]) { const i = (nv(c, n[p]) - nv(c, n[q])) * gpu; out[p] += i; out[q] -= i; }
        txsPass([nv(c, n[a]), nv(c, n[b]), nv(c, n[this.vcca]), e], iv);
        out[a] += iv[0]; out[b] += iv[1];
      }
    }
    this.pinI = out;
  }
  save(): any { const s = super.save(); return s ? [...s, this.enPass.target] : null; }
  extra() { return this.ok ? { dir_or_oe: this.bits & 1 } : null; }
}
/** txs_pass: the TXS pass FET, i(A -> B) = g (va - vb), g = en / 20 sigmoid((vcca - 0.6 - smin(va, vb)) / 0.05) + 1 nS */
function txsPass(v: ArrayLike<number>, i: { [k: number]: number }) {
  const va = v[0], vb = v[1], vcc = v[2], en = v[3];
  const m = smin2(va, vb, 0.02);
  const g = Math.min(Math.max(en, 0), 1) * (1 / 20) * sigmoid((vcc - 0.6 - m) / 0.05) + 1e-9;
  const ia = g * (va - vb);
  i[0] = ia; i[1] = -ia;
}

// ------------------------------------------------------------------ rs485
class Rs485 extends Iface {
  a!: Out; b!: Out; ro!: Out; vod = 2; vth = 0.2; rin = 12e3; tpd = 50e-9; failsafe = false;
  outs() { return [this.a, this.b, this.ro]; }
  setup() {
    this.ok = checkBuild(this, null);
    if (!this.ok) return;
    const n = this.n, p = this.part, rout = num(p, 'rout', 25);
    this.a = new Out(n[5], n[7], n[4], 5, rout, 5e-9); this.b = new Out(n[6], n[7], n[4], 6, rout, 5e-9); this.ro = new Out(n[0], n[7], n[4], 0, 50, 5e-9);
    // vod is the differential output into the 54 ohm the standard loads it with (TIA-485): the source behind the two rout is
    // that much higher
    this.vod = num(p, 'vod', 2) * (RS485_LOAD + 2 * rout) / RS485_LOAD;
    this.vth = num(p, 'vth', 0.2); this.rin = num(p, 'rin', 12e3); this.tpd = num(p, 'tpd', 50e-9); this.failsafe = num(p, 'failsafe', 0) >= 0.5;
    this.bits = 0; this.tAcc = 0;
  }
  /** bits: 0 DI, 1 DE, 2 nRE, 3 receiver (A - B > vth) */
  read(c: Ctx) {
    const n = this.n, g = nv(c, n[4]), th = 0.5 * (nv(c, n[7]) - g);
    let b = 0;
    [3, 2, 1].forEach((pin, k) => { if (nv(c, n[pin]) - g > th) b |= 1 << k; });
    const vd = nv(c, n[5]) - nv(c, n[6]), was = ((this.bits >> 3) & 1) === 1;
    const th2 = (this.failsafe ? -0.1 : 0) + this.vth * (was ? -0.5 : 0.5);
    if (vd > th2) b |= 8;
    return b;
  }
  /** a line's source offset around VCC / 2: A = mid + vod / 2 while DI is high */
  off(t: number, sign: number) { return sign * (this.a.lvl.value(t) - 0.5) * this.vod; }
  apply(t: number, b: number, dc: boolean) {
    const di = (b & 1) === 1, de = (b & 2) === 2, nre = (b & 4) === 4, rx = (b & 8) === 8;
    let ch = this.a.set(t, di, de, dc, this.tpd);
    if (this.b.set(t, di, de, dc, this.tpd)) ch = true;
    if (this.ro.set(t, rx, !nre, dc, this.tpd)) ch = true;
    return ch;
  }
  stampA(c: Ctx) {
    if (!this.ok) return;
    const t = c.t, ga = this.a.en.value(t) / this.a.r + 1e-12, n = this.n;
    this.a.stampA(c, ga, 0.5); this.b.stampA(c, ga, 0.5);
    const [g, w] = this.ro.gw(t); this.ro.stampA(c, g, w);
    for (const [p, q] of [[5, 7], [5, 4], [6, 7], [6, 4]]) stG(c, n[p], n[q], 0.5 / this.rin);
  }
  stampZ(c: Ctx) {
    if (!this.ok) return;
    const t = c.t, ga = this.a.en.value(t) / this.a.r + 1e-12;
    this.a.stampZ(c, ga, 0.5, this.off(t, 1)); this.b.stampZ(c, ga, 0.5, this.off(t, -1));
  }
  stampNL(c: Ctx) { if (this.ok) supplyStamp(c, this.n[7], this.n[4], 0.3e-3); }
  pins(c: Ctx) {
    const out = this.n.map(() => 0), t = this.tAcc, n = this.n, ga = this.a.en.value(t) / this.a.r + 1e-12;
    for (const [o, s] of [[this.a, 1], [this.b, -1]] as [Out, number][]) { const [i, ih, il] = o.currents(c, ga, 0.5, this.off(t, s)); out[o.pin] += i; out[7] += ih; out[4] += il; }
    const [g, w] = this.ro.gw(t), [i, ih, il] = this.ro.currents(c, g, w, 0);
    out[0] += i; out[7] += ih; out[4] += il;
    for (const [p, q] of [[5, 7], [5, 4], [6, 7], [6, 4]]) { const ib = (nv(c, n[p]) - nv(c, n[q])) * 0.5 / this.rin; out[p] += ib; out[q] -= ib; }
    const is = supplyI(c, n[7], n[4], 0.3e-3);
    out[7] += is; out[4] -= is;
    this.pinI = out;
    this.vab = nv(c, n[5]) - nv(c, n[6]);
  }
  vab = 0;
  extra() { return this.ok ? { vab: this.vab, ro: (this.bits >> 3) & 1 } : null; }
}

// ------------------------------------------------------------------ rs232
const T1IN = 10, T2IN = 9, T1OUT = 13, T2OUT = 6, R1IN = 12, R2IN = 7, R1OUT = 11, R2OUT = 8, VP = 1, VM = 5, G232 = 14, VCC232 = 15;
class Rs232 extends Iface {
  vp!: Out; vm!: Out; tx: Out[] = []; rx: Out[] = []; vPump = 0; rinv = 5e3; vth = 1.3;
  outs() { return [...this.tx, ...this.rx]; }
  setup() {
    this.ok = checkBuild(this, RS232_VARIANTS);
    if (!this.ok) return;
    const n = this.n, p = this.part, rp = num(p, 'rout_pump', 200);
    this.vp = new Out(n[VP], n[VCC232], n[G232], VP, rp, 1e-6); this.vm = new Out(n[VM], n[VCC232], n[G232], VM, rp, 1e-6);
    this.tx = [new Out(n[T1OUT], n[VP], n[VM], T1OUT, 300, 1e-6), new Out(n[T2OUT], n[VP], n[VM], T2OUT, 300, 1e-6)];
    this.rx = [new Out(n[R1OUT], n[VCC232], n[G232], R1OUT, 50, 10e-9), new Out(n[R2OUT], n[VCC232], n[G232], R2OUT, 50, 10e-9)];
    this.vPump = num(p, 'v_pump', 0); this.rinv = num(p, 'rin', 5e3); this.vth = num(p, 'vth', 1.3);
    this.bits = 0; this.tAcc = 0;
  }
  /** bits: 0 T1IN, 1 T2IN, 2 R1IN high, 3 R2IN high */
  read(c: Ctx) {
    const n = this.n, g = nv(c, n[G232]);
    let b = 0;
    if (nv(c, n[T1IN]) - g > 1.4) b |= 1;
    if (nv(c, n[T2IN]) - g > 1.4) b |= 2;
    [R1IN, R2IN].forEach((pin, k) => {
      const was = ((this.bits >> (2 + k)) & 1) === 1, th = this.vth + (was ? -0.25 : 0.25);
      if (nv(c, n[pin]) - g > th) b |= 4 << k;
    });
    return b;
  }
  /** the pump (w, offset): V+ = 2 VCC - 1 (or v_pump), V- = -(V+) */
  pump(plus: boolean): [number, number] {
    if (this.vPump > 0) return [0, plus ? this.vPump : -this.vPump];
    return plus ? [2, -1] : [-2, 1];
  }
  /** a driver: high (V+ - 1) when the level is 1, low (V- + 1) when 0 */
  txWc(o: Out, t: number): [number, number] { const s = o.lvl.value(t); return [s, 1 - 2 * s]; }
  apply(t: number, b: number, dc: boolean) {
    // drivers and receivers invert
    let ch = this.tx[0].set(t, (b & 1) === 0, true, dc, 0);
    if (this.tx[1].set(t, (b & 2) === 0, true, dc, 0)) ch = true;
    if (this.rx[0].set(t, (b & 4) === 0, true, dc, 100e-9)) ch = true;
    if (this.rx[1].set(t, (b & 8) === 0, true, dc, 100e-9)) ch = true;
    return ch;
  }
  stampA(c: Ctx) {
    if (!this.ok) return;
    const t = c.t, n = this.n;
    this.vp.stampA(c, 1 / this.vp.r, this.pump(true)[0]); this.vm.stampA(c, 1 / this.vm.r, this.pump(false)[0]);
    for (const o of this.tx) o.stampA(c, 1 / o.r, this.txWc(o, t)[0]);
    for (const o of this.rx) { const [g, w] = o.gw(t); o.stampA(c, g, w); }
    stG(c, n[R1IN], n[G232], 1 / this.rinv); stG(c, n[R2IN], n[G232], 1 / this.rinv);
  }
  stampZ(c: Ctx) {
    if (!this.ok) return;
    const t = c.t;
    for (const [o, plus] of [[this.vp, true], [this.vm, false]] as [Out, boolean][]) { const [w, off] = this.pump(plus); o.stampZ(c, 1 / o.r, w, off); }
    for (const o of this.tx) { const [w, off] = this.txWc(o, t); o.stampZ(c, 1 / o.r, w, off); }
  }
  stampNL(c: Ctx) { if (this.ok) supplyStamp(c, this.n[VCC232], this.n[G232], 4e-3); }
  pins(c: Ctx) {
    const out = this.n.map(() => 0), t = this.tAcc, n = this.n;
    for (const [o, plus] of [[this.vp, true], [this.vm, false]] as [Out, boolean][]) { const [w, off] = this.pump(plus), [i, ih, il] = o.currents(c, 1 / o.r, w, off); out[o.pin] += i; out[VCC232] += ih; out[G232] += il; }
    for (const o of this.tx) { const [w, off] = this.txWc(o, t), [i, ih, il] = o.currents(c, 1 / o.r, w, off); out[o.pin] += i; out[VP] += ih; out[VM] += il; }
    for (const o of this.rx) { const [g, w] = o.gw(t), [i, ih, il] = o.currents(c, g, w, 0); out[o.pin] += i; out[VCC232] += ih; out[G232] += il; }
    for (const pin of [R1IN, R2IN]) { const i = (nv(c, n[pin]) - nv(c, n[G232])) / this.rinv; out[pin] += i; out[G232] -= i; }
    const is = supplyI(c, n[VCC232], n[G232], 4e-3);
    out[VCC232] += is; out[G232] -= is;
    this.pinI = out;
    this.vpl = nv(c, n[VP]) - nv(c, n[G232]); this.vmi = nv(c, n[VM]) - nv(c, n[G232]);
  }
  vpl = 0; vmi = 0;
  extra(): Record<string, number> | null { return this.ok ? { 'v+': this.vpl, 'v-': this.vmi } : null; }
}

// --------------------------------------------------------------- isolator
class Isolator extends Iface {
  chans: [number, number][] = []; os: Out[] = []; side1: boolean[] = []; names: string[] = [];
  vcc1 = 0; gnd1 = 0; vcc2 = 0; gnd2 = 0; en2 = -1; i2c = false; icc = 1.5e-3; tpd = 10e-9;
  outs() { return this.os; }
  setup() {
    this.ok = checkBuild(this, ISO_VARIANTS);
    if (!this.ok) return;
    const v = this.part.variant ?? '2ch', names = this.names = pinNames('isolator', v)!, idx = (s: string) => names.indexOf(s), n = this.n;
    [this.vcc1, this.gnd1, this.vcc2, this.gnd2] = [idx('VCC1'), idx('GND1'), idx('VCC2'), idx('GND2')];
    this.i2c = v === 'i2c';
    this.chans = v === '4ch' ? ['A', 'B', 'C', 'D'].map(x => [idx(`IN${x}`), idx(`OUT${x}`)] as [number, number])
      : v === 'i2c' ? [[idx('SDA1'), idx('SDA2')], [idx('SCL1'), idx('SCL2')], [idx('SDA2'), idx('SDA1')], [idx('SCL2'), idx('SCL1')]]
        : [[idx('INA'), idx('OUTA')], [idx('INB'), idx('OUTB')]];
    this.side1 = this.chans.map(([, o]) => names[o].endsWith('1'));
    this.os = this.chans.map(([, o], k) => {
      const s1 = this.side1[k], h = s1 ? n[this.vcc1] : n[this.vcc2], l = s1 ? n[this.gnd1] : n[this.gnd2];
      // I2C side 1 sinks through 200 ohm so a hard external low wins
      const r = this.i2c && s1 ? 200 : this.i2c ? 10 : 50;
      return new Out(n[o], h, l, o, r, 2e-9);
    });
    this.en2 = v === '4ch' ? idx('EN2') : -1;
    this.icc = num(this.part, 'icc', 1.5e-3); this.tpd = num(this.part, 'tpd', 10e-9);
    this.bits = 0; this.tAcc = 0;
  }
  sideV(c: Ctx, pin: number): [number, number] {
    const s1 = this.names[pin].endsWith('1') || this.names[pin].startsWith('IN');
    const [v, g] = s1 ? [this.vcc1, this.gnd1] : [this.vcc2, this.gnd2];
    return [nv(c, this.n[pin]) - nv(c, this.n[g]), nv(c, this.n[v]) - nv(c, this.n[g])];
  }
  read(c: Ctx) {
    let b = 0;
    this.chans.forEach(([i], k) => {
      const [v, vcc] = this.sideV(c, i);
      // I2C side 1 low threshold sits below the 0.65 V offset the isolator drives (no latch-up)
      const th = this.i2c && k >= 2 ? 0.3 * vcc : this.i2c ? 0.45 : 0.5 * vcc;
      if (v > th) b |= 1 << k;
    });
    if (this.en2 >= 0) { const [v, vcc] = this.sideV(c, this.en2); if (v > 0.5 * vcc) b |= 1 << 8; }
    return b;
  }
  /** the I2C side-1 output pulls to 0.65 V (low-level offset), side 2 to 0 V */
  ofs(k: number) { return this.i2c && k >= 2 ? 0.65 : 0; }
  apply(t: number, b: number, dc: boolean) {
    const en = this.en2 < 0 || ((b >> 8) & 1) === 1;
    let ch = false;
    this.os.forEach((o, k) => {
      const lv = ((b >> k) & 1) === 1;
      // I2C: drive low when the opposite side is low
      if (this.i2c ? o.set(t, false, !lv, dc, this.tpd) : o.set(t, lv, en, dc, this.tpd)) ch = true;
    });
    return ch;
  }
  /** open drain on I2C: only the low side (w = 0), enabled while the other side is low */
  gwo(o: Out, k: number, t: number): [number, number, number] { const [g, w] = o.gw(t); return this.i2c ? [g, 0, this.ofs(k)] : [g, w, 0]; }
  stampA(c: Ctx) { if (this.ok) this.os.forEach((o, k) => { const [g, w] = this.gwo(o, k, c.t); o.stampA(c, g, w); }); }
  stampZ(c: Ctx) { if (this.ok && this.i2c) this.os.forEach((o, k) => { const [g, w, off] = this.gwo(o, k, c.t); o.stampZ(c, g, w, off); }); }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    const n = this.n;
    supplyStamp(c, n[this.vcc1], n[this.gnd1], this.icc);
    supplyStamp(c, n[this.vcc2], n[this.gnd2], this.icc);
  }
  pins(c: Ctx) {
    const out = this.n.map(() => 0), t = this.tAcc, n = this.n;
    this.os.forEach((o, k) => {
      const [g, w, off] = this.gwo(o, k, t), [i, ih, il] = o.currents(c, g, w, off);
      out[o.pin] += i;
      const [vp, gp] = this.side1[k] ? [this.vcc1, this.gnd1] : [this.vcc2, this.gnd2];
      out[vp] += ih; out[gp] += il;
    });
    const i1 = supplyI(c, n[this.vcc1], n[this.gnd1], this.icc), i2 = supplyI(c, n[this.vcc2], n[this.gnd2], this.icc);
    out[this.vcc1] += i1; out[this.gnd1] -= i1; out[this.vcc2] += i2; out[this.gnd2] -= i2;
    this.pinI = out;
  }
  extra() { return this.ok ? { in: this.bits & 0xff } : null; }
}

export const DEVICES: Record<string, DevCtor> = { lvlshift: LvlShift, rs485: Rs485, rs232: Rs232, isolator: Isolator };
export const DISCRETE = ['lvlshift', 'rs485', 'rs232', 'isolator'];
/** iface.rs dc_info: an isolator's two sides apart, an RS-232's charge-pump capacitor pins on no path, else every pin */
export function dcGroups(part: BscPart): number[][] | null {
  if (!(part.type in DEVICES)) return null;
  const names = pinNames(part.type, part.variant)!, n = Math.min(part.pins.length, names.length);
  const all = Array.from({ length: n }, (_, k) => k);
  if (part.type === 'isolator') { const side = (k: number) => names[k].endsWith('1') || names[k].startsWith('IN'); return [all.filter(side), all.filter(k => !side(k))]; }
  if (part.type === 'rs232') return [all.filter(k => !names[k].startsWith('C'))];
  return [all];
}
