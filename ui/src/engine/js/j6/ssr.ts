// ssr (dc / photomos / ac): the solid-state relay of crates/bs-engine/src/devices/ext/ssr.rs Ssr, line for line. The input
// is an LED (n 2, vf at 10 mA) whose current switches the command with hysteresis (on at if_on, off below if_off, the
// crossings located as events) after t_on / t_off. dc: a contact out1 -> out2 (ron / roff over T_EDGE, log-linear) with the
// body diode out2 -> out1 (is 1 pA, n 1.3). photomos: the contact alone. ac: the triac core, fired only while |v| < vzc
// (zero cross), held until |i| < ih with the command off. W_RATING once when the load current passes imax.
import type { BscPart } from '../../types';
import { Dev, nv, type Ctx, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, CLed, Contact } from '../j1/common';
import { rating, type Wd } from '../j4/bcommon';
import { Triac, LedCmd, led, T_EDGE, variantErr } from './common-b';

const VARIANTS = ['dc', 'ac', 'photomos'];

class Ssr extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; rust = true;
  ok = true; input!: LedCmd; contact: Contact | null = null; body: CLed | null = null; tr: Triac | null = null;
  imax = 2; warned = false; built = false;
  diags: Wd[] = [];
  setup() {
    const p = this.part, v = p.variant, n = this.n;
    const prev = this.built && this.ok ? this.save() : null;
    this.loadDiags = [];
    if (v !== undefined && !VARIANTS.includes(v)) { this.loadDiags = [variantErr(this.id, 'ssr', v, VARIANTS)]; this.ok = false; this.open = true; return; }
    if (n.length !== 4) { this.loadDiags = [{ code: 'E_MODEL', message: `The JS live engine has no model for ssr with ${n.length} pins (${this.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' }]; this.ok = false; this.open = true; return; }
    this.ok = true;
    const ifOn = num(p, 'if_on', 5e-3);
    this.input = new LedCmd(led(n[0], n[1], num(p, 'vf', 1.2), 10e-3, 2), ifOn, num(p, 'if_off', 0.4 * ifOn), num(p, 't_on', 1e-4), num(p, 't_off', 1e-4));
    const ron = num(p, 'ron', 0.1);
    this.contact = null; this.body = null; this.tr = null;
    if (v === 'ac') this.tr = new Triac(n[2], n[3], ron, num(p, 'roff', 1e6), num(p, 'vtm', 1), num(p, 'ih', 50e-3), num(p, 'vzc', 15));
    else {
      this.contact = new Contact(n[2], n[3], ron, num(p, 'roff', 1e7), T_EDGE, false);
      if (v !== 'photomos') this.body = new CLed(n[3], n[2], 1e-12, 1.3);
    }
    this.imax = num(p, 'imax', 2);
    this.warned = false;
    this.pinI = [0, 0, 0, 0];
    if (prev) this.restore(prev);
    this.built = true;
  }
  /** the output current out1 -> out2 at the solution, the blend at time t (the last accepted one for null) */
  outI(c: Ctx, t: number | null): number {
    if (this.tr) return t === null ? this.tr.current(c) : this.tr.currentAt(c, t);
    const k = this.contact!, va = nv(c, k.a), ic = t === null ? k.current(c) : (va - nv(c, k.b)) * k.gx(t, va)[0];
    return this.body ? ic - this.body.current(c) : ic;
  }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    this.input.led.stamp(c);
    if (this.tr) this.tr.stamp(c);
    else { this.contact!.stamp(c); this.body?.stamp(c); }
  }
  limitLoad(c: Ctx, _pred: boolean) {
    if (!this.ok) return false;
    let l = this.input.led.limit(c);
    if (this.body && this.body.limit(c)) l = true;
    return l;
  }
  converged(c: Ctx) { return !this.ok || (this.input.led.converged(c) && (!this.body || this.body.converged(c))); }
  event(c: Ctx) {
    if (!this.ok || c.dc) return false;
    return this.input.event(c) || (this.tr !== null && this.tr.event(c, c.t, this.input.cmd));
  }
  accept(c: Ctx) {
    if (!this.ok) return;
    const t = c.t, dc = !!c.dc;
    if (!this.warned) {
      const i = Math.abs(this.outI(c, t));
      if (i > this.imax) { this.warned = true; this.diags.push(rating(this.id, 'load current', i, 'A', 'imax', this.imax, t)); }
    }
    let ch = this.input.accept(c, t, dc);
    const cmd = this.input.cmd;
    if (this.tr) { if (this.tr.accept(c, t, cmd, dc)) ch = true; }
    else {
      const k = this.contact!;
      if (k.closed() !== cmd) { if (dc) k.setNow(cmd); else k.go(t, cmd, 0); ch = true; }
      if (k.accept(t)) ch = true;
    }
    if (ch) this.changed = true;
    const il = this.input.led.current(c), io = this.outI(c, null);
    this.pinI = [il, -il, io, -io];
  }
  nextBreakpoint(t: number) {
    if (!this.ok) return Infinity;
    const b = this.input.nextBreakpoint(t);
    return Math.min(b, this.tr ? this.tr.nextBreakpoint(t) : this.contact!.nextBreakpoint(t));
  }
  on() { return this.tr ? this.tr.on() : this.contact!.closed(); }
  /** a turned-down step goes back to the junctions' load points before it */
  snap() { return this.ok ? [this.input.led.vd, this.body ? this.body.vd : 0] : null; }
  unsnap(s: any) { if (this.ok && s) { this.input.led.vd = s[0]; if (this.body) this.body.vd = s[1]; } }
  save() {
    if (!this.ok) return null;
    const v = [this.warned ? 1 : 0];
    this.input.saveInto(v);
    if (this.tr) this.tr.saveInto(v); else v.push(this.contact!.closed() ? 1 : 0);
    return v;
  }
  restore(s: any) {
    if (!this.ok || !Array.isArray(s) || s.length < 6) return;
    this.warned = s[0] !== 0;
    this.input.restoreFrom(s, 1);
    if (this.tr) this.tr.restoreFrom(s, 5); else this.contact!.setNow(s[5] !== 0);
  }
  takeDiags() { const d = this.diags; this.diags = []; return d; }
  extra() { return this.ok ? { state: this.on() ? 1 : 0 } : null; }
}

export const DEVICES: Record<string, DevCtor> = { ssr: Ssr };
export const DISCRETE: string[] = ['ssr'];
/** ssr.rs dc_info: the input pair and the output pair */
export function dcGroups(part: BscPart): number[][] | null {
  return part.type === 'ssr' ? [[0, 1], [2, 3]] : null;
}
