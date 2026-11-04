// Switching supplies built around the transformer with windings and taps (xfmr_wdg, docs/TRANSFORMER.md): a flyback, a forward
// converter with a reset winding, a push-pull converter with centre-tapped primary and secondary, and a half bridge. Every value
// is worked out in the description of its example; project notes has the measured numbers.
import { sch, NM, eng } from './_k.mjs';

export default function (def) {
  const cat = 'Transformers';
  const SK = { is: 3e-5, n: 1.1, rs: 0.03, bv: 100, cj0: 1e-10 };
  const SK60 = { is: 3e-5, n: 1.1, rs: 0.03, bv: 150, cj0: 1e-10 };
  const FST = { is: 1e-9, n: 1.1, rs: 0.1, bv: 200, cj0: 2e-11, tt: 5e-9 };
  const M = (S, id, col, row, d, g, s, p = NM) => S.p(id, 'nmos', col, row, 'r', [d, g, s], p, 'power');
  /** Gate pulse source from net g (+) to net ref (-): duty of period T, delay in seconds. */
  const G = (S, id, g, ref, col, row, duty, delay, T, vhi = 10) =>
    S.V(id, 'vpulse', g, ref, { v1: 0, v2: vhi, delay, width: duty * T, period: T, rise: 2e-8, fall: 2e-8 }, col, row);
  const CONV = (vr, stop, speed) => ({ dt: 5e-8, speed, vRange: vr, simulate: { stop, maxStep: 1e-7 } });
  const note = (c, at, ...lines) => { (c.graphics ||= []).push({ kind: 'text', at, text: lines.join('\n'), size: 12 }); };
  const wd = (name, pins, turns, o = {}) => ({ name, pins, turns, ...o });

  // ------------------------------------------------------------------------------------------------ flyback
  // 24 V in, 12 V / 1 A out, 100 kHz, D = 0.4: Ipk = Vin D T / Lp = 24 * 4 us / 35 uH = 2.74 A; Pout / eta = 12 / 0.9 = 13.3 W
  // = 1/2 Lp Ipk^2 f = 13.2 W. Reflected voltage 12.5 V * 20/10 = 25 V: demagnetising 96 uVs / 25 V = 3.8 us, so DCM (4 + 3.8 us < 10 us).
  // Core: lam_c = N Bsat Ae = 20 * 0.32 * 35 mm2 = 224 uVs against 96 uVs of the on-time (Isat = 6.4 A against Ipk 2.7 A).
  // Clamp: leakage energy 1/2 * 0.5 uH * 2.74^2 * 100 kHz = 0.19 W; R = Vc^2 / (P Vc/(Vc - Vr)).
  def({ slug: 'flyback-custom-transformer', category: cat, name: 'Flyback supply with a customised transformer (24 V to 12 V)',
    description: 'A 20-turn primary (35 µH, 0.5 µH leakage) and a 10-turn secondary on a 35 mm² core with Bsat 0.32 T: the inspector shows the flux swing, peak B and the margin to saturation for the design drive. M1 stores 96 µVs in the core for 4 µs of every 10 µs (peak primary current about 2.7 A), the secondary dumps it into 22 µF and 12 Ω through D1 once M1 opens, and D2 / R2 / C2 clamp the leakage spike. Design: DCM, reflected voltage 25 V, 13 W in for 12 W out, so Vout is about 12 V (a little below with the drops).',
    sim: CONV(80, 1.5e-3, 1.5e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 24, 0, 0.5);
    S.p('T1', 'xfmr_wdg', 2.3, 0.5, 'r', ['VIN', 'DR', 0, 'SA'], {
      windings: [wd('Pri', ['P1', 'P2'], [20], { side: 'l', r: 0.04, llk: 0.5e-6 }), wd('Sec', ['S1', 'S2'], [10], { side: 'r', r: 0.02, llk: 0.125e-6 })],
      lp: 35e-6, ae: 35e-6, bsat: 0.32, lsat: 0.03, rc: 20e3,
      calc_mode: 'unipolar', calc_v: 24, calc_f: 1e5, calc_d: 0.4, calc_i: 2.74,
    });
    M(S, 'M1', 1.0, 2.2, 'DR', 'G', 0);
    G(S, 'VG', 'G', 0, 0.2, 2.2, 0.4, 0, 1e-5);
    S.D('D2', 'DR', 'CL', FST, 1.5, -1.8, 'h');
    S.R('R2', 'CL', 'VIN', 2.2e3, 2.3, -1.8, 'h'); S.C('C2', 'CL', 'VIN', 10e-9, 2.9, -1.8, 'h');
    S.D('D1', 'SA', 'OUT', SK, 3.7, -0.2, 'h');
    S.R('R3', 'SA', 'SN', 22, 3.3, 0.9, 'h'); S.C('C3', 'SN', 'OUT', 1e-9, 4.2, 0.9, 'h');
    S.C('C1', 'OUT', 0, 22e-6, 4.7, 1.4, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 12, 5.4, 1.4, 'v');
    S.v('V drain', 'DR').v('V out', 'OUT').i('I primary', 'T1', 'p1').i('I secondary', 'T1', 's2');
    note(c, [2, -4], 'Dots: the primary dot (P1) is on the supply, the secondary dot (S1) on ground and the diode on S2,', 'so D1 blocks while M1 is on and conducts after it opens (flyback).');
  });

  // ------------------------------------------------------------------------------------------------ forward with reset winding
  // 48 V in, N = 20 : 20 : 12 (primary : reset : secondary), 100 kHz, D = 0.4. Vout = D Vin Ns / Np = 0.4 * 48 * 0.6 = 11.5 V.
  // Reset: the reset winding returns the magnetising energy to the input while M1 is off; with Nr = Np the reset takes as long as the
  // on-time (4 us), so D has to stay below 0.5 and the drain sits at 2 Vin = 96 V. Magnetising peak: Vin D T / Lm = 48 * 4 us / 2 mH = 96 mA.
  // Output filter: L = 47 uH (ripple Vout (1 - D) T / L = 1.4 A pp), C = 47 uF, load 5.5 ohm (2 A).
  def({ slug: 'forward-reset-winding-transformer', category: cat, name: 'Forward converter with a reset winding on a customised transformer (48 V to 11.5 V)',
    description: 'Primary, reset winding and secondary of 20 : 20 : 12 turns, magnetising inductance 2 mH. While M1 is on, D1 passes the secondary (0.6 × 48 V = 28.8 V) to the LC filter; when M1 opens, the reset winding and D3 return the 96 mA of magnetising current to the 48 V input and the drain goes to 2 × Vin. Design: Vout = D · Vin · Ns/Np = 0.4 × 48 × 0.6 = 11.5 V before diode and winding drops, 2 A into 5.5 Ω.',
    sim: CONV(110, 1.2e-3, 1.2e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 48, 0, 0.5);
    S.p('T1', 'xfmr_wdg', 2.4, 0.5, 'r', ['VIN', 'DR', 0, 'RS', 'SA', 0], {
      windings: [wd('Pri', ['P1', 'P2'], [20], { side: 'l', r: 0.04, llk: 0.4e-6 }), wd('Reset', ['R1', 'R2'], [20], { side: 'l', r: 0.04, llk: 0.4e-6 }), wd('Sec', ['S1', 'S2'], [12], { side: 'r', r: 0.02, llk: 0.15e-6 })],
      lp: 2e-3, k: 0.995, ae: 40e-6, bsat: 0.3, lsat: 0.03, rc: 30e3,
      calc_mode: 'unipolar', calc_v: 48, calc_f: 1e5, calc_d: 0.4, calc_i: 0.1,
    });
    S.D('D3', 'RS', 'VIN', FST, 2.2, -1.8, 'h');
    M(S, 'M1', 1.0, 2.4, 'DR', 'G', 0);
    G(S, 'VG', 'G', 0, 0.2, 2.4, 0.4, 0, 1e-5);
    S.D('D4', 'DR', 'CL', FST, 1.5, -2.6, 'h');
    S.R('R2', 'CL', 'VIN', 47e3, 2.3, -2.6, 'h'); S.C('C2', 'CL', 'VIN', 4.7e-9, 2.9, -2.6, 'h');
    S.D('D1', 'SA', 'X', SK, 3.5, -0.4, 'h');
    S.D('D2', 0, 'X', SK, 3.9, 1.5, 'v');
    S.R('R3', 'SA', 'SN', 22, 3.1, 0.9, 'h'); S.C('C3', 'SN', 'X', 1e-9, 3.6, 0.9, 'h');
    S.L('L1', 'X', 'OUT', 47e-6, 4.5, -0.4, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 47e-6, 5.3, 1.5, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 5.5, 6.0, 1.5, 'v');
    S.v('V drain', 'DR').v('V x', 'X').v('V out', 'OUT').i('I L1', 'L1').i('I primary', 'T1', 'p1').i('I reset', 'T1', 'r1');
    note(c, [2, -4], 'The reset winding (dot on ground, other end through D3 to the supply) conducts while M1 is off,', 'and takes as many volt-seconds back as the on-time put in: duty must stay below 0.5.');
  });

  // ------------------------------------------------------------------------------------------------ push-pull
  // 24 V on the primary centre tap, 10 + 10 turns, secondary 20 + 20 turns with centre tap to ground and a full-wave rectifier; each
  // MOSFET conducts 40 % of its own period (T = 10 us each, 5 us apart). The secondary half sees 24 V * 20/10 = 48 V for 4 us of
  // every 5 us half period, so Vout = 48 * 0.8 = 38.4 V (less the diode drop and the winding drops). Flux per half cycle:
  // 24 V * 4 us / 10 turns = 9.6 uWb, B = 9.6 uWb / 60 mm2 = 0.16 T on both sides of zero (Bsat 0.3 T).
  def({ slug: 'push-pull-center-tapped-transformer', category: cat, name: 'Push-pull converter with centre-tapped primary and secondary (24 V to 38 V)',
    description: 'M1 and M2 pull the two ends of a 10 + 10 turn primary to ground in turn (4 µs of every 10 µs each), so the core swings ±0.16 T from a single 24 V supply. The 20 + 20 turn secondary has its centre tap on ground and D1 / D2 rectify each half: 48 V for 4 µs of every 5 µs, which the 100 µH / 22 µF filter averages to 48 × 0.8 = 38.4 V before the drops, 1 A into 38 Ω. Each drain sees 2 × Vin = 48 V plus the leakage spike.',
    sim: CONV(100, 1.2e-3, 1.2e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    const T = 1e-5;
    S.DC('V1', 'VCT', 24, 0, 0.5);
    S.p('T1', 'xfmr_wdg', 2.4, 0.5, 'r', ['DA', 'VCT', 'DB', 'SA', 0, 'SB'], {
      windings: [wd('Pri', ['PA', 'PC', 'PB'], [10, 10], { side: 'l', r: 0.02, llk: 0.4e-6 }), wd('Sec', ['SA', 'SC', 'SB'], [20, 20], { side: 'r', r: 0.08, llk: 1.6e-6 })],
      lp: 600e-6, k: 0.995, ae: 60e-6, bsat: 0.3, lsat: 0.03, rc: 20e3,
      calc_mode: 'bipolar', calc_v: 48, calc_f: 1e5, calc_d: 0.8, calc_i: 1.6,
    });
    M(S, 'M1', 1.0, 2.4, 'DA', 'GA', 0); M(S, 'M2', 2.4, 2.4, 'DB', 'GB', 0);
    G(S, 'VGA', 'GA', 0, 0.2, 2.4, 0.4, 0, T, 12); G(S, 'VGB', 'GB', 0, 3.2, 2.4, 0.4, T / 2, T, 12);
    S.R('R1', 'DA', 'NA1', 33, 1.0, -1.2, 'h'); S.C('C2', 'NA1', 0, 2.2e-9, 0.3, -1.2, 'v');
    S.R('R2', 'DB', 'NB1', 33, 2.4, -1.2, 'h'); S.C('C5', 'NB1', 0, 2.2e-9, 3.0, -1.2, 'v');
    S.D('D1', 'SA', 'P', SK60, 3.6, -0.9, 'h'); S.D('D2', 'SB', 'P', SK60, 3.6, 1.9, 'h');
    S.R('R3', 'SA', 'NA', 22, 3.0, -0.2, 'h'); S.C('C3', 'NA', 'P', 1e-9, 4.0, -0.2, 'h');
    S.R('R4', 'SB', 'NB', 22, 3.0, 2.6, 'h'); S.C('C4', 'NB', 'P', 1e-9, 4.0, 2.6, 'h');
    S.L('L1', 'P', 'OUT', 100e-6, 4.6, -0.9, 'h', { dcr: 0.03 });
    S.C('C1', 'OUT', 0, 22e-6, 5.3, 1.0, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 38, 6.0, 1.0, 'v');
    S.v('V drain A', 'DA').v('V drain B', 'DB').v('V out', 'OUT').i('I L1', 'L1').i('I half A', 'T1', 'pa');
    note(c, [2, -4], 'Both windings are centre-tapped: the primary centre on the supply, the secondary centre on ground.', 'The dot is at pin A of each; the drains swing to 2 x Vin.');
  });

  // ------------------------------------------------------------------------------------------------ half bridge
  // 48 V in, two 100 uF capacitors make the 24 V midpoint, M1 / M2 drive one end of a 24-turn primary through a 1 uF DC-blocking capacitor
  // (the other end is on the midpoint): the primary sees +-24 V for 4 us of every 5 us half period. Secondary 12 + 12 turns, full-wave:
  // Vsec = 24 V * 12/24 = 12 V, Vout = 12 * 0.8 = 9.6 V. B = 24 V * 4 us / (24 turns * 50 mm2) = 0.08 T peak, either way.
  def({ slug: 'half-bridge-center-tapped-transformer', category: cat, name: 'Half-bridge converter with a centre-tapped secondary (48 V to 9.6 V)',
    description: 'Two 100 µF capacitors split the 48 V input; M1 and M2 take turns (4 µs each in 10 µs) connecting the 24-turn primary, through a 1 µF blocking capacitor, to the top or bottom rail, so the primary sees ±24 V. The 12 + 12 turn centre-tapped secondary gives ±12 V per half, rectified by D1 / D2 into the 47 µH / 100 µF filter: 12 × 0.8 = 9.6 V before the drops, 2 A into 4.7 Ω. The core swings ±0.08 T.',
    sim: CONV(70, 1.2e-3, 1.2e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    const T = 1e-5;
    S.DC('V1', 'VIN', 48, 0, 0.5);
    S.C('CA', 'VIN', 'MID', 100e-6, 1.0, -0.8, 'v'); S.C('CB', 'MID', 0, 100e-6, 1.0, 2.2, 'v');
    S.R('RA', 'VIN', 'MID', 1e6, 0.4, -0.8, 'v'); S.R('RB', 'MID', 0, 1e6, 0.4, 2.2, 'v');
    M(S, 'M1', 2.2, -0.5, 'VIN', 'GH', 'SW'); G(S, 'VGH', 'GH', 'SW', 2.2, 1.0, 0.4, 0, T, 12);
    M(S, 'M2', 2.2, 2.7, 'SW', 'GL', 0); G(S, 'VGL', 'GL', 0, 1.3, 3.8, 0.4, T / 2, T, 12);
    S.C('C3', 'SW', 'PA', 1e-6, 3.1, 0.5);
    S.p('T1', 'xfmr_wdg', 4.0, 0.5, 'r', ['PA', 'MID', 'SA', 0, 'SB'], {
      windings: [wd('Pri', ['P1', 'P2'], [24], { side: 'l', r: 0.05, llk: 0.8e-6 }), wd('Sec', ['SA', 'SC', 'SB'], [12, 12], { side: 'r', r: 0.02, llk: 0.4e-6 })],
      lp: 600e-6, k: 0.995, ae: 50e-6, bsat: 0.3, lsat: 0.03, rc: 20e3,
      calc_mode: 'bipolar', calc_v: 24, calc_f: 1e5, calc_d: 0.8, calc_i: 0.5,
    });
    S.D('D1', 'SA', 'P', SK, 5.0, -0.9, 'h'); S.D('D2', 'SB', 'P', SK, 5.0, 1.9, 'h');
    S.R('R3', 'SA', 'NA', 22, 4.4, -0.2, 'h'); S.C('C5', 'NA', 'P', 1e-9, 5.4, -0.2, 'h');
    S.R('R4', 'SB', 'NB', 22, 4.4, 2.6, 'h'); S.C('C6', 'NB', 'P', 1e-9, 5.4, 2.6, 'h');
    S.L('L1', 'P', 'OUT', 47e-6, 5.7, -0.9, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 100e-6, 6.3, 1.0, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 4.7, 7.0, 1.0, 'v');
    S.v('V sw', 'SW').v('V primary', 'PA').v('V out', 'OUT').i('I L1', 'L1').i('I primary', 'T1', 'p1');
    note(c, [2, -4], 'The primary is the single winding P1 - P2 (24 turns); the secondary has its centre tap on ground.', `Volt-seconds per half cycle: 24 V x 4 us = ${eng(96e-6)}Vs.`);
  });
}
