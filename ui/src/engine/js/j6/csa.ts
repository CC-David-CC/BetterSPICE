// csa: the current-sense amplifier of crates/bs-engine/src/devices/ext/ic.rs Csa line for line (variants uni: IN+ IN- OUT VS
// GND, bidir: + REF, hs: + REF1 REF2). An internal node Y follows the target clamp(gain (V(IN+) - V(IN-) - vos) + V(REF),
// GND + rail, VS - rail) (a smooth clamp rounding over half the rail headroom, 0.1 to 20 mV) through 1 S onto a capacitor of
// 1 / (2 pi bw), so Y is the single pole at bw. The output follows Y through 10 ohm, the current it sources taken from VS and
// the current it sinks given to GND. ib into IN+ and IN- and the 0.1 mA quiescent current behind tanh(V / 0.3) (a floating
// sense node settles at GND). W_RATING once the common mode passes vcm_max. Readout out = V(Y).
import type { BscPart } from '../../types';
import { Dev, nv, stG, stI, fdStamp, fdIter, smin2, smax2, type Ctx, type LteRec, type ParamSpec } from '../devices';
import type { DevCtor } from './index';
import { num, Cap2 } from '../j1/common';
import { rating, type Wd } from '../j4/bcommon';

const CSA_VARIANTS = ['uni', 'bidir', 'hs'];
const PINS: Record<string, number> = { uni: 5, bidir: 6, hs: 7 };
/** num.rs sclamp */
const sclamp = (x: number, lo: number, hi: number, w: number) => {
  if (hi <= lo) return 0.5 * (lo + hi);
  const ww = Math.min(w, 0.25 * (hi - lo));
  return smin2(smax2(x, lo, ww), hi, ww);
};

class Csa extends Dev {
  spec: ParamSpec = {};
  nl = true; iter = true; rust = true;
  ok = true; gain = 50; vos = 100e-6; rail = 0.03; refs = 0; tau = 1; ib = 75e-6; vcmMax = 26;
  cy: Cap2 | null = null; diags: Wd[] = [];
  tgtN: number[] = []; outN: number[] = []; lv1: number[] = []; w1: number[] = []; lv2: number[] = []; w2: number[] = [];
  yv = 0;
  setup() {
    const p = this.part, v = p.variant ?? 'uni';
    this.loadDiags = [];
    if (!CSA_VARIANTS.includes(v)) {
      this.loadDiags = [{ code: 'E_PARAM', message: `${this.id} (csa) variant ${v} is unknown. Allowed values: ${CSA_VARIANTS.join(', ')}.`, fix: `Set ${this.id} variant to one of ${CSA_VARIANTS.join(', ')}.` }];
      this.ok = false; this.open = true; return;
    }
    if (this.n.length !== PINS[v]) {
      this.loadDiags = [{ code: 'E_MODEL', message: `The JS live engine has no model for csa with ${this.n.length} pins (${this.id}), so it is left open.`, fix: 'Use the WASM engine or Simulate for this part type.', severity: 'warning' }];
      this.ok = false; this.open = true; return;
    }
    this.ok = true; this.open = false;
    this.gain = num(p, 'gain', 50); this.vos = num(p, 'vos', 100e-6); this.rail = num(p, 'rail', 0.03);
    this.refs = v === 'bidir' ? 1 : v === 'hs' ? 2 : 0;
    this.tau = 1 / (2 * Math.PI * num(p, 'bw', 350e3));
    this.ib = num(p, 'ib', 75e-6);
    // a value set while running builds the part again in Rust (no update): the rating warns once more
    this.vcmMax = num(p, 'vcm_max', 26);
    this.nInternal = 1;
  }
  nodes() {
    if (this.tgtN.length === 0) {
      const n = this.n, y = this.internal[0];
      this.tgtN = [y, n[0], n[1], n[3], n[4], n.length > 5 ? n[5] : 0, n.length > 6 ? n[6] : 0];
      this.outN = [n[2], n[3], n[4], y];
      this.cy = new Cap2(y, 0);
    }
  }
  /** csa_target: the "current" into Y = y - target */
  target = (v: ArrayLike<number>, i: { [k: number]: number }) => {
    const y = v[0], ip = v[1], im = v[2], vs = v[3], vg = v[4];
    const vref = this.refs === 0 ? vg : this.refs === 1 ? v[5] : 0.5 * (v[5] + v[6]);
    const raw = this.gain * (ip - im - this.vos) + vref;
    // the output rounds into its swing limit over half the rail headroom (at most 20 mV)
    const t = sclamp(raw, vg + this.rail, vs - this.rail, Math.min(Math.max(0.5 * this.rail, 1e-4), 0.02));
    for (let k = 0; k < 7; k++) i[k] = 0;
    i[0] = y - t;
  };
  stampA(c: Ctx) { if (!this.ok) return; this.nodes(); this.cy!.stampA(c, this.tau); }
  stampZ(c: Ctx) { if (this.ok) { this.nodes(); this.cy!.stampZ(c, this.tau); } }
  stampNL(c: Ctx) {
    if (!this.ok) return;
    this.nodes();
    [this.lv1, this.w1] = fdIter(c, this.tgtN, this.lv1, this.w1); fdStamp(c, this.tgtN, this.w1, this.target);
    [this.lv2, this.w2] = fdIter(c, this.outN, this.lv2, this.w2); fdStamp(c, this.outN, this.w2, csaOut);
    const n = this.n;
    // bias currents into IN+ / IN- (to GND) that collapse near GND (tanh over 0.3 V), quiescent 0.1 mA
    for (const a of [n[0], n[1]]) tanhStamp(c, a, n[4], this.ib);
    tanhStamp(c, n[3], n[4], 1e-4);
  }
  accept(c: Ctx) {
    if (!this.ok) return;
    this.nodes();
    this.cy!.accept(c, this.tau);
    const n = this.n;
    // the shunt's common mode against GND
    const vcm = Math.max(nv(c, n[0]), nv(c, n[1])) - nv(c, n[4]);
    if (vcm > this.vcmMax) { this.diags.push(rating(this.id, 'input common-mode voltage', vcm, 'V', 'vcm_max', this.vcmMax, c.t)); this.vcmMax = Infinity; }
    const out = this.n.map(() => 0), i = [0, 0, 0, 0];
    csaOut([nv(c, n[2]), nv(c, n[3]), nv(c, n[4]), nv(c, this.internal[0])], i);
    out[2] += i[0]; out[3] += i[1]; out[4] += i[2];
    const ib0 = this.ib * Math.tanh((nv(c, n[0]) - nv(c, n[4])) / 0.3), ib1 = this.ib * Math.tanh((nv(c, n[1]) - nv(c, n[4])) / 0.3);
    out[0] += ib0; out[1] += ib1; out[4] -= ib0 + ib1;
    const is = 1e-4 * Math.tanh((nv(c, n[3]) - nv(c, n[4])) / 0.3);
    out[3] += is; out[4] -= is;
    this.pinI = out;
    this.yv = nv(c, this.internal[0]);
  }
  // the internal node's capacitor exists from the first stamp on: a start at rest records the states before any (beta
  // hunt HM1, HN12: a bare csa threw here and halted the live view)
  lte(c: Ctx, o: LteRec) { if (this.ok) { this.nodes(); this.cy!.rec(c, o, this.tau); } }
  extra() { return this.ok ? { out: this.yv } : null; }
  takeDiags() { const d = this.diags; this.diags = []; return d; }
}
/** i0 tanh(V / 0.3) from a to b, stamped at the iterate */
function tanhStamp(c: Ctx, a: number, b: number, i0: number) {
  const v = nv(c, a) - nv(c, b), th = Math.tanh(v / 0.3), g = i0 * (1 - th * th) / 0.3;
  stG(c, a, b, g); stI(c, a, b, i0 * th - g * v);
}
/** csa_out: nodes OUT, VS, GND, Y; the output follows Y through 10 ohm, sourced current enters through VS, sunk current
 *  leaves through GND (exact KCL) */
function csaOut(v: ArrayLike<number>, i: { [k: number]: number }) {
  const io = (v[0] - v[3]) / 10, w = 1e-6;
  i[0] = io;
  i[1] = smax2(-io, 0, w);
  i[2] = -smax2(io, 0, w);
  i[3] = 0;
}

export const DEVICES: Record<string, DevCtor> = { csa: Csa };
export const DISCRETE: string[] = [];
/** ic.rs dc_info: every pin in one group */
export function dcGroups(part: BscPart): number[][] | null {
  return part.type === 'csa' ? [Array.from({ length: part.pins.length }, (_, k) => k)] : null;
}
