// encoder and solenoid: crates/bs-engine/src/devices/ext/mech.rs Encoder and Solenoid line for line.
// - encoder (3pin: A C B, 5pin: and the push switch S1 S2): two common.rs Contacts A-C and B-C (ron / roff over T_EDGE)
//   follow the shaft in quadrature, the position in electrical cycles e(t) = e0 + rate (t - t0) towards e1, ppr cycles per
//   turn; rpm spins it, a new pos turns it there one detent per 20 ms; every quarter-cycle boundary is a breakpoint, a
//   contact that closes bounces for `bounce`. A value set while running is Encoder::update (pos, rpm, bounce, push).
// - solenoid (+ -): a coil r with the flux L(x) i, L = l_out + (l_in - l_out) x / stroke, x the armature extrapolated
//   linearly inside a step; the armature moves between accepted points under 0.5 i^2 dL/dx against a spring set by i_pull and
//   i_release (semi-implicit Euler in sub-steps of t_move / 100, exact end stops), its mass from t_move at rated current; the
//   start of a stroke is located as an event, the step is t_move / 100 while it moves.
import type { BscPart } from '../../types';
import { Dev, at, row, ag0, qhist, recState, type Ctx, type LteRec, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, Contact } from '../j1/common';

/** mech.rs solenoid_travel, operation for operation: the plunger's travel time at rated voltage for mass m, from the
 *  current reaching i_pull to full stroke (RK4 on the flux linkage, x and v; 4000 steps of t_hint). NaN: never arrives. */
export function solenoidTravel(vr: number, r: number, stroke: number, lOut: number, dl: number, ip: number, f0: number, k: number, m: number, tHint: number): number {
  const h = tHint / 4000;
  const f = (s: number[]) => { const i = s[0] / (lOut + dl * s[1]); return [vr - r * i, s[2], (0.5 * i * i * dl - (f0 + k * s[1])) / m]; };
  let s = [lOut * ip, 0, 0], t = 0;
  for (let n = 0; n < 400000; n++) {
    const k1 = f(s);
    const a = (d: number[], c: number) => [s[0] + c * d[0], s[1] + c * d[1], s[2] + c * d[2]];
    const k2 = f(a(k1, 0.5 * h)), k3 = f(a(k2, 0.5 * h)), k4 = f(a(k3, h));
    const nx = [0, 1, 2].map(j => s[j] + h / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
    if (nx[1] >= stroke) return t + h * (stroke - s[1]) / (nx[1] - s[1]);
    if (nx[1] < 0) return NaN;
    s = nx; t += h;
  }
  return NaN;
}
/** mech.rs solenoid_mass: the mass whose travel at rated voltage takes t_move (m <- m (t_move / T)^2), m0 if it never arrives. */
export function solenoidMass(vr: number, r: number, stroke: number, lOut: number, dl: number, ip: number, f0: number, k: number, tMove: number, m0: number): number {
  let m = m0;
  for (let n = 0; n < 40; n++) {
    const t = solenoidTravel(vr, r, stroke, lOut, dl, ip, f0, k, m, tMove);
    if (!(Number.isFinite(t) && t > 0)) return m0;
    const q = tMove / t;
    m *= q * q;
    if (Math.abs(q - 1) < 1e-9) break;
  }
  return m;
}

const ENC_VARIANTS = ['3pin', '5pin'];
const SOL_VARIANTS = ['pull', 'push', 'valve', 'lock'];
/** common.rs T_EDGE: a contact moves over 1 us */
const T_EDGE = 1e-6;
/** one detent click takes 20 ms */
const T_CLICK = 20e-3;
const variantErr = (id: string, kind: string, v: string, allowed: string[]) => ({ code: 'E_PARAM', message: `${id} (${kind}) variant ${v} is unknown. Allowed values: ${allowed.join(', ')}.`, fix: `Set ${id} variant to one of ${allowed.join(', ')}.`, severity: 'error' as const });
const noModel = (d: Dev) => ({ code: 'E_MODEL', message: `The JS live engine has no model for ${d.part.type} variant ${d.part.variant} with ${d.n.length} pins (${d.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' as const });

class Encoder extends Dev {
  spec: ParamSpec = {};
  perStep = true;
  ok = true; built = false;
  a = new Contact(0, 0, 2, 1e9, T_EDGE, false); b = new Contact(0, 0, 2, 1e9, T_EDGE, false); push: Contact | null = null;
  e0 = 0; t0 = 0; rate = 0; e1 = 0; cpd = 1; ppr = 20; bounce = 0; pos = 0; want: number | null = null; wantPush: boolean | null = null; tAcc = 0;
  setup() {
    const p = this.part, v = p.variant, n = this.n;
    if (v !== undefined && !ENC_VARIANTS.includes(v)) { this.ok = false; this.loadDiags = [variantErr(this.id, 'encoder', v, ENC_VARIANTS)]; this.open = true; return; }
    this.ok = this.n.length === (v === '5pin' ? 5 : 3);
    if (!this.ok) { this.loadDiags = [noModel(this)]; this.open = true; return; }
    if (this.built) { this.applyUpdate(p); return; }
    const ron = num(p, 'ron', 2), roff = num(p, 'roff', 1e9);
    this.cpd = num(p, 'ppr', 20) / num(p, 'detents', 20);
    this.pos = num(p, 'pos', 0);
    const e = this.pos * this.cpd, rpm = num(p, 'rpm', 0);
    this.rate = rpm / 60 * num(p, 'ppr', 20);
    const [ca, cb] = Encoder.closedAt(e);
    this.push = v === '5pin' ? new Contact(n[3], n[4], ron, roff, T_EDGE, num(p, 'push', 0) >= 0.5) : null;
    this.a = new Contact(n[0], n[1], ron, roff, T_EDGE, ca);
    this.b = new Contact(n[2], n[1], ron, roff, T_EDGE, cb);
    this.e0 = e; this.t0 = 0; this.e1 = this.rate !== 0 ? Infinity : e;
    this.ppr = num(p, 'ppr', 20); this.bounce = num(p, 'bounce', 0); this.want = null; this.wantPush = null; this.tAcc = 0;
    this.built = true;
  }
  /** Encoder::update: a new pos turns the shaft there, rpm spins or stops it, bounce, the push switch */
  applyUpdate(p: BscPart) {
    const pos = num(p, 'pos', 0);
    if (pos !== this.pos) { this.pos = pos; this.want = pos; }
    const rpm = num(p, 'rpm', 0), rate = rpm / 60 * this.ppr, spinning = !Number.isFinite(this.e1);
    if (rpm !== 0 && (!spinning || Math.abs(rate - this.rate) > 1e-12)) {
      const e = this.eAt(this.tAcc);
      this.e0 = e; this.t0 = this.tAcc; this.rate = rate; this.e1 = Infinity;
    } else if (rpm === 0 && spinning) {
      const e = this.eAt(this.tAcc);
      this.e0 = e; this.e1 = e; this.rate = 0;
    }
    this.bounce = num(p, 'bounce', 0);
    if (this.push) this.wantPush = num(p, 'push', 0) >= 0.5;
  }
  /** (A-C closed, B-C closed) at electrical position e (cycles) */
  static closedAt(e: number): [boolean, boolean] {
    const ph = e - Math.floor(e), fa = ph >= 0.25 && ph < 0.75;
    const pb = (ph - 0.25) - Math.floor(ph - 0.25), fb = pb >= 0.25 && pb < 0.75;
    return [fa, fb];
  }
  eAt(t: number) {
    const e = this.e0 + this.rate * Math.max(t - this.t0, 0);
    if (Number.isFinite(this.e1)) return this.rate > 0 ? Math.min(e, this.e1) : this.rate < 0 ? Math.max(e, this.e1) : this.e1;
    return e;
  }
  stampA(c: Ctx) { if (this.ok) { this.a.stamp(c); this.b.stamp(c); this.push?.stamp(c); } }
  accept(c: Ctx) {
    if (!this.ok) return;
    const t = c.t;
    this.tAcc = t;
    let ch = false;
    if (this.want !== null) {
      const p = this.want; this.want = null;
      const e = this.eAt(t), target = p * this.cpd;
      this.e0 = e; this.t0 = t; this.e1 = target;
      const clicks = Math.max(Math.abs((target - e) / this.cpd), 1e-9);
      this.rate = (target - e) / (clicks * T_CLICK);
      ch = true;
    }
    if (this.wantPush !== null && this.push) { const v = this.wantPush; this.push.go(t, v, v ? this.bounce : 0); ch = true; }
    this.wantPush = null;
    // e slightly ahead so a contact flips on the breakpoint that reaches its edge
    const [fa, fb] = Encoder.closedAt(this.eAt(t + 1e-12));
    for (const [k, f] of [[this.a, fa], [this.b, fb]] as [Contact, boolean][]) {
      if (k.closed() !== f) { if (c.dc) k.setNow(f); else k.go(t, f, f ? this.bounce : 0); ch = true; }
    }
    if (this.a.accept(t)) ch = true;
    if (this.b.accept(t)) ch = true;
    if (this.push && this.push.accept(t)) ch = true;
    if (ch) { this.changed = true; this.matrixChanged = true; }
    const ia = this.a.current(c), ib = this.b.current(c), out = this.n.map(() => 0);
    out[0] = ia; out[2] = ib; out[1] = -ia - ib;
    if (this.push) { const i = this.push.current(c); out[3] = i; out[4] = -i; }
    this.pinI = out;
  }
  nextBreakpoint(t: number) {
    if (!this.ok) return Infinity;
    let b = Math.min(this.a.nextBreakpoint(t), this.b.nextBreakpoint(t));
    if (this.push) b = Math.min(b, this.push.nextBreakpoint(t));
    if (this.rate !== 0) {
      const e = this.eAt(t), moving = !Number.isFinite(this.e1) || Math.abs(this.e1 - e) > 1e-12;
      if (moving) {
        // the next quarter-cycle boundary in the direction of motion
        const q = 4 * e;
        let nb = (this.rate > 0 ? Math.floor(q + 1e-9) + 1 : Math.ceil(q - 1e-9) - 1) / 4;
        if (Number.isFinite(this.e1)) nb = this.rate > 0 ? Math.min(nb, this.e1) : Math.max(nb, this.e1);
        const tb = this.t0 + (nb - this.e0) / this.rate;
        if (tb > t) b = Math.min(b, tb);
      }
    }
    return b;
  }
  extra() { return this.ok ? { pos: this.pos, angle: this.eAt(this.tAcc) * 360 / this.ppr } : null; }
  /** the contacts and the shaft change only at accepted points: nothing for a turned-down step to undo */
  snap(): any { return undefined; }
  unsnap(_s: any) {}
}

class Solenoid extends Dev {
  spec: ParamSpec = {};
  perStep = true; nBranch = 1;
  ok = true; built = false;
  r = 24; stroke = 5e-3; lOut = 20e-3; dl = 8; f0 = 0; k = 0; m = 1; x = 0; v = 0; tAcc = 0; tMove = 10e-3;
  q1 = 0; q2 = 0; c1 = 0;
  setup() {
    const p = this.part, v = p.variant;
    if (v !== undefined && !SOL_VARIANTS.includes(v)) { this.ok = false; this.loadDiags = [variantErr(this.id, 'solenoid', v, SOL_VARIANTS)]; this.open = true; this.nBranch = 0; return; }
    this.ok = this.n.length === 2;
    if (!this.ok) { this.loadDiags = [noModel(this)]; this.open = true; this.nBranch = 0; return; }
    // a value set on a built part rebuilds it with its state (live.rs set_param: Solenoid has no update)
    const prev = this.built ? this.save() : null;
    const vr = num(p, 'v_rated', 12), r = num(p, 'r', 24), stroke = num(p, 'stroke', 5e-3);
    const lOut = num(p, 'l_out', 20e-3), lIn = num(p, 'l_in', 60e-3), dl = (lIn - lOut) / stroke;
    const ip = num(p, 'i_pull', 0.7 * vr / r), ir = num(p, 'i_release', 0.3 * vr / r);
    const f0 = 0.5 * ip * ip * dl, k = (0.5 * ir * ir * dl - f0) / stroke, iR = vr / r;
    const fnet = Math.max(0.5 * iR * iR * dl - f0, 1e-9), tMove = num(p, 't_move', 10e-3);
    Object.assign(this, { r, stroke, lOut, dl, f0, k, m: solenoidMass(vr, r, stroke, lOut, dl, ip, f0, k, tMove, fnet * tMove * tMove / (2 * stroke)), x: 0, v: 0, tAcc: 0, tMove });
    if (prev) this.restore(prev);
    this.built = true;
  }
  xAt(t: number) { return Math.min(Math.max(this.x + this.v * Math.max(t - this.tAcc, 0), 0), this.stroke); }
  force(i: number, x: number) { return 0.5 * i * i * this.dl - (this.f0 + this.k * x); }
  l(t: number) { return this.lOut + this.dl * this.xAt(t); }
  i(c: Ctx) { return c.x[this.br]; }
  stampA(c: Ctx) {
    if (!this.ok) return;
    const br = this.br, a = row(this.n[0]), b = row(this.n[1]);
    at(c, a, br, 1); at(c, b, br, -1); at(c, br, a, 1); at(c, br, b, -1);
    // tiny series resistance keeps an ideal coil well posed at DC
    at(c, br, br, -(Math.max(this.r, 1e-6) + ag0(c) * this.l(c.t)));
  }
  stampZ(c: Ctx) { if (this.ok) c.z[this.br] += qhist(c, this.q1, this.q2, this.c1); }
  event(c: Ctx) {
    // a stroke starts inside the step: land on its start (the step is not limited at rest)
    if (!this.ok || c.dc || this.v !== 0) return false;
    const i = this.i(c);
    return (this.x <= 0 && this.force(i, 0) > 0) || (this.x >= this.stroke && this.force(i, this.stroke) < 0);
  }
  accept(c: Ctx) {
    if (!this.ok) return;
    const i = this.i(c), h = c.t - (c.tp ?? c.t);
    // the coil's flux history at the inductance of this step (the armature extrapolated to its end)
    const f = this.l(c.t) * i;
    if (c.dc) { this.q1 = f; this.q2 = f; this.c1 = 0; }
    else { this.c1 = ag0(c) * f + qhist(c, this.q1, this.q2, this.c1); this.q2 = this.q1; this.q1 = f; }
    if (c.dc) {
      // steady state: in when the magnet beats the spring at either end
      const fOut = this.force(i, 0), fIn = this.force(i, this.stroke);
      this.x = fOut > 0 || (this.x >= this.stroke && fIn > 0) ? this.stroke : 0;
      this.v = 0;
    } else if (h > 0) {
      // the step that starts a stroke can be long: the armature in sub-steps of t_move / 100 (at most 200)
      const nn = Math.min(Math.max(Math.ceil(h / (this.tMove / 100)), 1), 200), dt = h / nn;
      let x = this.x, v = this.v;
      for (let q = 0; q < nn; q++) {
        const fo = this.force(i, x);
        v += fo / this.m * dt;
        x += v * dt;
        if (x <= 0) { x = 0; v = Math.max(v, 0); if (fo <= 0) v = 0; }
        if (x >= this.stroke) { x = this.stroke; if (v > 0) v = 0; }
      }
      this.x = x; this.v = v;
    }
    this.tAcc = c.t;
    this.pinI = [i, -i];
  }
  /** the coil current at the last accepted point (the pull readout) */
  get iNow() { return this.pinI[0] ?? 0; }
  lte(c: Ctx, o: LteRec) { if (this.ok) { const f = this.l(c.t) * this.i(c); recState(c, o, c.dc ? this.q1 : f, ag0(c) * f + qhist(c, this.q1, this.q2, this.c1), true); } }
  /** mech.rs step_limit: the stroke resolved while the armature moves, the circuit's step at an end stop */
  maxStep() { return this.ok && (this.v !== 0 || (this.x > 0 && this.x < this.stroke)) ? this.tMove / 100 : Infinity; }
  extra() { return this.ok ? { x: this.x * 1e3, state: this.x > 0.5 * this.stroke ? 1 : 0, force: 0.5 * this.iNow * this.iNow * this.dl, speed: this.v } : null; }
  save() { return this.ok ? [this.x, this.v, this.tAcc] : null; }
  restore(s: any) { if (this.ok && Array.isArray(s) && s.length >= 3) { this.x = s[0]; this.v = s[1]; this.tAcc = s[2]; } }
  snap(): any { return undefined; }
  unsnap(_s: any) {}
}

export const DEVICES: Record<string, DevCtor> = { encoder: Encoder, solenoid: Solenoid };
export const DISCRETE = ['encoder', 'solenoid'];
/** mech.rs dc_info: the solenoid's two pins, every encoder pin */
export function dcGroups(part: BscPart): number[][] | null {
  if (part.type === 'solenoid') return [[0, 1]];
  if (part.type === 'encoder') return [Array.from({ length: part.pins.length }, (_, k) => k)];
  return null;
}
