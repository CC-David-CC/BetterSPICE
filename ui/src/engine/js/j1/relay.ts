// relay and relay_latch: crates/bs-engine/src/devices/ext/relay.rs line for line (with F11's datasheet timing, c5d14298d).
// The coil is rcoil in series with L(a) = lcoil + (lcoil_closed - lcoil) a as a branch current (flux state L(a) i). Pick and
// drop are judged on the coil current with hysteresis (ipick = vpick / rcoil, idrop = vdrop / rcoil), the crossings located
// as events. The armature a (common.rs Armature) travels from 0 to 1 in t_up while picked and back in t_dn when dropped,
// t_up = t_op - lcoil / rcoil ln(vcoil / (vcoil - vpick)) (at least 0.1 t_op), t_dn = t_rel (latching: both t_up). A contact
// makes at the end of the travel that closes it (NO at a = 1, NC at a = 0) and breaks early in the travel that opens it (NC
// above 0.4, NO below 0.95); a relay with one contact form switches it at the travel ends both ways. Every closing bounces
// when bounce > 0. Latching: a coil current >= ipick drives the armature (single coil: its sign sets or resets; dual coil:
// the set or the reset coil), a drive that stops mid-travel finishes at the nearer end.
import type { BscPart } from '../../types';
import { Dev, nv, at, row, stG, stI, ag0, qhist, recState, type Ctx, type LteRec, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, has, Contact, CLed, eng } from './common';

const RELAY_VARIANTS = ['spdt', 'spst_no', 'spst_nc', 'dpst_no', 'dpdt', '4pdt', 'reed'];
const LATCH_VARIANTS = ['single_coil', 'single_coil_2p', 'dual_coil', 'dual_coil_2p'];
type Form = 'no' | 'nc' | 'co';
/** (form, poles, coils) */
function layout(kind: string, v: string | undefined): [Form, number, number] {
  if (kind === 'relay_latch') return v === 'single_coil_2p' ? ['co', 2, 1] : v === 'dual_coil' ? ['co', 1, 2] : v === 'dual_coil_2p' ? ['co', 2, 2] : ['co', 1, 1];
  switch (v) {
    case 'spst_no': case 'reed': return ['no', 1, 1];
    case 'spst_nc': return ['nc', 1, 1];
    case 'dpst_no': return ['no', 2, 1];
    case 'dpdt': return ['co', 2, 1];
    case '4pdt': return ['co', 4, 1];
    default: return ['co', 1, 1];
  }
}
function defaults(p: BscPart) {
  if (p.type === 'relay_latch') return { vcoil: 5, rcoil: 125, lcoil: 0.03, ron: 0.05, t_op: 3e-3, t_rel: 3e-3, imax: 2 };
  if (p.variant === 'reed') return { vcoil: 5, rcoil: 500, lcoil: 5e-3, ron: 0.15, t_op: 0.5e-3, t_rel: 0.1e-3, imax: 0.5 };
  return { vcoil: 5, rcoil: 70, lcoil: 0.05, ron: 0.05, t_op: 5e-3, t_rel: 3e-3, imax: 10 };
}
/** common.rs: NC contacts are closed while a < NC_LEVEL, NO contacts while a > NO_LEVEL; the overshoot of a breakpoint
 *  past a level; the contacts' edge time */
const NC_LEVEL = 0.4, NO_LEVEL = 0.95, OVER = 1e-7, T_EDGE = 1e-6;

/** common.rs Armature: the actuator position a in [0, 1], moving at 1 / t_up towards 1 or 1 / t_dn towards 0, piecewise
 *  linear in time (every level crossing is exact: a breakpoint) */
class Armature {
  t0 = 0; dir = 0; tUp: number; tDn: number;
  constructor(public a0: number, tUp: number, tDn: number) { this.tUp = Math.max(tUp, 1e-9); this.tDn = Math.max(tDn, 1e-9); }
  value(t: number) {
    const dt = Math.max(t - this.t0, 0);
    return this.dir === 1 ? Math.min(this.a0 + dt / this.tUp, 1) : this.dir === -1 ? Math.max(this.a0 - dt / this.tDn, 0) : this.a0;
  }
  drive(t: number, dir: number) { if (dir === this.dir) return; this.a0 = this.value(t); this.t0 = t; this.dir = dir; }
  setNow(a: number) { this.a0 = a; this.dir = 0; }
  moving(t: number) { const a = this.value(t); return (this.dir === 1 && a < 1) || (this.dir === -1 && a > 0); }
  timeTo(x: number) {
    if (this.dir === 1 && x > this.a0 && x <= 1) return this.t0 + (x - this.a0) * this.tUp;
    if (this.dir === -1 && x < this.a0 && x >= 0) return this.t0 + (this.a0 - x) * this.tDn;
    return Infinity;
  }
  nextBreakpoint(t: number) {
    if (this.dir === 0) return Infinity;
    const d = this.dir * OVER;
    let b = Infinity;
    for (const x of [NC_LEVEL + d, NO_LEVEL + d, 0, 1]) { const tx = this.timeTo(Math.min(Math.max(x, 0), 1)); if (tx > t && tx < b) b = tx; }
    return b;
  }
}

/** common.rs Coil: r in series with L as a branch current; the flux L i is the integration state (a changing L acts as
 *  d(L i) / dt), so the history is the flux of the accepted points, not L i of the present L */
class Coil {
  br = -1; q1 = 0; q2 = 0; c1 = 0;
  constructor(public a: number, public b: number, public r: number, public l: number) {}
  stampA(c: Ctx, l: number) {
    const br = this.br;
    at(c, row(this.a), br, 1); at(c, row(this.b), br, -1); at(c, br, row(this.a), 1); at(c, br, row(this.b), -1);
    // tiny series resistance keeps an ideal coil well posed at DC
    at(c, br, br, -(Math.max(this.r, 1e-6) + ag0(c) * l));
  }
  stampZ(c: Ctx) { c.z[this.br] += qhist(c, this.q1, this.q2, this.c1); }
  i(c: Ctx) { return c.x[this.br]; }
  accept(c: Ctx, l: number) {
    const f = l * c.x[this.br];
    if (c.dc) { this.q1 = f; this.q2 = f; this.c1 = 0; return; }
    this.c1 = ag0(c) * f + qhist(c, this.q1, this.q2, this.c1); this.q2 = this.q1; this.q1 = f;
  }
  rec(c: Ctx, o: LteRec, l: number) { const f = l * c.x[this.br]; recState(c, o, c.dc ? this.q1 : f, ag0(c) * f + qhist(c, this.q1, this.q2, this.c1), true); }
}

interface Pole { c: Contact; isNo: boolean; com: number; other: number }
type Kind = 'mono' | 'latch1' | 'latch2';
type Wd = { code: string; message: string; fix: string; severity: 'warning'; time: number };

class Relay extends Dev {
  spec: ParamSpec = {};
  perStep = true; nl = false; iter = false; rust = false;
  ok = true; kind: Kind = 'mono'; coils: Coil[] = []; lcExtra = 0; diode: CLed | null = null; poles: Pole[] = [];
  arm = new Armature(0, 1, 1); single = false; vcoil = 5; ipick = 0; idrop = 0; signed = false; bounce = 0; pulseMin = 10e-3; imax = 10; vmax = 250;
  energized = [0, 0]; pulseT0 = 0; pulseT1 = 0; pulseFrom = false; wantToggle: boolean | null = null; warned = [false, false, false, false];
  diags: Wd[] = [];
  built = false;
  setup() {
    const p = this.part, latch = p.type === 'relay_latch', allowed = latch ? LATCH_VARIANTS : RELAY_VARIANTS;
    const [form, npoles, ncoils] = layout(p.type, p.variant);
    const npins = 2 * ncoils + (form === 'co' ? 3 : 2) * npoles;
    this.ok = (p.variant === undefined || allowed.includes(p.variant)) && this.n.length === npins;
    if (!this.ok) {
      this.loadDiags = [{ code: 'E_MODEL', message: `The JS live engine has no model for ${p.type} variant ${p.variant} with ${this.n.length} pins (${this.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' }];
      this.open = true; this.nBranch = 0; return;
    }
    // a value set on a built relay rebuilds it with its state (live.rs set_param: an edit keeps save / restore; a latching
    // relay's `state` toggles it like the test lever)
    const prev = this.built ? this.save() : null, prevEnd = this.built ? this.arm.value(this.arm.t0 + 1e6) >= 0.5 : false, prevCoils = this.coils;
    this.kind = !latch ? 'mono' : ncoils === 2 ? 'latch2' : 'latch1';
    const d = defaults(p);
    const vcoil = num(p, 'vcoil', d.vcoil), rcoil = num(p, 'rcoil', d.rcoil);
    // the coil is copper: its resistance at the coil temperature; the pick-up and drop-out currents stay the datasheet's
    const rcoilHot = has(p, 'tc_coil') ? rcoil * (1 + num(p, 'tc_coil', 0) * (num(p, 'temp', 25) - num(p, 'tnom', 25))) : rcoil;
    const lcoil = num(p, 'lcoil', d.lcoil), lcc = latch ? lcoil : num(p, 'lcoil_closed', 1.5 * lcoil);
    const vpick = num(p, 'vpick', 0.75 * vcoil), vdrop = latch ? 0 : num(p, 'vdrop', 0.1 * vcoil);
    const ron = num(p, 'ron', d.ron), roff = num(p, 'roff', 1e9), tOp = num(p, 't_op', d.t_op), tRel = latch ? tOp : num(p, 't_rel', d.t_rel);
    // datasheet operate time = the coil current's rise to ipick at rated voltage + the armature's travel
    const tRise = lcoil <= 0 ? 0 : vpick < vcoil ? lcoil / rcoil * Math.log(vcoil / (vcoil - vpick)) : Infinity;
    const tUp = Math.max(tOp - tRise, 0.1 * tOp), tDn = latch ? tUp : tRel;
    const state0 = num(p, 'state', 0) >= 0.5, a0 = state0 ? 1 : 0;
    this.coils = [new Coil(this.n[0], this.n[1], rcoilHot, lcoil)];
    if (ncoils === 2) this.coils.push(new Coil(this.n[2], this.n[3], rcoilHot, lcoil));
    this.nBranch = this.coils.length;
    const withDiode = !latch && num(p, 'diode', 0) >= 0.5;
    // suppression diode: anode coil-, cathode coil+ (is 1e-12, n 1.8)
    this.diode = withDiode ? new CLed(this.n[1], this.n[0], 1e-12, 1.8) : null;
    this.nl = this.iter = this.rust = withDiode;
    const per = form === 'co' ? 3 : 2;
    this.poles = [];
    for (let k = 0; k < npoles; k++) {
      const com = 2 * ncoils + per * k;
      const mk = (o: number, isNo: boolean): Pole => ({ c: new Contact(this.n[com], this.n[o], ron, roff, T_EDGE, isNo ? a0 > NO_LEVEL : a0 < NC_LEVEL), isNo, com, other: o });
      if (form === 'no') this.poles.push(mk(com + 1, true));
      else if (form === 'nc') this.poles.push(mk(com + 1, false));
      else { this.poles.push(mk(com + 1, true)); this.poles.push(mk(com + 2, false)); }
    }
    this.lcExtra = lcc - lcoil;
    this.arm = new Armature(a0, tUp, tDn);
    this.single = form !== 'co';
    this.vcoil = vcoil; this.ipick = vpick / rcoil; this.idrop = vdrop / rcoil;
    this.signed = this.kind === 'latch2' || withDiode || (!latch && num(p, 'polar', 0) >= 0.5);
    this.bounce = num(p, 'bounce', 0); this.pulseMin = num(p, 'pulse_min', 10e-3); this.imax = num(p, 'imax', d.imax); this.vmax = num(p, 'vmax', 250);
    this.energized = [0, 0]; this.pulseT0 = 0; this.pulseT1 = 0; this.pulseFrom = state0; this.wantToggle = null; this.warned = [false, false, false, false];
    if (prev) {
      // the coils' flux history goes on (the engine keeps every node and branch value over a set value)
      this.coils.forEach((c, k) => { const o = prevCoils[k]; if (o) { c.q1 = o.q1; c.q2 = o.q2; c.c1 = o.c1; } });
      this.restore(prev);
      if (this.kind !== 'mono' && state0 !== prevEnd) this.wantToggle = state0;
    }
    this.built = true;
  }
  /** the coils' branch rows follow from br (set by the engine after setup) */
  wire() { this.coils.forEach((c, k) => { c.br = this.br + k; }); }
  /** the hysteretic coil class at current i given the previous one */
  cls(i0: number, prev: number) {
    const i = this.signed ? Math.max(i0, 0) : i0, a = Math.abs(i), s = i >= 0 ? 1 : -1;
    if (a >= this.ipick) return s;
    if (a <= this.idrop || this.kind !== 'mono') return 0;
    if (prev !== 0 && s !== prev) return 0;
    return prev;
  }
  driveDir(aNow: number) {
    if (this.kind === 'mono') return this.energized[0] !== 0 ? 1 : -1;
    if (this.kind === 'latch1') return this.energized[0] === 0 ? (aNow >= 0.5 ? 1 : -1) : this.energized[0];
    const s = this.energized[0] !== 0, r = this.energized[1] !== 0;
    return s && r ? 0 : s ? 1 : r ? -1 : aNow >= 0.5 ? 1 : -1;
  }
  driven() { return this.energized.some(e => e !== 0); }
  /** the contacts follow the armature at t (at once when `now`) */
  syncContacts(t: number, now: boolean) {
    const a = this.arm.value(t);
    let ch = false;
    const [noBreak, ncBreak] = this.single ? [0, 1] : [NO_LEVEL, NC_LEVEL];
    for (const p of this.poles) {
      const cl = p.c.closed();
      const want = p.isNo ? (cl ? a > (noBreak > 0 ? noBreak - 1e-9 : 1e-9) : a > 1 - 1e-9) : (cl ? a < ncBreak - 1e-9 : a < 1e-9);
      if (now) { if (want !== cl) ch = true; p.c.setNow(want); }
      else if (want !== cl) { p.c.go(t, want, want ? this.bounce : 0); ch = true; }
    }
    return ch;
  }
  checkRatings(c: Ctx) {
    const t = c.t;
    if (!this.warned[0]) {
      for (const co of this.coils) {
        const v = Math.abs(nv(c, co.a) - nv(c, co.b));
        if (v > 1.5 * this.vcoil) {
          this.warned[0] = true;
          this.diags.push({ code: 'W_RATING', message: `${this.id} coil voltage ${eng(v, 'V')} exceeds 1.5 x vcoil = ${eng(1.5 * this.vcoil, 'V')}.`, fix: `Drive ${this.id} with about ${eng(this.vcoil, 'V')} or pick a coil rated for the supply.`, severity: 'warning', time: t });
          break;
        }
      }
    }
    if (!this.warned[1]) {
      for (const p of this.poles) {
        const va = nv(c, p.c.a), i = Math.abs((va - nv(c, p.c.b)) * p.c.gx(t, va)[0]);
        if (i > this.imax) { this.warned[1] = true; this.diags.push(rating(this.id, 'contact current', i, 'A', 'imax', this.imax, t)); break; }
      }
    }
    if (!this.warned[2] && this.kind === 'mono') {
      for (const p of this.poles) {
        if (p.c.closed()) continue;
        const v = Math.abs(nv(c, p.c.a) - nv(c, p.c.b));
        if (v > this.vmax) { this.warned[2] = true; this.diags.push(rating(this.id, 'contact voltage', v, 'V', 'vmax', this.vmax, t)); break; }
      }
    }
  }
  lAt(t: number) { return this.lcExtra !== 0 ? this.lcExtra * this.arm.value(t) : 0; }
  stampA(c: Ctx) {
    if (!this.ok) return;
    if (this.coils[0].br < 0) this.wire();
    const extra = this.lAt(c.t);
    for (const co of this.coils) co.stampA(c, co.l + extra);
    for (const p of this.poles) p.c.stamp(c);
  }
  stampZ(c: Ctx) { if (this.ok) for (const co of this.coils) co.stampZ(c); }
  stampNL(c: Ctx) { if (this.diode) this.diode.stamp(c); }
  limitLoad(c: Ctx, _pred: boolean) { return this.diode ? this.diode.limit(c) : false; }
  converged(c: Ctx) { return this.diode ? this.diode.converged(c) : true; }
  event(c: Ctx) {
    if (!this.ok || c.dc) return false;
    if (this.coils[0].br < 0) this.wire();
    return this.coils.some((co, k) => this.cls(co.i(c), this.energized[k]) !== this.energized[k]);
  }
  accept(c: Ctx) {
    if (!this.ok) return;
    if (this.coils[0].br < 0) this.wire();
    const t = c.t, dc = !!c.dc;
    // the flux states at the solution, with the inductance the step's load used
    const lx = this.lAt(t);
    for (const co of this.coils) co.accept(c, co.l + lx);
    // ratings at the solution just accepted (before any contact moves)
    this.checkRatings(c);
    let changed = false;
    const wasDriven = this.driven();
    this.coils.forEach((co, k) => { const cl = this.cls(co.i(c), this.energized[k]); if (cl !== this.energized[k]) { this.energized[k] = cl; changed = true; } });
    if (this.wantToggle !== null) {
      // test lever: move at once
      const st = this.wantToggle; this.wantToggle = null;
      this.arm.setNow(st ? 1 : 0); this.pulseFrom = st; changed = true;
    }
    if (changed) {
      const both = this.kind === 'latch2' && this.energized[0] !== 0 && this.energized[1] !== 0;
      if (both && !this.warned[3]) {
        this.warned[3] = true;
        this.diags.push({ code: 'W_LATCH_BOTH', message: `Both coils of ${this.id} are energised at t = ${eng(t, 's')}. The armature does not move.`, fix: `Drive only one coil of ${this.id} at a time.`, severity: 'warning', time: t });
      } else if (!both) this.warned[3] = false;
      const dir = this.driveDir(this.arm.value(t));
      if (dc) {
        const aEnd = dir === 1 ? 1 : dir === -1 ? 0 : this.arm.value(t);
        this.arm.setNow(aEnd); this.pulseFrom = aEnd >= 0.5;
      } else {
        if (!wasDriven && this.driven()) { this.pulseT0 = t; if (!this.arm.moving(t)) this.pulseFrom = this.arm.value(t) >= 0.5; }
        if (wasDriven && !this.driven()) this.pulseT1 = t;
        this.arm.drive(t, dir);
      }
    }
    if (this.kind !== 'mono' && !dc && !this.driven() && !this.arm.moving(t)) {
      const st = this.arm.value(t) >= 0.5;
      if (st !== this.pulseFrom) {
        this.pulseFrom = st;
        const w = this.pulseT1 - this.pulseT0;
        if (w < this.pulseMin) {
          const what = st ? 'set' : 'reset';
          this.diags.push({ code: 'W_LATCH_MARGIN', message: `${this.id} ${what} on a ${eng(w, 's')} pulse. Datasheet minimum is ${eng(this.pulseMin, 's')}.`, fix: `Make the ${what} pulse of ${this.id} at least ${eng(this.pulseMin, 's')} long.`, severity: 'warning', time: t });
        }
      }
    }
    if (this.syncContacts(t, dc)) changed = true;
    for (const p of this.poles) if (p.c.accept(t)) changed = true;
    if (changed) { this.changed = true; }
    this.pins(c);
  }
  lte(c: Ctx, o: LteRec) {
    if (!this.ok) return;
    if (this.coils[0].br < 0) this.wire();
    const lx = this.lAt(c.t);
    for (const co of this.coils) co.rec(c, o, co.l + lx);
  }
  pins(c: Ctx) {
    const out = this.n.map(() => 0);
    this.coils.forEach((co, k) => { const i = co.i(c); out[2 * k] += i; out[2 * k + 1] -= i; });
    this.iCoil = this.coils[0].i(c);
    if (this.diode) { const i = this.diode.current(c); out[1] += i; out[0] -= i; }
    for (const p of this.poles) { const i = p.c.current(c); out[p.com] += i; out[p.other] -= i; }
    this.pinI = out;
  }
  nextBreakpoint(t: number) {
    let b = this.arm.nextBreakpoint(t);
    for (const p of this.poles) b = Math.min(b, p.c.nextBreakpoint(t));
    return b;
  }
  uiState() { const no = this.poles.find(p => p.isNo); return no ? +no.c.closed() : +!this.poles[0].c.closed(); }
  iCoil = 0;
  extra() { return this.ok ? { state: this.uiState(), a: this.arm.value(this.poles[0]?.c.tAcc ?? 0), i_coil: this.iCoil } : null; }
  save() { return this.ok ? [this.arm.a0, this.arm.t0, this.arm.dir, this.energized[0], this.energized[1]] : null; }
  restore(s: any) {
    if (!this.ok || !Array.isArray(s) || s.length < 5) return;
    this.arm.a0 = s[0]; this.arm.t0 = s[1]; this.arm.dir = s[2]; this.energized = [s[3], s[4]];
    this.syncContacts(this.arm.t0, true);
  }
  /** a turned-down step goes back to the suppression diode's load point (the relay's state changes only at accept) */
  snap() { return this.diode ? this.diode.vd : 0; }
  unsnap(s: any) { if (this.diode) this.diode.vd = s; }
  takeDiags() { const d = this.diags; this.diags = []; return d; }
}
/** common.rs rating: W_RATING */
function rating(id: string, what: string, value: number, unit: string, key: string, limit: number, t: number): Wd {
  return { code: 'W_RATING', message: `${id} ${what} ${eng(value, unit)} exceeds ${key} = ${eng(limit, unit)}.`, fix: `Reduce the ${what} of ${id} or pick a part with a higher ${key}.`, severity: 'warning', time: t };
}

export const DEVICES: Record<string, DevCtor> = { relay: Relay, relay_latch: Relay };
export const DISCRETE = ['relay', 'relay_latch'];
/** relay.rs dc_info: each coil's two pins, each pole's pins */
export function dcGroups(part: BscPart): number[][] | null {
  if (part.type !== 'relay' && part.type !== 'relay_latch') return null;
  const n = part.pins.length, [form, poles, coils] = layout(part.type, part.variant);
  const g = [[0, 1]];
  if (coils === 2) g.push([2, 3]);
  const per = form === 'co' ? 3 : 2;
  for (let k = 0; k < poles; k++) { const s = 2 * coils + per * k; if (s + per <= n) g.push(Array.from({ length: per }, (_, i) => s + i)); }
  return g;
}
