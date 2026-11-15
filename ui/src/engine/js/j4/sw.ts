// sw: mechanical switches, crates/bs-engine/src/devices/ext/switch.rs line for line. `state` is the lever position:
// spst / dpst 1 = closed, spdt / toggle / slide / dpdt 0 = com-a and 1 = com-b, push_no / push_nc / tact4 / micro 1 = pressed
// (`pressed` is the alias while `state` is not set), reed 1 = magnet present (or b_field >= b_close, released below
// 0.6 b_close), dipN bit k = switch k + 1 on, rotary 0 .. positions - 1 joins com to p(state + 1). A value set while running
// (Sw::update) applies at the next accepted point: contacts that open start at once, on spdt / dpdt / rotary transfers the
// closing contact starts t_break later (break before make). Every closing bounces for `bounce` seconds. The contacts are
// common.rs Contact (log-linear in R over T_EDGE = 1 us, exact breakpoints at both ends). W_RATING once when a contact's
// current is above imax.
import type { BscPart } from '../../types';
import { Dev, nv, type Ctx, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, has, Contact } from '../j1/common';
import { rating, type Wd } from './bcommon';

const VARIANTS = ['spst', 'spdt', 'toggle', 'slide', 'dpst', 'dpdt', 'push_no', 'push_nc', 'tact4', 'micro', 'reed', 'dip1', 'dip2', 'dip3', 'dip4',
  'dip5', 'dip6', 'dip7', 'dip8', 'dip9', 'dip10', 'rotary'];
const T_EDGE = 1e-6;

/** switch.rs dip_n */
function dipN(v: string | undefined): number | null {
  if (v === undefined || !v.startsWith('dip')) return null;
  const s = v.slice(3);
  if (!/^\+?[0-9]+$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= 10 ? n : null;
}
/** switch.rs pin_names: the pin count of a variant */
function pinCount(v: string | undefined): number {
  const d = dipN(v);
  if (d !== null) return 2 * d;
  switch (v) {
    case 'spdt': case 'toggle': case 'slide': case 'micro': return 3;
    case 'dpst': case 'tact4': return 4;
    case 'dpdt': return 6;
    case 'rotary': return 9;
    default: return 2;
  }
}
/** switch.rs positions: the number of lever states */
function positions(p: BscPart): number {
  const d = dipN(p.variant);
  if (d !== null) return 2 ** d;
  if (p.variant === 'rotary') { const x = num(p, 'positions', 8); return Number.isNaN(x) ? 2 : Math.min(Math.max(Math.round(x), 2), 8); }
  return 2;
}
/** f64 as u32: NaN 0, saturating */
const u32 = (x: number) => (Number.isNaN(x) ? 0 : Math.min(Math.max(Math.trunc(x), 0), 4294967295));
/** switch.rs read_state */
function readState(p: BscPart, momentary: boolean) {
  const s = momentary && !has(p, 'state') ? num(p, 'pressed', 0) : num(p, 'state', 0);
  // f64::round: half away from zero (the value is at least 0 here)
  return u32(Math.round(Math.max(s, 0)));
}

/** switch.rs Rule: closed when bit k of the state is set, when the state equals v, or always (tact4's internal joins) */
type Rule = { k: 'bit'; b: number } | { k: 'eq'; v: number } | { k: 'on' };
const closedBy = (r: Rule, s: number) => (r.k === 'bit' ? ((s >>> r.b) & 1) === 1 : r.k === 'eq' ? s === r.v : true);
interface Pole { c: Contact; rule: Rule; a: number; b: number }

class Sw extends Dev {
  spec: ParamSpec = {};
  perStep = true;
  ok = true; built = false; variant: string | undefined = undefined;
  poles: Pole[] = []; momentary = false; reed = false; bClose = 1e-3; magnet = false; state = 0; want = 0;
  tBreak = 0; bounce = 0; imax = 3; width = 1; warned = false;
  diags: Wd[] = [];
  setup() {
    const p = this.part, v = p.variant;
    this.loadDiags = [];
    if (v !== undefined && !VARIANTS.includes(v)) {
      this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} (sw) variant ${v} is unknown. Allowed values: ${VARIANTS.join(', ')}.`, fix: `Set ${this.id} variant to one of ${VARIANTS.join(', ')}.` }];
      this.ok = false; this.open = true; return;
    }
    if (this.n.length !== pinCount(v)) {
      this.loadDiags = [{ code: 'E_MODEL', message: `The JS live engine has no model for sw variant ${v ?? 'spst'} with ${this.n.length} pins (${this.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' }];
      this.ok = false; this.open = true; return;
    }
    // a value set on a built switch is Sw::update: the lever (or the magnet with its hysteresis), bounce, ron / roff; the
    // contacts keep where they are and the change applies at the next accepted point
    if (this.built && this.ok && this.variant === v) { this.applyUpdate(p); return; }
    this.ok = true; this.variant = v;
    const n = this.n, nn = n.length;
    this.momentary = v === 'push_no' || v === 'push_nc' || v === 'tact4' || v === 'micro';
    this.reed = v === 'reed';
    const lever = readState(p, this.momentary);
    const ron = num(p, 'ron', 0.02), roff = num(p, 'roff', 1e9);
    const list: [number, number, Rule][] = [];
    let transfer = false;
    const dn = dipN(v);
    if (dn !== null) {
      for (let k = 0; k < Math.floor(nn / 2); k++) list.push([2 * k, 2 * k + 1, { k: 'bit', b: k }]);
    } else {
      switch (v) {
        case 'spdt': case 'toggle': case 'slide': case 'micro':
          list.push([0, 1, { k: 'eq', v: 0 }], [0, 2, { k: 'eq', v: 1 }]); transfer = true; break;
        case 'dpst': list.push([0, 1, { k: 'bit', b: 0 }], [2, 3, { k: 'bit', b: 0 }]); break;
        case 'dpdt':
          list.push([0, 1, { k: 'eq', v: 0 }], [0, 2, { k: 'eq', v: 1 }], [3, 4, { k: 'eq', v: 0 }], [3, 5, { k: 'eq', v: 1 }]); transfer = true; break;
        case 'push_nc': list.push([0, 1, { k: 'eq', v: 0 }]); break;
        case 'tact4': list.push([0, 1, { k: 'on' }], [2, 3, { k: 'on' }], [0, 2, { k: 'bit', b: 0 }]); break;
        case 'rotary': {
          const np = positions(p);
          for (let k = 1; k < Math.min(nn, np + 1); k++) list.push([0, k, { k: 'eq', v: k - 1 }]);
          transfer = true; break;
        }
        default: list.push([0, 1, { k: 'bit', b: 0 }]);
      }
    }
    this.bClose = num(p, 'b_close', 1e-3);
    this.magnet = this.reed && num(p, 'b_field', 0) >= this.bClose;
    this.state = this.magnet ? 1 : lever;
    this.want = this.state;
    this.poles = list.map(([a, b, r]) => ({ c: new Contact(n[a], n[b], ron, roff, T_EDGE, closedBy(r, this.state)), rule: r, a, b }));
    const small = (this.momentary && v !== 'micro') || dn !== null;
    this.width = dn !== null ? dn : v === 'rotary' ? 3 : 1;
    this.tBreak = transfer ? num(p, 't_break', 1e-3) : 0;
    this.bounce = num(p, 'bounce', 0);
    this.imax = num(p, 'imax', small ? 0.05 : 3);
    this.warned = false; this.diags = [];
    this.pinI = this.n.map(() => 0);
    this.built = true;
  }
  /** Sw::update */
  applyUpdate(p: BscPart): number {
    const lever = readState(p, this.momentary);
    if (this.reed) {
      const b = num(p, 'b_field', 0);
      this.bClose = num(p, 'b_close', 1e-3);
      if (b >= this.bClose) this.magnet = true;
      else if (b < 0.6 * this.bClose) this.magnet = false;
    }
    this.want = this.magnet ? 1 : lever;
    this.bounce = num(p, 'bounce', 0);
    const ron = num(p, 'ron', 0.02), roff = num(p, 'roff', 1e9);
    for (const q of this.poles) q.c.setR(ron, roff);
    return 0;
  }
  stampA(c: Ctx) { if (this.ok) for (const q of this.poles) q.c.stamp(c); }
  accept(c: Ctx) {
    if (!this.ok) return;
    const t = c.t;
    if (!this.warned) {
      for (const q of this.poles) {
        // Contact::current_at: at the solution and this time
        const va = nv(c, q.c.a), i = Math.abs((va - nv(c, q.c.b)) * q.c.gx(t, va)[0]);
        if (i > this.imax) { this.warned = true; this.diags.push(rating(this.id, 'contact current', i, 'A', 'imax', this.imax, t)); break; }
      }
    }
    let ch = false;
    if (this.want !== this.state) {
      this.state = this.want;
      const s = this.state;
      for (const q of this.poles) {
        const w = closedBy(q.rule, s);
        if (c.dc) q.c.setNow(w);
        else if (w !== q.c.closed()) {
          if (w) q.c.go(t + this.tBreak, true, this.bounce);
          else q.c.go(t, false, 0);
        }
      }
      ch = true;
    }
    for (const q of this.poles) if (q.c.accept(t)) ch = true;
    if (ch) this.changed = true;
    this.pins(c);
  }
  pins(c: Ctx) {
    const out = this.n.map(() => 0);
    for (const q of this.poles) { const i = q.c.current(c); out[q.a] += i; out[q.b] -= i; }
    this.pinI = out;
  }
  nextBreakpoint(t: number) {
    let b = Infinity;
    for (const q of this.poles) b = Math.min(b, q.c.nextBreakpoint(t));
    return b;
  }
  // switch.rs has no save / restore: an edit rebuilds the switch at the lever of its parameters, the contacts at rest
  takeDiags() { const d = this.diags; this.diags = []; return d; }
  extra() { return { state: this.state }; }
}

export const DEVICES: Record<string, DevCtor> = { sw: Sw };
export const DISCRETE = ['sw'];
/** switch.rs dc_info: the dip and dpst pairs, the two dpdt poles, else every pin */
export function dcGroups(part: BscPart): number[][] | null {
  if (part.type !== 'sw') return null;
  const n = part.pins.length, v = part.variant;
  if (dipN(v) !== null || v === 'dpst') return Array.from({ length: Math.floor(n / 2) }, (_, k) => [2 * k, 2 * k + 1]);
  if (v === 'dpdt') return [[0, 1, 2], [3, 4, 5]];
  return [Array.from({ length: n }, (_, i) => i)];
}
