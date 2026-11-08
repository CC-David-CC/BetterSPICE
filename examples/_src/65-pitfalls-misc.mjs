import { sch, SIM, NM, NML, SKY, D4148, Q3904, zen } from './_ex.mjs';

// Common circuits that are usually built wrong, part 6: sensing, power-path and parasitics (agent EX, 2026-11-08).
const OPA = { gain: 1e5, gbw: 1e6, slew: 1e7, rail: 0, rout: 50 };
const A3 = (S, id, col, row, nets, p = OPA) => S.p(id, 'opamp', col, row, 'r', nets, p, '3pin');
const A5 = (S, id, col, row, nets, p = OPA) => S.p(id, 'opamp', col, row, 'r', nets, p, '5pin');
const PMP = { vto: -2, kp: 2, lambda: 0.01, bodyDiode: 1, cgs: 1e-9, cgd: 1e-10 };

export default function (def) {
  def({ slug: 'ratiometric-pot-reading-supply-sag', category: 'Sensors', name: 'Potentiometer position: a ratiometric reading ignores the supply, a fixed reference does not',
    description: 'A potentiometer at mid-position is supplied from a battery rail that sags from 5.0 V to 4.0 V as the battery runs down. The wiper voltage follows the supply. An ADC with a fixed 3.3 V reference reports the wiper voltage divided by 3.3 V, so the position reading drifts from 194 to 155 of 256 counts while the knob has not moved. An ADC that uses the same supply as its reference reports the ratio of wiper to supply, 128 of 256 counts, however the supply moves. The codes are computed from the traces.',
    sim: SIM(1e-4, 0.02, 6, 0.002) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['POT', 'VS'] });
    S.V('VB', 'vpwl', 'VS', 0, { points: [[0, 5], [5e-3, 5], [15e-3, 4], [1, 4]] }, 0, 0);
    S.DC('VR', 'REF', 3.3, 0, 1.8);
    S.p('P1', 'pot', 2.4, 0.4, 'r', ['VS', 0, 'POT'], { r: 10000, pos: 0.5 });
    S.R('RADC', 'POT', 'AIN', 100, 4.4, 0.4); S.C('CADC', 'AIN', 0, 10e-9, 5.4, 1.6, 'v');
    S.v('V wiper', 'POT').v('V supply', 'VS').v('V fixed reference', 'REF');
  });

  def({ slug: 'ground-loop-single-ended-versus-differential-measurement', category: 'Sensors', name: 'Ground loop: a single-ended read picks up the cable ground drop, a differential read does not',
    description: 'A sensor 10 m from the converter outputs 1.000 V relative to its own ground. The cable shield and the safety earth carry other current, so the sensor ground sits 0.3 V plus 0.3 V of 50 Hz hum above the converter ground. Reading the signal against the converter ground adds all of it: the reading moves between 1.0 V and 1.6 V. A difference amplifier on the signal and sensor-ground wires subtracts it, and the output is 1.000 V with less than a microvolt of hum.',
    sim: SIM(1e-4, 0.06, 2.5, 0.006) }, c => {
    const S = sch(c, { W: 13, H: 12, names: ['SIG', 'SG', 'AIN', 'O'] });
    S.V('VG', 'vsin', 'SG', 0, { amp: 0.3, freq: 50, offset: 0.3 }, 0, 0);
    S.V('VS', 'vdc', 'SIG', 'SG', { v: 1 }, 0, 2.2);
    S.R('RS', 'SIG', 'AIN', 1, 2.4, -0.4); S.v('V single ended', 'AIN');
    S.R('R1', 'SIG', 'P', 10000, 2.4, 3.8); S.R('R2', 'SG', 'N', 10000, 2.4, 5.8); S.R('R4', 'P', 0, 10000, 4.0, 4.8, 'v'); S.R('R3', 'N', 'O', 10000, 4.6, 6.8);
    A3(S, 'U1', 5.6, 5.8, ['P', 'N', 'O']);
    S.v('V differential', 'O');
  });

  def({ slug: 'current-transformer-burden-resistor-open-secondary', category: 'Sensors', name: 'Current transformer: the burden resistor makes the signal, an open secondary makes a dangerous voltage',
    description: 'A 1:100 current transformer reads a 10 A peak, 50 Hz line current. The secondary is a current source: with a 10 ohm burden resistor it delivers 0.1 A and a 1 V peak signal. The same transformer with its secondary left open has no place for the current to go. The magnetising inductance takes it and the secondary voltage rises to 313 V peak. A CT secondary must always be loaded or shorted, and a burden with a clamp across it is the safe design.',
    sim: SIM(5e-5, 0.06, 500, 0.006) }, c => {
    const S = sch(c, { W: 13, H: 12, names: ['CT1', 'CT2'] });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 34, freq: 50 }, 0, 0);
    S.R('RLINE', 'SRC', 'L1', 3.4, 2.2, -1.6);
    S.p('T1', 'xfmr', 4.2, 0.8, 'r', ['L1', 'L2', 'CT1', 0], { lp: 1e-3, ratio: 100, k: 0.9999 });
    S.p('T2', 'xfmr', 4.2, 5.2, 'r', ['L2', 0, 'CT2', 0], { lp: 1e-3, ratio: 100, k: 0.9999 });
    S.R('RB', 'CT1', 0, 10, 6.4, 1.6, 'v'); S.R('ROP', 'CT2', 0, 1e7, 6.4, 6.0, 'v');
    S.i('I burden', 'RB').v('V open', 'CT2');
  });

  def({ slug: 'power-or-ing-schottky-ideal-diode-direct-connection', category: 'Power management', name: 'Two supplies into one load: direct connection, Schottky OR and an ideal diode when one supply dies',
    description: 'A 12 V supply and an 11.5 V backup, each with 0.1 ohm of source resistance, feed a 12 ohm load. At 5 ms the main supply fails to 0 V. Connected directly, the backup drives 57 A into the failed supply and the load sees 5.7 V. Behind Schottky diodes the load stays powered at 11.1 V but pays a diode drop all the time (11.58 V with both supplies good). An ideal diode, a P-MOSFET switched by a comparator, gives 11.85 V with both good, 11.36 V after the failure, and blocks the reverse current.',
    sim: SIM(1e-5, 0.01, 14, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12, names: ['O1', 'O2', 'O3'] });
    S.V('V1', 'vpwl', 'S1', 0, { points: [[0, 0], [1e-3, 12], [5e-3, 12], [5.01e-3, 0], [1, 0]] }, 0, 0);
    S.DC('V2', 'S2', 11.5, 0, 1.8);
    S.R('RA', 'S1', 'A', 0.1, 2.2, -1.2); S.R('RB', 'S2', 'B', 0.1, 2.2, 0.8);
    S.R('RLD1', 'O1', 0, 12, 7.0, 0.0, 'v');
    S.p('J1', 'res', 4.4, -0.2, 'h', ['A', 'O1'], { r: 0.001 }); S.p('J2', 'res', 4.4, 1.2, 'h', ['B', 'O1'], { r: 0.001 });
    S.off(10, -4.6);
    S.R('RC1', 'S1', 'AA', 0.1, 2.2, 4.4); S.R('RC2', 'S2', 'BB', 0.1, 2.2, 6.4);
    S.D('DA', 'AA', 'O2', SKY, 4.4, 4.2, 'h'); S.D('DB', 'BB', 'O2', SKY, 4.4, 6.0, 'h'); S.R('RLD2', 'O2', 0, 12, 7.0, 5.0, 'v');
    S.off(20, -10);
    S.R('RE1', 'S1', 'AI', 0.1, 2.2, 9.6); S.R('RE2', 'S2', 'BI', 0.1, 2.2, 12.0);
    for (const [k, row, nets] of [['A', 9.6, ['AI', 'GA', 'O3']], ['B', 12.0, ['BI', 'GB', 'O3']]]) {
      S.p('M' + k, 'pmos', 5.2, row, 'r', nets, PMP, 'power');
      S.p('U' + k, 'comparator', 7.8, row + 0.4, 'r', ['O3', nets[0], 'G' + k, 'O3', 0], { hyst: 0.02, tpd: 1e-6 });
    }
    S.R('RLD3', 'O3', 0, 12, 10.6, 11.0, 'v');
    S.v('V direct', 'O1').v('V schottky', 'O2').v('V ideal diode', 'O3').i('I backup direct', 'RB').i('I backup ideal', 'RE2');
  });

  def({ slug: 'op-amp-input-overvoltage-series-resistor-and-clamps', category: 'Op-amp circuits', name: 'Op-amp input protection: clamp diodes need a series resistor to survive 24 V',
    description: 'A 5 V op-amp follower has clamp diodes from its input to the rails, which is what the internal ESD structures and most external protection do. A 24 V fault on the input is clamped to one diode drop above the rail by both circuits, but only the one with a 1 k series resistor survives it: the clamp diode carries 19 mA. Without the resistor the same clamp takes the full current allowed by the source resistance, more than 1.8 A. The resistor costs nothing in a voltage follower with a high-impedance input.',
    sim: SIM(1e-5, 0.04, 26, 0.004) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] });
    S.DC('V5', 'VCC', 5, 0, 0);
    S.V('V1', 'vpwl', 'SRC', 0, { points: [[0, 2.5], [10e-3, 2.5], [10.1e-3, 24], [30e-3, 24], [30.1e-3, 2.5], [1, 2.5]] }, 0, 1.8);
    for (const [k, row, rs] of [[1, -1.6, 10], [2, 4.4, 1000]]) {
      S.off((k - 1) * 8, -row + -1.6);
      S.R('RS' + k, 'SRC', 'IN' + k, rs, 2.2, row - 0.4);
      S.D('DU' + k, 'IN' + k, 'VCC', SKY, 3.4, row - 1.6, 'v'); S.D('DL' + k, 0, 'IN' + k, SKY, 3.4, row + 1.4, 'v');
      A5(S, 'U' + k, 5.4, row, ['IN' + k, 'O' + k, 'O' + k, 'VCC', 0]);
    }
    S.v('V input 10r', 'IN1').v('V input 1k', 'IN2').i('I clamp 10r', 'DU1').i('I clamp 1k', 'DU2').v('V source', 'SRC');
  });

  def({ slug: 'bjt-switch-base-resistor-forced-beta-saturation', category: 'Transistor amplifiers', name: 'Transistor switch: a base resistor sized for the typical gain leaves a low-gain part half on',
    description: 'A 2N3904-type NPN switches a 100 ohm load on 12 V (up to 120 mA) from a 3.3 V logic output. The base resistor can be chosen for the datasheet gain, 4.7 k for 0.5 mA, or for a forced gain of 10, 220 ohm for 12 mA. With a typical part (gain 200) both work, but a part at the low end of the gain spread (60) is starved by the first: it passes 36 mA, sits at 8.4 V and dissipates 0.3 W. With 220 ohm every part saturates at 0.2 V, the collector-emitter saturation voltage of the datasheet.',
    sim: SIM(1e-4, 0.01, 14, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V12'] });
    S.DC('V12', 'V12', 12, 0, 0);
    S.V('VG', 'vpwl', 'CTL', 0, { points: [[0, 0], [2e-3, 0], [2.001e-3, 3.3], [1, 3.3]] }, 0, 1.8);
    [[1, 'a', 200, 4700], [2, 'b', 60, 4700], [3, 'c', 200, 220], [4, 'd', 60, 220]].forEach(([k, nm, bf, rb], j) => {
      const col = 2.4 + j * 3.2;
      S.R('RL' + k, 'V12', 'C' + k, 100, col, -1.4, 'v');
      S.p('Q' + k, 'npn', col, 1.2, 'r', ['C' + k, 'B' + k, 0], { ...Q3904, bf, rb: 10, rc: 1 }); // RB and RC of the Fairchild 2N3904 SPICE model: without RC the transistor saturates at 0.07 V, a third of the datasheet value
      S.R('RB' + k, 'CTL', 'B' + k, rb, col - 1.4, 1.4);
    });
    S.v('V c gain 200 rb 4k7', 'C1').v('V c gain 60 rb 4k7', 'C2').v('V c gain 200 rb 220', 'C3').v('V c gain 60 rb 220', 'C4').i('I load 4', 'RL4').i('I load 2', 'RL2');
  });

  def({ slug: 'ic-supply-bounce-trace-inductance-local-decoupling', category: 'Power management', name: 'Decoupling placement: the same 100 nF capacitor works at the pin and fails at the end of a trace',
    description: 'A logic IC draws 100 mA current pulses with 2 ns edges from a supply that reaches it through 10 nH of trace. With nothing at the pin the supply at the IC bounces by 1.1 V peak to peak. With a 100 nF capacitor at the pin the capacitor supplies the pulse and the bounce is 0.2 V. With the same capacitor 15 nH of trace away from the pin, the pulse flows through that trace and the bounce is larger than with no capacitor at all, 1.6 V.',
    sim: SIM(2e-10, 1.2e-7, 6, 1.2e-8) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.DC('V5', 'VS', 5, 0, 0);
    for (const [k, row, hasC, lp] of [[1, -1.6, false, 1e-9], [2, 3.0, true, 1e-9], [3, 7.6, true, 15e-9]]) {
      S.off((k - 1) * 8, -row + -1.6);
      S.L('LT' + k, 'VS', 'P' + k, 10e-9, 2.0, row - 0.4, 'h');
      if (hasC) { S.L('LC' + k, 'P' + k, 'Q' + k, 1e-9, 3.8, row + 1.2, 'v'); S.C('CD' + k, 'Q' + k, 0, 100e-9, 3.8, row + 3.0, 'v', { esr: 0.02 }); }
      S.L('LP' + k, 'P' + k, 'IC' + k, lp, 5.6, row - 0.4, 'h');
      S.p('I' + k, 'ifunc', 7.6, row + 1.0, 'v', [0, 'IC' + k], { wave: 'square', freq: 5e7, ipp: 0.1, levels: 'from0', duty: 0.3, delay: 2e-8, rise: 2e-9, fall: 2e-9 });
    }
    S.v('V ic no cap', 'IC1').v('V ic cap at pin', 'IC2').v('V ic cap far', 'IC3');
  });

  def({ slug: 'resistor-divider-as-supply-load-regulation', category: 'Basics', name: 'A resistor divider is not a power supply: the load pulls the output down',
    description: 'A 12 V rail is divided to 5 V with 7 k and 5 k, and the output feeds a 1 k load switched in at 5 ms. The divider output is 5 V only unloaded: its source resistance is 2.9 k, so the 1 k load pulls it down to 1.28 V. A voltage divider is a reference for something that draws no current. The buffered divider, with its own 7 k and 5 k and an op-amp follower, holds 5.00 V with the same load.',
    sim: SIM(2e-5, 0.01, 14, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V12'] });
    S.DC('V12', 'V12', 12, 0, 0);
    S.V('VL', 'vpulse', 'LOAD', 0, { v1: 0, v2: 1, delay: 5e-3, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }, 0, 1.8);
    S.R('RA', 'V12', 'D', 7000, 2.2, -1.6, 'v'); S.R('RB', 'D', 0, 5000, 2.2, 0.6, 'v');
    S.p('SL1', 'vswitch', 4.4, 0.0, 'r', ['D', 'LS1', 'LOAD', 0], { von: 0.5, voff: 0.2, ron: 0.01, roff: 1e9 }); S.R('RLD1', 'LS1', 0, 1000, 5.8, 0.0, 'v');
    S.R('RC', 'V12', 'D2', 7000, 2.2, 3.4, 'v'); S.R('RD', 'D2', 0, 5000, 2.2, 5.6, 'v');
    A5(S, 'U1', 4.6, 4.8, ['D2', 'OB', 'OB', 'V12', 0]);
    S.p('SL2', 'vswitch', 7.2, 4.8, 'r', ['OB', 'LS2', 'LOAD', 0], { von: 0.5, voff: 0.2, ron: 0.01, roff: 1e9 }); S.R('RLD2', 'LS2', 0, 1000, 8.6, 4.8, 'v');
    S.v('V divider', 'D').v('V buffered', 'OB');
  });

  def({ slug: 'cascaded-rc-filters-loading-between-stages', category: 'Filters', name: 'Two RC stages in cascade: the second loads the first and the corner moves down',
    description: 'Two identical RC low-pass sections (1 k and 100 nF, each with a corner at 1.59 kHz) are connected directly, and again with an ideal buffer between them. The second section loads the first, so the direct cascade is not the product of two first-order responses: its 3 dB corner is at 594 Hz where the buffered cascade has it at 1022 Hz. At 1.59 kHz the direct cascade is 3.5 dB lower, and far above both corners the two agree within 0.5 dB.',
    ac: ['V1', 10, 1e5], sim: SIM(1e-5, 4e-3, 2, 4e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, names: ['DIRECT', 'BUFFERED'] });
    S.V('V1', 'vsin', 'IN', 0, { amp: 1, freq: 1000 }, 0, 0);
    S.R('R1', 'IN', 'M1', 1000, 2.2, -1.8); S.C('C1', 'M1', 0, 100e-9, 3.4, -0.8, 'v'); S.R('R2', 'M1', 'DIRECT', 1000, 4.6, -1.8); S.C('C2', 'DIRECT', 0, 100e-9, 5.8, -0.8, 'v');
    S.R('R3', 'IN', 'M2', 1000, 2.2, 3.4); S.C('C3', 'M2', 0, 100e-9, 3.4, 4.4, 'v'); S.p('E1', 'vcvs', 5.0, 3.6, 'r', ['BUF', 0, 'M2', 0], { gain: 1 });
    S.R('R4', 'BUF', 'BUFFERED', 1000, 6.6, 3.4); S.C('C4', 'BUFFERED', 0, 100e-9, 7.8, 4.4, 'v');
    S.v('V direct', 'DIRECT').v('V buffered', 'BUFFERED');
  });

  def({ slug: 'mosfet-gate-drive-ringing-gate-resistor', category: 'Power and drives', name: 'MOSFET gate drive: trace inductance and the gate capacitance ring unless there is a gate resistor',
    description: 'A gate driver switches a MOSFET (1.5 nF gate capacitance) through 20 nH of loop inductance. The inductance and the gate capacitance form a 29 MHz resonance with very little damping if the gate resistor is small: with 0.5 ohm the gate voltage overshoots the 12 V drive to 22.5 V, past the 20 V gate rating, and rings. A 10 ohm gate resistor is more than the critical damping of 2 sqrt(L / C) = 7 ohm and the gate rises cleanly to 12 V, at the cost of a slower switching edge.',
    sim: SIM(2e-10, 3e-7, 26, 3e-8) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V24'] });
    S.DC('V24', 'V24', 24, 0, 0);
    S.V('V1', 'vpulse', 'DRV', 0, { v1: 0, v2: 12, delay: 5e-8, rise: 3e-9, fall: 3e-9, width: 1e-7, period: 4e-7 }, 0, 1.8);
    for (const [k, row, rg] of [[1, -1.8, 0.5], [2, 3.8, 10]]) {
      S.off((k - 1) * 8, -row + -1.8);
      S.L('LG' + k, 'DRV', 'X' + k, 20e-9, 2.2, row - 0.4, 'h'); S.R('RG' + k, 'X' + k, 'G' + k, rg, 3.8, row - 0.4);
      S.R('RLD' + k, 'V24', 'D' + k, 24, 5.6, row - 1.4, 'v');
      S.p('M' + k, 'nmos', 5.4, row + 0.6, 'r', ['D' + k, 'G' + k, 0], NM);
    }
    S.v('V gate 0r5', 'G1').v('V gate 10r', 'G2').v('V drain 0r5', 'D1').v('V drain 10r', 'D2');
  });

  def({ slug: 'comparator-open-drain-output-needs-a-pull-up', category: 'Digital and mixed', name: 'Open-drain comparator output: without a pull-up it never goes high',
    description: 'An open-drain comparator output can only pull down. When the input is above the threshold it releases the line, and the voltage is then decided entirely by whatever is connected. With a 10 k pull-up to 3.3 V the output swings between 0 V and 3.3 V. With the pull-up forgotten the line is left floating, the load capacitance holds it where it was and it follows nothing: the simulation shows a line that went low once and stayed there. The output current and the speed of the rising edge are set by the pull-up too.',
    sim: SIM(1e-6, 4e-3, 4, 4e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] });
    S.DC('V33', 'VCC', 3.3, 0, 0); S.DC('VT', 'THR', 1.5, 0, 1.8);
    S.V('V1', 'vsin', 'IN', 0, { amp: 1, freq: 500, offset: 1.5 }, 0, 3.6);
    for (const [k, row, pu] of [[1, -1.6, true], [2, 4.4, false]]) {
      S.off((k - 1) * 8, -row + -1.6);
      S.p('U' + k, 'comparator', 3.2, row + 0.8, 'r', ['IN', 'THR', 'O' + k, 'VCC', 0], { tpd: 1e-6, opendrain: 1 });
      if (pu) S.R('RP' + k, 'VCC', 'O' + k, 10000, 5.2, row - 0.8, 'v');
      S.C('CL' + k, 'O' + k, 0, 100e-12, 6.2, row + 1.0, 'v');
    }
    S.v('V with pull-up', 'O1').v('V no pull-up', 'O2').v('V input', 'IN');
  });
}

/** Failure text when got is not within want +- tol. Every measured number is logged for the report. */
const near = (R, what, got, want, tol) => { R.logs.push(`${what} = ${got.toPrecision(4)} (want ${want} +- ${tol})`); return Math.abs(got - want) <= tol ? [] : [`${what}: ${got.toPrecision(4)}, expected ${want} +- ${tol}`]; };

export const checks = {
  'ratiometric-pot-reading-supply-sag': R => {
    const code = (t, ref) => 256 * R.v('POT', t) / ref;
    return [...near(R, 'wiper at full supply', R.v('POT', 3e-3), 2.5, 0.01), ...near(R, 'wiper after the sag', R.v('POT', 19e-3), 2, 0.01), ...near(R, 'fixed-reference code, full supply', code(3e-3, 3.3), 194, 1), ...near(R, 'fixed-reference code, after sag', code(19e-3, 3.3), 155, 1),
      ...near(R, 'ratiometric code, full supply', code(3e-3, R.v('VS', 3e-3)), 128, 0.2), ...near(R, 'ratiometric code, after sag', code(19e-3, R.v('VS', 19e-3)), 128, 0.2)];
  },
  'ground-loop-single-ended-versus-differential-measurement': R => {
    const a = R.win('AIN', 0.02, 0.06), o = R.win('O', 0.02, 0.06);
    return [...near(R, 'single-ended minimum', a.min, 1.0, 0.01), ...near(R, 'single-ended maximum', a.max, 1.6, 0.01), ...near(R, 'single-ended 50 Hz error', R.amp('AIN', 50, 0.02, 0.06), 0.3, 0.01), ...near(R, 'differential mean', o.mean, 1.0, 0.001), ...near(R, 'differential spread', o.max - o.min, 0, 0.000001)];
  },
  'current-transformer-burden-resistor-open-secondary': R => [
    ...near(R, 'line current peak', R.win('I(RLINE)', 0.03, 0.06).max, 9.95, 0.15), ...near(R, 'burden voltage amplitude', R.amp('CT1', 50, 0.04, 0.06), 0.995, 0.03), ...near(R, 'open secondary amplitude', R.amp('CT2', 50, 0.04, 0.06), 312.7, 8)],
  'power-or-ing-schottky-ideal-diode-direct-connection': R => [
    ...near(R, 'both supplies good, direct', R.v('O1', 4e-3), 11.701, 0.05), ...near(R, 'both supplies good, Schottky', R.v('O2', 4e-3), 11.579, 0.05), ...near(R, 'both supplies good, ideal diode', R.v('O3', 4e-3), 11.851, 0.05),
    ...near(R, 'main failed, direct', R.v('O1', 8e-3), 5.726, 0.1), ...near(R, 'main failed, Schottky', R.v('O2', 8e-3), 11.086, 0.05), ...near(R, 'main failed, ideal diode', R.v('O3', 8e-3), 11.355, 0.05),
    ...near(R, 'backup current, direct, main failed', R.v('I(RB)', 8e-3), 57.2, 1), ...near(R, 'backup current, ideal diode, main failed', R.v('I(RE2)', 8e-3), 0.946, 0.03), ...near(R, 'backup current, ideal diode, main good', R.v('I(RE2)', 4e-3), 0, 0.001)],
  'op-amp-input-overvoltage-series-resistor-and-clamps': R => [
    ...near(R, 'input with 10 ohm in the fault', R.v('INPUT_10R', 0.02), 5.37, 0.05), ...near(R, 'input with 1 k in the fault', R.v('INPUT_1K', 0.02), 5.184, 0.05), ...near(R, 'clamp current with 10 ohm (A)', R.v('I(DU1)', 0.02), 1.863, 0.05), ...near(R, 'clamp current with 1 k (A)', R.v('I(DU2)', 0.02), 0.0188, 0.001)],
  'bjt-switch-base-resistor-forced-beta-saturation': R => [
    ...near(R, 'gain 200, 4.7 k', R.v('C_GAIN_200_RB_4K7', 8e-3), 1.271, 0.05), ...near(R, 'gain 60, 4.7 k', R.v('C_GAIN_60_RB_4K7', 8e-3), 8.424, 0.1), ...near(R, 'gain 200, 220 ohm', R.v('C_GAIN_200_RB_220', 8e-3), 0.193, 0.02), ...near(R, 'gain 60, 220 ohm', R.v('C_GAIN_60_RB_220', 8e-3), 0.197, 0.02),
    ...near(R, 'load current, gain 60, 4.7 k (A)', R.v('I(RL2)', 8e-3), 0.0358, 0.002), ...near(R, 'load current, gain 60, 220 ohm (A)', R.v('I(RL4)', 8e-3), 0.118, 0.002)],
  'ic-supply-bounce-trace-inductance-local-decoupling': R => [
    ...near(R, 'bounce without capacitor (V pk-pk)', R.win('IC_NO_CAP', 3e-8, 1.2e-7).max - R.win('IC_NO_CAP', 3e-8, 1.2e-7).min, 1.1, 0.06), ...near(R, 'bounce, capacitor at the pin (V pk-pk)', R.win('IC_CAP_AT_PIN', 3e-8, 1.2e-7).max - R.win('IC_CAP_AT_PIN', 3e-8, 1.2e-7).min, 0.196, 0.03),
    ...near(R, 'bounce, capacitor 15 nH away (V pk-pk)', R.win('IC_CAP_FAR', 3e-8, 1.2e-7).max - R.win('IC_CAP_FAR', 3e-8, 1.2e-7).min, 1.6, 0.1)],
  'resistor-divider-as-supply-load-regulation': R => [
    ...near(R, 'divider unloaded', R.v('DIVIDER', 4e-3), 5, 0.01), ...near(R, 'divider with 1 k load', R.v('DIVIDER', 8e-3), 1.277, 0.02), ...near(R, 'buffered divider with 1 k load', R.v('BUFFERED', 8e-3), 5, 0.01)],
  'cascaded-rc-filters-loading-between-stages': () => [],
  'mosfet-gate-drive-ringing-gate-resistor': R => [
    ...near(R, 'gate peak with 0.5 ohm', R.win('GATE_0R5', 5e-8, 1.5e-7).max, 22.52, 0.4), ...near(R, 'gate peak with 10 ohm', R.win('GATE_10R', 5e-8, 1.5e-7).max, 11.98, 0.1)],
  'comparator-open-drain-output-needs-a-pull-up': R => [
    ...near(R, 'swing with pull-up, high', R.win('WITH_PULL_UP', 0.5e-3, 4e-3).max, 3.3, 0.02), ...near(R, 'swing with pull-up, low', R.win('WITH_PULL_UP', 0.5e-3, 4e-3).min, 0.003, 0.01), ...near(R, 'without pull-up, highest level', R.win('NO_PULL_UP', 0.5e-3, 4e-3).max, 0, 0.01)],
};

export const acChecks = {
  'cascaded-rc-filters-loading-between-stages': A => {
    const t = (what, got, want, tol) => (A.logs.push(`${what} = ${got.toFixed(2)} (want ${want} +- ${tol})`), Math.abs(got - want) <= tol ? [] : [`${what}: ${got.toFixed(2)}, expected ${want} +- ${tol}`]);
    return [...t('direct cascade corner (Hz)', A.cross('DIRECT', -3), 594, 10), ...t('buffered cascade corner (Hz)', A.cross('BUFFERED', -3), 1022, 15), ...t('direct at 1.59 kHz (dB)', A.db('DIRECT', 1590), -9.53, 0.2), ...t('buffered at 1.59 kHz (dB)', A.db('BUFFERED', 1590), -6.01, 0.2),
      ...t('direct at 10 kHz (dB)', A.db('DIRECT', 1e4), -32.64, 0.3), ...t('buffered at 10 kHz (dB)', A.db('BUFFERED', 1e4), -32.14, 0.3)];
  },
};
