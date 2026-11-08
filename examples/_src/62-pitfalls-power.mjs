import { sch, SIM, NM, PM, SKY, D4148, D4007, Q3904, zen } from './_an.mjs';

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
    S.p('M2', 'pmos', 2.2, 1.8, 'r', ['L2', 0, 'BAT'], PMP, 'power'); S.R('RL2', 'L2', 0, 4, 3.4, 2.6, 'v');
    S.p('M3', 'pmos', 2.2, 6.4, 'r', ['BAT', 0, 'L3'], PMP, 'power'); S.R('RL3', 'L3', 0, 4, 3.4, 7.2, 'v');
    S.v('V bat', 'BAT').v('V diode', 'L1').v('V pmos', 'L2').v('V backwards', 'L3').i('I diode', 'D1').i('I pmos', 'RL2').i('I backwards', 'RL3');
  });

  def({ slug: 'usb-vbus-hot-plug-overshoot-ceramic-damping', category: 'Protection', name: 'USB VBUS hot plug: cable inductance rings a ceramic capacitor to almost twice the supply',
    description: 'Plugging a powered USB cable into a board is a step from 5 V through the cable inductance (1.5 uH, 50 milliohm) into the input capacitor. With 22 uF of ceramic the LC rings at about 27 kHz and the board sees nearly 9 V, above the absolute maximum of most 5 V parts. A TVS diode clamps the peak but has to absorb the ring energy. Adding an electrolytic with 0.8 ohm of ESR in parallel damps the ring with no extra part that can fail.',
    sim: SIM(2e-7, 4e-4, 12, 4e-5) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('VU', 'vpulse', 'VCABLE', 0, { v1: 0, v2: 5, delay: 2e-5, rise: 5e-7, fall: 5e-7, width: 1, period: 2 }, 0, 0);
    for (const [k, row] of [[1, -2], [2, 2.4], [3, 6.8]]) {
      S.L('LC' + k, 'VCABLE', 'X' + k, 1.5e-6, 1.8, row - 0.4, 'h', { dcr: 0.05 });
      S.C('CC' + k, 'X' + k, 0, 22e-6, 3.0, row + 0.6, 'v', { esr: 0.005 }); S.R('RLD' + k, 'X' + k, 0, 50, 3.8, row + 0.6, 'v');
    }
    S.D('DT2', 0, 'X2', zen(6.4, 0.3), 4.8, 3.4, 'v');
    S.C('CE3', 'X3', 0, 100e-6, 4.8, 7.4, 'v', { esr: 0.5 });
    S.v('V cable', 'VCABLE').v('V ceramic', 'X1').v('V with tvs', 'X2').v('V damped', 'X3').i('I tvs', 'DT2');
  });

  def({ slug: 'tvs-standoff-voltage-versus-supply-tolerance', category: 'Protection', name: 'TVS standoff voltage: a 12 V part on a 14.4 V rail conducts all the time',
    description: 'A vehicle rail is 14.4 V when the alternator charges, and a 40 V surge arrives at 20 ms. A TVS with 12 V standoff has its breakdown near 13.3 V, so at 14.4 V it already conducts about an ampere through the 0.5 ohm source resistance: it heats and drags the rail down. A TVS with 16 V standoff leaves the rail alone and clamps the surge a little higher. The standoff voltage must be above the highest normal voltage including tolerance.',
    sim: SIM(1e-5, 0.06, 45, 0.006) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('VS', 'vpwl', 'SRC', 0, { points: [[0, 0], [2e-3, 14.4], [20e-3, 14.4], [20.01e-3, 40], [30e-3, 40], [30.01e-3, 14.4], [1, 14.4]] }, 0, 0);
    for (const [k, row, vz] of [[1, -2, 13.3], [2, 2.4, 17.8]]) {
      S.R('RS' + k, 'SRC', 'RAIL' + k, 0.5, 1.8, row - 0.4);
      S.D('DT' + k, 0, 'RAIL' + k, zen(vz, 0.3), 3.0, row + 0.8, 'v');
      S.R('RM' + k, 'RAIL' + k, 0, 100, 4.2, row + 0.8, 'v');
    }
    S.v('V source', 'SRC').v('V rail 12v tvs', 'RAIL1').v('V rail 16v tvs', 'RAIL2').i('I tvs12', 'DT1').i('I tvs16', 'DT2');
  });

  def({ slug: 'hot-swap-current-limit-sense-resistor-transistor', category: 'Protection', name: 'Hot-swap switch: soft start and a transistor current limit across a sense resistor',
    description: 'An N-MOSFET in the positive rail is switched on slowly by a gate resistor and capacitor (soft start into a 470 uF load capacitor). A sense resistor in the source and an NPN across it form a current limit: when the drop reaches the base-emitter voltage the transistor takes the gate drive away. A 0.1 ohm short appears at 150 ms and the current is held near 6 A instead of 120 A. The MOSFET carries 12 V times that current, so a real design adds a timer.',
    sim: SIM(1e-5, 0.25, 14, 0.02) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VG'] });
    S.DC('V12', 'VIN', 12, 0, 0); S.DC('VG', 'VG', 24, 0, 1.8);
    S.V('VE', 'vpulse', 'EN', 0, { v1: 0, v2: 1, delay: 5e-3, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }, 0, 3.6);
    S.p('SWE', 'vswitch', 1.6, 1.8, 'r', ['VG', 'GR', 'EN', 0], { von: 0.5, voff: 0.2, ron: 1, roff: 1e9 });
    S.R('RG', 'GR', 'GATE', 10000, 2.8, 1.0); S.C('CG', 'GATE', 'OUT', 47e-9, 3.8, 2.4, 'v');
    S.p('M1', 'nmos', 4.6, 0.4, 'r', ['VIN', 'GATE', 'SN'], NM);
    S.R('RS', 'SN', 'OUT', 0.1, 6.4, 0.0);
    S.p('Q1', 'npn', 5.6, 3.4, 'r', ['GATE', 'SN', 'OUT'], Q3904);
    S.C('CL', 'OUT', 0, 470e-6, 8.2, 1.8, 'v'); S.R('RL', 'OUT', 0, 24, 9.2, 1.8, 'v');
    S.p('SWF', 'vswitch', 8.4, 4.4, 'r', ['OUT', 'FS', 'FLT', 0], { von: 0.5, voff: 0.2, ron: 0.0001, roff: 1e9 }); S.R('RF', 'FS', 0, 0.1, 9.6, 4.4, 'v');
    S.V('VF', 'vpulse', 'FLT', 0, { v1: 0, v2: 1, delay: 0.15, rise: 1e-6, fall: 1e-6, width: 0.05, period: 2 }, 0, 5.4);
    S.v('V out', 'OUT').v('V gate', 'GATE').i('I rail', 'RS');
  });

  def({ slug: 'ldo-output-capacitor-esr-stability', category: 'Linear regulators', name: 'LDO stability: a ceramic output capacitor with no ESR rings, a little ESR calms it',
    description: 'A discrete low-dropout regulator: an error amplifier (1 MHz gain-bandwidth) drives a P-MOSFET pass transistor and the output is divided down to the 1.25 V reference. The loop has the dominant pole of the amplifier and the output pole of the load and capacitor, so it needs the zero that the output capacitor ESR gives. With 5 milliohm the output rings after a load step, with 1 ohm of ESR it settles without overshoot. Many LDO datasheets give the allowed ESR range for exactly this reason.',
    sim: SIM(5e-8, 3e-4, 5, 3e-5) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VIN'] });
    S.DC('VI', 'VIN', 5, 0, 0); S.DC('VR', 'REF', 1.25, 0, 1.8);
    S.V('VL', 'vpulse', 'LDON', 0, { v1: 0, v2: 1, delay: 1e-4, rise: 1e-7, fall: 1e-7, width: 1, period: 2 }, 0, 3.6);
    for (const [k, row, esr] of [[1, -1, 0.005], [2, 5, 1]]) {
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
    description: 'A 5 V regulator runs from 12 V at 0.3 A and burns 7 V times 0.3 A of heat in a package that cannot lose it. A 10 ohm resistor ahead of it takes 3 V of the drop and a third of the heat. The same idea with 22 ohm works at 0.3 A but a load step to 0.45 A takes 9.9 V of the supply, the regulator input falls below its dropout and the output collapses. The resistor value must be sized at the highest load current, not the typical one.',
    sim: SIM(2e-5, 0.04, 14, 0.004) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V12'] });
    S.DC('V12', 'V12', 12, 0, 0);
    S.V('VL', 'vpulse', 'STEP', 0, { v1: 0, v2: 1, delay: 0.02, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }, 0, 1.8);
    for (const [k, row, rd] of [[1, -2.6, 0.001], [2, 2.0, 10], [3, 6.6, 22]]) {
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
      S.R('RS' + k, 'SRC', 'Z' + k, rs, 1.8, row - 0.4);
      S.D('DZ' + k, 0, 'Z' + k, zen(5.1, 3), 3.2, row + 0.8, 'v');
      S.p('SL' + k, 'vswitch', 4.4, row + 0.8, 'r', ['Z' + k, 'LS' + k, 'LON', 0], { von: 0.5, voff: 0.2, ron: 0.01, roff: 1e9 }); S.R('RLD' + k, 'LS' + k, 0, 255, 5.6, row + 0.8, 'v');
    }
    S.v('V supply', 'SRC').v('V out typical', 'Z1').v('V out worst case', 'Z2').i('I zener typical', 'DZ1').i('I zener worst case', 'DZ2');
  });

  def({ slug: 'decoupling-parallel-capacitors-anti-resonance', category: 'Power management', name: 'Decoupling capacitors in parallel: different values create an impedance peak',
    description: 'The impedance of a supply node seen by an IC, with each capacitor modelled with its ESR and 1 nH of mounting inductance. A single 100 nF capacitor is inductive above its 16 MHz self-resonance. Adding 10 nF in parallel does not simply improve the high end: the inductive 100 nF and the capacitive 10 nF form a parallel resonance with an impedance peak between their two self-resonances. Two equal 100 nF capacitors lower the impedance everywhere. Magnitudes are read from an AC sweep with a 1 ohm source.',
    ac: ['V1', 1e5, 1e9], sim: SIM(1e-9, 1e-6, 2, 1e-7) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 1e6 }, 0, 0);
    const branch = (id, nx, row, col, cv, esr, l) => { S.L('L' + id, nx, 'M' + id, l, col, row, 'h'); S.C('C' + id, 'M' + id, 0, cv, col + 1.6, row + 1, 'v', { esr }); };
    for (const [k, row, list] of [[1, -2.4, [[100e-9, 0.02]]], [2, 1.6, [[100e-9, 0.02], [10e-9, 0.05]]], [3, 7.6, [[100e-9, 0.02], [100e-9, 0.02]]]]) {
      S.R('RSRC' + k, 'SRC', 'X' + k, 1, 1.8, row - 0.4);
      list.forEach(([cv, esr], j) => branch(`${k}${j}`, 'X' + k, row + j * 3, 3.2, cv, esr, 1e-9));
    }
    S.v('V single', 'X1').v('V with 10n', 'X2').v('V two 100n', 'X3');
  });

  def({ slug: 'bulk-capacitor-ripple-current-esr-heating', category: 'Diode circuits', name: 'Bulk capacitor ripple current: the ESR turns it into heat',
    description: 'A bridge rectifier charges a 2200 uF reservoir in short pulses that carry much more than the 1 A average load current. The RMS current through the capacitor is roughly twice the load current and flows through its ESR: 0.3 ohm of a general-purpose electrolytic dissipates several watts of heat in the can, 0.03 ohm of a low-ESR type about a tenth of that. The pulses are also what the ripple rating on the datasheet refers to.',
    sim: SIM(5e-5, 0.2, 25, 0.02) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'AC', 'ACN', { amp: 18, freq: 50 }, 0, 0); S.R('RW', 'ACN', 0, 0.001, 1.0, 1.6);
    for (const [k, row, esr] of [[1, -2.4, 0.3], [2, 3.8, 0.03]]) {
      S.D('DA' + k, 'AC', 'P' + k, D4007, 2.2, row - 1.0); S.D('DB' + k, 'ACN', 'P' + k, D4007, 2.2, row + 0.6);
      S.D('DC' + k, 'N' + k, 'AC', D4007, 3.4, row - 1.0); S.D('DD' + k, 'N' + k, 'ACN', D4007, 3.4, row + 0.6);
      S.C('CB' + k, 'P' + k, 'N' + k, 2200e-6, 4.8, row, 'v', { esr }); S.R('RL' + k, 'P' + k, 'N' + k, 15, 5.8, row, 'v');
      S.R('RG' + k, 'N' + k, 0, 0.001, 6.6, row + 1.4, 'v');
    }
    S.v('V cap1', 'P1').v('V cap2', 'P2').i('I cap esr 0p3', 'CB1').i('I cap esr 0p03', 'CB2');
  });

  def({ slug: 'liion-undervoltage-cutoff-versus-unprotected', category: 'Batteries and charging', name: 'Li-ion over-discharge: a cut-off switch stops at 3.0 V, the unprotected cell runs on',
    description: 'Two identical small Li-ion cells (starting at 25 percent charge) power the same 10 ohm load. One has a comparator that opens a MOSFET when the cell falls to 3.0 V, with 100 mV of hysteresis so that the voltage recovery after the load goes does not switch it back on. The other has no protection and runs down to the point where the cell is damaged (below 2.5 V) and keeps going. The cut-off cell keeps its charge.',
    sim: SIM(1e-2, 30, 4.5, 3) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V5'] });
    S.DC('V5', 'V5', 5, 0, 0); S.DC('VT', 'TH', 3.2, 0, 1.8);
    S.p('B1', 'battery', 1.6, 0.0, 'v', ['CELL1', 0], { capacity_ah: 2e-3, soc: 0.3, r: 0.1 }, 'liion'); S.R('RL1', 'CELL1', 0, 10, 4.4, 0, 'v');
    S.p('B2', 'battery', 1.6, 4.4, 'v', ['CELL2', 0], { capacity_ah: 2e-3, soc: 0.3, r: 0.1 }, 'liion');
    S.p('U2', 'comparator', 3.4, 4.4, 'r', ['CELL2', 'TH', 'ON2', 'V5', 0], { hyst: 0.1, tpd: 1e-6 });
    S.p('S2', 'vswitch', 5.4, 4.4, 'r', ['CELL2', 'LD2', 'ON2', 0], { von: 2.5, voff: 1, ron: 0.05, roff: 1e9 }); S.R('RL2', 'LD2', 0, 10, 6.4, 5, 'v');
    S.v('V unprotected', 'CELL1').v('V protected', 'CELL2').v('V load protected', 'LD2').i('I unprotected', 'RL1').i('I protected', 'RL2');
  });
}

export const checks = {
  'reverse-polarity-pmos-orientation-and-diode-loss': R => {
    for (const t of [0.015, 0.035]) R.logs.push(`t ${t}: bat ${R.v('BAT', t).toFixed(3)} diode ${R.v('DIODE', t).toFixed(3)} pmos ${R.v('PMOS', t).toFixed(3)} backwards ${R.v('BACKWARDS', t).toFixed(3)} Ib ${R.v('I(RL3)', t).toFixed(3)}`);
    return [];
  },
  'usb-vbus-hot-plug-overshoot-ceramic-damping': R => {
    for (const n of ['CERAMIC', 'WITH_TVS', 'DAMPED']) R.win(n, 2e-5, 4e-4);
    R.win('I(DT2)', 2e-5, 4e-4);
    return [];
  },
  'tvs-standoff-voltage-versus-supply-tolerance': R => {
    for (const t of [0.01, 0.025]) R.logs.push(`t ${t}: src ${R.v('SOURCE', t).toFixed(2)} r12 ${R.v('RAIL_12V_TVS', t).toFixed(2)} r16 ${R.v('RAIL_16V_TVS', t).toFixed(2)} i12 ${R.v('I(DT1)', t).toFixed(3)} i16 ${R.v('I(DT2)', t).toFixed(3)}`);
    return [];
  },
  'hot-swap-current-limit-sense-resistor-transistor': R => {
    R.win('I(RS)', 0.005, 0.14); R.win('I(RS)', 0.004, 0.06); R.win('I(RS)', 0.152, 0.2); R.win('OUT', 0.1, 0.14); R.win('OUT', 0.17, 0.2);
    return [];
  },
  'ldo-output-capacitor-esr-stability': R => {
    for (const n of ['OUT_ESR_5M', 'OUT_ESR_1R']) { R.win(n, 5e-5, 9e-5); R.win(n, 1.2e-4, 1.6e-4); R.win(n, 2.5e-4, 3e-4); }
    return [];
  },
  'linear-regulator-heat-dropper-resistor-sizing': R => {
    for (const t of [0.015, 0.035]) R.logs.push(`t ${t}: ` + ['IN_DIRECT', 'IN_10R', 'IN_22R', 'OUT_DIRECT', 'OUT_10R', 'OUT_22R'].map(n => `${n} ${R.v(n, t).toFixed(3)}`).join(' '));
    return [];
  },
  'zener-shunt-regulator-worst-case-sizing': R => {
    for (const t of [0.03, 0.09]) R.logs.push(`t ${t}: src ${R.v('SUPPLY', t).toFixed(2)} typ ${R.v('OUT_TYPICAL', t).toFixed(3)} worst ${R.v('OUT_WORST_CASE', t).toFixed(3)} iz ${R.v('I(DZ1)', t).toFixed(4)} ${R.v('I(DZ2)', t).toFixed(4)}`);
    return [];
  },
  'bulk-capacitor-ripple-current-esr-heating': R => {
    for (const n of ['I(CB1)', 'I(CB2)']) { const i = R.get(n), T = R.time; let s = 0, d = 0; for (let k = 1; k < T.length; k++) if (T[k] > 0.1) { const dt = T[k] - T[k - 1]; s += i[k] * i[k] * dt; d += dt; } R.logs.push(`${n} rms ${Math.sqrt(s / d)}`); }
    R.win('CAP1', 0.1, 0.2); R.win('CAP2', 0.1, 0.2);
    return [];
  },
  'liion-undervoltage-cutoff-versus-unprotected': R => {
    for (const t of [1, 3, 5, 7, 9, 11, 13, 15, 20, 29]) R.logs.push(`t ${t}: unprot ${R.v('UNPROTECTED', t).toFixed(3)} prot ${R.v('PROTECTED', t).toFixed(3)} load ${R.v('LOAD_PROTECTED', t).toFixed(3)}`);
    return [];
  },
};

export const acChecks = {
  'decoupling-parallel-capacitors-anti-resonance': A => {
    for (const n of ['SINGLE', 'WITH_10N', 'TWO_100N']) { const x = A.ser(n).mag_db; let k = -1; for (let i = 0; i < A.f.length; i++) if (A.f[i] > 2e7 && A.f[i] < 6e7 && (k < 0 || x[i] > x[k])) k = i; A.logs.push(`${n} max in 10-200 MHz ${x[k].toFixed(1)} dB at ${A.f[k]}`); }
    for (const n of ['SINGLE', 'WITH_10N', 'TWO_100N']) A.logs.push(n + ' peak ' + JSON.stringify(A.peak(n)) + ' ' + [1e6, 1e7, 3e7, 1e8, 3e8].map(f => `${f}:${A.db(n, f).toFixed(1)}`));
    return [];
  },
};
