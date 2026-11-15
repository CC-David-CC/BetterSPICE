// pir, ultrasonic and touch: the digital sensor modules of crates/bs-engine/src/devices/ext/modules.rs Module, line for line.
// One output (pir: 3.3 V behind 100 ohm from its regulator, the others push-pull from VCC / GND behind 50 ohm, common.rs
// Drive), moving over a 1 us edge; the supply draws icc tanh(V / 0.3). pir: high while `motion` is set and t_hold after it
// clears. ultrasonic: a TRIG pulse (above 1.5 V, 1 uS to GND) of at least 10 us starts, at its falling edge, an ECHO pulse
// 0.25 ms later lasting the sound's round trip 2 dist / 343 m/s; the TRIG crossings are located as events. touch: Q follows
// `touch` after t_resp (TOG high: toggles on each touch; AHLB high: active low). A value set while running applies as
// Module::update does (pir: the hold starts at the last accepted time; ultrasonic: the next echo; touch: after t_resp).
import type { BscPart } from '../../types';
import { Dev, Edge, nv, stG, at, type Ctx, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num } from '../j1/common';
import { supplyStamp, supplyI, driveI } from './bcommon';

const PINS: Record<string, string[]> = { touch: ['Q', 'VSS', 'I', 'AHLB', 'VDD', 'TOG'], pir: ['VCC', 'OUT', 'GND'], ultrasonic: ['VCC', 'TRIG', 'ECHO', 'GND'] };
type Kind = 'pir' | 'sonar' | 'touch';

class Module extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; perStep = true; rust = true;
  ok = true; kind: Kind = 'sonar'; outPin = 0; vcc = 0; gnd = 0; icc = 2e-3; lvl = new Edge(0, 1e-6);
  motion = false; tHold = 2; tOff = -1;
  trig = -1; trigHi = false; tTrig = 0; dist = 0.5; echo: [number, number] = [Infinity, Infinity];
  touch = false; tResp = 60e-3; toggled = false; pend: [number, boolean] | null = null; io: [number, number] = [-1, -1];
  tAcc = 0; built = false;
  setup() {
    const p = this.part, names = PINS[p.type];
    if (this.built) { this.applyUpdate(p); return; }
    this.ok = this.n.length === names.length;
    if (!this.ok) {
      this.loadDiags = [{ code: 'E_MODEL', message: `The JS live engine has no model for ${p.type} with ${this.n.length} pins (${this.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' }];
      this.open = true; return;
    }
    const i = (s: string) => names.indexOf(s);
    if (p.type === 'pir') { this.kind = 'pir'; this.outPin = i('OUT'); this.vcc = i('VCC'); this.gnd = i('GND'); this.icc = num(p, 'icc', 65e-6); }
    else if (p.type === 'ultrasonic') { this.kind = 'sonar'; this.outPin = i('ECHO'); this.vcc = i('VCC'); this.gnd = i('GND'); this.icc = num(p, 'icc', 2e-3); }
    else { this.kind = 'touch'; this.outPin = i('Q'); this.vcc = i('VDD'); this.gnd = i('VSS'); this.icc = 2e-6; }
    this.motion = num(p, 'motion', 0) >= 0.5;
    this.tHold = num(p, 't_hold', 2);
    this.tOff = this.motion ? Infinity : -1;
    this.trig = this.kind === 'sonar' ? i('TRIG') : -1;
    this.dist = num(p, 'dist', 0.5);
    this.touch = num(p, 'touch', 0) >= 0.5;
    this.tResp = num(p, 't_resp', 60e-3);
    this.io = this.kind === 'touch' ? [i('AHLB'), i('TOG')] : [-1, -1];
    this.built = true;
  }
  /** Module::update: a value set while running */
  applyUpdate(p: BscPart) {
    if (!this.ok) return;
    if (this.kind === 'pir') {
      const m = num(p, 'motion', 0) >= 0.5;
      if (m !== this.motion) { this.motion = m; this.tOff = m ? Infinity : this.tAcc + this.tHold; }
    } else if (this.kind === 'sonar') this.dist = num(p, 'dist', this.dist);
    else {
      const t = num(p, 'touch', 0) >= 0.5;
      if (t !== this.touch) this.pend = [this.tAcc + this.tResp, t];
    }
  }
  v(c: Ctx, pin: number) { return nv(c, this.n[pin]) - nv(c, this.n[this.gnd]); }
  /** (g, w, k) of the output drive at time t */
  drive(t: number): [number, number, number] {
    const s = this.lvl.value(t);
    // PIR modules have a 3.3 V regulator: output high = 3.3 V
    return this.kind === 'pir' ? [1 / 100, 0, 3.3 * s] : [1 / 50, s, 0];
  }
  levelNow(t: number, c: Ctx): boolean {
    if (this.kind === 'pir') return this.motion || t < this.tOff;
    if (this.kind === 'sonar') return t >= this.echo[0] && t < this.echo[1];
    const half = 0.5 * this.v(c, this.vcc);
    const activeLow = this.io[0] >= 0 && this.v(c, this.io[0]) > half, tog = this.io[1] >= 0 && this.v(c, this.io[1]) > half;
    return (tog ? this.toggled : this.touch) !== activeLow;
  }
  stampA(c: Ctx) {
    if (!this.ok) return;
    // common.rs Drive::load's matrix part: i = g (vo - w vh - (1 - w) vl - k)
    const [g, w] = this.drive(c.t), nd = [this.n[this.outPin], this.n[this.vcc], this.n[this.gnd]], jrow = [g, -g * w, -g * (1 - w)], wr = [1, -w, -(1 - w)];
    for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) at(c, nd[r] - 1, nd[q] - 1, wr[r] * jrow[q]);
    if (this.trig >= 0) stG(c, this.n[this.trig], this.n[this.gnd], 1e-6);
  }
  stampZ(c: Ctx) {
    if (!this.ok) return;
    const [g, w, k] = this.drive(c.t), i0 = -g * k, o = this.n[this.outPin], h = this.n[this.vcc], l = this.n[this.gnd];
    if (i0 === 0) return;
    if (o > 0) c.z[o - 1] -= i0;
    if (h > 0) c.z[h - 1] += w * i0;
    if (l > 0) c.z[l - 1] += (1 - w) * i0;
  }
  stampNL(c: Ctx) { if (this.ok) supplyStamp(c, this.n[this.vcc], this.n[this.gnd], this.icc); }
  event(c: Ctx) { return this.ok && this.trig >= 0 && !c.dc && (this.v(c, this.trig) > 1.5) !== this.trigHi; }
  accept(c: Ctx) {
    if (!this.ok) return;
    const t = c.t, dc = !!c.dc;
    this.tAcc = t;
    let ch = false;
    if (this.trig >= 0) {
      const hi = this.v(c, this.trig) > 1.5;
      if (hi !== this.trigHi) {
        this.trigHi = hi;
        if (hi) this.tTrig = t;
        else if (t - this.tTrig >= 10e-6 - 1e-9 && !dc) { const start = t + 0.25e-3; this.echo = [start, start + 2 * this.dist / 343]; ch = true; }
      }
    }
    if (this.pend && t >= this.pend[0] - 1e-12) {
      const v = this.pend[1];
      this.pend = null; this.touch = v;
      if (v) this.toggled = !this.toggled;
      ch = true;
    }
    const want = this.levelNow(t + 1e-12, c) ? 1 : 0;
    if (want !== this.lvl.target) {
      if (dc) this.lvl = new Edge(want, this.lvl.tr); else this.lvl.go(t, want);
      ch = true;
    }
    if (ch) this.changed = true;
    this.pins(c);
  }
  nextBreakpoint(t: number) {
    let b = this.lvl.nextBreakpoint(t);
    for (const x of [this.tOff, this.echo[0], this.echo[1], this.pend ? this.pend[0] : Infinity]) if (x > t && x < b) b = x;
    return b;
  }
  pins(c: Ctx) {
    const out = this.n.map(() => 0);
    const [g, w, k] = this.drive(this.tAcc), [i, ih, il] = driveI(c, this.n[this.outPin], this.n[this.vcc], this.n[this.gnd], g, w, k);
    out[this.outPin] += i; out[this.vcc] += ih; out[this.gnd] += il;
    const is = supplyI(c, this.n[this.vcc], this.n[this.gnd], this.icc);
    out[this.vcc] += is; out[this.gnd] -= is;
    if (this.trig >= 0) { const ip = this.v(c, this.trig) * 1e-6; out[this.trig] += ip; out[this.gnd] -= ip; }
    this.pinI = out;
  }
  extra(): Record<string, number> | null { return this.ok ? { out: this.lvl.target } : null; }
}

export const DEVICES: Record<string, DevCtor> = { pir: Module, ultrasonic: Module, touch: Module };
export const DISCRETE = ['pir', 'ultrasonic', 'touch'];
/** modules.rs dc_info: every pin in one group */
export function dcGroups(part: BscPart): number[][] | null {
  return part.type in DEVICES ? [Array.from({ length: part.pins.length }, (_, i) => i)] : null;
}
