// hbridge2 and stepdrv: crates/bs-engine/src/devices/ext/power2.rs Hbridge2 and Stepdrv line for line, each wrapped as
// power2.rs build does (common.rs WithLeaks: 1 nS from the pins the model reads but does not drive to GND).
//
// hbridge2 (DRV8833 in_in, TB6612 pwm_dir): four half bridges, each a high-side switch to VM and a low-side switch to GND
// (common.rs Contact, ron / 2 each, 100 MOhm off, 20 ns moves) with body diodes (is 1e-12, n 1.3). The inputs are read
// against 1.4 V (in_in) or VCC / 2 (pwm_dir) relative to GND, a change located as an event; the decoded switches open at
// once and close after the dead time. A switch current above ilim turns that bridge off for OCP_RETRY (W_RATING once).
// VM draws 1 mA tanh(V / 0.3).
//
// stepdrv (A4988, DRV8825): the phase currents follow the microstep table ilim (cos, sin) of 45 deg + pos 90 deg / 32
// over toff (an edge), pos moved by 32 / microsteps on each rising STEP (DIR sets the way, RST low clears it), the bridge
// forcing them within the VMOT compliance (a forward-difference block, device.rs FdBlock); with ripple the chopper form:
// each bridge drives +-VMOT or slow decay behind 2 ron, off for toff once the current reaches the target. VREF above 50 mV
// sets the limit VREF / (8 or 5 rsense). VDD draws 5 mA tanh(V / 0.3).
import type { BscPart } from '../../types';
import { Dev, nv, stG, stI, Edge, fdStamp, type Ctx, type FdOut, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, eng, Contact, CLed } from './common-d';

type Wd = { code: string; message: string; fix: string; severity: 'warning'; time: number };
/** common.rs rating */
function rating(id: string, what: string, value: number, unit: string, key: string, limit: number, t: number): Wd {
  return { code: 'W_RATING', message: `${id} ${what} ${eng(value, unit)} exceeds ${key} = ${eng(limit, unit)}.`, fix: `Reduce the ${what} of ${id} or pick a part with a higher ${key}.`, severity: 'warning', time: t };
}
/** power2.rs supply: i0 tanh(V / 0.3) from a to b */
function supply(c: Ctx, a: number, b: number, i0: number) {
  const v = nv(c, a) - nv(c, b), th = Math.tanh(v / 0.3), g = i0 * (1 - th * th) / 0.3;
  stG(c, a, b, g); stI(c, a, b, i0 * th - g * v);
}
const supplyI = (c: Ctx, a: number, b: number, i0: number) => i0 * Math.tanh((nv(c, a) - nv(c, b)) / 0.3);
/** num.rs smax: the smooth max with corner width w */
const smax = (a: number, b: number, w: number) => { const d = a - b; return 0.5 * (a + b + Math.sqrt(d * d + w * w)); };

/** tables.rs pin names */
const PINS: Record<string, string[]> = {
  in_in: ['AIN1', 'AIN2', 'BIN1', 'BIN2', 'AOUT1', 'AOUT2', 'BOUT1', 'BOUT2', 'VM', 'GND', 'nSLEEP'],
  pwm_dir: ['AIN1', 'AIN2', 'PWMA', 'BIN1', 'BIN2', 'PWMB', 'STBY', 'AO1', 'AO2', 'BO1', 'BO2', 'VM', 'VCC', 'GND'],
  stepdrv: ['EN', 'MS1', 'MS2', 'MS3', 'RST', 'SLP', 'STEP', 'DIR', 'VMOT', 'GND', '1A', '1B', '2A', '2B', 'VDD', 'VREF'],
};
const HB_VARIANTS = ['in_in', 'pwm_dir'];
const SD_VARIANTS = ['a4988', 'drv8825'];
const openDiag = (type: string, v: string | undefined, id: string, n: number) => [{ code: 'E_MODEL', message: `The JS live engine has no model for ${type} variant ${v} with ${n} pins (${id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' as const }];

/** common.rs WithLeaks: 1 nS from each listed pin to the reference pin */
class Leaks {
  pins: number[]; constructor(public nodes: number[], pins: number[], public to: number) { this.pins = pins; }
  stamp(c: Ctx) { for (const k of this.pins) stG(c, this.nodes[k], this.nodes[this.to], 1e-9); }
  add(c: Ctx, out: number[]) { for (const k of this.pins) { const i = (nv(c, this.nodes[k]) - nv(c, this.nodes[this.to])) * 1e-9; out[k] += i; out[this.to] -= i; } }
}

/** DRV8833 overcurrent retry time (tOCR) */
const OCP_RETRY = 1.6e-3;
interface Half { pin: number; hi: Contact; lo: Contact; dh: CLed; dl: CLed }

class Hbridge2 extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; perStep = true; rust = true;
  ok = true; pwmDir = false; halves: Half[] = []; ins: number[] = []; vm = 0; gnd = 0; ctlRef = -1; leaks!: Leaks;
  lv = 0; deadtime = 2e-7; tAcc = 0; ilim = 2; ocp = [-Infinity, -Infinity]; ocpOn = [false, false]; warned = false;
  diags: Wd[] = [];
  setup() {
    const p = this.part, v = p.variant ?? 'in_in';
    // a value set rebuilds the part (power2.rs Hbridge2 has no update and no save: live.rs set_param builds it anew)
    this.ok = HB_VARIANTS.includes(v) && this.n.length === PINS[v].length;
    if (!this.ok) { this.open = true; this.loadDiags = openDiag('hbridge2', p.variant, this.id, this.n.length); return; }
    this.pwmDir = v === 'pwm_dir';
    const names = PINS[v], i = (s: string) => names.indexOf(s), n = this.n;
    const ron = 0.5 * num(p, 'ron', 0.36);
    let outs: number[];
    if (this.pwmDir) {
      outs = [i('AO1'), i('AO2'), i('BO1'), i('BO2')];
      this.ins = [i('AIN1'), i('AIN2'), i('PWMA'), i('BIN1'), i('BIN2'), i('PWMB'), i('STBY')];
      this.vm = i('VM'); this.gnd = i('GND'); this.ctlRef = i('VCC');
      this.leaks = new Leaks(n, ['AIN1', 'AIN2', 'PWMA', 'BIN1', 'BIN2', 'PWMB', 'STBY', 'VCC'].map(i), this.gnd);
    } else {
      outs = [i('AOUT1'), i('AOUT2'), i('BOUT1'), i('BOUT2')];
      this.ins = [i('AIN1'), i('AIN2'), i('BIN1'), i('BIN2'), i('nSLEEP')];
      this.vm = i('VM'); this.gnd = i('GND'); this.ctlRef = -1;
      this.leaks = new Leaks(n, ['AIN1', 'AIN2', 'BIN1', 'BIN2', 'nSLEEP'].map(i), this.gnd);
    }
    const vmN = n[this.vm], gN = n[this.gnd];
    this.halves = outs.map(o => ({ pin: o, hi: new Contact(n[o], vmN, ron, 1e8, 20e-9, false), lo: new Contact(n[o], gN, ron, 1e8, 20e-9, false), dh: new CLed(n[o], vmN, 1e-12, 1.3), dl: new CLed(gN, n[o], 1e-12, 1.3) }));
    this.lv = 0; this.deadtime = num(p, 'deadtime', 2e-7); this.tAcc = 0; this.ilim = num(p, 'ilim', 2);
    this.ocp = [-Infinity, -Infinity]; this.ocpOn = [false, false]; this.warned = false; this.diags = [];
  }
  /** Contact::current_at: the current a -> b at the solution and time t */
  static iAt(ct: Contact, c: Ctx, t: number) { return (nv(c, ct.a) - nv(c, ct.b)) * ct.gAt(t); }
  /** the largest switch current of bridge ch at time t */
  swI(c: Ctx, t: number, ch: number) {
    let m = 0;
    for (const h of this.halves.slice(2 * ch, 2 * ch + 2)) m = Math.max(m, Math.max(Math.abs(Hbridge2.iAt(h.hi, c, t)), Math.abs(Hbridge2.iAt(h.lo, c, t))));
    return m;
  }
  read(c: Ctx) {
    const g = nv(c, this.n[this.gnd]), th = this.ctlRef < 0 ? 1.4 : 0.5 * (nv(c, this.n[this.ctlRef]) - g);
    let b = 0;
    this.ins.forEach((p, k) => { if (nv(c, this.n[p]) - g > th) b |= 1 << k; });
    return b;
  }
  /** per half: [high on, low on] */
  states(b: number): [boolean, boolean][] {
    const bit = (k: number) => (b >> k & 1) === 1;
    const s: [boolean, boolean][] = [[false, false], [false, false], [false, false], [false, false]];
    const off: [boolean, boolean] = [false, false], hi: [boolean, boolean] = [true, false], lo: [boolean, boolean] = [false, true];
    if (this.pwmDir) {
      if (!bit(6)) return s; // standby
      for (const [ch, base] of [[0, 0], [1, 3]]) {
        const in1 = bit(base), in2 = bit(base + 1), pwm = bit(base + 2);
        let o: [[boolean, boolean], [boolean, boolean]];
        if (in1 && in2) o = [lo, lo];
        else if (!pwm && (in1 || in2)) o = [lo, lo];
        else if (in1 && !in2 && pwm) o = [hi, lo];
        else if (!in1 && in2 && pwm) o = [lo, hi];
        else o = [off, off];
        s[2 * ch] = o[0]; s[2 * ch + 1] = o[1];
      }
    } else {
      if (!bit(4)) return s; // nSLEEP low
      for (let ch = 0; ch < 2; ch++) {
        const in1 = bit(2 * ch), in2 = bit(2 * ch + 1);
        const o = !in1 && !in2 ? [off, off] : in1 && !in2 ? [hi, lo] : !in1 && in2 ? [lo, hi] : [lo, lo];
        s[2 * ch] = o[0]; s[2 * ch + 1] = o[1];
      }
    }
    return s;
  }
  stampA(c: Ctx) {
    if (!this.ok) return;
    for (const h of this.halves) { h.hi.stamp(c); h.lo.stamp(c); }
    this.leaks.stamp(c);
  }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    for (const h of this.halves) { h.dh.stamp(c); h.dl.stamp(c); }
    supply(c, this.n[this.vm], this.n[this.gnd], 1e-3);
  }
  limitLoad(c: Ctx, _pred: boolean) {
    let lim = false;
    for (const h of this.halves) { if (h.dh.limit(c)) lim = true; if (h.dl.limit(c)) lim = true; }
    return lim;
  }
  converged(c: Ctx) { return this.halves.every(h => h.dh.converged(c) && h.dl.converged(c)); }
  event(c: Ctx) {
    if (!this.ok || c.dc) return false;
    if (this.read(c) !== this.lv) return true;
    for (let ch = 0; ch < 2; ch++) if (!this.ocpOn[ch] && this.swI(c, c.t, ch) > this.ilim) return true;
    return false;
  }
  accept(c: Ctx) {
    if (!this.ok) { this.pinI = this.n.map(() => 0); return; }
    const t = c.t, dc = !!c.dc;
    this.tAcc = t;
    const b = this.read(c);
    let ch = false, redo = b !== this.lv || dc;
    if (!dc) {
      for (let k = 0; k < 2; k++) {
        if (this.ocpOn[k] && t >= this.ocp[k] - 1e-12) { this.ocpOn[k] = false; redo = true; } // retry
        else if (!this.ocpOn[k]) {
          const i = this.swI(c, t, k);
          if (i > this.ilim) {
            this.ocpOn[k] = true; this.ocp[k] = t + OCP_RETRY; redo = true;
            if (!this.warned) { this.warned = true; this.diags.push(rating(this.id, 'output current (overcurrent shutdown)', i, 'A', 'ilim', this.ilim, t)); }
          }
        }
      }
    }
    if (redo) {
      this.lv = b;
      const st = this.states(b);
      for (let k = 0; k < 2; k++) if (this.ocpOn[k]) { st[2 * k] = [false, false]; st[2 * k + 1] = [false, false]; }
      this.halves.forEach((h, k) => {
        for (const [ct, on] of [[h.hi, st[k][0]], [h.lo, st[k][1]]] as [Contact, boolean][]) {
          if (dc) { if (ct.closed() !== on) ch = true; ct.setNow(on); }
          // opening first, closing after the dead time
          else if (ct.closed() !== on) { ct.go(on ? t + this.deadtime : t, on, 0); ch = true; }
        }
      });
    }
    for (const h of this.halves) { if (h.hi.accept(t)) ch = true; if (h.lo.accept(t)) ch = true; }
    if (ch) this.changed = true;
    this.pins(c);
  }
  pins(c: Ctx) {
    const out = this.n.map(() => 0);
    for (const h of this.halves) {
      const ih = h.hi.current(c) + h.dh.current(c), il = h.lo.current(c) - h.dl.current(c);
      out[h.pin] += ih + il; out[this.vm] -= ih; out[this.gnd] -= il;
    }
    const iq = supplyI(c, this.n[this.vm], this.n[this.gnd], 1e-3);
    out[this.vm] += iq; out[this.gnd] -= iq;
    this.leaks.add(c, out);
    this.pinI = out;
    this.ia = [0, 1].map(k => { const h = this.halves[2 * k]; return -(h.hi.current(c) + h.dh.current(c) + h.lo.current(c) - h.dl.current(c)); });
  }
  ia = [0, 0];
  nextBreakpoint(t: number) {
    let b = Infinity;
    for (const h of this.halves) b = Math.min(b, h.hi.nextBreakpoint(t), h.lo.nextBreakpoint(t));
    for (let k = 0; k < 2; k++) if (this.ocpOn[k] && this.ocp[k] > t) b = Math.min(b, this.ocp[k]);
    return b;
  }
  /** the discrete state, for the operating point's settling rounds only (JsEngine operatingPoint compares the saves of
   *  the discrete parts, engine.rs op_from the Rust saves): power2.rs Hbridge2 has no save, so an edit builds it anew
   *  (restore takes nothing) */
  save() { return this.ok ? [this.lv, ...this.halves.flatMap(h => [h.hi.finalTarget(), h.lo.finalTarget()]), +this.ocpOn[0], +this.ocpOn[1]] : null; }
  restore(_s: any) {}
  /** a turned-down step goes back to the diodes' load points before it (the switches change only at accept) */
  snap() { return this.halves.map(h => [h.dh.vd, h.dl.vd]); }
  unsnap(s: any) { this.halves.forEach((h, k) => { [h.dh.vd, h.dl.vd] = s[k]; }); }
  takeDiags() { const d = this.diags; this.diags = []; return d; }
  extra() { return this.ok ? { i_a: this.ia[0], i_b: this.ia[1] } : null; }
}

// ---------------------------------------------------------------- stepdrv

interface StepP { ia: number; ib: number; en: number }
const W = 0.1, knee = (x: number) => 0.5 * (x + Math.sqrt(x * x + W * W));
/** power2.rs step_i. Nodes 1A, 1B, 2A, 2B, VMOT, GND: the winding currents forced to the targets within the VMOT
 *  compliance, the body diodes clamping at +-(VMOT + 0.7 V), a common-mode reference to the rails, VMOT the power */
function stepI(p: StepP, v: ArrayLike<number>, i: FdOut) {
  const vm = Math.max(v[4] - v[5], 0.1);
  let pw = 0;
  for (const [k, it] of [[0, p.ia], [2, p.ib]]) {
    const vw = v[k] - v[k + 1];
    const cp = knee(vw - vm - 0.7), cn = knee(-vw - vm - 0.7);
    const iw = p.en * it - (cp - cn) / 0.5 - 1e-4 * vw;
    i[k] = -iw; i[k + 1] = iw;
    pw += vw * iw;
    const icm = 0.1 * (0.5 * (v[k] + v[k + 1]) - 0.5 * (v[4] + v[5]));
    i[k] += 0.5 * icm; i[k + 1] += 0.5 * icm; i[4] -= 0.5 * icm; i[5] -= 0.5 * icm;
  }
  const isup = smax(pw, 0, 1e-6) / vm;
  i[4] += isup;
  i[5] = -i[4] - (i[0] + i[1] + i[2] + i[3]);
}
/** power2.rs step_sw_i: the chopper form, each bridge drives its winding with drive (+1 / -1: +-VMOT, 0: slow decay) behind
 *  2 ron */
function stepSwI(drive: number[], ron: number, en: number, v: ArrayLike<number>, i: FdOut) {
  const vm = Math.max(v[4] - v[5], 0.1);
  let pw = 0;
  for (const [k, d] of [[0, drive[0]], [2, drive[1]]]) {
    const vw = v[k] - v[k + 1];
    const cp = knee(vw - vm - 0.7), cn = knee(-vw - vm - 0.7);
    const iw = en * (d * vm - vw) / (2 * ron) - (cp - cn) / 0.5 - 1e-4 * vw;
    i[k] = -iw; i[k + 1] = iw;
    pw += vw * iw;
    const icm = 0.1 * (0.5 * (v[k] + v[k + 1]) - 0.5 * (v[4] + v[5]));
    i[k] += 0.5 * icm; i[k + 1] += 0.5 * icm; i[4] -= 0.5 * icm; i[5] -= 0.5 * icm;
  }
  const isup = smax(pw, 0, 1e-6) / vm;
  i[4] += isup;
  i[5] = -i[4] - (i[0] + i[1] + i[2] + i[3]);
}
// pin bits: EN, MS1, MS2, MS3, RST, SLP, STEP, DIR
const S_EN = 0, S_RST = 4, S_SLP = 5, S_STEP = 6, S_DIR = 7;
const FD_PINS = [10, 11, 12, 13, 8, 9];

class Stepdrv extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; rust = true;
  ok = true; ripple = false; tran = false; ron = 0.32; toff = 20e-6; drive = [0, 0]; offUntil = [0, 0]; tOnp = [0, 0];
  a4988 = true; rsense = 0.1; ilimP = 1; ilim = 1; lv = 0; pos = 0; en = 0; ea = new Edge(0, 20e-6); eb = new Edge(0, 20e-6); tAcc = 0;
  leaks!: Leaks; fdN: number[] = []; fv: number[] = [0, 0, 0, 0, 0, 0]; fi = new Float64Array(6);
  setup() {
    const p = this.part, v = p.variant;
    this.ok = (v === undefined || v === null || SD_VARIANTS.includes(v)) && this.n.length === 16;
    if (!this.ok) { this.open = true; this.loadDiags = openDiag('stepdrv', v, this.id, this.n.length); return; }
    // a value set rebuilds the part (power2.rs Stepdrv has no update and no save)
    this.a4988 = v !== 'drv8825';
    this.ripple = num(p, 'ripple', 0) > 0.5; this.tran = false; this.ron = num(p, 'ron', 0.32); this.toff = num(p, 'toff', 20e-6);
    this.drive = [0, 0]; this.offUntil = [0, 0]; this.tOnp = [0, 0];
    this.rsense = num(p, 'rsense', 0.1); this.ilimP = num(p, 'ilim', 1); this.ilim = this.ilimP; this.lv = 0; this.pos = 0; this.en = 0;
    this.ea = new Edge(0, this.toff); this.eb = new Edge(0, this.toff); this.tAcc = 0;
    this.fdN = FD_PINS.map(k => this.n[k]);
    const names = PINS.stepdrv;
    this.leaks = new Leaks(this.n, ['EN', 'MS1', 'MS2', 'MS3', 'RST', 'SLP', 'STEP', 'DIR', 'VREF', '1A', '1B', '2A', '2B'].map(s => names.indexOf(s)), 9);
  }
  read(c: Ctx) {
    const g = nv(c, this.n[9]), th = 0.5 * (nv(c, this.n[14]) - g);
    let b = 0;
    for (let k = 0; k < 8; k++) if (nv(c, this.n[k]) - g > th) b |= 1 << k;
    return b;
  }
  micro(b: number) {
    const ms = (b >> 1) & 7; // MS1 bit 0, MS2 bit 1, MS3 bit 2
    if (this.a4988) return ms === 0 ? 1 : ms === 1 ? 2 : ms === 2 ? 4 : ms === 3 ? 8 : 16;
    return ms === 0 ? 1 : ms === 1 ? 2 : ms === 2 ? 4 : ms === 3 ? 8 : ms === 4 ? 16 : 32;
  }
  targets(b: number, t: number, dc: boolean) {
    // position counted in 1/32 steps, electrical angle 45 deg + pos 90 deg / 32
    const th = Math.PI / 4 + this.pos * (Math.PI / 2) / 32;
    const enabled = (b >> S_EN & 1) === 0 && (b >> S_SLP & 1) === 1 && (b >> S_RST & 1) === 1;
    const ta = this.ilim * Math.cos(th), tb = this.ilim * Math.sin(th);
    // the chopper moves the phase currents over about toff, not instantly
    for (const [k, v] of [[0, ta], [1, tb]]) {
      const e = k === 0 ? this.ea : this.eb;
      if (dc) { const n = new Edge(v, e.tr); if (k === 0) this.ea = n; else this.eb = n; }
      else if (e.target !== v) e.go(t, v);
    }
    this.en = enabled ? 1 : 0;
  }
  pvAt(t: number): StepP { return { ia: this.ea.value(t), ib: this.eb.value(t), en: this.en }; }
  volts(c: Ctx) { const v = this.fv; for (let k = 0; k < 6; k++) v[k] = nv(c, this.fdN[k]); return v; }
  /** the winding currents (out of xA) of the chopper form at the solution */
  iwSw(c: Ctx): [number, number] {
    const v = this.volts(c).slice(), i = [0, 0, 0, 0, 0, 0];
    stepSwI(this.drive, this.ron, this.en, v, i);
    return [-i[0] + 0.5 * 0.1 * (0.5 * (v[0] + v[1]) - 0.5 * (v[4] + v[5])), -i[2] + 0.5 * 0.1 * (0.5 * (v[2] + v[3]) - 0.5 * (v[4] + v[5]))];
  }
  targetsNow() { return [this.ea.target, this.eb.target]; }
  chop(c: Ctx, t: number) {
    const iw = this.iwSw(c), tg = this.targetsNow();
    let ch = false;
    for (let k = 0; k < 2; k++) {
      const want = Math.abs(tg[k]) < 1e-6 ? 0 : Math.sign(tg[k]);
      if (this.drive[k] !== 0) {
        // on: off-time once the current reaches the target (after 1 us blanking), or the target changed sign
        if (want !== this.drive[k] || (t > this.tOnp[k] + 1e-6 && iw[k] * want >= Math.abs(tg[k]))) { this.drive[k] = 0; this.offUntil[k] = t + this.toff; ch = true; }
      } else if (want !== 0 && t >= this.offUntil[k] - 1e-12 && iw[k] * want < Math.abs(tg[k])) { this.drive[k] = want; this.tOnp[k] = t; ch = true; }
    }
    return ch;
  }
  stampA(c: Ctx) { if (this.ok) this.leaks.stamp(c); }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    const v = this.volts(c);
    if (this.ripple && !c.dc) { const d = this.drive, r = this.ron, en = this.en; fdStamp(c, this.fdN, v, (x, o) => stepSwI(d, r, en, x, o)); }
    else { const p = this.pvAt(c.t); fdStamp(c, this.fdN, v, (x, o) => stepI(p, x, o)); }
    supply(c, this.n[14], this.n[9], 5e-3);
  }
  nextBreakpoint(t: number) {
    let b = Math.min(this.ea.nextBreakpoint(t), this.eb.nextBreakpoint(t));
    if (this.ripple) for (let k = 0; k < 2; k++) for (const x of [this.offUntil[k], this.tOnp[k] + 1e-6]) if (x > t + 1e-15) b = Math.min(b, x);
    return b;
  }
  event(c: Ctx) {
    if (!this.ok || c.dc) return false;
    if (this.read(c) !== this.lv) return true;
    if (this.ripple) {
      const iw = this.iwSw(c), tg = this.targetsNow();
      for (let k = 0; k < 2; k++) if (this.drive[k] !== 0 && c.t > this.tOnp[k] + 1e-6 && iw[k] * this.drive[k] >= Math.abs(tg[k]) * 1.001) return true;
    }
    return false;
  }
  accept(c: Ctx) {
    if (!this.ok) { this.pinI = this.n.map(() => 0); return; }
    const t = c.t, dc = !!c.dc, sig0 = dc ? JSON.stringify(this.save()) : '';
    this.tAcc = t;
    const b = this.read(c);
    // VREF sets the current limit when wired (pin above 50 mV)
    const vref = nv(c, this.n[15]) - nv(c, this.n[9]);
    this.ilim = vref > 0.05 ? vref / ((this.a4988 ? 8 : 5) * this.rsense) : this.ilimP;
    const prev = this.lv;
    let ch = b !== prev || dc;
    if (b !== prev && !dc) {
      const rise = (b >> S_STEP & 1) === 1 && (prev >> S_STEP & 1) === 0;
      if (rise && (b >> S_RST & 1) === 1) { const d = 32 / this.micro(b); this.pos += (b >> S_DIR & 1) === 1 ? d : -d; }
      if ((b >> S_RST & 1) === 0) this.pos = 0;
    }
    this.lv = b;
    this.targets(b, t, dc);
    if (this.ripple) {
      if (dc) { this.drive = [0, 0]; this.offUntil = [t, t]; }
      else {
        // the chopper switches the target instantly (no averaged slew)
        this.ea = new Edge(this.ea.target, this.ea.tr); this.eb = new Edge(this.eb.target, this.eb.tr);
        // first transient point: start from the averaged op state, phases on
        if (!this.tran) { this.tran = true; this.offUntil = [t, t]; }
        if (this.chop(c, t)) ch = true;
      }
    }
    // at the DC point Stepdrv::accept reports a change on every round: engine.rs op_from re-solves with the same state
    // (no part of these circuits has a save, so no cycle is seen). The same solution comes from one round less here,
    // where a round with an unchanged discrete state would be taken as a cycle (W_DC_CYCLE)
    if (dc) ch = JSON.stringify(this.save()) !== sig0;
    if (ch) this.changed = true;
    this.pins(c);
  }
  /** the discrete state, for the operating point's settling rounds only (power2.rs Stepdrv has no save: an edit builds
   *  it anew, restore takes nothing) */
  save() { return this.ok ? [this.lv, this.pos, this.ea.target, this.eb.target, this.en, this.ilim, ...this.drive] : null; }
  restore(_s: any) {}
  pins(c: Ctx) {
    const out = this.n.map(() => 0), v = this.volts(c).slice(), i = [0, 0, 0, 0, 0, 0];
    if (this.ripple && this.tran) stepSwI(this.drive, this.ron, this.en, v, i);
    else stepI(this.pvAt(this.tAcc), v, i);
    FD_PINS.forEach((pin, k) => { out[pin] += i[k]; });
    const iq = supplyI(c, this.n[14], this.n[9], 5e-3);
    out[14] += iq; out[9] -= iq;
    this.leaks.add(c, out);
    this.pinI = out;
  }
  extra() { return this.ok ? { step: this.pos / 32 } : null; }
}

export const DEVICES: Record<string, DevCtor> = { hbridge2: Hbridge2, stepdrv: Stepdrv };
export const DISCRETE = ['hbridge2', 'stepdrv'];
/** power2.rs dc_info: every pin in one group */
export function dcGroups(part: BscPart): number[][] | null {
  return part.type in DEVICES ? [Array.from({ length: part.pins.length }, (_, i) => i)] : null;
}
