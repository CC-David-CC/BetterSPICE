// ws2812: the addressable RGB LED, ported from crates/bs-engine/src/devices/ext/power.rs Ws2812. Pins VDD, DOUT, GND, DIN.
// DIN is high above half the supply; a pulse longer than t_th (0.6 us) is a 1. The first nbits (24, sk6812_rgbw 32) bits of
// a frame are latched as the colour, the rest pass to DOUT (a 50 ohm drive between VDD and GND with a 10 ns edge); a low
// longer than t_reset (50 us) ends the frame. The supply draws idd plus i_led per channel at full scale, i tanh(v / 0.3).
import type { BscPart } from '../../types';
import { Dev, Edge, nv, stG, stI, stGm, type Ctx, type ParamSpec } from '../devices';
import type { DevCtor } from './index';

/** common.rs Drive: a pin o driven through conductance g to w of the way from l to h (w 0..1), the current returning
 *  through h (w of it) and l (the rest): i = g (vo - w vh - (1 - w) vl). Stamped as two transconductances per path. */
export function stDrive(c: Ctx, o: number, h: number, l: number, g: number, w: number) {
  const a = w * g, b = (1 - w) * g;
  if (a) { stGm(c, o, h, o, l, a); stGm(c, o, h, h, l, -a * w); }
  if (b) { stGm(c, o, l, o, l, b); stGm(c, o, l, h, l, -b * w); }
}
/** common.rs Drive::currents: (into o, into h, into l) */
export function driveCurrents(c: Ctx, o: number, h: number, l: number, g: number, w: number): [number, number, number] {
  const i = g * (nv(c, o) - w * nv(c, h) - (1 - w) * nv(c, l));
  return [i, -w * i, -(1 - w) * i];
}
const pnum = (sp: Record<string, any>, k: string, d: number) => { const v = sp[k]; return v === undefined || v === null || v === '' || !isFinite(Number(v)) ? d : Number(v); };
const VARIANTS = ['ws2812b', 'sk6812_rgbw'];

class Ws2812 extends Dev {
  spec: ParamSpec = {};
  /** power.rs Ws2812 digital: the latched colour as a bus of nbits */
  digital(out: [string, number, number][]) { if (!this.open && !this.loadDiags.length) out.push(['color', this.nbits, this.color]); }
  nl = true; iter = true; rust = true;
  lvl = new Edge(0, 10e-9);
  nbits = 24; iLed = 12e-3; tTh = 0.6e-6; tReset = 50e-6; idd = 1e-3;
  din = false; tRise = 0; tFall = 0; shift = 0; count = 0; color = 0; pass = false;
  setup() {
    const sp = this.part.p ?? {};
    const v = this.part.variant ?? 'ws2812b';
    if (!VARIANTS.includes(v)) {
      this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} (ws2812) variant "${v}" is unknown. Allowed values: ${VARIANTS.join(', ')}.`, fix: `Set the variant of ${this.id} to one of ${VARIANTS.join(', ')}.` }];
      return;
    }
    this.nbits = v === 'sk6812_rgbw' ? 32 : 24;
    this.iLed = pnum(sp, 'i_led', 12e-3); this.tTh = pnum(sp, 't_th', 0.6e-6); this.tReset = pnum(sp, 't_reset', 50e-6); this.idd = pnum(sp, 'idd', 1e-3);
  }
  high(c: Ctx) { const g = nv(c, this.n[2]); return nv(c, this.n[3]) - g > 0.5 * (nv(c, this.n[0]) - g); }
  iSupply() {
    let s = 0;
    for (let k = 0; k < this.nbits / 8; k++) s += Math.floor(this.color / Math.pow(2, 8 * k)) % 256;
    return this.idd + s * this.iLed / 255;
  }
  stampNL(c: Ctx) {
    const [vdd, dout, gnd] = this.n;
    stDrive(c, dout, vdd, gnd, 1 / 50, this.lvl.value(c.t));
    const v = nv(c, vdd) - nv(c, gnd), i = this.iSupply(), th = Math.tanh(v / 0.3), g = i * (1 - th * th) / 0.3;
    stG(c, vdd, gnd, g);
    stI(c, vdd, gnd, i * th - g * v);
  }
  event(c: Ctx) { return !c.dc && this.high(c) !== this.din; }
  accept(c: Ctx) {
    const t = c.t, h = this.high(c);
    let ch = false;
    if (!h && !this.din && this.count > 0 && t - this.tFall > this.tReset) { this.count = 0; this.pass = false; ch = true; }
    let dcSkip = false;
    if (h !== this.din) {
      const wasPass = this.pass;
      this.din = h;
      if (c.dc) dcSkip = true;
      else {
        if (h) {
          if (t - this.tFall > this.tReset) { this.count = 0; this.pass = false; }
          this.tRise = t;
          if (this.pass) this.lvl.go(t, 1);
        } else {
          this.tFall = t;
          if (wasPass) this.lvl.go(t, 0);
          else {
            const bit = t - this.tRise > this.tTh ? 1 : 0;
            this.shift = (this.shift * 2 + bit) % 4294967296;
            this.count++;
            if (this.count === this.nbits) { this.color = this.shift % Math.pow(2, this.nbits); this.pass = true; }
          }
        }
        ch = true;
      }
    }
    if (ch && !dcSkip) this.changed = true;
    const [vdd, dout, gnd] = this.n;
    const [i, ih, il] = driveCurrents(c, dout, vdd, gnd, 1 / 50, this.lvl.value(t));
    const is = this.iSupply() * Math.tanh((nv(c, vdd) - nv(c, gnd)) / 0.3);
    this.pinI[1] = i; this.pinI[0] = ih + is; this.pinI[2] = il - is; this.pinI[3] = 0;
  }
  nextBreakpoint(t: number) {
    const r = this.tFall + this.tReset;
    const b = this.count > 0 && !this.din && r > t ? r : Infinity;
    return Math.min(b, this.lvl.nextBreakpoint(t));
  }
  rgb(): [number, number, number] {
    const c = Math.floor(this.color / Math.pow(2, this.nbits - 24));
    return [Math.floor(c / 256) % 256, Math.floor(c / 65536) % 256, c % 256];
  }
  extra() { const [r, g, b] = this.rgb(); return { r, g, b }; }
}

export const DEVICES: Record<string, DevCtor> = { ws2812: Ws2812 };
export const DISCRETE: string[] = ['ws2812'];
export function dcGroups(_part: BscPart): number[][] | null { return null; }
