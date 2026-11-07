import { sch, SIM, OP, OP5, TL, D4148, Q3904, Q3906, zen } from './_an.mjs';

// More op-amp circuits (agent AN, 2026-11-04). Op-amp pins in order in+, in-, out; 3pin = ideal-supply op-amp.
const cat = 'Op-amp circuits';
const A = (S, id, col, row, nets, p = OP) => S.p(id, 'opamp', col, row, 'r', nets, p, '3pin');

export default function (def) {
  def({ slug: 'cascaded-stages-vs-single-gain-bandwidth', category: cat, name: 'Gain of 1000: one op-amp or two stages (gain-bandwidth)',
    description: 'A 1 MHz gain-bandwidth op-amp has a closed-loop bandwidth of GBW / gain. One stage of gain 1000 therefore stops at 1 kHz, while two cascaded stages of gain 31.6 each reach about 20 kHz with the same total gain. Open the AC analysis and compare V one with V two.',
    ac: ['V1', 10, 1e6], sim: SIM(2e-6, 3e-3, 2, undefined) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99 });
    const OP1 = { gain: 1e6, gbw: 1e6, slew: 1e7, rail: 0, rout: 10 };
    // non-inverting stages drawn with the op-amp flipped (+ input on top, feedback below)
    const NI = (id, x, y, nets, rf, rg) => { S.p(id, 'opamp', x, y, 'mx', nets, OP1, '3pin'); };
    S.V('V1', 'vsin', 'IN', 0, { amp: 1e-3, freq: 500 }, 8, 21);
    NI('U1', 22, 12, ['IN', 'N1', 'ONE']);
    S.R('R1', 'N1', 'ONE', 999e3, 22, 18);
    S.R('R2', 'N1', 0, 1000, 16, 17, 'v');
    NI('U2', 22, 29, ['IN', 'N2', 'MID']);
    S.R('R3', 'N2', 'MID', 30.6e3, 22, 35);
    S.R('R4', 'N2', 0, 1000, 16, 34, 'v');
    NI('U3', 40, 29, ['MID', 'N3', 'TWO']);
    S.R('R5', 'N3', 'TWO', 30.6e3, 40, 35);
    S.R('R6', 'N3', 0, 1000, 34, 34, 'v');
    S.v('V in', 'IN').v('V one', 'ONE').v('V two', 'TWO');
    S.note('Both outputs have gain 1000 at low frequency (1 mV in, 1 V out at 500 Hz).',
      'AC analysis: V one is -3 dB at about 1 kHz, V two at about 20 kHz. Splitting gain across stages buys bandwidth.');
  });

  def({ slug: 'bridge-instrumentation-amplifier', category: cat, name: 'Strain-gauge bridge with three-op-amp instrumentation amplifier',
    description: 'A 5 V excited bridge of four 350 Ω gauges sits at a 2.5 V common mode; the small imbalance (a 5 mV, 5 Hz source in one arm, so 2.5 mV differential) is amplified by 1 + 2·25k/500 = 101 and the common mode is rejected by the matched difference stage. 2.5 mV in gives about 253 mV out, centred on 0 V.',
    sim: SIM(1e-4, 0.4, 0.5, 0.05) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99, labels: ['A', 'BX'] });
    S.DC('VX', 'VEXC', 5, 8, 13);
    S.R('R1', 'VEXC', 'A', 350, 14, 13, 'v'); S.R('R2', 'A', 0, 350, 14, 17, 'v');
    S.R('R3', 'VEXC', 'B', 350, 22, 13, 'v'); S.R('R4', 'BX', 0, 350, 22, 21, 'v');
    S.V('VS', 'vsin', 'BX', 'B', { amp: 5e-3, freq: 5 }, 22, 17, 'V');
    A(S, 'U1', 34, 14, ['A', 'N1', 'O1']); S.R('RF1', 'N1', 'O1', 25000, 34, 9);
    S.p('U2', 'opamp', 34, 26, 'mx', ['BX', 'N2', 'O2'], OP, '3pin'); S.R('RF2', 'N2', 'O2', 25000, 34, 31);
    S.R('RG', 'N1', 'N2', 500, 27, 20, 'v');
    S.R('RA', 'O1', 'N3', 10000, 43, 14); S.R('RB', 'N3', 'OUT', 10000, 52, 9);
    S.R('RC', 'O2', 'P3', 10000, 43, 26); S.R('RD', 'P3', 0, 10000, 45, 29, 'v');
    A(S, 'U3', 52, 20, ['P3', 'N3', 'OUT']);
    S.v('V bridge diff', 'BX').v('V out', 'OUT').v('V O1', 'O1').v('V O2', 'O2');
    S.note('Bridge midpoints sit at 2.5 V (common mode); the signal on top of them is only 2.5 mV.',
      'V out is 101 x the difference, around 0 V: the common mode is gone. Try RG = 100 ohm for gain 501.');
  });

  def({ slug: 'difference-amp-cmrr-resistor-mismatch', category: cat, name: 'Difference amplifier: how resistor mismatch ruins common-mode rejection',
    description: 'Both amplifiers see a 10 mV, 100 Hz signal riding on a 5 V, 1 kHz common-mode hum. With exact resistors (U1) the hum is cancelled; with R8 = 99 kΩ instead of 100 kΩ (U2, a 1 % error) 5 V × 0.917 % = 46 mV of the hum leaks through, almost half as large as the 100 mV signal.',
    sim: SIM(1e-5, 0.02, 0.5, 0.002) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99, labels: ['INP', 'INN'] });
    S.V('VD', 'vsin', 'INP', 'INN', { amp: 0.01, freq: 100 }, 8, 13);
    S.V('VC', 'vsin', 'INN', 0, { amp: 5, freq: 1000 }, 8, 17);
    S.R('R1', 'INN', 'N1', 10000, 21, 13); S.R('R2', 'N1', 'O1', 100000, 30, 8);
    S.R('R3', 'INP', 'P1', 10000, 21, 17); S.R('R4', 'P1', 0, 100000, 26, 21, 'v');
    A(S, 'U1', 30, 14, ['P1', 'N1', 'O1']);
    S.R('R5', 'INN', 'N2', 10000, 21, 31); S.R('R6', 'N2', 'O2', 100000, 30, 26);
    S.R('R7', 'INP', 'P2', 10000, 21, 35); S.R('R8', 'P2', 0, 99000, 26, 39, 'v');
    A(S, 'U2', 30, 32, ['P2', 'N2', 'O2']);
    S.v('V O1', 'O1').v('V O2', 'O2').v('V hum', 'INN');
    S.note('Wanted signal: 10 mV at 100 Hz x gain 10 = 100 mV. Unwanted: 5 V of 1 kHz hum on both inputs.',
      'V O1 (matched) shows a clean 100 Hz sine; V O2 (1 % off) carries a 1 kHz ripple of about 46 mV on top.');
  });

  def({ slug: 'integrator-with-reset-switch', category: cat, name: 'Integrator with reset switch (ramp and clear)',
    description: 'A 1 V input into 10 kΩ and 100 nF integrates to -1 V per millisecond. Every 5 ms a switch across the capacitor closes for 0.5 ms and discharges it, so the output is a negative sawtooth reaching about -4.5 V; the switch is the reset every real integrator needs.',
    sim: SIM(2e-6, 0.012, 5, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.DC('V1', 'IN', 1, 0, 0);
    S.R('R1', 'IN', 'N', 10000, 1, 0);
    A(S, 'U1', 2.5, 0, [0, 'N', 'OUT']);
    S.C('C1', 'N', 'OUT', 100e-9, 2.5, -2, 'h', { ic: 0 });
    S.p('S1', 'vswitch', 2.5, -3.6, 'r', ['N', 'OUT', 'RST', 0], { von: 2.5, voff: 2.5, ron: 10, roff: 1e9 });
    S.V('VR', 'vpulse', 'RST', 0, { v1: 0, v2: 5, delay: 4e-3, width: 0.5e-3, period: 5e-3, rise: 1e-7, fall: 1e-7 }, 0.2, -2.5);
    S.v('V out', 'OUT').v('V reset', 'RST');
    S.note('Slope = -Vin / (R x C) = -1 V per ms. The reset pulse (V reset) clears the capacitor every 5 ms.');
  });

  def({ slug: 'peak-detector-with-hold-and-reset', category: cat, name: 'Precision peak detector with hold and reset',
    description: 'The diode inside the loop of A1 charges the 100 nF capacitor to the input peak (1.021 V for a 1.000 V peak: the loop overshoots by about 2 %). At 5 ms the input is attenuated to 0.5 V but the held value stays at 1 V: that is the hold. A reset pulse at 8 ms (which also grounds the input) dumps the capacitor, and the detector then locks onto the new peak of 0.5 V.',
    sim: SIM(2e-6, 0.011, 1.5, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['RST', 'IN'] });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 1000 }, 0, 0);
    S.R('RS', 'SRC', 'IN', 10000, 1, -0.2);
    S.p('SA', 'vswitch', 1.6, 1.6, 'r', ['IN', 'X', 'ATT', 0], { von: 2.5, voff: 2.5, ron: 0.01, roff: 1e9 });
    S.R('RA', 'X', 0, 10000, 2.4, 1.6, 'v');
    S.V('VA', 'vpwl', 'ATT', 0, { points: [[0, 0], [5e-3, 0], [5.0001e-3, 5], [1, 5]] }, 0.4, 2.2);
    A(S, 'U1', 3.0, -0.4, ['IN', 'PK', 'OA']);
    S.D('D1', 'OA', 'PK', D4148, 4.2, -0.4);
    S.C('CH', 'PK', 0, 100e-9, 4.6, 1.2, 'v');
    S.p('SR', 'vswitch', 5.4, 1.2, 'r', ['PK', 0, 'RST', 0], { von: 2.5, voff: 2.5, ron: 50, roff: 1e12 });
    S.p('SG', 'vswitch', 3.2, 2.4, 'r', ['IN', 0, 'RST', 0], { von: 2.5, voff: 2.5, ron: 0.01, roff: 1e12 });
    S.V('VRS', 'vpulse', 'RST', 0, { v1: 0, v2: 5, delay: 8e-3, width: 0.4e-3, period: 1, rise: 1e-7, fall: 1e-7 }, 0.4, 4.4);
    A(S, 'U2', 5.8, -0.6, ['PK', 'OUT', 'OUT']);
    S.v('V in', 'IN').v('V PK', 'PK').v('V out', 'OUT').v('V reset', 'RST');
    S.note('A1 + D1 + CH: peak detector with no diode drop. SR resets it, SG also grounds the input during the reset.',
      'At 5 ms the input halves (SA) and V PK stays at 1 V; after the reset at 8 ms it follows the new, lower peak.');
  });

  def({ slug: 'programmable-gain-inverting-amplifier', category: cat, name: 'Programmable-gain inverting amplifier (switched feedback)',
    description: 'Four feedback resistors (10k, 20k, 50k, 100k) can be switched into the loop of an inverting amplifier with a 10 kΩ input resistor, giving gains of -1, -2, -5 and -10. A 100 mV, 1 kHz sine is amplified; every 3 ms the controller selects the next gain and the output grows from 100 mV to 1 V.',
    sim: SIM(4e-6, 0.012, 1.5, 0.001) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99, labels: ['C1', 'C2', 'C3', 'C4'] });
    S.V('V1', 'vsin', 'IN', 0, { amp: 0.1, freq: 1000 }, 8, 33);
    S.R('RIN', 'IN', 'N', 10000, 13, 32);
    A(S, 'U1', 24, 33, [0, 'N', 'OUT']);
    S.R('R0', 'N', 'OUT', 100e6, 26, 3);
    const g = [[10e3, 'C1'], [20e3, 'C2'], [50e3, 'C3'], [100e3, 'C4']];
    g.forEach(([r, ctl], k) => {
      const y = 27 - 6 * k;
      S.R('RF' + (k + 1), 'N', 'M' + (k + 1), r, 23, y);
      S.p('S' + (k + 1), 'vswitch', 29, y, 'r', ['M' + (k + 1), 'OUT', ctl, 0], { von: 2.5, voff: 2.5, ron: 1, roff: 1e12 });
      S.V('VC' + (k + 1), 'vpulse', ctl, 0, { v1: 0, v2: 5, delay: k * 3e-3, width: 3e-3, period: 12e-3, rise: 1e-7, fall: 1e-7 }, 40 + 9 * k, 36);
    });
    S.v('V in', 'IN').v('V out', 'OUT');
    S.note('Gain = -RF / 10k. Controls C1..C4 are one-hot: 10k for 0-3 ms, 20k for 3-6 ms, 50k, then 100k.',
      'The 100 M resistor R0 only keeps the loop closed in the instant between two switches.');
  });

  def({ slug: 'transistor-log-amplifier-npn', category: cat, name: 'Logarithmic amplifier with a transistor in the feedback loop',
    description: 'An NPN transistor with its base grounded and its collector at the virtual ground replaces the diode of the simple log amplifier: Vout = -(kT/q) ln(Iin / Is) over many decades because every collector-current ratio gives the same base-emitter step. Vin steps 0.01, 0.1, 1 and 10 V into 100 kΩ (100 nA to 100 µA): each decade moves the output by about 60 mV.',
    sim: SIM(2e-6, 0.012, 0.8, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vpwl', 'IN', 0, { points: [[0, 0.01], [3e-3, 0.01], [3.001e-3, 0.1], [6e-3, 0.1], [6.001e-3, 1], [9e-3, 1], [9.001e-3, 10], [1, 10]] }, 0, 0);
    S.R('R1', 'IN', 'N', 100000, 1, 0);
    A(S, 'U1', 2.7, 0, [0, 'N', 'OUT']);
    S.C('CF', 'N', 'OUT', 100e-12, 2.7, -3.6);
    S.p('Q1', 'npn', 2.7, -2.0, 'r', ['N', 0, 'OUT'], Q3904);
    S.v('V in', 'IN').v('V out', 'OUT');
    S.note('CF (100 pF) is needed: without it the loop rings at the 100 uA step, as every transistor log amp does.',
      'Vout = -Vt x ln(Iin / Is): one decade of input current is 59.6 mV of output at room temperature.',
      'Compare with the diode version (log-amplifier): the transistor stays logarithmic from 100 nA to 100 uA.');
  });
}

export const checks = {
  'bridge-instrumentation-amplifier': R => { const w = R.win('OUT', 0.2, 0.4); return [...(Math.abs((w.max - w.min) / 2 - 0.2525) < 0.01 ? [] : [`out amplitude ${((w.max - w.min) / 2).toFixed(4)}, expected 0.2525`]), ...(Math.abs(w.mean) < 0.01 ? [] : [`out mean ${w.mean.toFixed(4)}`])]; },
  'difference-amp-cmrr-resistor-mismatch': R => [
    ...(Math.abs(R.amp('O1', 100, 0.005, 0.02) / 0.1 - 1) < 0.03 ? [] : [`matched 100 Hz amplitude ${R.amp('O1', 100, 0.005, 0.02)}`]),
    ...(R.amp('O1', 1000, 0.005, 0.02) < 0.002 ? [] : [`matched leaks ${R.amp('O1', 1000, 0.005, 0.02)} at 1 kHz`]),
    ...(Math.abs(R.amp('O2', 1000, 0.005, 0.02) / 0.0459 - 1) < 0.06 ? [] : [`mismatched hum ${R.amp('O2', 1000, 0.005, 0.02)}, expected 0.0459`])],
  'integrator-with-reset-switch': R => [...R.near('OUT', 3.9e-3, -3.9, 0.12), ...R.in('OUT', 4.45e-3, -0.05, 0.05), ...R.near('OUT', 8.9e-3, -4.4, 0.12)],
  'peak-detector-with-hold-and-reset': R => [...R.near('PK', 4.5e-3, 1.0, 0.03), ...R.near('PK', 7.5e-3, 1.0, 0.03), ...R.in('PK', 8.35e-3, -0.05, 0.1), ...R.near('PK', 10.5e-3, 0.5, 0.04)],
  'programmable-gain-inverting-amplifier': R => [0, 1, 2, 3].flatMap(k => { const g = [1, 2, 5, 10][k], a = R.amp('OUT', 1000, k * 3e-3 + 1e-3, k * 3e-3 + 3e-3); return Math.abs(a / (0.1 * g) - 1) < 0.02 ? [] : [`gain step ${k}: amplitude ${a.toFixed(4)}, expected ${(0.1 * g).toFixed(3)}`]; }),
  'transistor-log-amplifier-npn': R => {
    const v = [2.9e-3, 5.9e-3, 8.9e-3, 11.9e-3].map(t => R.v('OUT', t)), d = [v[0] - v[1], v[1] - v[2], v[2] - v[3]];
    R.logs.push(`decade steps ${d.map(x => (x * 1e3).toFixed(1)).join(', ')} mV`);
    return d.flatMap((x, i) => Math.abs(x - 0.0596) < 0.003 ? [] : [`decade ${i}: step ${(x * 1e3).toFixed(1)} mV, expected 59.6`]);
  },
};
export const acChecks = {
  'cascaded-stages-vs-single-gain-bandwidth': A => [
    ...A.near('ONE', 10, 60, 0.3), ...A.near('TWO', 10, 60, 0.3),
    ...A.nearF('single stage -3 dB', A.cross('ONE', 57), 1000, 0.08),
    ...A.nearF('two stages -3 dB', A.cross('TWO', 57), 20400, 0.12)],
};
