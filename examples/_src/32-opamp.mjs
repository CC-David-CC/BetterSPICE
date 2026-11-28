import { sch, SIM, TAU, OP, OP5, TL, D4148, Q3904, NS, zen, eng } from './_k.mjs';

export default function (def) {
  const cat = 'Op-amp circuits';
  const A = (S, id, col, row, nets, p = OP) => S.p(id, 'opamp', col, row, 'r', nets, p, '3pin');

  def({ slug: 'voltage-follower', category: cat, name: 'Voltage follower (buffer)',
    description: 'Unity-gain buffer: the output copies the input while drawing no current from it. A 10 kΩ source feeds a 1 kΩ load: directly the load would get only 1 kΩ / 11 kΩ = 9 % of the signal (0.09 V for 1 V), with the follower the full signal arrives.',
    ac: ['V1', 10, 1e7], sim: SIM(2e-6, 4e-3, 2.5) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 1000 }, 0, 0);
    S.R('RS', 'SRC', 'IN', 10000, 1, 0);
    A(S, 'U1', 2.5, 0, ['IN', 'OUT', 'OUT']);
    S.R('RL', 'OUT', 0, 1000, 3.5, 1, 'v');
    S.R('RD', 'SRC', 'DIV', 10000, 1, 2.2); S.R('RLD', 'DIV', 0, 1000, 2, 2.2, 'v');
    S.v('V source', 'SRC').v('V buffered', 'OUT').v('V unbuffered', 'DIV');
  });

  def({ slug: 'precision-full-wave-rectifier', category: cat, name: 'Precision full-wave rectifier (absolute value)',
    description: 'A1 is an inverting half-wave stage whose diodes keep the loop closed, A2 sums it with the input at a 2:1 ratio. The output is |Vin| for a 100 mV sine with no diode drop, impossible with plain diodes.',
    ac: null, sim: SIM(2e-6, 4e-3, 0.5) }, c => {
    const S = sch(c, { W: 12, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 0.1, freq: 1000 }, 0, 0);
    S.R('R1', 'IN', 'N1', 10000, 1, 0);
    A(S, 'U1', 2.7, 0, [0, 'N1', 'OA']);
    S.D('D1', 'X', 'OA', D4148, 2.7, -1.6);
    S.D('D2', 'OA', 'N1', D4148, 2.7, 1.6);
    S.R('R2', 'N1', 'X', 10000, 1.8, -2.8);
    S.R('R3', 'IN', 'N2', 10000, 4.7, -1.2);
    S.R('R4', 'X', 'N2', 5000, 4.7, 0.5);
    S.R('R5', 'N2', 'OUT', 10000, 5.8, -1.2);
    A(S, 'U2', 6, 1, [0, 'N2', 'OUT']);
    S.v('V in', 'IN').v('V x', 'X').v('V out', 'OUT');
  });

  def({ slug: 'precision-peak-detector', category: cat, name: 'Precision peak detector',
    description: 'The diode sits inside the feedback loop of A1, so it charges C1 to the true peak with no 0.6 V drop, even for 100 mV signals. A2 buffers the held voltage. The amplitude steps up and down as the 5 Hz modulation moves.',
    sim: SIM(5e-6, 0.4, 0.8) }, c => {
    const S = sch(c, { W: 12 });
    S.V('V1', 'vsin', 'M', 0, { amp: 0.2, freq: 5 }, 0, 0);
    S.V('V2', 'vsin', 'IN', 'M', { amp: 0.3, freq: 1000 }, 0, -1);
    A(S, 'U1', 1.8, 0, ['IN', 'OUT', 'OA']);
    S.D('D1', 'OA', 'OUT', D4148, 3, 0);
    S.C('C1', 'OUT', 0, 100e-9, 4, 1, 'v'); S.R('R1', 'OUT', 0, 2e6, 5, 1, 'v');
    S.v('V in', 'IN').v('V peak', 'OUT');
  });

  def({ slug: 'log-amplifier', category: cat, name: 'Logarithmic amplifier',
    description: 'A diode in the feedback path of an inverting amplifier makes the output proportional to −ln(Vin): equal input ratios (a decade) give equal output steps of about 0.1 V. The input ramps from 0.01 V to 10 V.',
    sim: SIM(5e-6, 0.01, 1.5) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vfunc', 'IN', 0, { wave: 'sawtooth', freq: 100, vpp: 9.98, levels: 'custom', offset: 5 }, 0, 0);
    S.R('R1', 'IN', 'N', 10000, 1, 0);
    A(S, 'U1', 2.5, 0, [0, 'N', 'OUT']);
    S.D('D1', 'N', 'OUT', D4148, 2.5, -2.2);
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'antilog-amplifier', category: cat, name: 'Antilogarithmic (exponential) amplifier',
    description: 'The diode moves to the input of the inverting amplifier: the output is −R·Is·exp(Vin/nVt), growing roughly 10 times for each 100 mV of input. A 0 V to 0.65 V ramp sweeps it from microvolts to a few volts.',
    sim: SIM(5e-6, 0.01, 6) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vfunc', 'IN', 0, { wave: 'sawtooth', freq: 100, vpp: 0.66, levels: 'from0' }, 0, 0);
    S.D('D1', 'IN', 'N', D4148, 1, 0);
    A(S, 'U1', 2.5, 0, [0, 'N', 'OUT']);
    S.R('RF', 'N', 'OUT', 1000, 2.5, -2.2);
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'transimpedance-amplifier-compensated', category: cat, name: 'Transimpedance amplifier with feedback capacitor',
    description: 'A photodiode (current source with 47 pF junction capacitance) feeds the virtual ground. Rf = 100 kΩ converts 10 µA to −1 V. Cf = 3.3 pF cancels the pole made by the diode capacitance and tames the overshoot on the 100 kHz square edges. Try removing it.',
    sim: SIM(1e-8, 6e-5, 1.5, 1e-5) }, c => {
    const S = sch(c, { W: 13 });
    S.V('IP', 'ifunc', 'N', 0, { wave: 'square', freq: 100000, ipp: 10e-6, levels: 'from0' }, 0, 0);
    S.C('CD', 'N', 0, 47e-12, 1, 1.4, 'v');
    S.R('RF', 'N', 'OUT', 100000, 2.7, -2.2);
    S.C('CF', 'N', 'OUT', 3.3e-12, 2.7, -3.9);
    A(S, 'U1', 2.7, 0, [0, 'N', 'OUT'], { gain: 1e6, gbw: 1e7, slew: 1e7, rail: 0, rout: 10 });
    S.v('V out', 'OUT').v('V diode', 'N');
  });

  def({ slug: 'comparator-with-hysteresis', category: cat, name: 'Comparator with hysteresis (noise immunity)',
    description: 'R1/R2 feed part of the output back to the + input. The thresholds are ±0.45 V (5 V × R2 / (R1 + R2) = 5 V × 1 kΩ / 11 kΩ). A 1 kHz triangle with 0.3 V of 30 kHz noise switches the output once per edge instead of chattering at each noisy crossing.',
    sim: SIM(1e-6, 3e-3, 6) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vfunc', 'M', 0, { wave: 'triangle', freq: 1000, vpp: 3, levels: 'centred' }, 0, 0);
    S.V('V2', 'vsin', 'IN', 'M', { amp: 0.3, freq: 30000 }, 0, -1);
    S.DC('VP', 'VCC', 5, 4.6, -1); S.V('VN', 'vdc', 0, 'VEE', { v: 5 }, 4.6, 0.3);
    S.p('U1', 'comparator', 3, 0, 'r', ['FB', 'IN', 'OUT', 'VCC', 'VEE'], { hyst: 0, tpd: 1e-7 });
    S.R('R1', 'OUT', 'FB', 10000, 1.8, 1.8);
    S.R('R2', 'FB', 0, 1000, 1.8, 3.5, 'v');
    S.v('V in', 'IN').v('V out', 'OUT').v('V fb', 'FB');
  });

  def({ slug: 'window-comparator', category: cat, name: 'Window comparator',
    description: 'Two comparators watch for the input leaving the 1 V to 3 V window. A diode-OR makes the output go high whenever Vin is outside it. The triangle sweeps 0 V to 4 V so both limits are crossed in each cycle.',
    sim: SIM(2e-6, 4e-3, 6) }, c => {
    const S = sch(c, { W: 13, H: 13 });
    S.V('V1', 'vfunc', 'IN', 0, { wave: 'triangle', freq: 500, vpp: 4, levels: 'from0' }, 0, 0);
    S.DC('VCC', 'VCC', 5, 0, 1.3);
    S.DC('VH', 'THH', 3, 0.9, 1.3); S.DC('VL', 'THL', 1, 1.7, 1.3);
    S.p('UH', 'comparator', 3.2, -0.5, 'r', ['IN', 'THH', 'AH', 'VCC', 0], { tpd: 1e-7 });
    S.p('UL', 'comparator', 3.2, 1, 'r', ['THL', 'IN', 'AL', 'VCC', 0], { tpd: 1e-7 });
    S.D('D1', 'AH', 'OUT', D4148, 4.3, -0.5); S.D('D2', 'AL', 'OUT', D4148, 4.3, 1);
    S.R('RL', 'OUT', 0, 10000, 5.3, 0.25, 'v');
    S.v('V in', 'IN').v('V out', 'OUT').v('V high', 'AH').v('V low', 'AL');
  });

  def({ slug: 'zero-crossing-detector', category: cat, name: 'Zero-crossing detector',
    description: 'A comparator with its reference at ground turns a 200 mV, 1 kHz sine into a clean 0 V to 5 V square wave whose edges mark each zero crossing. The result is a timing reference for phase meters and PLLs.',
    sim: SIM(1e-6, 4e-3, 6) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 0.2, freq: 1000 }, 0, 0);
    S.DC('VCC', 'VCC', 5, 1.3, -1.2);
    S.p('U1', 'comparator', 3, 0, 'r', ['IN', 0, 'OUT', 'VCC', 0], { tpd: 5e-7 });
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'howland-current-source', category: cat, name: 'Howland voltage-controlled current source',
    description: 'With R1 = R2 = R3 = R4 = 1 kΩ the load current equals −Vin/1 kΩ no matter what the load is (here 470 Ω, a 2 V peak sine gives 2 mA peak and the amplifier output swings to 2 Vx − Vin).',
    sim: SIM(2e-6, 4e-3, 6) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 2, freq: 1000 }, 0, 0);
    S.R('R1', 'IN', 'N', 1000, 1, 0);
    A(S, 'U1', 2.7, 0, ['X', 'N', 'OUT']);
    S.R('R2', 'N', 'OUT', 1000, 2.7, -2.2);
    S.R('R3', 'OUT', 'X', 1000, 4, 1.8);
    S.R('R4', 'X', 0, 1000, 3, 2.8, 'v');
    S.R('RL', 'X', 0, 470, 4.3, 3, 'v');
    S.v('V in', 'IN').v('V out', 'OUT').v('V load', 'X').i('I load', 'RL');
  });

  def({ slug: 'gyrator-simulated-inductor', category: cat, name: 'Gyrator: op-amp simulated inductor',
    description: 'C1, R2 and a follower make node A look like R1 in series with L = R1·R2·C1 = 1 H (R1 = 100 Ω, R2 = 1 MΩ, C1 = 10 nF) to ground. Together with the 1 µF capacitor the resonance is near 160 Hz. A square wave excites it and it rings.',
    ac: ['V1', 10, 1e4], sim: SIM(2e-5, 0.1, 2.5) }, c => {
    const S = sch(c, { W: 13, H: 13 });
    S.V('V1', 'vsquare', 'SRC', 0, { vlo: 0, vhi: 1, freq: 10 }, 0, 0);
    S.R('RS', 'SRC', 'A', 10000, 1, 0);
    S.C('CT', 'A', 0, 1e-6, 1.8, 1.8, 'v');
    S.C('C1', 'A', 'B', 10e-9, 3, 0);
    S.R('R2', 'B', 0, 1000000, 4, 1.4, 'v');
    A(S, 'U1', 5.2, 0, ['B', 'Y', 'Y']);
    S.R('R1', 'Y', 'A', 100, 5.2, -2.2);
    S.v('V src', 'SRC').v('V a', 'A').v('V y', 'Y');
  });

  def({ slug: 'sample-and-hold-opamp', category: cat, name: 'Sample-and-hold with op-amp buffers',
    description: 'A switch driven by a short 15 µs pulse every 100 µs charges the 1 nF hold capacitor to the 1 kHz input. The output buffer holds the value between samples. The output is a staircase that follows the sine. Droop is set by the 1 pA-class leakage.',
    sim: SIM(5e-7, 2e-3, 2.5) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 2, freq: 1000 }, 0, 0);
    S.V('VCK', 'vpulse', 'CK', 0, { v1: 0, v2: 5, width: 1.5e-5, period: 1e-4, rise: 1e-8, fall: 1e-8 }, 0, 1.4);
    A(S, 'U1', 1.8, 0, ['IN', 'B', 'B']);
    S.p('S1', 'vswitch', 3.1, 0, 'r', ['B', 'H', 'CK', 0], { von: 2.5, voff: 2, ron: 50, roff: 1e12 });
    S.C('CH', 'H', 0, 1e-9, 4, 1.4, 'v');
    A(S, 'U2', 5.5, 0, ['H', 'OUT', 'OUT']);
    S.v('V in', 'IN').v('V hold', 'H').v('V out', 'OUT').v('Clock', 'CK');
  });

  def({ slug: 'voltage-to-current-converter-mosfet', category: cat, name: 'Voltage-to-current converter (grounded sense resistor)',
    description: 'The op-amp drives a MOSFET until the voltage across Rs equals Vin, so the load current is Vin/Rs = 1 mA per volt no matter how the 1 kΩ load, 12 V rail and transistor vary. A 0 V to 5 V ramp gives 0-5 mA.',
    sim: SIM(1e-5, 0.01, 12) }, c => {
    const S = sch(c, { W: 13 });
    S.DC('VCC', 'VCC', 12, 0, 1.4);
    S.V('V1', 'vfunc', 'IN', 0, { wave: 'triangle', freq: 200, vpp: 5, levels: 'from0' }, 0, 0);
    A(S, 'U1', 1.8, 0, ['IN', 'S', 'G']);
    S.p('M1', 'nmos', 3.5, 0, 'r', ['D', 'G', 'S'], { vto: 2, kp: 0.1, lambda: 0.01 });
    S.R('RL', 'VCC', 'D', 1000, 3.5, -1.7, 'v');
    S.R('RS', 'S', 0, 1000, 3.5, 1.7, 'v');
    S.v('V in', 'IN').v('V source', 'S').v('V drain', 'D').i('I load', 'RL');
  });

  def({ slug: 'pi-controller-opamp', category: cat, name: 'Op-amp PI controller step response',
    description: 'Rin = 10 kΩ, Rf = 20 kΩ in series with Cf = 100 nF in the feedback path: gain −Rf/Rin = −2 plus an integral term (1/(Rin·Cf) = 1000 per second). A 1 V step in the error moves the (inverted) output by −2 V and then ramps down at 1000 V/s while the error persists.',
    sim: SIM(2e-6, 0.012, 14) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vpulse', 'IN', 0, { v1: 0, v2: 1, delay: 1e-3, width: 5e-3, period: 0.012, rise: 1e-6, fall: 1e-6 }, 0, 0);
    S.R('R1', 'IN', 'N', 10000, 1, 0);
    A(S, 'U1', 2.7, 0, [0, 'N', 'OUT']);
    S.R('RF', 'N', 'M', 20000, 2.7, -1.8);
    S.C('CF', 'M', 'OUT', 100e-9, 3.9, -1.8);
    S.v('V error', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'single-supply-ac-amplifier', category: cat, name: 'Single-supply AC-coupled amplifier',
    description: 'On a single 9 V rail the op-amp is biased at 4.5 V by two 100 kΩ resistors. C1 and C3 block DC. Gain 1 + Rf/R1 = 11 amplifies a 100 mV, 1 kHz signal to 1.1 V peak centred on half the supply, leaving headroom both ways.',
    ac: ['V1', 10, 1e6], sim: SIM(2e-6, 4e-3, 9) }, c => {
    const S = sch(c, { W: 13, H: 13 });
    S.DC('VCC', 'VCC', 9, 0, 1.4);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 0.1, freq: 1000 }, 0, 0);
    S.C('C1', 'SRC', 'P', 1e-6, 1, 0);
    S.R('RA', 'VCC', 'P', 100000, 1.7, -1.7, 'v'); S.R('RB', 'P', 0, 100000, 1.7, 1.7, 'v');
    S.p('U1', 'opamp', 3.2, 0, 'r', ['P', 'N', 'O', 'VCC', 0], { gain: 1e5, gbw: 1e6, slew: 5e5, rail: 0.1 }, '5pin');
    S.R('RF', 'N', 'O', 100000, 3.2, -2.2);
    S.R('R1', 'N', 'G', 10000, 3.2, 2);
    S.C('CG', 'G', 0, 100e-6, 3.2, 3.6, 'v');
    S.C('C3', 'O', 'OUT', 1e-6, 4.6, 0);
    S.R('RL', 'OUT', 0, 10000, 5.5, 1, 'v');
    S.v('V in', 'SRC').v('V out', 'OUT').v('V bias', 'P').v('V op', 'O');
  });

  def({ slug: 'charge-amplifier', category: cat, name: 'Charge amplifier',
    description: 'A 100 pF sensor capacitance (piezo-style) is stepped by 1 V through the virtual ground. The charge moves onto Cf = 1 nF, so Vout = −Q/Cf = −0.1 V. Rf = 10 MΩ resets the output with τ = 10 ms, which sets the low-frequency limit.',
    sim: SIM(1e-5, 0.05, 0.3) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vpulse', 'IN', 0, { v1: 0, v2: 1, delay: 2e-3, width: 0.025, period: 0.05, rise: 1e-6, fall: 1e-6 }, 0, 0);
    S.C('CS', 'IN', 'N', 100e-12, 1, 0);
    A(S, 'U1', 2.7, 0, [0, 'N', 'OUT']);
    S.C('CF', 'N', 'OUT', 1e-9, 2.7, -1.8);
    S.R('RF', 'N', 'OUT', 10e6, 2.7, -3.4);
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'opamp-gbw-slew-limits', category: cat, name: 'Op-amp bandwidth and slew-rate limits',
    description: 'Inverting amplifier of gain -9 (noise gain 10) built with a 1 MHz gain-bandwidth, 0.5 V/µs part: closed-loop bandwidth is 100 kHz (the gain is down 3 dB there), so a 200 kHz sine has less than half the gain (0.45). A 10 V p-p, 50 kHz sine needs 1.6 V/µs, more than the slew rate, and turns into a triangle.',
    ac: ['V1', 1e3, 1e7], sim: SIM(2e-8, 6e-5, 12, 1e-5) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 0.5, freq: 50000 }, 0, 0);
    S.R('R1', 'IN', 'N', 1000, 1, 0);
    S.R('RF', 'N', 'OUT', 9000, 2.7, -1.8);
    A(S, 'U1', 2.7, 0, [0, 'N', 'OUT'], { gain: 1e5, gbw: 1e6, slew: 5e5, rail: 0, rout: 10 });
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'voltage-controlled-amplifier-multiplier', category: cat, name: 'Voltage-controlled gain with analog multiplier',
    description: 'An AD633-type multiplier computes W = X·Y/10 V. With a 1 V, 5 kHz tone on X and a slow 0 V to 10 V control ramp on Y, the output amplitude follows the control: an amplitude modulator or voltage-controlled attenuator.',
    sim: SIM(2e-6, 0.01, 1.2, 1e-3) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vsin', 'X', 0, { amp: 1, freq: 5000 }, 0, 0);
    S.V('V2', 'vfunc', 'Y', 0, { wave: 'triangle', freq: 100, vpp: 10, levels: 'from0' }, 0, 1.4);
    S.DC('VP', 'VCC', 15, 3.6, -0.6); S.V('VN', 'vdc', 0, 'VEE', { v: 15 }, 3.6, 0.8);
    S.p('U1', 'mult', 2.2, 0.35, 'r', ['X', 0, 'Y', 0, 0, 'W', 'VCC', 'VEE'], { scale: 10 });
    S.v('V x', 'X').v('V y', 'Y').v('V w', 'W');
  });

  def({ slug: 'frequency-doubler-multiplier', category: cat, name: 'Frequency doubler with an analog multiplier',
    description: 'Feeding both multiplier inputs from the same 1 kHz, 5 V sine gives sin² = (1 − cos 2ωt)/2: a 2 kHz component of 1.25 V amplitude on a 1.25 V DC offset. Squarer, frequency doubler and power detector in one.',
    sim: SIM(2e-6, 4e-3, 3) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vsin', 'X', 0, { amp: 5, freq: 1000 }, 0, 0);
    S.DC('VP', 'VCC', 15, 3.6, -0.6); S.V('VN', 'vdc', 0, 'VEE', { v: 15 }, 3.6, 0.8);
    S.p('U1', 'mult', 2.2, 0.35, 'r', ['X', 0, 'X', 0, 0, 'W', 'VCC', 'VEE'], { scale: 10 });
    S.v('V x', 'X').v('V w', 'W');
  });

  def({ slug: 'precision-clamp-opamp', category: cat, name: 'Precision limiter (active clipper)',
    description: 'Zeners in the feedback loop of an inverting amplifier (gain −2) limit the output to ±(Vz + 0.7) sharply, with no soft knee and low output impedance. A 3 V-peak sine becomes a flat-topped wave at about ±3.5 V.',
    sim: SIM(2e-6, 4e-3, 7) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 3, freq: 1000 }, 0, 0);
    S.R('R1', 'IN', 'N', 5000, 1, 0);
    A(S, 'U1', 2.7, 0, [0, 'N', 'OUT']);
    S.R('RF', 'N', 'OUT', 10000, 2.7, -1.8);
    S.D('Z1', 'MID', 'OUT', zen(2.7, 3), 2.7, -3.5, 'h', 'zener');
    S.D('Z2', 'MID', 'N', zen(2.7, 3), 1.5, -3.5, 'h', 'zener');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'voltage-to-frequency-integrator', category: cat, name: 'Voltage-to-frequency converter (integrate and reset)',
    description: 'An integrator fed from a 2 V reference ramps down at −Vin/(RC) = −2000 V/s. When it reaches about −4 V a comparator (with hysteresis) closes a reset switch that discharges C1, producing a sawtooth between roughly −4 V and −2 V whose frequency is proportional to the input voltage.',
    sim: SIM(2e-6, 0.01, 5) }, c => {
    const S = sch(c, { W: 13, H: 13 });
    S.DC('VIN', 'IN', 2, 0, 0);
    S.R('R1', 'IN', 'N', 10000, 1, 0);
    A(S, 'U1', 2.7, 0, [0, 'N', 'OUT']);
    S.C('C1', 'N', 'OUT', 100e-9, 2.7, -1.9);
    S.p('SW', 'vswitch', 4.2, -1.9, 'r', ['N', 'OUT', 'RST', 0], { von: 2.5, voff: 2, ron: 20, roff: 1e12 });
    S.DC('VCC', 'VCC', 5, 5.4, 1.4); S.V('VTH', 'vdc', 0, 'TH', { v: 3 }, 6.3, 1.4); S.V('VEE', 'vdc', 0, 'VEE', { v: 5 }, 7.2, 1.4);
    S.p('U2', 'comparator', 6.2, -0.8, 'r', ['TH', 'OUT', 'RST', 'VCC', 'VEE'], { tpd: 1e-7, hyst: 2 });
    S.v('V out', 'OUT').v('V reset', 'RST');
  });
}
