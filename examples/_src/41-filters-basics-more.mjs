import { sch, SIM, TAU, OP, D4148, eng } from './_k.mjs';

export default function (def) {
  let cat = 'Filters';
  const A = (S, id, col, row, nets, p = OP) => S.p(id, 'opamp', col, row, 'r', nets, p, '3pin');

  def({ slug: 'active-twin-t-notch-60hz', category: cat, name: 'Active twin-T notch filter, 60 Hz, adjustable Q',
    description: 'A twin-T network (R = 2.65 kΩ, C = 1 µF, with 2C and R/2 legs) notches 60 Hz. Returning both shunt legs (the 2C and the R/2 leg) to a fraction k = 0.9 of the buffered output instead of ground raises the Q from 0.25 to 1/(4(1 − k)) = 2.5 (2.5: -3 dB at 49 and 73 Hz). That makes the notch narrow. The 10 Ω / 90 Ω divider is kept low so it adds only 9 Ω to each leg. RC = 1291 Ω is R/2 trimmed for it. Returning only the R/2 leg, as an earlier version did, gives a Q of only 0.45. A 60 Hz hum on a 1 kHz signal is removed while the signal passes undistorted.',
    sim: { ...SIM(2e-5, 0.15, 1.6, 0.015), ac: { source: 'V1', fStart: 5, fStop: 5000, ppd: 1000 } } }, c => {
    const S = sch(c, { W: 14, H: 14 });
    const R = 2653, Cc = 1e-6;
    S.V('V2', 'vsin', 'M', 0, { amp: 0.5, freq: 60 }, 0, 1.2);
    S.V('V1', 'vsin', 'IN', 'M', { amp: 0.5, freq: 1000 }, 0, 0.0);
    S.R('RA', 'IN', 'A', R, 1.3, -1.2); S.R('RB', 'A', 'T', R, 2.5, -1.2); S.C('CA', 'A', 'F', 2 * Cc, 1.9, 0.3, 'v');
    S.C('CC', 'IN', 'B', Cc, 1.3, 2.2); S.C('CD', 'B', 'T', Cc, 2.5, 2.2); S.R('RC', 'B', 'F', 1291, 1.9, 3.5, 'v');
    A(S, 'U1', 4.0, 0.5, ['T', 'BUF', 'BUF']);
    S.R('RF1', 'BUF', 'F', 10, 5.2, 3.5); S.R('RF2', 'F', 0, 90, 3.6, 4.3, 'v');
    S.v('V in', 'IN').v('V out', 'BUF').v('V twin-T', 'T');
  });

  def({ slug: 'mfb-high-pass', category: cat, name: 'Multiple-feedback high-pass, 1 kHz Butterworth',
    description: 'Inverting second-order high-pass (Deliyannis): three equal 10 nF capacitors (gain −C1/C2 = −1), R2 = 7.5 kΩ to ground and R1 = 33.8 kΩ in the feedback give f0 = 1 kHz, Q = 0.707. A 100 Hz hum on a 3 kHz signal is attenuated by about 40 dB. The output is inverted.',
    ac: ['V1', 10, 1e5], sim: SIM(2e-6, 0.03, 1.3, 3e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V2', 'vsin', 'M', 0, { amp: 0.5, freq: 100 }, 0, 1.2);
    S.V('V1', 'vsin', 'IN', 'M', { amp: 0.5, freq: 3000 }, 0, 0.0);
    S.C('C1', 'IN', 'A', 10e-9, 1.3, -0.3); S.C('C3', 'A', 'N', 10e-9, 2.5, -0.3);
    S.R('R2', 'A', 0, 7500, 1.8, 1.4, 'v');
    A(S, 'U1', 4.0, 0.5, [0, 'N', 'OUT']);
    S.R('R1', 'N', 'OUT', 33800, 3.4, -1.5); S.C('C2', 'A', 'OUT', 10e-9, 2.4, -1.9);
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'chebyshev-3rd-order-active-low-pass', category: cat, name: 'Active 3rd-order Chebyshev low-pass, 0.5 dB ripple, 1 kHz',
    description: 'A unity-gain Sallen-Key stage (f0 = 1.07 kHz, Q = 1.71) followed by a passive RC pole at 626 Hz realise the 3rd-order 0.5 dB Chebyshev response with a ripple edge at 1 kHz: steeper than a Butterworth of the same order, with a small passband ripple and a visible overshoot on a square wave.',
    ac: ['V1', 10, 1e5], sim: SIM(2e-6, 0.015, 1.3, 1.5e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    const w0 = TAU * 1068.9, Q = 1.7061, R = 10000;
    S.V('V1', 'vsquare', 'IN', 0, { vlo: -0.5, vhi: 0.5, freq: 200 }, 0, 0.5);
    S.R('R1', 'IN', 'A', R, 1.3, 0.0); S.R('R2', 'A', 'B', R, 2.5, 0.0);
    S.C('C1', 'A', 'SK', 2 * Q / (w0 * R), 1.9, -1.4); S.C('C2', 'B', 0, 1 / (2 * Q * w0 * R), 2.5, 1.6, 'v');
    A(S, 'U1', 4.1, 0.0, ['B', 'SK', 'SK']);
    S.R('R3', 'SK', 'OUT', 10000, 5.5, 0.0); S.C('C3', 'OUT', 0, 1 / (TAU * 626.4 * 10000), 6.2, 1.6, 'v');
    S.v('V in', 'IN').v('V sk', 'SK').v('V out', 'OUT');
  });

  def({ slug: 'lc-rejector-trap', category: cat, name: 'Parallel LC rejector (trap) in the signal path',
    description: 'A parallel L-C tank (10 µH, 2.53 nF) in series with the signal is a high impedance at its 1 MHz resonance and a low one elsewhere, so the 1 MHz interferer is blocked while the 100 kHz signal passes. It is the dual of the series wave trap, which shunts the interferer to ground.',
    ac: ['V1', 1e5, 1e7], sim: SIM(2e-9, 3e-5, 1.2, 3e-6) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 100e3 }, 0, 1.0);
    S.V('V2', 'vsin', 'IN', 'SRC', { amp: 1, freq: 1e6 }, 0, -0.2);
    S.R('R1', 'IN', 'X', 100, 1.3, -1.0);
    S.L('L1', 'X', 'OUT', 10e-6, 2.5, -1.8); S.C('C1', 'X', 'OUT', 2.533e-9, 2.5, -0.4);
    S.R('RL', 'OUT', 0, 1000, 3.7, 0.5, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'wien-network-frequency-response', category: cat, name: 'Wien network: band-pass with 1/3 peak gain and zero phase',
    description: 'The series R-C feeding a parallel R-C (R = 10 kΩ, C = 16 nF) is the frequency-selective half of a Wien-bridge oscillator: at f = 1/(2πRC) = 1 kHz its gain is exactly 1/3 with zero phase shift, falling on both sides. Three tones show it: 100 Hz and 10 kHz are attenuated much more than 1 kHz.',
    ac: ['V1', 10, 1e5], sim: SIM(1e-5, 0.03, 2.5, 3e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'M', 0, { amp: 0.5, freq: 100 }, 0, 1.4);
    S.V('V2', 'vsin', 'M2', 'M', { amp: 0.5, freq: 1000 }, 0, 0.2);
    S.V('V3', 'vsin', 'IN', 'M2', { amp: 0.5, freq: 10000 }, 0, -1.0);
    S.R('R1', 'IN', 'A', 10000, 1.4, -0.7); S.C('C1', 'A', 'OUT', 16e-9, 2.6, -0.7);
    S.R('R2', 'OUT', 0, 10000, 3.0, 1.0, 'v'); S.C('C2', 'OUT', 0, 16e-9, 3.7, 1.0, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'fm-de-emphasis-network', category: cat, name: 'FM de-emphasis network (75 µs time constant)',
    description: 'An RC low-pass with τ = 75 µs (75 kΩ and 1 nF) has its corner at 2.1 kHz and rolls off the pre-emphasised treble of an FM broadcast. Tones at 1 kHz, 5 kHz and 15 kHz are attenuated by about 1, 8 and 17 dB respectively.',
    ac: ['V1', 100, 1e5], sim: SIM(2e-6, 4e-3, 2.5, 4e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'M', 0, { amp: 0.5, freq: 1000 }, 0, 1.4);
    S.V('V2', 'vsin', 'M2', 'M', { amp: 0.5, freq: 5000 }, 0, 0.2);
    S.V('V3', 'vsin', 'IN', 'M2', { amp: 0.5, freq: 15000 }, 0, -1.0);
    S.R('R1', 'IN', 'OUT', 75000, 1.4, -0.4); S.C('C1', 'OUT', 0, 1e-9, 2.5, 1.0, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  cat = 'Basics';

  def({ slug: 'rlc-damping-comparison', category: cat, name: 'Series RLC step response: overdamped, critical, underdamped',
    description: 'The same 1 mH / 1 µF series circuit (ω0 = 31.6 krad/s, Z0 = 31.6 Ω) with three resistors: 100 Ω (overdamped, slow creep), 63 Ω (critically damped, fastest without overshoot) and 10 Ω (underdamped, rings at about 5 kHz and overshoots to 1.6 V).',
    sim: SIM(2e-7, 1.5e-3, 2, 1.5e-4) }, c => {
    const S = sch(c, { W: 14, H: 12 });
    S.V('V1', 'vpulse', 'IN', 0, { v1: 0, v2: 1, delay: 1e-4, width: 7e-4, period: 1.5e-3, rise: 1e-8, fall: 1e-8 }, 0, 1.5);
    [[100, 'over'], [63.2, 'crit'], [10, 'under']].forEach(([r, nm], i) => {
      const row = i * 1.15 + 0.2;
      S.R('R' + i, 'IN', 'A' + i, r, 1.5, row); S.L('L' + i, 'A' + i, 'B' + i, 1e-3, 2.7, row);
      S.C('C' + i, 'B' + i, 0, 1e-6, 3.7, row + 0.55, 'v');
      S.v('V ' + nm + 'damped', 'B' + i);
    });
    S.v('V in', 'IN');
  });

  def({ slug: 'rc-integrator-differentiator-square-wave', category: cat, name: 'RC integrator and differentiator on a square wave',
    description: 'The same 1 kHz square wave through two RC networks with τ = 5 ms (top: output across C, an integrator giving a nearly triangular ramp) and τ = 20 µs (bottom: output across R, a differentiator giving sharp spikes at each edge). Changing τ moves each between its "ideal" limit and a plain filter.',
    sim: SIM(2e-6, 5e-3, 6, 5e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsquare', 'IN', 0, { vlo: -2.5, vhi: 2.5, freq: 1000 }, 0, 1.0);
    S.R('R1', 'IN', 'INT', 50000, 1.4, -0.5); S.C('C1', 'INT', 0, 100e-9, 2.5, 0.7, 'v');
    S.C('C2', 'IN', 'DIF', 20e-9, 1.4, 2.3); S.R('R2', 'DIF', 0, 1000, 2.5, 3.5, 'v');
    S.v('V in', 'IN').v('V integrated', 'INT').v('V differentiated', 'DIF');
  });

  def({ slug: 'capacitor-charge-sharing', category: cat, name: 'Charge sharing between two capacitors',
    description: 'C1 = 10 µF charged to 10 V is connected through a switch to an empty C2 = 10 µF at 1 ms. The voltage settles to 5 V on both: charge is conserved but half the stored energy (0.25 mJ) is lost in the switch and resistance, whatever their value.',
    sim: SIM(1e-6, 4e-3, 12, 4e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.C('C1', 'A', 0, 10e-6, 1.3, 1.2, 'v', { ic: 10 }); S.R('RA', 'A', 0, 1e8, 0.5, 1.2, 'v'); S.R('RB', 'B', 0, 1e8, 4.8, 1.2, 'v');
    S.p('SW', 'vswitch', 2.5, 0.0, 'r', ['A', 'B', 'CK', 0], { von: 2.5, voff: 2, ron: 5, roff: 1e12 });
    S.C('C2', 'B', 0, 10e-6, 3.7, 1.2, 'v', { ic: 0 });
    S.V('VP', 'vpwl', 'CK', 0, { points: [[0, 0], [1e-3, 0], [1.0001e-3, 5], [1, 5]] }, 2.5, 1.5);
    S.v('V C1', 'A').v('V C2', 'B').i('I switch', 'SW');
  });

  def({ slug: 'power-factor-correction-capacitor', category: cat, name: 'Power factor correction with a parallel capacitor',
    description: 'A 120 V, 60 Hz inductive load (R = 20 Ω in series with 40 mH) draws 4.8 A (6.8 A peak) at a lagging power factor of about 0.8. Adding a 64 µF capacitor in parallel (63.5 µF cancels the 0.024 S of inductive susceptance of the load) supplies the reactive current locally, so the current from the source drops to about 3.8 A (5.4 A peak), in phase with the voltage. A bigger capacitor, such as 120 µF, overcompensates: the current leads and is 4.6 A. Compare I(source) with and without the capacitor (open the switch).',
    sim: SIM(5e-5, 0.1, 190, 1e-2) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'LINE', 0, { amp: 170, freq: 60 }, 0, 0.8);
    S.R('RS', 'LINE', 'L1N', 0.01, 1.3, -0.4);
    S.R('R1', 'L1N', 'M', 20, 2.5, 0.8, 'v'); S.L('L1', 'M', 0, 0.04, 2.5, 2.4, 'v');
    S.p('SW', 'switch', 3.8, -0.4, 'h', ['L1N', 'CN'], { closed: 1, ron: 0.001 });
    S.C('CP', 'CN', 0, 64e-6, 4.6, 1.0, 'v');
    S.v('V line', 'LINE').i('I source', 'RS').i('I load', 'R1').i('I cap', 'CP');
  });

  def({ slug: 'transformer-impedance-reflection', category: cat, name: 'Transformer turns ratio and impedance reflection',
    description: 'A 1:3 step-up transformer (high-inductance, tightly coupled) drives a 900 Ω load from a 10 V, 1 kHz source through 100 Ω: the load voltage is about 3 × 10 V × 900 / (900 + 9·100) ≈ 15 V and the load looks like 900 / 9 = 100 Ω at the primary, so the source and reflected load split the 10 V in half.',
    sim: SIM(5e-6, 4e-3, 22, 4e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 10, freq: 1000 }, 0, 0.8);
    S.R('RS', 'SRC', 'P', 100, 1.3, -0.4);
    S.p('T1', 'xfmr', 2.7, 0.8, 'r', ['P', 0, 'S', 0], { lp: 0.5, ratio: 3, k: 0.9999 });
    S.R('RL', 'S', 0, 900, 3.9, 0.8, 'v');
    S.v('V source', 'SRC').v('V primary', 'P').v('V load', 'S');
  });

  def({ slug: 'wheatstone-bridge-null-detector', category: cat, name: 'Wheatstone bridge: balanced and unbalanced',
    description: 'Two bridges on the same 5 V supply, each two dividers whose midpoints feed a detector. Left: all four resistors are 1 kΩ, so the detector reads zero. Right: R8 is 1.2 kΩ, which unbalances the bridge and puts D at 2.73 V against C at 2.5 V: the C-D probe reads -0.23 V (the output grows almost linearly for small changes, which is why strain gauges and RTDs use a bridge).',
    sim: SIM(1e-4, 0.01, 6, 1e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VS', 5, 0, 1.0);
    S.R('R1', 'VS', 'A', 1000, 1.4, -0.2, 'v'); S.R('R3', 'A', 0, 1000, 1.4, 2.2, 'v');
    S.R('R2', 'VS', 'B', 1000, 2.6, -0.2, 'v'); S.R('R4', 'B', 0, 1000, 2.6, 2.2, 'v');
    S.R('R5', 'VS', 'C', 1000, 4.2, -0.2, 'v'); S.R('R7', 'C', 0, 1000, 4.2, 2.2, 'v');
    S.R('R6', 'VS', 'D', 1000, 5.4, -0.2, 'v'); S.R('R8', 'D', 0, 1200, 5.4, 2.2, 'v');
    S.v('V A', 'A').v('V B', 'B').v('V C', 'C').v('V D', 'D');
    S.vd('V balanced (A-B)', 'A', 'B');
    S.vd('V unbalanced (C-D)', 'C', 'D');
  });
}

/** CK audit: numeric checks of what the descriptions claim (outside reference: hand calculation). */
/** FB: both shunt legs return to 0.9 x the output, so Q = 1/(4 (1 - 0.9)) = 2.5 (hand); -3 dB points 49 and 73 Hz. DK: the notch must be at 60 Hz (twin-T null at 1/(2 pi R C)). */
export const acChecks = {
  'active-twin-t-notch-60hz': A => {
    const x = A.ser('OUT').mag_db; let m = 1e9, fm = 0; A.f.forEach((f, i) => { if (f > 40 && f < 90 && x[i] < m) { m = x[i]; fm = f; } });
    A.logs.push(`deepest point ${m.toFixed(1)} dB at ${fm.toFixed(1)} Hz`);
    return [...(fm > 57 && fm < 63 ? [] : ['notch at ' + fm.toFixed(1) + ' Hz, not 60 Hz']), ...(m < -35 ? [] : ['notch only ' + m.toFixed(1) + ' dB deep']), ...A.near('OUT', 1000, 0, 0.5, 'passband at 1 kHz'), ...A.near('OUT', 49, -3, 0.5, 'lower -3 dB point 49 Hz'), ...A.near('OUT', 73, -3, 0.5, 'upper -3 dB point 73 Hz'), ...A.near('OUT', 10, 0, 1.0, 'passband at 10 Hz')];
  },
};

export const checks = {
  // Y = 1/(20 + j 15.08) S; C = 63.5 uF cancels its -j 0.0239 S, so I source = 120 V x 0.0317 S = 3.8 A rms (5.4 A peak) in phase with V.
  'power-factor-correction-capacitor': R => {
    const bad = [], w = R.win('I(RS)', 0.05, 0.1), l = R.win('I(R1)', 0.05, 0.1);
    if (!(w.max > 5.2 && w.max < 5.6)) bad.push(`source current peak ${w.max.toFixed(2)} A, expected 5.4 A (3.8 A rms)`);
    if (!(l.max > 6.6 && l.max < 7.0)) bad.push(`load current peak ${l.max.toFixed(2)} A, expected 6.8 A (4.8 A rms)`);
    const ti = R.edges('I(RS)', 'rise', 0).filter(t => t > 0.05), tv = R.edges('LINE', 'rise', 0).filter(t => t > 0.05);
    if (!ti.length || !tv.length || Math.abs(ti[0] - tv[0]) > 3e-4) bad.push(`source current not in phase with the voltage (zero crossings ${ti[0]} s and ${tv[0]} s)`);
    return bad;
  },
  // zeta = R / (2 Z0) = 0.158: overshoot exp(-pi zeta / sqrt(1 - zeta^2)) = 60 %, peak 1.6 V (not 1.7 V).
  'rlc-damping-comparison': R => { const p = R.win('UNDERDAMPED', 0, 3e-4).max; return p > 1.55 && p < 1.65 ? [] : [`underdamped peak ${p.toFixed(3)} V, expected 1.605 V`]; },
};
