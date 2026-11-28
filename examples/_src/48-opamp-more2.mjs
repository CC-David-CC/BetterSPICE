import { sch, SIM, OP, OP5, NS, PS, NM, NML, D4148, Q3904, Q3906, zen } from './_an.mjs';

// More op-amp circuits, part 2 (agent AN, 2026-11-04).
const cat = 'Op-amp circuits';
const A = (S, id, col, row, nets, p = OP) => S.p(id, 'opamp', col, row, 'r', nets, p, '3pin');
const ramp = (pts) => ({ points: pts });

export default function (def) {
  def({ slug: 'high-side-current-sense-opamp-mosfet', category: cat, name: 'High-side current sense with op-amp and MOSFET',
    description: 'A 0.1 Ω shunt sits in the 12 V supply line of the load. The op-amp forces the same voltage across a 100 Ω resistor. The P-MOSFET passes that small current (I·0.1/100) to ground into 4.7 kΩ, so Vout = I × 0.1 × 4.7k/100 = 4.7 V per ampere, referenced to ground even though the shunt is at 12 V. A second load switches in at 5 ms.',
    sim: SIM(2e-6, 0.01, 8, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.DC('V1', 'VCC', 12, 0, 0);
    S.R('RS', 'VCC', 'LP', 0.1, 1, -1.2);
    S.R('RL1', 'LP', 0, 24, 1.7, 0.6, 'v');
    S.R('RL2', 'LP', 'L2', 12, 2.4, 0.2, 'v');
    S.p('SW', 'vswitch', 2.4, 1.6, 'r', ['L2', 0, 'CTL', 0], { von: 2.5, voff: 2.5, ron: 0.01, roff: 1e12 });
    S.V('VC', 'vpulse', 'CTL', 0, { v1: 0, v2: 5, delay: 5e-3, width: 1, period: 2, rise: 1e-6, fall: 1e-6 }, 3.2, 1.6);
    S.R('RG', 'VCC', 'N', 100, 1, -2.6);
    A(S, 'U1', 3.4, -1.6, ['LP', 'N', 'G']);
    S.p('M1', 'pmos', 4.6, -0.4, 'r', ['OUT', 'G', 'N'], PS);
    S.R('RO', 'OUT', 0, 4700, 5.4, 1.4, 'v');
    S.v('V out', 'OUT').v('V load', 'LP');
    S.note('Iload = 0.5 A, then 1.48 A at 5 ms. Vout = Iload x Rs x Ro / Rg: 2.35 V then 6.96 V, ground referenced.');
  });

  def({ slug: '4-20ma-current-loop-transmitter', category: cat, name: '4-20 mA current-loop transmitter (0 V to 5 V in)',
    description: 'An op-amp and a MOSFET make a current sink with a 100 Ω sense resistor: the op-amp forces V(SENSE) = 0.4 V + 0.32 × Vin, so the loop current is 4 mA at 0 V in and 20 mA at 5 V in, whatever the 24 V loop sees (here 250 Ω of receiver). Vin steps through 0, 2.5 and 5 V.',
    sim: SIM(2e-6, 0.012, 2.2, 0.001) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99 });
    S.V('V1', 'vpwl', 'VIN', 0, ramp([[0, 0], [3e-3, 0], [3.001e-3, 2.5], [6e-3, 2.5], [6.001e-3, 5], [1, 5]]), 8, 12);
    S.DC('VR', 'VREF', 5, 8, 22);
    S.R('RA', 'VIN', 'P', 10000, 14, 10);
    S.R('RB', 'VREF', 'P', 40000, 14, 18);
    S.R('RC', 'P', 0, 5333.33, 22, 21, 'v');
    S.p('U1', 'opamp', 28, 14, 'mx', ['P', 'SENSE', 'G'], OP, '3pin');
    S.DC('VL', 'LOOP', 24, 43, 9);
    S.R('RLD', 'LOOP', 'D', 250, 37, 8, 'v');
    S.p('M1', 'nmos', 36, 14, 'r', ['D', 'G', 'SENSE'], NML, 'power');
    S.R('RSN', 'SENSE', 0, 100, 37, 20, 'v');
    S.v('V in', 'VIN').v('V sense', 'SENSE').v('V drain', 'D');
    S.note('Loop current = V(SENSE) / 100 ohm: 4 mA, 12 mA, 20 mA for Vin = 0, 2.5, 5 V. 250 ohm is the receiver in the loop.');
  });

  def({ slug: '4-20ma-receiver-with-fault-detect', category: cat, name: '4-20 mA receiver: 0 V to 5 V output and broken-loop alarm',
    description: 'The loop current flows through a 250 Ω resistor (1 V to 5 V for 4 to 20 mA). A difference amplifier subtracts the 1 V live-zero and applies a gain of 1.25, so 0 V to 5 V corresponds to 4-20 mA. A comparator raises FAULT when the loop falls below 3.6 mA (0.9 V), which only a broken wire or dead transmitter can do. The current sweeps 0 to 22 mA. The ideal op-amp has no rail clamp, so below 4 mA the output goes negative (−1.25 V at 0 mA).',
    sim: SIM(1e-5, 0.02, 6, 0.002) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99, labels: ['VCC'] });
    S.V('IL', 'ifunc', 'SENSE', 0, { wave: 'triangle', freq: 100, ipp: 22e-3, levels: 'from0' }, 8, 18);
    S.R('RSN', 'SENSE', 0, 250, 13, 18, 'v');
    S.DC('VR1', 'VR', 1, 18, 8);
    S.R('R1', 'VR', 'N', 40000, 24, 6); S.R('R2', 'N', 'OUT', 50000, 32, 3);
    S.R('R3', 'SENSE', 'P', 40000, 24, 12); S.R('R4', 'P', 0, 50000, 27, 16, 'v');
    A(S, 'U1', 32, 9, ['P', 'N', 'OUT']);
    S.DC('VCC', 'VCC', 5, 30, 22); S.DC('VT', 'VTH', 0.9, 16, 29);
    S.p('U2', 'comparator', 24, 26, 'r', ['VTH', 'SENSE', 'FAULT', 'VCC', 0], { tpd: 1e-7 });
    S.v('V sense', 'SENSE').v('V out', 'OUT').v('V fault', 'FAULT');
    S.note('V out = 1.25 x (V(SENSE) - 1 V) for 4-20 mA; FAULT goes high while the loop current is below 3.6 mA.');
  });

  def({ slug: 'electronic-load-constant-current', category: cat, name: 'Constant-current electronic load',
    description: 'The op-amp drives a power MOSFET until the voltage across the 0.5 Ω sense resistor equals the set voltage, so the load draws Vset / 0.5 Ω whatever the source does. A source under test (8 to 16 V triangle behind 1 Ω) sweeps in voltage while the set voltage steps from 0.5 V to 1.0 V: the current holds 1 A and then 2 A.',
    sim: SIM(4e-6, 0.02, 18, 0.002) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('VS', 'vfunc', 'SRC', 0, { wave: 'triangle', freq: 100, vpp: 8, levels: 'custom', offset: 12 }, 0, 0);
    S.R('RSRC', 'SRC', 'DRN', 1, 1, -1.4);
    S.V('VSET', 'vpwl', 'VSET', 0, ramp([[0, 0.5], [10e-3, 0.5], [10.001e-3, 1], [1, 1]]), 0, 2);
    A(S, 'U1', 2.4, 1.2, ['VSET', 'SENSE', 'G']);
    S.p('M1', 'nmos', 3.6, 0.2, 'r', ['DRN', 'G', 'SENSE'], NM, 'power');
    S.R('RSN', 'SENSE', 0, 0.5, 4.4, 1.6, 'v');
    S.v('V drain', 'DRN').v('V sense', 'SENSE').v('V set', 'VSET');
    S.note('Load current = V(SENSE) / 0.5 ohm = 1 A for the first 10 ms, 2 A afterwards, while V drain moves with the source.');
  });

  def({ slug: 'rail-splitter-virtual-ground', category: cat, name: 'Rail splitter: virtual ground from a single 12 V supply',
    description: 'A divider sets half the supply (6 V) and the op-amp follower buffers it so it can both source and sink current: for 5 ms a 120 Ω load to ground draws 50 mA out of the buffer, then a 120 Ω load from the 12 V rail pushes 50 mA into it. The artificial ground stays within a few millivolts of 6 V both ways.',
    sim: SIM(4e-6, 0.012, 13, 0.001) }, c => {
const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99 });
    S.DC('V1', 'VCC', 12, 8, 16);
    S.R('R1', 'VCC', 'MID', 10000, 14, 12, 'v'); S.R('R2', 'MID', 0, 10000, 14, 18, 'v');
    S.C('C1', 'MID', 0, 10e-6, 18, 18, 'v');
    S.p('U1', 'opamp', 28, 16, 'r', ['MID', 'OUT', 'OUT', 'VCC', 0], { gain: 1e6, gbw: 1e7, slew: 1e7, rail: 0, rout: 0.05 }, '5pin');
    S.p('SD', 'vswitch', 40, 16, 'r', ['OUT', 'LD', 'PH1', 0], { von: 2.5, voff: 2.5, ron: 0.01, roff: 1e12 });
    S.R('RD', 'LD', 0, 120, 45, 19, 'v');
    S.p('SU', 'vswitch', 46, 8, 'ml', ['VCC', 'LU', 'PH2', 0], { von: 2.5, voff: 2.5, ron: 0.01, roff: 1e12 });
    S.R('RU', 'LU', 'OUT', 120, 38, 8, 'H');
    S.V('VP1', 'vpulse', 'PH1', 0, { v1: 0, v2: 5, delay: 0, width: 5e-3, period: 10e-3, rise: 1e-6, fall: 1e-6 }, 38, 24);
    S.V('VP2', 'vpulse', 'PH2', 0, { v1: 0, v2: 5, delay: 5e-3, width: 5e-3, period: 10e-3, rise: 1e-6, fall: 1e-6 }, 52, 14);
    S.v('V out', 'OUT').v('V ph1', 'PH1').v('V mid', 'MID');
    S.note('Phase 1 (0-5 ms): the op-amp sources 50 mA into RD. Phase 2: it sinks 50 mA from RU. V out stays at 6 V.');
  });

  def({ slug: 'analog-computer-damped-oscillator', category: cat, name: 'Analog computer: solving a damped oscillator with op-amps',
    description: 'Two integrators, an inverter and a summer solve x\'\' = -ω²x - 2ζωx\' for ω = 1000 rad/s and ζ = 0.1: the second integrator starts at 1 V (the initial position) and its output rings at 159 Hz with the amplitude shrinking by 0.53 each period, exactly e^(-ζωT). Change RD (the damping resistor) to change ζ.',
    sim: SIM(5e-6, 0.03, 1.2, 0.003) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['X', 'V', 'W', 'S'] });
    S.R('RI1', 'S', 'N1', 100000, 1, -1);
    A(S, 'U1', 2.4, -1, [0, 'N1', 'V']);
    S.C('C1', 'N1', 'V', 10e-9, 2.4, -3, 'h', { ic: 0 });
    S.R('RI2', 'V', 'N2', 100000, 3.8, -1);
    A(S, 'U2', 5.2, -1, [0, 'N2', 'X']);
    S.C('C2', 'N2', 'X', 10e-9, 5.2, -3, 'h', { ic: -1 });
    S.R('RW1', 'V', 'N4', 10000, 3.8, 1.4);
    A(S, 'U4', 5.2, 1.4, [0, 'N4', 'W']);
    S.R('RW2', 'N4', 'W', 10000, 5.2, 3.2);
    S.R('RA', 'X', 'N3', 10000, 0.8, 1.2);
    S.R('RD', 'W', 'N3', 50000, 0.8, 2.6);
    A(S, 'U3', 2.4, 1.6, [0, 'N3', 'S']);
    S.R('RF', 'N3', 'S', 10000, 2.4, 3.4);
    S.v('V x', 'X').v('V velocity', 'V').v('V s', 'S');
    S.note('X is the position (starts at 1 V), V the velocity. X = e^(-100 t) cos(995 t): peaks 0.53 and 0.28 at 6.3 and 12.6 ms.');
  });

  def({ slug: 'opamp-class-ab-output-booster', category: cat, name: 'Op-amp with complementary emitter-follower booster',
    description: 'A complementary NPN/PNP pair inside the feedback loop lets an op-amp drive an 8 Ω load with 125 mA peaks. The pair alone would have a ±0.6 V dead zone (crossover distortion). With the loop closed around it the op-amp jumps across the dead zone and the 1 V, 1 kHz output stays a clean sine with gain 2.',
    sim: SIM(2e-6, 0.004, 1.5, 0.0004) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99 });
    S.DC('VP', 'VCC', 12, 34, 4); S.V('VN', 'vdc', 0, 'VEE', { v: 12 }, 34, 27, 'V');
    S.V('V1', 'vsin', 'IN', 0, { amp: 0.5, freq: 1000 }, 8, 17);
    S.p('U1', 'opamp', 16, 16, 'mx', ['IN', 'FB', 'DRV'], OP, '3pin');
    S.p('Q1', 'npn', 26, 10, 'r', ['VCC', 'DRV', 'OUT'], Q3904);
    S.p('Q2', 'pnp', 26, 22, 'mx', ['VEE', 'DRV', 'OUT'], Q3906);
    S.R('RL', 'OUT', 0, 8, 34, 17, 'v');
    S.R('RF', 'OUT', 'FB', 10000, 20, 30, 'H');
    S.R('RG', 'FB', 0, 10000, 11, 23, 'v');
    S.v('V in', 'IN').v('V drive', 'DRV').v('V out', 'OUT');
    S.note('V drive (op-amp output) jumps across the 1.2 V dead zone of the pair; V out is a clean 1 V sine, gain 1 + RF / RG = 2.');
  });

  def({ slug: 'comparator-pwm-modulator', category: cat, name: 'Comparator PWM modulator: triangle versus control voltage',
    description: 'A 10 kHz triangle (0 V to 5 V) is compared with a DC control voltage: the output is high while the control is above the triangle, so its duty equals Vc / 5 V. The control steps 1 V, 2.5 V, 4 V for 20 %, 50 % and 80 % duty. This is the modulator inside every PWM controller.',
    sim: SIM(5e-7, 0.009, 5.5, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] });
    S.V('VT', 'vfunc', 'TRI', 0, { wave: 'triangle', freq: 10000, vpp: 5, levels: 'from0' }, 0, 0);
    S.V('VC', 'vpwl', 'VC', 0, ramp([[0, 1], [3e-3, 1], [3.0001e-3, 2.5], [6e-3, 2.5], [6.0001e-3, 4], [1, 4]]), 0, 2);
    S.DC('VS', 'VCC', 5, 0, -2);
    S.p('U1', 'comparator', 2.2, 0.6, 'r', ['VC', 'TRI', 'PWM', 'VCC', 0], { tpd: 1e-7 });
    S.R('RL', 'PWM', 0, 10000, 3.4, 1.4, 'v');
    S.v('V tri', 'TRI').v('V control', 'VC').v('V pwm', 'PWM');
    S.note('Duty cycle of V pwm = V control / 5 V: 20 %, 50 %, 80 % in the three 3 ms steps.');
  });

  def({ slug: 'bipolar-to-unipolar-level-shifter', category: cat, name: 'Bipolar to unipolar level shifter for an ADC input',
    description: 'An ADC that accepts 0 V to 5 V cannot take a ±5 V signal. Two 10 kΩ resistors average the signal with a 5 V reference to (Vin + 5 V) / 2, and a follower buffers it: the ±5 V, 100 Hz sine becomes a 0 V to 5 V sine centred on 2.5 V, with no output ever below ground.',
    sim: SIM(1e-5, 0.02, 6, 0.002) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 5, freq: 100 }, 0, 0);
    S.DC('VR', 'VREF', 5, 0, 2);
    S.R('R1', 'IN', 'P', 10000, 1.2, -0.6);
    S.R('R2', 'VREF', 'P', 10000, 1.2, 1.4);
    A(S, 'U1', 2.6, 0.4, ['P', 'OUT', 'OUT']);
    S.v('V in', 'IN').v('V out', 'OUT');
    S.note('Vout = (Vin + 5 V) / 2 : -5 V in gives 0 V out, +5 V gives 5 V, 0 V gives 2.5 V.');
  });

  def({ slug: 'zener-feedback-precision-limiter', category: cat, name: 'Precision limiter: back-to-back zeners in the feedback path',
    description: 'An inverting amplifier of gain -2 with two zener diodes in series opposition across the feedback resistor: below the zener voltage the stage is linear, above it the zeners conduct and the output clamps at about ±(Vz + Vf), here near ±5.9 V. A 5 V, 1 kHz input (10 V output unclipped) is flattened on both peaks.',
    sim: SIM(1e-6, 0.004, 8, 0.0004) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 5, freq: 1000 }, 0, 0);
    S.R('R1', 'IN', 'N', 10000, 1, 0);
    A(S, 'U1', 2.6, 0, [0, 'N', 'OUT']);
    S.R('RF', 'N', 'OUT', 20000, 2.6, -2.4);
    S.D('Z1', 'N', 'X', zen(5.1), 1.8, -4);
    S.D('Z2', 'OUT', 'X', zen(5.1), 3.4, -4, 'h');
    S.v('V in', 'IN').v('V out', 'OUT');
    S.note('Linear up to about 3 V of input; beyond that the zeners clamp the output near +-5.9 V (Vz 5.1 V + one forward drop).');
  });

  def({ slug: 'riaa-phono-preamp-equalization', category: cat, name: 'RIAA phono equalisation stage',
    description: 'An inverting stage whose feedback network (100k, 14.54k + 21.87n and 7.5n in parallel) produces the three RIAA playback time constants 3180 µs, 318 µs and 75 µs: +19 dB at 20 Hz, 0 dB at 1 kHz, -19.6 dB at 20 kHz relative to 1 kHz, the exact inverse of the record cutting curve. Open the Bode plot.',
    ac: ['V1', 10, 1e5], sim: SIM(1e-5, 0.01, 0.2, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 5e-3, freq: 1000 }, 0, 0);
    S.R('RIN', 'IN', 'N', 1000, 1, 0);
    A(S, 'U1', 2.6, 0, [0, 'N', 'OUT']);
    S.R('R1', 'N', 'OUT', 100000, 2.6, -2.4);
    S.R('R2', 'N', 'M', 14540, 1.8, -3.6); S.C('C2', 'M', 'OUT', 21.87e-9, 3.4, -3.6);
    S.C('C3', 'N', 'OUT', 7.5e-9, 2.6, -4.9);
    S.v('V in', 'IN').v('V out', 'OUT');
    S.note('Time constants: R1 x C3 x ... = 3180 / 318 / 75 us (50.05 Hz, 500.5 Hz, 2122 Hz). Gain at 1 kHz is about 10 (20 dB).');
  });
}

const riaa = (f) => { const w = 2 * Math.PI * f, t1 = 3180e-6, t2 = 318e-6, t3 = 75e-6; return 20 * Math.log10(Math.hypot(1, w * t2) / (Math.hypot(1, w * t1) * Math.hypot(1, w * t3))); };

export const checks = {
  'high-side-current-sense-opamp-mosfet': R => [...R.near('OUT', 4.5e-3, 2.35, 0.08), ...R.near('OUT', 9.5e-3, 6.96, 0.2)],
  '4-20ma-current-loop-transmitter': R => [[2.9e-3, 4], [5.9e-3, 12], [11.9e-3, 20]].flatMap(([t, mA]) => { const i = R.v('SENSE', t) / 100 * 1e3; R.logs.push(`loop current ${i.toFixed(3)} mA`); return Math.abs(i / mA - 1) < 0.01 ? [] : [`loop current at ${t}: ${i.toFixed(3)} mA, expected ${mA}`]; }),
  '4-20ma-receiver-with-fault-detect': R => {
    const bad = []; const T = R.time; let seenLow = 0, seenHigh = 0;
    for (let k = 0; k < T.length; k += 7) { const t = T[k], s = R.v('SENSE', t), o = R.v('OUT', t), f = R.v('FAULT', t) > 2.5;
      if (s > 0.2 && Math.abs(o - 1.25 * (s - 1)) > 0.05) bad.push(`t=${t}: out ${o.toFixed(3)} for sense ${s.toFixed(3)}`);
      if (Math.abs(s - 0.9) > 0.05 && f !== (s < 0.9)) bad.push(`t=${t}: fault=${f} at sense ${s.toFixed(3)}`);
      if (f) seenHigh++; else seenLow++; }
    if (!seenLow || !seenHigh) bad.push('fault never toggled'); R.logs.push('output = 1.25 x (V250 - 1) within 50 mV over the sweep, FAULT = (V250 < 0.9) at every sample'); return bad.slice(0, 5);
  },
  'electronic-load-constant-current': R => {
    const a = R.win('SENSE', 2e-3, 9.5e-3), b = R.win('SENSE', 12e-3, 19.5e-3), d = R.win('DRAIN', 2e-3, 9.5e-3);
    return [...(a.min > 0.495 && a.max < 0.505 ? [] : [`phase 1 sense ${a.min}..${a.max}, expected 0.5`]), ...(b.min > 0.99 && b.max < 1.01 ? [] : [`phase 2 sense ${b.min}..${b.max}, expected 1.0`]), ...(d.max - d.min > 3 ? [] : [`source voltage barely moved (${d.max - d.min})`])];
  },
  'rail-splitter-virtual-ground': R => [...R.near('OUT', 4.5e-3, 6, 0.03), ...R.near('OUT', 9.5e-3, 6, 0.03)],
  'analog-computer-damped-oscillator': R => [...R.near('X', 6.3149e-3, 0.5318, 0.02), ...R.near('X', 12.63e-3, 0.2828, 0.015)],
  'opamp-class-ab-output-booster': R => [...(Math.abs(R.amp('OUT', 1000, 1e-3, 4e-3) - 1) < 0.03 ? [] : [`output amplitude ${R.amp('OUT', 1000, 1e-3, 4e-3)}`]), ...(R.amp('OUT', 3000, 1e-3, 4e-3) < 0.01 ? [] : [`3rd harmonic ${R.amp('OUT', 3000, 1e-3, 4e-3)}`])],
  'comparator-pwm-modulator': R => [[0.5e-3, 2.9e-3, 0.2], [3.5e-3, 5.9e-3, 0.5], [6.5e-3, 8.9e-3, 0.8]].flatMap(([a, b, d]) => { const g = R.duty('PWM', a, b); return Math.abs(g - d) < 0.025 ? [] : [`duty ${g.toFixed(3)} expected ${d}`]; }),
  'bipolar-to-unipolar-level-shifter': R => { const w = R.win('OUT', 0.01, 0.02); return [...(w.min > -0.05 && w.min < 0.1 ? [] : [`min ${w.min}`]), ...(w.max > 4.9 && w.max < 5.05 ? [] : [`max ${w.max}`]), ...(Math.abs(w.mean - 2.5) < 0.1 ? [] : [`mean ${w.mean}`])]; },
  'zener-feedback-precision-limiter': R => { const w = R.win('OUT', 1e-3, 4e-3); return [...(w.max > 5.4 && w.max < 6.4 ? [] : [`positive clip ${w.max}`]), ...(w.min < -5.4 && w.min > -6.4 ? [] : [`negative clip ${w.min}`])]; },
};
export const acChecks = {
  'riaa-phono-preamp-equalization': A => [20, 50, 100, 500, 2000, 5000, 10000, 20000].flatMap(f => { const want = riaa(f) - riaa(1000) + A.db('OUT', 1000); const got = A.db('OUT', f); return Math.abs(got - want) < 0.12 ? [] : [`RIAA at ${f} Hz: ${got.toFixed(2)} dB, expected ${want.toFixed(2)}`]; }),
};
