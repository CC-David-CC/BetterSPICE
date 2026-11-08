import { sch, SIM, NM, PM, SKY, D4148, D4007, Q3904, zen } from './_ex.mjs';

// Common circuits that are usually built wrong, part 3: power path, protection and supply basics (agent EX, 2026-11-08).
const PMP = { vto: -2, kp: 2, lambda: 0.01, bodyDiode: 1, cgs: 1e-9, cgd: 1e-10 };
const SCH = { is: 3e-5, n: 1.1, rs: 0.03, bv: 40, cj0: 1e-10 };

export default function (def) {
  def({ slug: 'reverse-polarity-pmos-orientation-and-diode-loss', category: 'Protection', name: 'Reverse-polarity protection: diode loss, P-MOSFET, and the P-MOSFET fitted backwards',
    description: 'A 12 V battery feeds a 4 ohm load (3 A) and is connected the wrong way round at 20 ms. A series Schottky diode blocks it but costs its forward drop times 3 A all the time. A P-MOSFET with its gate at ground and its drain on the battery blocks it with almost no loss: its body diode is reverse biased. The same P-MOSFET fitted the other way round (source on the battery) works in the forward direction but its body diode conducts the wrong way and puts the reverse battery across the load.',
    sim: SIM(5e-5, 0.04, 20, 0.004) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('VB', 'vpwl', 'BAT', 0, { points: [[0, 0], [1e-3, 12], [20e-3, 12], [20.1e-3, -12], [1, -12]] }, 0, 0);
    S.D('D1', 'BAT', 'L1', SCH, 1.8, -2.4, 'h'); S.R('RL1', 'L1', 0, 4, 3.2, -1.4, 'v');
    S.off(8, -4.2);
    S.p('M2', 'pmos', 2.2, 1.8, 'r', ['BAT', 0, 'L2'], PMP, 'power'); S.R('RL2', 'L2', 0, 4, 3.4, 2.6, 'v');
    S.off(16, -8.8);
    S.p('M3', 'pmos', 2.2, 6.4, 'r', ['L3', 0, 'BAT'], PMP, 'power'); S.R('RL3', 'L3', 0, 4, 3.4, 7.2, 'v');
    S.v('V bat', 'BAT').v('V diode', 'L1').v('V pmos', 'L2').v('V backwards', 'L3').i('I diode', 'D1').i('I pmos', 'RL2').i('I backwards', 'RL3');
  });

  def({ slug: 'usb-vbus-hot-plug-overshoot-ceramic-damping', category: 'Protection', name: 'USB VBUS hot plug: cable inductance rings a ceramic capacitor to almost twice the supply',
    description: 'Plugging a powered USB cable into a board is a step from 5 V through the cable inductance (1.5 uH, 50 milliohm) into the input capacitor. With 22 uF of ceramic the LC rings at about 27 kHz and the board sees 8.5 V, above the absolute maximum of most 5 V parts. A TVS diode clamps the peak at 7.9 V and has to take 4 A to do it. Adding a 100 uF electrolytic with 0.5 ohm of ESR in parallel damps the ring to a 6.3 V peak with no part that can fail.',
    sim: SIM(2e-7, 4e-4, 12, 4e-5) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('VU', 'vpulse', 'VCABLE', 0, { v1: 0, v2: 5, delay: 2e-5, rise: 5e-7, fall: 5e-7, width: 1, period: 2 }, 0, 0);
    for (const [k, row] of [[1, -2], [2, 2.4], [3, 6.8]]) {
      S.off((k - 1) * 8, -row + -2);
      S.L('LC' + k, 'VCABLE', 'X' + k, 1.5e-6, 1.8, row - 0.4, 'h', { dcr: 0.05 });
      S.C('CC' + k, 'X' + k, 0, 22e-6, 3.0, row + 0.6, 'v', { esr: 0.005 }); S.R('RLD' + k, 'X' + k, 0, 50, 3.8, row + 0.6, 'v');
      if (k === 2) S.D('DT2', 0, 'X2', zen(6.4, 0.3), 4.8, row + 1.0, 'v');
      if (k === 3) S.C('CE3', 'X3', 0, 100e-6, 4.8, row + 0.6, 'v', { esr: 0.5 });
    }
    S.v('V cable', 'VCABLE').v('V ceramic', 'X1').v('V with tvs', 'X2').v('V damped', 'X3').i('I tvs', 'DT2');
  });

  def({ slug: 'tvs-standoff-voltage-versus-supply-tolerance', category: 'Protection', name: 'TVS standoff voltage: a 12 V part on a 14.4 V rail conducts all the time',
    description: 'A vehicle rail is 14.4 V when the alternator charges, and a 40 V surge arrives at 20 ms. A TVS with 12 V standoff has its breakdown near 13.3 V, so at 14.4 V it already conducts about an ampere through the 0.5 ohm source resistance: it heats and drags the rail down. A TVS with 16 V standoff leaves the rail alone and clamps the surge a little higher. The standoff voltage must be above the highest normal voltage including tolerance.',
    sim: SIM(1e-5, 0.06, 45, 0.006) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('VS', 'vpwl', 'SRC', 0, { points: [[0, 0], [2e-3, 14.4], [20e-3, 14.4], [20.01e-3, 40], [30e-3, 40], [30.01e-3, 14.4], [1, 14.4]] }, 0, 0);
    for (const [k, row, vz] of [[1, -2, 13.3], [2, 2.4, 17.8]]) {
      S.off((k - 1) * 8, -row + -2);
      S.R('RS' + k, 'SRC', 'RAIL' + k, 0.5, 1.8, row - 0.4);
      S.D('DT' + k, 0, 'RAIL' + k, zen(vz, 0.3), 3.0, row + 0.8, 'v');
      S.R('RM' + k, 'RAIL' + k, 0, 100, 4.2, row + 0.8, 'v');
    }
    S.v('V source', 'SRC').v('V rail 12v tvs', 'RAIL1').v('V rail 16v tvs', 'RAIL2').i('I tvs12', 'DT1').i('I tvs16', 'DT2');
  });

  def({ slug: 'hot-swap-current-limit-sense-resistor-transistor', category: 'Protection', name: 'Hot-swap switch: soft start and a transistor current limit across a sense resistor',
    description: 'An N-MOSFET in the positive rail is switched on slowly by a gate resistor and capacitor: a 470 uF load capacitor charges at under 0.6 A. A sense resistor in the source and an NPN across it form a current limit: when the drop reaches the base-emitter voltage the transistor takes the gate drive away. A 0.1 ohm short appears at 150 ms and the current is held at 6.7 A instead of the 54 A the short would draw. The MOSFET carries 12 V times that current, so a real design adds a timer.',
    sim: SIM(1e-5, 0.25, 14, 0.02) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VG'] });
    S.DC('V12', 'VIN', 12, 0, 0); S.DC('VG', 'VG', 20, 0, 1.8);
    S.V('VE', 'vpulse', 'EN', 0, { v1: 0, v2: 1, delay: 5e-3, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }, 0, 3.6);
    S.p('SWE', 'vswitch', 1.6, 1.8, 'r', ['VG', 'GR', 'EN', 0], { von: 0.5, voff: 0.2, ron: 1, roff: 1e9 });
    S.R('RG', 'GR', 'GATE', 10000, 2.8, 1.0); S.C('CG', 'GATE', 0, 2.2e-6, 3.8, 2.4, 'v'); S.R('RGP', 'GATE', 'OUT', 1e6, 3.0, 3.6, 'v');
    S.p('M1', 'nmos', 4.6, 0.4, 'r', ['VIN', 'GATE', 'SN'], NM);
    S.R('RS', 'SN', 'OUT', 0.1, 6.4, 0.0);
    S.p('Q1', 'npn', 5.6, 3.4, 'r', ['GATE', 'SN', 'OUT'], Q3904);
    S.C('CL', 'OUT', 0, 470e-6, 8.2, 1.8, 'v'); S.R('RL', 'OUT', 0, 24, 9.2, 1.8, 'v');
    S.p('SWF', 'vswitch', 8.4, 4.4, 'r', ['OUT', 'FS', 'FLT', 0], { von: 0.5, voff: 0.2, ron: 0.0001, roff: 1e9 }); S.R('RF', 'FS', 0, 0.1, 9.6, 4.4, 'v');
    S.V('VF', 'vpulse', 'FLT', 0, { v1: 0, v2: 1, delay: 0.15, rise: 1e-6, fall: 1e-6, width: 0.05, period: 2 }, 0, 5.4);
    S.v('V out', 'OUT').v('V gate', 'GATE').i('I rail', 'RS');
  });

  def({ slug: 'ldo-output-capacitor-esr-stability', category: 'Linear regulators', name: 'LDO stability: a ceramic output capacitor with no ESR rings, a little ESR calms it',
    description: 'A discrete low-dropout regulator: an error amplifier (1 MHz gain-bandwidth) drives a P-MOSFET pass transistor and the output is divided down to the 1.25 V reference. The loop has the dominant pole of the amplifier and the output pole of the load and capacitor, so it needs the zero that the output capacitor ESR gives. With 5 milliohm the loop is unstable and the output oscillates after a load step, with 1 ohm of ESR it settles without overshoot. Many LDO datasheets give the allowed ESR range for exactly this reason.',
    sim: SIM(5e-8, 3e-4, 5, 3e-5) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VIN'] });
    S.DC('VI', 'VIN', 5, 0, 0); S.DC('VR', 'REF', 1.25, 0, 1.8);
    S.V('VL', 'vpulse', 'LDON', 0, { v1: 0, v2: 1, delay: 1e-4, rise: 1e-7, fall: 1e-7, width: 1, period: 2 }, 0, 3.6);
    for (const [k, row, esr] of [[1, -1, 0.005], [2, 5, 1]]) {
      S.off((k - 1) * 8, -row + -1);
      S.p('U' + k, 'opamp', 2.0, row, 'r', ['FB' + k, 'REF', 'G' + k], { gain: 1e5, gbw: 1e6, slew: 1e7, rail: 0, rout: 100 }, '3pin');
      S.p('M' + k, 'pmos', 4.0, row, 'r', ['OUT' + k, 'G' + k, 'VIN'], PMP, 'power'); S.C('CG' + k, 'G' + k, 0, 1e-9, 3.2, row + 1.4, 'v');
      S.R('RA' + k, 'OUT' + k, 'FB' + k, 16400, 5.4, row - 0.4); S.R('RB' + k, 'FB' + k, 0, 10000, 6.0, row + 1.0, 'v');
      S.C('CO' + k, 'OUT' + k, 0, 1e-6, 7.0, row + 0.8, 'v', { esr });
      S.R('RLD' + k, 'OUT' + k, 0, 33, 8.0, row + 0.8, 'v');
      S.p('SL' + k, 'vswitch', 9.2, row + 0.6, 'r', ['OUT' + k, 'LS' + k, 'LDON', 0], { von: 0.5, voff: 0.2, ron: 0.5, roff: 1e9 }); S.R('RS' + k, 'LS' + k, 0, 12, 10.2, row + 0.8, 'v');
    }
    S.v('V out esr 5m', 'OUT1').v('V out esr 1r', 'OUT2').v('V gate1', 'G1');
  });

  def({ slug: 'linear-regulator-heat-dropper-resistor-sizing', category: 'Linear regulators', name: 'Linear regulator heat: a series dropper shares the dissipation, a too-big one drops out',
    description: 'A 5 V regulator runs from 12 V at 0.3 A and burns 7 V times 0.3 A of heat in a package that cannot lose it. A 10 ohm resistor ahead of it takes 3 V of the drop and 0.9 W of the 2.1 W of heat. The same idea with 22 ohm works at 0.3 A but a load step to 0.45 A takes 9.9 V of the supply, the regulator input falls below its dropout and the output collapses. The resistor value must be sized at the highest load current, not the typical one.',
    sim: SIM(2e-5, 0.04, 14, 0.004) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V12'] });
    S.DC('V12', 'V12', 12, 0, 0);
    S.V('VL', 'vpulse', 'STEP', 0, { v1: 0, v2: 1, delay: 0.02, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }, 0, 1.8);
    for (const [k, row, rd] of [[1, -2.6, 0.001], [2, 2.0, 10], [3, 6.6, 22]]) {
      S.off((k - 1) * 8, -row + -2.6);
      S.R('RD' + k, 'V12', 'IN' + k, rd, 1.8, row - 0.4);
      S.p('U' + k, 'reg', 3.4, row + 0.2, 'r', ['IN' + k, 'OUT' + k, 0], { kind: 'ldo', vset: 5, vdo: 0.3, rout: 0.05, ilim: 1, iq: 1e-3 });
      S.R('RL' + k, 'OUT' + k, 0, 16.7, 5.2, row + 1.0, 'v');
      S.p('SL' + k, 'vswitch', 5.8, row + 1.0, 'r', ['OUT' + k, 'LS' + k, 'STEP', 0], { von: 0.5, voff: 0.2, ron: 0.01, roff: 1e9 }); S.R('RS' + k, 'LS' + k, 0, 33.3, 7.0, row + 1.0, 'v');
    }
    S.v('V in direct', 'IN1').v('V in 10r', 'IN2').v('V in 22r', 'IN3').v('V out direct', 'OUT1').v('V out 10r', 'OUT2').v('V out 22r', 'OUT3');
  });

  def({ slug: 'zener-shunt-regulator-worst-case-sizing', category: 'Linear regulators', name: 'Zener shunt regulator: size the resistor for the low line, rate the zener for the high line',
    description: 'A 5.1 V zener fed from a supply of 10 to 16 V must hold the output while the load takes 20 mA. A resistor chosen at the typical 12 V (270 ohm) cannot supply 20 mA plus the zener knee current at 10 V and the output falls out of regulation. A resistor chosen at the lowest line (180 ohm) keeps 5.1 V, but at 16 V and no load the zener has to take all of 60 mA, so the zener power is 0.3 W and must be rated for that, not for the typical current.',
    sim: SIM(2e-5, 0.1, 17, 0.01) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('VS', 'vpwl', 'SRC', 0, { points: [[0, 10], [40e-3, 10], [50e-3, 16], [100e-3, 16], [1, 16]] }, 0, 0);
    S.V('VL', 'vpwl', 'LON', 0, { points: [[0, 1], [60e-3, 1], [60.001e-3, 0], [1, 0]] }, 0, 1.8);
    for (const [k, row, rs] of [[1, -2.4, 270], [2, 2.4, 180]]) {
      S.off((k - 1) * 8, -row + -2.4);
      S.R('RS' + k, 'SRC', 'Z' + k, rs, 1.8, row - 0.4);
      S.D('DZ' + k, 0, 'Z' + k, zen(5.1, 3), 3.2, row + 0.8, 'v');
      S.p('SL' + k, 'vswitch', 4.4, row + 0.8, 'r', ['Z' + k, 'LS' + k, 'LON', 0], { von: 0.5, voff: 0.2, ron: 0.01, roff: 1e9 }); S.R('RLD' + k, 'LS' + k, 0, 255, 5.6, row + 0.8, 'v');
    }
    S.v('V supply', 'SRC').v('V out typical', 'Z1').v('V out worst case', 'Z2').i('I zener typical', 'DZ1').i('I zener worst case', 'DZ2');
  });

  def({ slug: 'decoupling-parallel-capacitors-anti-resonance', category: 'Power management', name: 'Decoupling capacitors in parallel: different values create an impedance peak',
    description: 'The impedance of a supply node seen by an IC, with each capacitor modelled with its ESR and 1 nH of mounting inductance, shown as the voltage divider with a 1 ohm source. A single 100 nF capacitor is inductive above its 16 MHz self-resonance. Adding 10 nF in parallel does not simply improve the high end: the inductive 100 nF and the capacitive 10 nF form a parallel resonance near 37 MHz where the impedance is 5 dB higher than with 100 nF alone. Two equal 100 nF capacitors lower the impedance everywhere.',
    ac: ['V1', 1e5, 1e9], sim: SIM(1e-9, 1e-6, 2, 1e-7) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 1e6 }, 0, 0);
    const branch = (id, nx, row, col, cv, esr, l) => { S.L('L' + id, nx, 'M' + id, l, col, row, 'h'); S.C('C' + id, 'M' + id, 0, cv, col + 1.6, row + 1, 'v', { esr }); };
    for (const [k, row, list] of [[1, -2.4, [[100e-9, 0.02]]], [2, 1.6, [[100e-9, 0.02], [10e-9, 0.05]]], [3, 7.6, [[100e-9, 0.02], [100e-9, 0.02]]]]) {
      S.off((k - 1) * 8, -row + -2.4);
      S.R('RSRC' + k, 'SRC', 'X' + k, 1, 1.8, row - 0.4);
      list.forEach(([cv, esr], j) => branch(`${k}${j}`, 'X' + k, row + j * 3, 3.2, cv, esr, 1e-9));
    }
    S.v('V single', 'X1').v('V with 10n', 'X2').v('V two 100n', 'X3');
  });

  def({ slug: 'bulk-capacitor-ripple-current-esr-heating', category: 'Diode circuits', name: 'Bulk capacitor ripple current: the ESR turns it into heat',
    description: 'A bridge rectifier charges a 2200 uF reservoir in short pulses that carry much more than the 0.9 A average load current. The RMS current through the capacitor is roughly twice the load current and flows through its ESR: 0.1 ohm of a general-purpose electrolytic dissipates 0.5 W of heat in the can, 0.03 ohm of a low-ESR type about a third of that. The pulses are also what the ripple rating on the datasheet refers to.',
    sim: SIM(5e-5, 0.2, 25, 0.02) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'AC', 'ACN', { amp: 18, freq: 50 }, 0, 0); S.R('RW', 'ACN', 0, 0.001, 1.0, 1.6);
    for (const [k, row, esr] of [[1, -2.4, 0.1], [2, 3.8, 0.03]]) { // 0.1 ohm: a general-purpose 2200 uF / 25 V electrolytic is 0.07 to 0.1 ohm (tan delta 0.14 at 120 Hz), 0.3 ohm was three times too high
      S.off((k - 1) * 8, -row + -2.4);
      S.D('DA' + k, 'AC', 'P' + k, D4007, 2.2, row - 1.0); S.D('DB' + k, 'ACN', 'P' + k, D4007, 2.2, row + 0.6);
      S.D('DC' + k, 'N' + k, 'AC', D4007, 3.4, row - 1.0); S.D('DD' + k, 'N' + k, 'ACN', D4007, 3.4, row + 0.6);
      S.C('CB' + k, 'P' + k, 'N' + k, 2200e-6, 4.8, row, 'v', { esr }); S.R('RL' + k, 'P' + k, 'N' + k, 15, 5.8, row, 'v');
      S.R('RG' + k, 'N' + k, 0, 0.001, 6.6, row + 1.4, 'v');
    }
    S.v('V cap1', 'P1').v('V cap2', 'P2').i('I cap esr 0p1', 'CB1').i('I cap esr 0p03', 'CB2');
  });

  def({ slug: 'liion-undervoltage-cutoff-versus-unprotected', category: 'Batteries and charging', name: 'Li-ion over-discharge: a cut-off switch stops at 3.2 V, the unprotected cell runs on',
    description: 'Two identical small Li-ion cells (starting at 30 percent charge) power the same 10 ohm load. One has a comparator with a 3.25 V threshold and 100 mV of hysteresis, so it opens a switch when the cell falls to 3.2 V and would close it again only at 3.3 V, which the recovery of the cell voltage after the load goes does not reach. The other has no protection and runs to the end of its discharge curve, 2.96 V. The protected cell stops at 3.2 V, rests at 3.23 V and keeps its remaining charge.',
    sim: SIM(1e-2, 30, 4.5, 3) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V5'] });
    S.DC('V5', 'V5', 5, 0, 0); S.DC('VT', 'TH', 3.25, 0, 1.8);
    S.p('B1', 'battery', 1.6, 0.0, 'v', ['CELL1', 0], { capacity_ah: 2e-3, soc: 0.3, r: 0.1 }, 'liion'); S.R('RL1', 'CELL1', 0, 10, 4.4, 0, 'v');
    S.p('B2', 'battery', 1.6, 4.4, 'v', ['CELL2', 0], { capacity_ah: 2e-3, soc: 0.3, r: 0.1 }, 'liion');
    S.p('U2', 'comparator', 3.4, 4.4, 'r', ['CELL2', 'TH', 'ON2', 'V5', 0], { hyst: 0.1, tpd: 1e-6 });
    S.p('S2', 'vswitch', 5.4, 4.4, 'r', ['CELL2', 'LD2', 'ON2', 0], { von: 2.5, voff: 1, ron: 0.05, roff: 1e9 }); S.R('RL2', 'LD2', 0, 10, 6.4, 5, 'v');
    S.v('V unprotected', 'CELL1').v('V protected', 'CELL2').v('V load protected', 'LD2').i('I unprotected', 'RL1').i('I protected', 'RL2');
  });
}

/** Failure text when got is not within want +- tol. Every measured number is logged for the report. */
const near = (R, what, got, want, tol) => { R.logs.push(`${what} = ${got.toPrecision(4)} (want ${want} +- ${tol})`); return Math.abs(got - want) <= tol ? [] : [`${what}: ${got.toPrecision(4)}, expected ${want} +- ${tol}`]; };
const rms = (R, n, t0) => { const i = R.get(n), T = R.time; let s = 0, d = 0; for (let k = 1; k < T.length; k++) if (T[k] > t0) { const dt = T[k] - T[k - 1]; s += i[k] * i[k] * dt; d += dt; } return Math.sqrt(s / d); };

export const checks = {
  'reverse-polarity-pmos-orientation-and-diode-loss': R => [
    ...near(R, 'forward drop diode', 12 - R.v('DIODE', 0.015), 0.413, 0.03), ...near(R, 'forward drop P-MOSFET', 12 - R.v('PMOS', 0.015), 0.149, 0.02), ...near(R, 'forward drop backwards P-MOSFET', 12 - R.v('BACKWARDS', 0.015), 0.149, 0.02),
    ...near(R, 'load current', R.v('I(RL2)', 0.015), 2.963, 0.05), ...near(R, 'reverse battery, diode', R.v('DIODE', 0.035), 0, 0.01), ...near(R, 'reverse battery, P-MOSFET', R.v('PMOS', 0.035), 0, 0.01),
    ...near(R, 'reverse battery, backwards P-MOSFET', R.v('BACKWARDS', 0.035), -11.26, 0.1), ...near(R, 'reverse load current, backwards P-MOSFET', R.v('I(RL3)', 0.035), -2.81, 0.1)],
  'usb-vbus-hot-plug-overshoot-ceramic-damping': R => [
    ...near(R, 'ceramic only peak', R.win('CERAMIC', 2e-5, 4e-4).max, 8.547, 0.1), ...near(R, 'with TVS peak', R.win('WITH_TVS', 2e-5, 4e-4).max, 7.878, 0.1), ...near(R, 'TVS peak current', -R.win('I(DT2)', 2e-5, 4e-4).min, 4.06, 0.2),
    ...near(R, 'with damping capacitor peak', R.win('DAMPED', 2e-5, 4e-4).max, 6.253, 0.1)],
  'tvs-standoff-voltage-versus-supply-tolerance': R => [
    ...near(R, 'rail with 12 V TVS at 14.4 V', R.v('RAIL_12V_TVS', 0.01), 13.82, 0.1), ...near(R, 'TVS 12 V current at 14.4 V', -R.v('I(DT1)', 0.01), 1.03, 0.1), ...near(R, 'rail with 16 V TVS at 14.4 V', R.v('RAIL_16V_TVS', 0.01), 14.33, 0.05),
    ...near(R, 'TVS 16 V current at 14.4 V', -R.v('I(DT2)', 0.01), 0, 0.001), ...near(R, 'surge clamp 12 V TVS', R.v('RAIL_12V_TVS', 0.025), 23.5, 0.6), ...near(R, 'surge clamp 16 V TVS', R.v('RAIL_16V_TVS', 0.025), 26.3, 0.6)],
  'hot-swap-current-limit-sense-resistor-transistor': R => [
    ...near(R, 'start-up current peak', R.win('I(RS)', 0.005, 0.14).max, 0.587, 0.05), ...near(R, 'load current', R.win('I(RS)', 0.1, 0.14).mean, 0.4976, 0.01), ...near(R, 'output before fault', R.win('OUT', 0.1, 0.14).mean, 11.94, 0.05),
    ...near(R, 'current in fault', R.win('I(RS)', 0.152, 0.2).mean, 6.733, 0.15), ...near(R, 'output in fault', R.win('OUT', 0.17, 0.2).mean, 0.671, 0.05)],
  'ldo-output-capacitor-esr-stability': R => {
    const a = R.win('OUT_ESR_5M', 1.2e-4, 3e-4), b = R.win('OUT_ESR_1R', 1.2e-4, 3e-4);
    return [...near(R, 'output minimum with 5 mohm ESR', a.min, 2.15, 0.1), ...near(R, 'output maximum with 5 mohm ESR', a.max, 4.67, 0.1), ...near(R, 'output spread with 1 ohm ESR', b.max - b.min, 0, 0.002), ...near(R, 'output with 1 ohm ESR', b.mean, 3.3, 0.005)];
  },
  'linear-regulator-heat-dropper-resistor-sizing': R => {
    const il = 4.985 / 16.7;
    return [...near(R, 'regulator input, 10 ohm, 0.3 A', R.v('IN_10R', 0.015), 9.005, 0.05), ...near(R, 'regulator heat direct (W)', (R.v('IN_DIRECT', 0.015) - R.v('OUT_DIRECT', 0.015)) * il, 2.1, 0.1),
      ...near(R, 'regulator heat with 10 ohm (W)', (R.v('IN_10R', 0.015) - R.v('OUT_10R', 0.015)) * il, 1.2, 0.1), ...near(R, 'regulator input, 22 ohm, 0.45 A', R.v('IN_22R', 0.035), 4.233, 0.1),
      ...near(R, 'output, 22 ohm, 0.45 A', R.v('OUT_22R', 0.035), 3.916, 0.1), ...near(R, 'output, 10 ohm, 0.45 A', R.v('OUT_10R', 0.035), 4.977, 0.02), ...near(R, 'regulator input, 10 ohm, 0.45 A', R.v('IN_10R', 0.035), 7.515, 0.1)];
  },
  'zener-shunt-regulator-worst-case-sizing': R => [
    ...near(R, 'output at 10 V, 270 ohm', R.v('OUT_TYPICAL', 0.03), 4.856, 0.03), ...near(R, 'output at 10 V, 180 ohm', R.v('OUT_WORST_CASE', 0.03), 5.133, 0.03),
    ...near(R, 'zener current at 16 V no load, 270 ohm', -R.v('I(DZ1)', 0.09), 0.0396, 0.003), ...near(R, 'zener current at 16 V no load, 180 ohm', -R.v('I(DZ2)', 0.09), 0.059, 0.003), ...near(R, 'zener power at 16 V, 180 ohm (W)', -R.v('I(DZ2)', 0.09) * R.v('OUT_WORST_CASE', 0.09), 0.317, 0.02)],
  'bulk-capacitor-ripple-current-esr-heating': R => [
    ...near(R, 'RMS ripple current, 0.1 ohm', rms(R, 'I(CB1)', 0.1), 2.19, 0.08), ...near(R, 'RMS ripple current, 0.03 ohm', rms(R, 'I(CB2)', 0.1), 2.28, 0.08),
    ...near(R, 'ESR heat, 0.1 ohm (W)', rms(R, 'I(CB1)', 0.1) ** 2 * 0.1, 0.48, 0.05), ...near(R, 'ESR heat, 0.03 ohm (W)', rms(R, 'I(CB2)', 0.1) ** 2 * 0.03, 0.156, 0.02)],
  'liion-undervoltage-cutoff-versus-unprotected': R => {
    const cut = R.edges('LOAD_PROTECTED', 'fall', 1.5)[0];
    return [...near(R, 'cut-off time (s)', cut, 5.13, 0.3), ...near(R, 'cell at 1 s', R.v('PROTECTED', 1), 3.598, 0.02), ...near(R, 'unprotected cell at the end', R.v('UNPROTECTED', 29), 2.964, 0.02), ...near(R, 'protected cell at the end', R.v('PROTECTED', 29), 3.233, 0.03), ...near(R, 'protected cell just before the cut-off', R.v('PROTECTED', cut - 0.01), 3.2, 0.015), ...near(R, 'protected load at the end', R.v('LOAD_PROTECTED', 29), 0, 0.01)];
  },
};

export const acChecks = {
  'decoupling-parallel-capacitors-anti-resonance': A => {
    const t = (what, got, want, tol) => (A.logs.push(`${what} = ${got.toFixed(2)} dB (want ${want} +- ${tol})`), Math.abs(got - want) <= tol ? [] : [`${what}: ${got.toFixed(2)} dB, expected ${want} +- ${tol}`]);
    const f = 37.6e6;
    return [...t('single 100 nF at 37.6 MHz', A.db('SINGLE', f), -14.53, 0.5), ...t('with 10 nF at 37.6 MHz', A.db('WITH_10N', f), -9.14, 0.5), ...t('two 100 nF at 37.6 MHz', A.db('TWO_100N', f), -20.35, 0.5),
      ...t('single at 100 MHz', A.db('SINGLE', 1e8), -5.8, 0.5), ...t('with 10 nF at 100 MHz', A.db('WITH_10N', 1e8), -11.9, 0.5), ...t('two 100 nF at 100 MHz', A.db('TWO_100N', 1e8), -10.7, 0.5)];
  },
};
