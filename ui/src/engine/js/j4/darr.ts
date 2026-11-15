// darr: the ULN2003 / ULN2803 Darlington arrays of crates/bs-engine/src/devices/ext/analog.rs Darr, line for line. Each
// channel: rin from IN to the first base b1, 7.2 k from b1 to the second base b2, 3 k from b2 to GND; Q1 (is 1e-14) from an
// internal collector to b1 / b2, Q2 (is 5e-14) from that collector to b2 / GND, both bf 150, br 1 (common.rs Npn); the
// collector reaches OUT through rc = (vce_sat - 0.771 V) / 0.2 A (the pair alone saturates at 0.771 V at 200 mA); the clamp
// diode OUT -> COM (0.8 V at 100 mA, n 1.8); 200 pF from b1 and 35 nF (the stored base charge) from b2 to GND and 3 pF from
// OUT to b1. W_RATING once when a channel sinks more than imax.
import type { BscPart } from '../../types';
import { Dev, nv, stG, VT, type Ctx, type LteRec, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, CLed, Cap2 } from '../j1/common';
import { Npn, rating, type Wd } from './bcommon';

const PINS: Record<string, string[]> = {
  uln2003: ['in1', 'in2', 'in3', 'in4', 'in5', 'in6', 'in7', 'gnd', 'com', 'out7', 'out6', 'out5', 'out4', 'out3', 'out2', 'out1'],
  uln2803: ['in1', 'in2', 'in3', 'in4', 'in5', 'in6', 'in7', 'in8', 'gnd', 'com', 'out8', 'out7', 'out6', 'out5', 'out4', 'out3', 'out2', 'out1'],
};
/** VCE(sat) of the bare Darlington pair at 200 mA, 5 V input */
const DARL_VSAT_200MA = 0.771;
const names = (p: BscPart) => PINS[p.variant === 'uln2803' ? 'uln2803' : 'uln2003'];

interface Ch { inp: number; out: number; b1: number; b2: number; col: number; q1: Npn; q2: Npn; clamp: CLed; caps: [Cap2, number][] }

class Darr extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; rust = true;
  gnd = 0; com = 0; rc = 0.65; rin = 2.7e3; imax = 0.5; warned = false; ch: Ch[] = []; iOut = 0;
  diags: Wd[] = [];
  setup() {
    const p = this.part, nm = names(p), nch = p.variant === 'uln2803' ? 8 : 7;
    this.gnd = nm.indexOf('gnd'); this.com = nm.indexOf('com');
    this.rc = Math.max((num(p, 'vce_sat', 0.9) - DARL_VSAT_200MA) / 0.2, 1e-3);
    this.rin = num(p, 'rin', 2.7e3); this.imax = num(p, 'imax', 0.5);
    // a value set on a built part keeps its channels (their junction and charge states): only the values above change
    this.nInternal = 3 * nch;
  }
  /** the channels on the internal nodes (they are numbered after setup) */
  chans(): Ch[] {
    if (this.ch.length || !this.internal.length) return this.ch;
    const nm = names(this.part), n = this.n, g = n[this.gnd], nch = this.internal.length / 3;
    for (let k = 1; k <= nch; k++) {
      const b1 = this.internal[3 * (k - 1)], b2 = this.internal[3 * (k - 1) + 1], col = this.internal[3 * (k - 1) + 2];
      const inp = nm.indexOf(`in${k}`), out = nm.indexOf(`out${k}`), o = n[out];
      // Led::new(out, com, 0.8, 0.1, 1.8): is fitted to 0.8 V at 100 mA
      const vte = 1.8 * VT;
      this.ch.push({
        inp, out, b1, b2, col,
        q1: new Npn(col, b1, b2, 1e-14, 150, 1), q2: new Npn(col, b2, g, 5e-14, 150, 1),
        clamp: new CLed(o, n[this.com], 0.1 / Math.exp(0.8 / vte), 1.8),
        caps: [[new Cap2(b1, g), 200e-12], [new Cap2(b2, g), 3.5e-8], [new Cap2(o, b1), 3e-12]],
      });
    }
    return this.ch;
  }
  stampA(c: Ctx) {
    const n = this.n, g = n[this.gnd];
    for (const h of this.chans()) {
      stG(c, n[h.inp], h.b1, 1 / this.rin); stG(c, h.b1, h.b2, 1 / 7.2e3); stG(c, h.b2, g, 1 / 3e3);
      stG(c, n[h.out], h.col, 1 / this.rc);
      for (const [cp, C] of h.caps) cp.stampA(c, C);
    }
  }
  stampZ(c: Ctx) { for (const h of this.chans()) for (const [cp, C] of h.caps) cp.stampZ(c, C); }
  stampNL(c: Ctx) { for (const h of this.chans()) { h.q1.stamp(c); h.q2.stamp(c); h.clamp.stamp(c); } }
  limitLoad(c: Ctx, _pred: boolean) {
    let lim = false;
    for (const h of this.chans()) { if (h.q1.limit(c)) lim = true; if (h.q2.limit(c)) lim = true; if (h.clamp.limit(c)) lim = true; }
    return lim;
  }
  converged(c: Ctx) { return this.chans().every(h => h.q1.converged(c) && h.q2.converged(c) && h.clamp.converged(c)); }
  accept(c: Ctx) {
    const chs = this.chans();
    if (!this.warned) {
      for (const h of chs) {
        const i = h.q1.currents(c)[0] + h.q2.currents(c)[0];
        if (i > this.imax) { this.warned = true; this.diags.push(rating(this.id, 'output current', i, 'A', 'imax', this.imax, c.t)); break; }
      }
    }
    for (const h of chs) for (const [cp, C] of h.caps) cp.accept(c, C);
    this.pins(c);
  }
  lte(c: Ctx, o: LteRec) { for (const h of this.chans()) for (const [cp, C] of h.caps) cp.rec(c, o, C); }
  pins(c: Ctx) {
    const out = this.n.map(() => 0), n = this.n, g = n[this.gnd];
    let isum = 0;
    for (const h of this.chans()) {
      const [ic2, ib2] = h.q2.currents(c);
      isum += h.q1.currents(c)[0] + ic2;
      const iin = (nv(c, n[h.inp]) - nv(c, h.b1)) / this.rin, i3k = (nv(c, h.b2) - nv(c, g)) / 3e3, id = h.clamp.current(c);
      out[h.inp] += iin;
      // the collector current through the output resistance
      out[h.out] += (nv(c, n[h.out]) - nv(c, h.col)) / this.rc + id;
      out[this.com] -= id;
      out[this.gnd] -= ic2 + ib2 + i3k;
    }
    // the remaining imbalance (Q1's emitter current goes into Q2's base) is internal: fixed up exactly
    const s = out.reduce((a, b) => a + b, 0);
    out[this.gnd] -= s;
    this.pinI = out;
    this.iOut = isum;
  }
  /** a turned-down step goes back to the junctions' load points before it */
  snap() { return this.chans().map(h => [h.q1.vbe, h.q1.vbc, h.q2.vbe, h.q2.vbc, h.clamp.vd]); }
  unsnap(s: any) { this.chans().forEach((h, k) => { [h.q1.vbe, h.q1.vbc, h.q2.vbe, h.q2.vbc, h.clamp.vd] = s[k]; }); }
  takeDiags() { const d = this.diags; this.diags = []; return d; }
  /** the readout i_out: the total sink current of all channels */
  extra() { return { i_out: this.iOut }; }
}

export const DEVICES: Record<string, DevCtor> = { darr: Darr };
export const DISCRETE: string[] = [];
/** analog.rs dc_info: every pin in one group */
export function dcGroups(part: BscPart): number[][] | null {
  return part.type === 'darr' ? [Array.from({ length: part.pins.length }, (_, i) => i)] : null;
}
