// vco and pid: the mixed-signal blocks of crates/bs-engine/src/devices/blocks.rs (Vco, SampleClock, Pid), line for line.
// Voltages are relative to the block's gnd pin, the inputs load their net with 1 GOhm to gnd, the output is a level behind
// rout with an edge of tr (msig.rs LvlOut), powered internally (its current returns through gnd).
import type { BscPart } from '../../types';
import { Dev, nv, stGm, stI, type Ctx, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, clampf, reached, nextAfter, Leak, LvlOut } from './common';

/** blocks.rs Io */
function io(p: BscPart) {
  const vhi = num(p, 'vhi', 5);
  return { vhi, vth: num(p, 'vth', 0.5 * vhi), hyst: Math.max(num(p, 'hyst', 0.02 * Math.abs(vhi)), 0), rout: Math.max(num(p, 'rout', 50), 1e-6), tr: Math.max(num(p, 'tr', 1e-8), 1e-12) };
}
const vrel = (c: Ctx, n: number, g: number) => nv(c, n) - nv(c, g);

/** vco (ctrl, out, gnd): a square wave of f = clamp(f0 + kvco V(ctrl), fmin, fmax) and duty `duty`, the phase integrated
 *  over the accepted steps by the trapezoidal rule, each edge at the phase's crossing predicted from the last frequency
 *  (a breakpoint); the output is vhi or 0 behind rout with edges of tr. */
class Vco extends Dev {
  spec: ParamSpec = {};
  f0 = 1e3; kvco = 1e3; fmin = 1; fmax = Infinity; duty = 0.5; vhi = 5;
  lk!: Leak; out!: LvlOut;
  phase = 0; fLast = 1e3; high = true; t = 0;
  setup() {
    const p = this.part, o = io(p);
    this.f0 = num(p, 'f0', 1e3); this.kvco = num(p, 'kvco', 1e3);
    this.fmin = Math.max(num(p, 'fmin', 1e-3 * Math.max(Math.abs(this.f0), 1)), 1e-9);
    this.fmax = num(p, 'fmax', Infinity);
    this.duty = Math.min(Math.max(num(p, 'duty', 0.5), 0.01), 0.99);
    this.vhi = o.vhi;
    this.lk = new Leak(this.n[0], this.n[2], 1e9);
    const e = this.out?.edge;
    this.out = new LvlOut(this.n[1], this.n[2], o.rout, o.tr);
    if (e) { this.out.edge = e.clone(); this.out.edge.tr = Math.max(o.tr, 1e-12); }
    if (!this.started) this.fLast = this.f0;
  }
  started = false;
  freq(c: Ctx) { return clampf(this.f0 + this.kvco * vrel(c, this.n[0], this.n[2]), this.fmin, Math.max(this.fmax, this.fmin)); }
  target() { return this.high ? this.duty : 1; }
  stampA(c: Ctx) { this.lk.stamp(c); this.out.stampA(c); }
  stampZ(c: Ctx) { this.out.stampZ(c); }
  accept(c: Ctx) {
    this.started = true;
    const f = this.freq(c);
    if (c.dc) {
      this.fLast = f; this.t = c.t;
      if (this.out.edge.target !== this.vhi && this.high) { this.out.set(c.t, this.vhi, true); this.changed = true; }
    } else {
      // a.t_prev, not self.t: a block rebuilt by an edit has seen no earlier time point
      this.phase += 0.5 * (f + this.fLast) * Math.max(c.t - (c.tp ?? c.t), 0);
      this.fLast = f; this.t = c.t;
      const tg = this.target();
      if (this.phase >= tg - 1e-6) {
        if (this.high) { this.high = false; this.phase = Math.max(this.phase, tg); this.out.set(c.t, 0, false); }
        else { this.high = true; this.phase = Math.max(this.phase - 1, 0); this.out.set(c.t, this.vhi, false); }
        this.changed = true;
      }
    }
    this.pins(c);
  }
  pins(c: Ctx) {
    const i0 = this.lk.current(c), io = this.out.current(c, this.t);
    this.pinI = [i0, io, -(i0 + io)];
  }
  nextBreakpoint(t: number) {
    const dt = Math.max(this.target() - this.phase, 0) / Math.max(this.fLast, 1e-12);
    let b = this.t + dt;
    if (b <= t) b = Infinity;
    return Math.min(b, this.out.edge.nextBreakpoint(t));
  }
  // the phase integral needs a few points per cycle
  maxStep() { return 0.25 / Math.max(Math.min(this.fmax, Math.max(Math.abs(this.f0), this.fmin) * 4), this.fmin); }
  save() { return [this.phase, this.high ? 1 : 0, this.fLast, this.t]; }
  restore(s: any) {
    if (Array.isArray(s) && s.length === 4) {
      [this.phase, , this.fLast, this.t] = s; this.high = s[1] !== 0; this.started = true;
      this.out.hold(this.high ? this.vhi : 0);
    }
  }
  snap() { return [this.save(), this.out.edge.clone()]; }
  unsnap(s: any) { [this.phase, , this.fLast, this.t] = s[0]; this.high = s[0][1] !== 0; this.out.edge = s[1].clone(); }
  extra() { return { f: this.fLast }; }
}

/** blocks.rs SampleClock: a fixed-rate sample clock with exact breakpoints */
class SampleClock {
  fs: number; next = 0;
  constructor(fs: number) { this.fs = Math.max(fs, 1e-9); }
  /** true when t is a sample instant (advances the clock) */
  due(t: number) {
    if (reached(t, this.next)) { const k = Math.floor(t * this.fs + 1e-6) + 1; this.next = k / this.fs; return true; }
    return false;
  }
  nextBp(t: number) { return nextAfter(t, [this.next, this.next + 1 / this.fs]); }
}

/** pid (in, sp, out, gnd): a sampled PID controller, e = V(sp) - V(in) at every 1 / fs, u = kp e + integ + kd de / ts
 *  clamped to [out_min, out_max], the integral kept only while it does not push further into a limit (anti-windup); the
 *  output is u behind rout with an edge of tr. The DC point is the loop's steady state: u = clamp(kp e + integ) solved by
 *  Newton with the circuit (integrator held, no derivative), as blocks.rs Pid::load. */
class Pid extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true;
  lastE = NaN;
  kp = 1; ki = 0; kd = 0; lo = 0; hi = 5;
  clk = new SampleClock(1e4);
  lk: Leak[] = []; out!: LvlOut;
  integ = 0; ePrev = 0; u = 0; e = 0; t = 0;
  setup() {
    const p = this.part, fs = num(p, 'fs', 1e4);
    this.kp = num(p, 'kp', 1); this.ki = num(p, 'ki', 0); this.kd = num(p, 'kd', 0);
    this.lo = num(p, 'out_min', 0); this.hi = num(p, 'out_max', 5);
    const next = this.clk.next;
    this.clk = new SampleClock(fs); this.clk.next = next;
    const e = this.out?.edge, tr = num(p, 'tr', Math.min(0.01 / Math.max(fs, 1e-9), 1e-7));
    this.out = new LvlOut(this.n[2], this.n[3], num(p, 'rout', 1), tr);
    if (e) { this.out.edge = e.clone(); this.out.edge.tr = Math.max(tr, 1e-12); }
    this.lk = [new Leak(this.n[0], this.n[3], 1e9), new Leak(this.n[1], this.n[3], 1e9)];
  }
  stampA(c: Ctx) { for (const l of this.lk) l.stamp(c); this.out.stampA(c); }
  stampZ(c: Ctx) { if (!c.dc) this.out.stampZ(c); }
  err(c: Ctx) { const g = this.n[3]; return vrel(c, this.n[1], g) - vrel(c, this.n[0], g); }
  /** the DC output and its slope in kp e: clamp(kp e + integ) */
  dcU(e: number): [number, number] { const raw = this.kp * e + this.integ; return raw > this.hi ? [this.hi, 0] : raw < this.lo ? [this.lo, 0] : [raw, 1]; }
  stampNL(c: Ctx) {
    if (!c.dc) return;
    const e = this.err(c), [u, du] = this.dcU(e), g = 1 / this.out.rout;
    stI(c, this.n[2], this.n[3], -g * (u - du * this.kp * e));
    stGm(c, this.n[2], this.n[3], this.n[1], this.n[0], -g * du * this.kp);
    this.lastE = e;
  }
  update(c: Ctx) {
    if (!c.dc) return 0;
    const e = this.err(c), d = Math.abs(e - this.lastE) / (1e-6 + 1e-3 * Math.max(Math.abs(e), Math.abs(this.lastE)));
    return d > 1 ? d : 0;
  }
  accept(c: Ctx) {
    this.t = c.t;
    const dc = !!c.dc;
    if (dc) {
      // the operating point: the output Newton solved (stampNL); the sample grid starts here as before
      this.clk.due(c.t);
      const e = this.err(c);
      this.ePrev = e; this.e = e; this.u = this.dcU(e)[0];
      this.out.set(c.t, this.u, true);
    } else if (this.clk.due(c.t)) {
      const g = this.n[3];
      const e = vrel(c, this.n[1], g) - vrel(c, this.n[0], g);
      const ts = 1 / this.clk.fs;
      const d = dc ? 0 : this.kd * (e - this.ePrev) / ts;
      const integ = this.integ + this.ki * e * ts;
      const uRaw = this.kp * e + integ + d;
      const u = clampf(uRaw, this.lo, this.hi);
      // anti-windup: only integrate when not pushing further into a limit
      if (u === uRaw || (uRaw > this.hi && e < 0) || (uRaw < this.lo && e > 0)) this.integ = integ;
      this.ePrev = e; this.e = e; this.u = u;
      this.out.set(c.t, u, dc);
      this.changed = true;
    }
    const a = this.lk[0].current(c), b = this.lk[1].current(c), o = this.out.current(c, this.t);
    this.pinI = [a, b, o, -(a + b + o)];
  }
  nextBreakpoint(t: number) { return Math.min(this.clk.nextBp(t), this.out.edge.nextBreakpoint(t)); }
  // a sample every 1 / fs already ends a step
  maxStep() { return 1 / this.clk.fs; }
  save() { return [this.integ, this.ePrev, this.u, this.e, this.clk.next]; }
  // the integrator and the output level survive a topology edit (and the sample grid stays)
  restore(s: any) { if (Array.isArray(s) && s.length === 5) { [this.integ, this.ePrev, this.u, this.e, this.clk.next] = s; this.out.hold(this.u); } }
  snap() { return [this.save(), this.out.edge.clone()]; }
  unsnap(s: any) { [this.integ, this.ePrev, this.u, this.e, this.clk.next] = s[0]; this.out.edge = s[1].clone(); }
  extra() { return { e: this.e, u: this.u, integ: this.integ }; }
}

export const DEVICES: Record<string, DevCtor> = { vco: Vco, pid: Pid };
export const DISCRETE = ['vco', 'pid'];
/** checks.rs dc_info: every pin of a block in one group */
export function dcGroups(part: BscPart): number[][] | null {
  return part.type in DEVICES ? [Array.from({ length: part.pins.length }, (_, i) => i)] : null;
}
