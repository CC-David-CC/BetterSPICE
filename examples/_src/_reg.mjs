import { OP, NM, NML, PM } from './_an.mjs';

// Discrete switching regulators (agent AN, 2026-11-04): power stage from MOSFETs, diodes, inductors; control from an op-amp
// error amplifier (integrator), a sawtooth source and a comparator (or a hysteretic comparator / SR latch), no controller IC.
export const cat = 'Discrete switching regulators';
export const SK = { is: 3e-5, n: 1.1, rs: 0.03, bv: 100, cj0: 1e-10 };
export const A = (S, id, col, row, nets, p = OP) => S.p(id, 'opamp', col, row, 'r', nets, p, '3pin');
export const CMP = (S, id, col, row, nets, p = { tpd: 1e-7 }) => S.p(id, 'comparator', col, row, 'r', nets, p);
export const NMOSX = (S, id, col, row, d, g, s, p = NM) => S.p(id, 'nmos', col, row, 'r', [d, g, s], p, 'power');
export const PMOSH = (S, id, col, row, d, g, s, p = PM) => S.p(id, 'pmos', col, row, 'mx', [d, g, s], p, 'power');
export const G = (S, id, kind, col, row, nets, p = {}) => S.p(id, 'gate', col, row, 'r', nets, p, kind);
export const conv = (stop, vr, dt = 2e-7, speed) => ({ dt, speed: speed ?? stop / 40, vRange: vr, simulate: { stop, maxStep: dt } });

/** Error amplifier: ideal 3-pin op-amp, or (o.rails = [positive net, negative net]) a 5-pin one limited to those rails (no integrator windup). */
export function EA(S, o, col, row, nets) { if (o.rails) S.p('UEA', 'opamp', col, row, 'r', [...nets, ...o.rails], OP, '5pin'); else A(S, 'UEA', col, row, nets); }
/** Reference, divider, integrating error amplifier. Positive outputs: divider R1 (out to FB) / R2 (FB to ground), EA in+ = REF, in- = FB,
 *  COMP rises when the output is low. Negative outputs (o.neg): REF - R1 - FB - R2 - out, EA in+ = ground, in- = FB, COMP falls when |out| is low.
 *  Reference ramps over o.soft seconds (soft start); Cc starts discharged. Nets: REF, FB, COMP. */
export function errAmp(S, o) {
  const { out, vref = 2.5, r1 = 10000, cc = 150e-9, col = 0, row = 3, soft = 3e-3 } = o;
  S.V('VREF', 'vpwl', 'REF', 0, { points: [[0, 0], [soft, vref], [1, vref]] }, col, row);
  if (o.neg) {
    const r2 = r1 * Math.abs(o.vout) / vref;
    S.R('RFB1', 'REF', 'FB', r1, col + 1.2, row - 1.4, 'v'); S.R('RFB2', 'FB', out, r2, col + 1.2, row + 1.2, 'v');
    EA(S, o, col + 2.8, row, [0, 'FB', 'COMP']);
  } else {
    const r2 = r1 * vref / (o.vout - vref);
    S.R('RFB1', out, 'FB', r1, col + 1.2, row - 1.4, 'v'); S.R('RFB2', 'FB', 0, r2, col + 1.2, row + 1.2, 'v');
    EA(S, o, col + 2.8, row, ['REF', 'FB', 'COMP']);
  }
  S.C('CC', 'FB', 'COMP', cc, col + 2.8, row - 1.8, 'h', { ic: o.neg ? -(o.vpk ?? 5) : 0 });
}
/** Sawtooth (0 to vpk, fsw) and PWM comparator: gate = (COMP > RAMP), or (RAMP > COMP) with o.flip, supplied from net sup. */
export function pwm(S, o) {
  const { gate, sup = 'VCC', fsw = 1e5, vpk = 5, col = 0, row = 3, flip = false, id = '' } = o;
  S.V('VRAMP' + id, 'vfunc', 'RAMP' + id, 0, { wave: 'sawtooth', freq: fsw, vpp: vpk, levels: 'custom', offset: vpk / 2, phase: o.phase ?? 0 }, col, row + 1.4);
  CMP(S, 'UPWM' + id, col + 2, row + 0.4, flip ? ['RAMP' + id, 'COMP', gate, sup, 0] : ['COMP', 'RAMP' + id, gate, sup, 0]);
}
/** Voltage-mode loop = errAmp + pwm. */
export function vmCtl(S, o) { errAmp(S, o); pwm(S, { ...o, col: (o.col ?? 0) + 3.4 }); }
/** Delay of a logic signal by an RC and a Schmitt buffer (about 80 ns). */
export function dly(S, id, a, b, col, row) { S.R('RD' + id, a, 'DL' + id, 1000, col, row); S.C('CD' + id, 'DL' + id, 0, 100e-12, col + 0.7, row + 1.6, 'v'); G(S, 'BD' + id, 'buf_st', col + 2.2, row, ['DL' + id, b]); }
/** Floating gate drive: isolated 10 V source between g and ref, following a 5 V logic signal (gate-drive transformer). */
export const drv = (S, id, g, ref, x, col, row, gain = 10) => S.p(id, 'vcvs', col, row, 'r', [g, ref, x, 0], { gain });


/** Tidy control strip as one rigid block (agent AP): feedback divider, error amplifier, compensation capacitor and, with o.gate, the sawtooth
 *  and PWM comparator, in a fixed arrangement anchored at the divider's OUT input (col, row). Same parts, ids and nets as errAmp + pwm. */
export function ctl(S, o) {
  const { out, vref = 2.5, r1 = 10000, cc = 150e-9, col = 0, row = 0, soft = 3e-3 } = o;
  S.block(col, row);
  S.V('VREF', 'vpwl', 'REF', 0, { points: [[0, 0], [soft, vref], [1, vref]] }, o.neg ? -4 : 3, o.neg ? 2 : 12);
  if (o.neg) {
    const r2 = r1 * Math.abs(o.vout) / vref;
    S.R('RFB1', 'REF', 'FB', r1, 0, 2, 'v'); S.R('RFB2', 'FB', out, r2, 0, 8, 'v');
    EA(S, o, 8, 6, [0, 'FB', 'COMP']);
  } else {
    const r2 = r1 * vref / (o.vout - vref);
    S.R('RFB1', out, 'FB', r1, 0, 2, 'v'); S.R('RFB2', 'FB', 0, r2, 0, 8, 'v');
    EA(S, o, 8, 6, ['REF', 'FB', 'COMP']);
  }
  S.C('CC', 'FB', 'COMP', cc, 8, 1, 'h', { ic: o.neg ? -(o.vpk ?? 5) : 0 });
  if (o.gate) {
    const { gate, sup = 'VCC', fsw = 1e5, vpk = 5, flip = false, id = '' } = o;
    S.V('VRAMP' + id, 'vfunc', 'RAMP' + id, 0, { wave: 'sawtooth', freq: fsw, vpp: vpk, levels: 'custom', offset: vpk / 2, phase: o.phase ?? 0 }, 13, 12);
    CMP(S, 'UPWM' + id, 18, 6, flip ? ['RAMP' + id, 'COMP', gate, sup, 0] : ['COMP', 'RAMP' + id, gate, sup, 0]);
    if (o.pwm2) { // second phase (interleaving): own sawtooth and comparator to the right of the first
      const { gate: g2, id: i2 = '2', phase = 180 } = o.pwm2;
      S.V('VRAMP' + i2, 'vfunc', 'RAMP' + i2, 0, { wave: 'sawtooth', freq: fsw, vpp: vpk, levels: 'custom', offset: vpk / 2, phase }, 25, 12);
      CMP(S, 'UPWM' + i2, 30, 6, flip ? ['RAMP' + i2, 'COMP', g2, sup, 0] : ['COMP', 'RAMP' + i2, g2, sup, 0]);
    }
  }
  S.end();
}

/** Steering block for push-pull / bridge converters (agent AP): RC delay and Schmitt buffer make PWMD from PWM, a D flip-flop wired as a toggle
 *  makes Q / QN, two AND gates give XA = Q and PWMD, XB = QN and PWMD. Same parts, ids and nets as dly(S,'A',...) plus the flip-flop and gates. */
export function steerBlock(S, col, row) {
  S.block(col, row);
  S.R('RDA', 'PWM', 'DLA', 1000, 2, 0); S.C('CDA', 'DLA', 0, 100e-12, 4, 4, 'v'); G(S, 'BDA', 'buf_st', 9, 0, ['DLA', 'PWMD']);
  S.p('FF', 'dff', 3, 12, 'r', ['QN', 'PWM', 'Q', 'QN'], { tpd: 1e-8 });
  G(S, 'GA', 'and2', 16, 10, ['Q', 'PWMD', 'XA']); G(S, 'GB', 'and2', 16, 16, ['QN', 'PWMD', 'XB']);
  S.end();
}

/** Dead-time steering block (agent AP): PWM -> RC -> Schmitt buffer = PWMD; AND(PWM, PWMD) -> net a, NOR(PWM, PWMD) -> net b. Same parts and ids as dly + two gates. */
export function deadBlock(S, col, row, a, b) {
  S.block(col, row);
  S.R('RDA', 'PWM', 'DLA', 1000, 2, 0); S.C('CDA', 'DLA', 0, 100e-12, 4, 4, 'v'); G(S, 'BDA', 'buf_st', 9, 0, ['DLA', 'PWMD']);
  G(S, 'GA', 'and2', 16, 8, ['PWM', 'PWMD', a]); G(S, 'GB', 'nor2', 16, 14, ['PWM', 'PWMD', b]);
  S.end();
}

/** Peak current-mode latch block (agent AP): RC divider COMP -> CP, sense comparator (SNS vs CP -> RST), clock source and the two NOR gates of the SR latch
 *  (N1: RST, QB -> GATE; N2: CLK, GATE -> QB). The left end of RC1 is at (-7, 5), so COMP enters from the left. */
export function latchBlock(S, col, row) {
  S.block(col, row);
  S.R('RC1', 'COMP', 'CP', 9000, -5, 5); S.R('RC2', 'CP', 0, 1000, 0, 9, 'v');
  CMP(S, 'U1', 6, 6, ['SNS', 'CP', 'RST', 'VCC', 0]);
  G(S, 'N1', 'nor2', 18, 4, ['RST', 'QB', 'GATE']); G(S, 'N2', 'nor2', 18, 12, ['CLK', 'GATE', 'QB']);
  S.V('VCLK', 'vpulse', 'CLK', 0, { v1: 0, v2: 5, delay: 5e-7, width: 3e-7, period: 1e-5, rise: 1e-8, fall: 1e-8 }, 10, 14);
  S.end();
}
