// servo (sig, vcc, gnd): crates/bs-engine/src/devices/ext/mech.rs Servo line for line. The signal input is 10 kOhm to gnd and
// its level is vth (an edge of the signal is located as an event). A pulse of width pw (between 0.3 pw_min and 2 pw_max)
// sets the target angle (pw - pw_min) / (pw_max - pw_min) range (a change below the deadband is ignored, the target held
// within -0.1 to 1.1 range), or for the continuous kind the rotation rate speed (d / half the pulse span) with
// d = pw - the centre. The horn moves between accepted points at speed (vcc / 5) deg/s, slowing within 10 degrees of
// its target. The supply draws i_now tanh(V / 0.2): i_idle, plus a tenth of i_stall on a digital servo while it holds,
// plus i_stall (err / 10) while it moves, 0.2 i_idle below v_min (W_SUPPLY). Analog and continuous servos relax 25 ms after
// the last pulse. Only a jump of the supply current by 5 % of the larger of i_stall and i_idle restarts the integration.
import type { BscPart } from '../../types';
import { Dev, nv, stG, stI, type Ctx, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, clampf, eng } from './common-d';

const VARIANTS = ['analog', 'digital', 'continuous'];
type Kind = 'analog' | 'digital' | 'continuous';
type Wd = { code: string; message: string; fix: string; severity: 'warning'; time: number };

/** common.rs supply_warn (an infinite upper limit is written as Rust writes it: inf) */
export function supplyWarn(id: string, v: number, lo: number, hi: number, t: number): Wd {
  const below = v < lo, lim = below ? lo : hi;
  return { code: 'W_SUPPLY', message: `${id} supply is ${eng(v, 'V')}, ${below ? 'below its minimum' : 'above its maximum'} ${eng(lim, 'V')}.`, fix: `Power ${id} from ${eng(lo, 'V')} to ${eng(hi, 'V')}.`, severity: 'warning', time: t };
}

class Servo extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; rust = true;
  ok = true; kind: Kind = 'analog';
  range = 180; speed = 600; pwMin = 1e-3; pwMax = 2e-3; vMin = 4; iIdle = 6e-3; iStall = 0.8; vth = 1.5; deadband = 4e-6;
  angle = 90; target = 90; rate = 0; high = false; tRise = 0; lastPulse = -1; holding = false; iNow = 6e-3; iEv = 6e-3; tAcc = 0; warned = false;
  diags: Wd[] = [];
  built = false;
  setup() {
    const p = this.part, v = p.variant;
    this.ok = v === undefined || v === null || VARIANTS.includes(v);
    if (!this.ok) {
      this.open = true;
      this.loadDiags = [{ code: 'E_MODEL', message: `The JS live engine has no model for servo variant ${v} (${this.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' }];
      return;
    }
    // a value set on a built servo rebuilds it (mech.rs Servo has no update: live.rs set_param rebuilds the part and keeps
    // its save / restore, the angle and the target)
    const prev = this.built ? this.save() : null;
    this.kind = (v ?? 'analog') as Kind;
    this.range = num(p, 'range', 180); this.speed = num(p, 'speed', 600); this.pwMin = num(p, 'pw_min', 1e-3); this.pwMax = num(p, 'pw_max', 2e-3);
    this.vMin = num(p, 'v_min', 4); this.iIdle = num(p, 'i_idle', 6e-3); this.iStall = num(p, 'i_stall', 0.8); this.vth = num(p, 'vth', 1.5);
    this.deadband = num(p, 'deadband', 4e-6);
    this.angle = num(p, 'angle', 90); this.target = this.angle; this.rate = 0; this.high = false; this.tRise = 0; this.lastPulse = -1;
    this.holding = false; this.iNow = this.iIdle; this.iEv = this.iIdle; this.tAcc = 0; this.warned = false; this.diags = [];
    if (prev) this.restore(prev);
    this.built = true;
  }
  vcc(c: Ctx) { return nv(c, this.n[1]) - nv(c, this.n[2]); }
  sigHigh(c: Ctx) { return nv(c, this.n[0]) - nv(c, this.n[2]) > this.vth; }
  stampA(c: Ctx) { if (this.ok) stG(c, this.n[0], this.n[2], 1e-4); }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    const a = this.n[1], b = this.n[2], v = nv(c, a) - nv(c, b), th = Math.tanh(v / 0.2), g = this.iNow * (1 - th * th) / 0.2;
    stG(c, a, b, g); stI(c, a, b, this.iNow * th - g * v);
  }
  event(c: Ctx) { return this.ok && !c.dc && this.sigHigh(c) !== this.high; }
  accept(c: Ctx) {
    if (!this.ok) return;
    const t = c.t, h = Math.max(t - (c.tp ?? t), 0);
    this.tAcc = t;
    const vcc = this.vcc(c), powered = vcc >= this.vMin;
    if (!powered && vcc > 0.5 && !this.warned) { this.warned = true; this.diags.push(supplyWarn(this.id, vcc, this.vMin, Infinity, t)); }
    // pulse measurement
    const hi = this.sigHigh(c);
    if (hi !== this.high) {
      this.high = hi;
      if (hi) this.tRise = t;
      else if (!c.dc) {
        const pw = t - this.tRise;
        if (pw > 0.3 * this.pwMin && pw < 2 * this.pwMax) {
          this.lastPulse = t; this.holding = true;
          if (this.kind === 'continuous') {
            const d = pw - 0.5 * (this.pwMin + this.pwMax);
            this.rate = Math.abs(d) <= this.deadband ? 0 : this.speed * clampf(d / (0.5 * (this.pwMax - this.pwMin)), -1, 1);
          } else {
            const tg = (pw - this.pwMin) / (this.pwMax - this.pwMin) * this.range;
            if (Math.abs(tg - this.target) > this.deadband / (this.pwMax - this.pwMin) * this.range) this.target = clampf(tg, -0.1 * this.range, 1.1 * this.range);
          }
        }
      }
    }
    // analog servos relax 25 ms after the last pulse
    if (this.kind !== 'digital' && this.lastPulse >= 0 && t - this.lastPulse > 25e-3) { this.holding = false; this.rate = 0; }
    const vmax = this.speed * Math.max(vcc / 5, 0);
    let err = 0;
    if (powered && this.holding) {
      if (this.kind === 'continuous') {
        this.angle += this.rate * (vcc / 5) * h;
        err = this.rate !== 0 ? 10 : 0;
      } else {
        const e = this.target - this.angle, step = Math.min(vmax * Math.min(Math.abs(e) / 10, 1) * h, Math.abs(e));
        this.angle += step * Math.sign(e);
        err = Math.abs(this.target - this.angle);
      }
    }
    this.iNow = !powered ? 0.2 * this.iIdle
      : this.holding ? this.iIdle + (this.kind === 'digital' ? 0.1 * this.iStall : 0) + this.iStall * Math.min(err / 10, 1)
      : this.iIdle;
    // only a jump of the supply current restarts the integration (mech.rs: the current easing off as the horn closes in
    // is not a change)
    const jump = Math.abs(this.iNow - this.iEv) > 0.05 * Math.max(this.iStall, this.iIdle);
    if (jump) { this.iEv = this.iNow; this.changed = true; }
    this.pins(c);
  }
  pins(c: Ctx) {
    const is = (nv(c, this.n[0]) - nv(c, this.n[2])) * 1e-4, id = this.iNow * Math.tanh(this.vcc(c) / 0.2);
    this.pinI = [is, id, -is - id];
  }
  maxStep() { return 5e-4; }
  save() { return this.ok ? [this.angle, this.target] : null; }
  restore(s: any) { if (Array.isArray(s) && s.length >= 2) { this.angle = s[0]; this.target = s[1]; } }
  takeDiags() { const d = this.diags; this.diags = []; return d; }
  extra() { return this.ok ? { angle: this.angle, target: this.target } : null; }
}

export const DEVICES: Record<string, DevCtor> = { servo: Servo };
export const DISCRETE = ['servo'];
/** mech.rs dc_info: the three pins in one group */
export function dcGroups(part: BscPart): number[][] | null {
  return part.type === 'servo' ? [[0, 1, 2]] : null;
}
