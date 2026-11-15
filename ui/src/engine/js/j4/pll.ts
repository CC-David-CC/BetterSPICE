// pfd and divider: the PLL blocks of crates/bs-engine/src/devices/blocks.rs (Pfd, Divider), line for line. Voltages are
// relative to the block's gnd pin, the inputs load their net with 1 GOhm to gnd (blocks.rs leaks), the outputs are levels
// behind rout with an edge of tr (msig.rs LvlOut), powered internally (their current returns through gnd). The inputs are
// msig.rs Thresh at vth with hysteresis hyst, each crossing located as an event.
// pfd (ref, fb, up, dn, gnd): a rising ref sets UP, a rising fb sets DN, both set resets both one edge time later (the AND
// gate of the tri-state phase detector). divider (in, out, gnd): every rising input counts modulo n, the output is high for
// the first ceil(n / 2) counts.
import type { BscPart } from '../../types';
import { Dev, nv, type Ctx, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, Thresh, Leak, LvlOut } from '../j1/common';

/** blocks.rs Io */
function io(p: BscPart) {
  const vhi = num(p, 'vhi', 5);
  return { vhi, vth: num(p, 'vth', 0.5 * vhi), hyst: Math.max(num(p, 'hyst', 0.02 * Math.abs(vhi)), 0), rout: Math.max(num(p, 'rout', 50), 1e-6), tr: Math.max(num(p, 'tr', 1e-8), 1e-12) };
}
const vrel = (c: Ctx, n: number, g: number) => nv(c, n) - nv(c, g);

class Pfd extends Dev {
  spec: ParamSpec = {};
  vhi = 5; tr = 1e-8; r!: Thresh; f!: Thresh; up!: LvlOut; dn!: LvlOut; lk: Leak[] = []; t = 0;
  built = false;
  setup() {
    // a value set on a built block rebuilds it with its state (Pfd has no update: live.rs edit keeps save / restore)
    const prev = this.built ? this.save() : null;
    const p = this.part, o = io(p), n = this.n, g = n[4];
    this.vhi = o.vhi; this.tr = o.tr;
    this.r = new Thresh(o.vth, o.hyst); this.f = new Thresh(o.vth, o.hyst);
    this.up = new LvlOut(n[2], g, o.rout, o.tr); this.dn = new LvlOut(n[3], g, o.rout, o.tr);
    this.lk = [new Leak(n[0], g, 1e9), new Leak(n[1], g, 1e9)];
    this.t = 0;
    if (prev) this.restore(prev);
    this.built = true;
  }
  stampA(c: Ctx) { for (const l of this.lk) l.stamp(c); this.up.stampA(c); this.dn.stampA(c); }
  stampZ(c: Ctx) { this.up.stampZ(c); this.dn.stampZ(c); }
  event(c: Ctx) {
    const g = this.n[4];
    return this.r.want(vrel(c, this.n[0], g)) !== this.r.state || this.f.want(vrel(c, this.n[1], g)) !== this.f.state;
  }
  accept(c: Ctx) {
    this.t = c.t;
    const g = this.n[4], vr = vrel(c, this.n[0], g), vf = vrel(c, this.n[1], g);
    if (c.dc) { this.r.init(vr); this.f.init(vf); this.pins(c); return; }
    let ch = false;
    if (this.r.update(vr) === true) { this.up.set(c.t, this.vhi, false); ch = true; }
    if (this.f.update(vf) === true) { this.dn.set(c.t, this.vhi, false); ch = true; }
    if (this.up.edge.target > 0 && this.dn.edge.target > 0) {
      // both set: the AND gate resets the flip-flops (reset delay = one edge time)
      this.up.edge.goDelayed(c.t, this.tr, 0);
      this.dn.edge.goDelayed(c.t, this.tr, 0);
      ch = true;
    }
    if (ch) this.changed = true;
    this.pins(c);
  }
  pins(c: Ctx) {
    const a = this.lk[0].current(c), b = this.lk[1].current(c), u = this.up.current(c, this.t), d = this.dn.current(c, this.t);
    this.pinI = [a, b, u, d, -(a + b + u + d)];
  }
  nextBreakpoint(t: number) { return Math.min(this.up.edge.nextBreakpoint(t), this.dn.edge.nextBreakpoint(t)); }
  save() { return [this.r.state ? 1 : 0, this.f.state ? 1 : 0, this.up.edge.target, this.dn.edge.target]; }
  restore(s: any) {
    if (Array.isArray(s) && s.length === 4) {
      this.r.state = s[0] !== 0; this.f.state = s[1] !== 0;
      this.up.hold(s[2]); this.dn.hold(s[3]);
    }
  }
  /** a turned-down step goes back to the thresholds and the edges in progress */
  snap() { return [this.r.state, this.f.state, this.up.edge.clone(), this.dn.edge.clone()]; }
  unsnap(s: any) { this.r.state = s[0]; this.f.state = s[1]; this.up.edge = s[2].clone(); this.dn.edge = s[3].clone(); }
}

class Divider extends Dev {
  spec: ParamSpec = {};
  div = 2; vhi = 5; th!: Thresh; out!: LvlOut; lk!: Leak; count = 0; t = 0;
  built = false;
  setup() {
    const prev = this.built ? this.save() : null;
    const p = this.part, o = io(p), n = this.n;
    // p.num("n", 2.0).round().max(1.0) as u64 (NaN max 1 is 1)
    const d = Math.round(num(p, 'n', 2));
    this.div = Number.isNaN(d) ? 1 : Math.min(Math.max(d, 1), Number.MAX_SAFE_INTEGER);
    this.vhi = o.vhi;
    this.th = new Thresh(o.vth, o.hyst);
    this.out = new LvlOut(n[1], n[2], o.rout, o.tr);
    this.lk = new Leak(n[0], n[2], 1e9);
    this.count = 0; this.t = 0;
    if (prev) this.restore(prev);
    this.built = true;
  }
  high() { return this.count < Math.ceil(this.div / 2); }
  stampA(c: Ctx) { this.lk.stamp(c); this.out.stampA(c); }
  stampZ(c: Ctx) { this.out.stampZ(c); }
  event(c: Ctx) { return this.th.want(vrel(c, this.n[0], this.n[2])) !== this.th.state; }
  accept(c: Ctx) {
    this.t = c.t;
    const v = vrel(c, this.n[0], this.n[2]);
    if (c.dc) {
      this.th.init(v);
      const lv = this.high() ? this.vhi : 0;
      if (this.out.edge.target !== lv) { this.out.set(c.t, lv, true); this.changed = true; }
    } else if (this.th.update(v) === true) {
      const was = this.high();
      this.count = (this.count + 1) % this.div;
      if (this.high() !== was) { this.out.set(c.t, this.high() ? this.vhi : 0, false); this.changed = true; }
    }
    const a = this.lk.current(c), o = this.out.current(c, this.t);
    this.pinI = [a, o, -(a + o)];
  }
  nextBreakpoint(t: number) { return this.out.edge.nextBreakpoint(t); }
  save() { return [this.count, this.th.state ? 1 : 0]; }
  restore(s: any) {
    if (Array.isArray(s) && s.length === 2) {
      this.count = Math.trunc(s[0]) % this.div;
      this.th.state = s[1] !== 0;
      this.out.hold(this.high() ? this.vhi : 0);
    }
  }
  snap() { return [this.count, this.th.state, this.out.edge.clone()]; }
  unsnap(s: any) { this.count = s[0]; this.th.state = s[1]; this.out.edge = s[2].clone(); }
  extra() { return { count: this.count }; }
}

export const DEVICES: Record<string, DevCtor> = { pfd: Pfd, divider: Divider };
export const DISCRETE = ['pfd', 'divider'];
/** checks.rs dc_info: every pin of a block in one group */
export function dcGroups(part: BscPart): number[][] | null {
  return part.type in DEVICES ? [Array.from({ length: part.pins.length }, (_, i) => i)] : null;
}
