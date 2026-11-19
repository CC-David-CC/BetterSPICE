import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX4a, batch 5: power management circuits, hand-placed.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const QN = { is: 1e-13, bf: 100, br: 1, vaf: 100, cje: 20e-12, cjc: 10e-12 };
const SCH = { is: 1e-8, n: 1, rs: 0.5, cj0: 7e-12 };
const ZENER = (bv) => ({ bv, ibv: 5e-3, rs: 2 });

export default function (def) {
  // ---- LM317 adjustable regulator
  def({ slug: 'lm317-adjustable-regulator-protection-diodes-load-step', category: 'Power management', name: "LM317 adjustable regulator with protection diodes and a load step",
    description: "An LM317-class adjustable regulator (1.25 V reference) makes 7.55 V from 15 V with R1 = 240 Ω and R2 = 1.2 kΩ, since Vout = 1.25 (1 + R2 / R1) + Iadj R2. D1 from the output to the input and D2 across R1 protect the regulator when the input or the output is shorted, and do nothing otherwise. A load that triples from 125 mA to 375 mA at 20 ms pulls the output down by only 30 mV, 0.4 percent.",
    tags: ['lm317', 'adjustable regulator', 'protection diodes', 'load step'],
    sim: sim(0.04, 0.004, 1e-5, 16, {}) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 10, { v: 15 }, 'VIN');
    c.two('CI', 'cap', [10, 10], 'd', 4, { c: 100e-9 }); H.gnd('CI.1');
    c.sym('U1', 'ldo', [20, 10], 'r', { vref: 1.25 }, 'adj3');
    H.w('V1.0', 'U1.in');
    c.two('R1', 'res', [29, 15], 'u', 4, { r: 240 });
    c.two('R2', 'res', [20, 15], 'd', 4, { r: 1200 }); H.gnd('R2.1');
    H.w('U1.adj', [20, 15]); H.w([20, 15], 'R1.0'); H.w('R1.1', [29, 10]);
    c.two('D2', 'diode', [26, 15], 'u', 4, {}, 'rectifier'); H.w('D2.1', [26, 10]);
    c.two('D1', 'diode', [27, 6], 'l', 6, {}, 'rectifier'); H.w('D1.0', [27, 10]); H.w('D1.1', [13, 6], [13, 10]);
    H.w('U1.out', [34, 10]);
    c.two('CO', 'cap', [32, 10], 'd', 4, { c: 10e-6 }); H.gnd('CO.1');
    c.two('RL', 'res', [34, 10], 'd', 4, { r: 60 }); H.gnd('RL.1');
    c.sym('S1', 'vswitch', [38, 12], 'md', { von: 2.5, voff: 2.5, ron: 0.05, roff: 1e9 });
    H.w([34, 10], [38, 10], 'S1.a');
    c.two('RX', 'res', [38, 14], 'd', 4, { r: 30 }); H.w('S1.b', 'RX.0'); H.gnd('RX.1');
    c.two('VC', 'vpwl', [44, 11], 'd', 4, { points: [[0, 0], [0.02, 0], [0.0201, 5], [0.04, 5]] });
    H.w('S1.c+', 'VC.0'); H.gnd('VC.1'); H.gnd('S1.c-');
    H.tp('VOUT', [31, 10]); H.pr('VIN', 'V1.0'); H.tp('ADJ', [20, 14]); H.i('I load', 'RL');
  });

  // ---- LDO dropout while a Li-ion cell discharges
  def({ slug: 'ldo-3v3-dropout-li-ion-discharge-sweep', category: 'Power management', name: "3.3 V LDO running from a discharging Li-ion cell: the dropout region",
    description: "A 3.3 V low-dropout regulator (0.3 V dropout at its 0.6 A rating, so 0.13 V at 0.3 A) feeds an 11 Ω load of 0.3 A from a Li-ion cell that falls from 4.2 V to 3.0 V in 1 s. The output holds 3.294 V while the cell is above 3.44 V. Below that the regulator is in dropout and the output follows the cell 0.13 V lower: 3.21 V at 3.35 V, 3.09 V at 3.23 V and 2.87 V at 3.0 V, with the load current falling from 0.30 A to 0.26 A.",
    tags: ['ldo', 'dropout', 'li-ion', 'linear regulator'],
    sim: sim(1.0, 0.1, 1e-3, 5, {}) }, c => {
    const H = hand(c);
    c.two('V1', 'vpwl', [4, 10], 'd', 4, { points: [[0, 4.2], [1, 3.0]] }); H.gnd('V1.1'); H.lab('VBAT', 'V1.0');
    c.two('CI', 'cap', [10, 10], 'd', 4, { c: 1e-6 }); H.gnd('CI.1');
    c.sym('U1', 'ldo', [18, 10], 'r', { vset: 3.3, vdo: 0.3, ilim: 0.6 }, 'fixed3');
    H.w('V1.0', 'U1.in'); H.gnd('U1.gnd');
    H.w('U1.out', [28, 10]);
    c.two('CO', 'cap', [24, 10], 'd', 4, { c: 1e-6 }); H.gnd('CO.1');
    c.two('RL', 'res', [28, 10], 'd', 4, { r: 11 }); H.gnd('RL.1');
    H.tp('VOUT', [26, 10]); H.pr('VBAT', 'V1.0'); H.i('I load', 'RL');
  });

  // ---- capacitance multiplier
  def({ slug: 'capacitance-multiplier-ripple-filter-bjt-emitter-follower', category: 'Power management', name: "Capacitance multiplier: a transistor and a 470 µF capacitor that make a ripple filter",
    description: "The 470 µF capacitor on the base of an emitter follower acts like a capacitor 100 times as large at the output, but the series resistor only has to carry the base current. A 12 V supply with 2 V peak to peak of 100 Hz ripple becomes 10.28 V with only 8 mV peak to peak at the 100 Ω load, 250 times less ripple. With a 4.7 µF capacitor in its place the ripple at the output is 0.63 V peak to peak.",
    tags: ['capacitance multiplier', 'ripple filter', 'bjt', 'emitter follower'],
    sim: sim(0.4, 0.04, 2e-4, 14, {}) }, c => {
    const H = hand(c);
    c.two('VD', 'vdc', [4, 10], 'd', 4, { v: 12 }); H.gnd('VD.1');
    c.two('VR', 'vsin', [4, 6], 'd', 4, { amp: 1, freq: 100 }); H.lab('VIN', 'VR.0');
    c.sym('Q1', 'npn', [16, 12], 'r', QN);
    H.w('VR.0', [4, 4], [17, 4], 'Q1.c');
    c.two('RB', 'res', [10, 4], 'd', 6, { r: 1000 });
    c.two('CB', 'cap', [12, 12], 'd', 4, { c: 470e-6, ic: 11 }); H.gnd('CB.1');
    H.w('RB.1', [10, 12], 'Q1.b');
    H.w('Q1.e', [24, 14]);
    c.two('RL', 'res', [24, 14], 'd', 4, { r: 100 }); H.gnd('RL.1');
    H.tp('VOUT', [20, 14]); H.pr('VIN', 'VR.0'); H.tp('BASE', [12, 12]);
  });

  // ---- series-pass zener regulator
  def({ slug: 'series-pass-transistor-zener-regulator-12v-load-step', category: 'Power management', name: "Series-pass transistor and zener regulator that holds 11.3 V through a load step",
    description: "A 12 V zener on the base of an emitter follower makes a stable 11.29 V, the zener voltage less a base-emitter drop of 0.71 V, from a 15 V supply. The zener only carries the small base current of the transistor, so the output can supply a hundred times more current than the zener could. When a second load is added at 20 ms the current rises from 113 mA to 300 mA and the output falls by only 43 mV, 0.4 percent.",
    tags: ['zener regulator', 'series pass', 'emitter follower', 'load step'],
    sim: sim(0.04, 0.004, 1e-5, 16, {}) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 6, { v: 15 }, 'VIN');
    c.sym('Q1', 'npn', [16, 12], 'r', QN);
    H.w('V1.0', [17, 6], 'Q1.c');
    c.two('RZ', 'res', [10, 6], 'd', 6, { r: 560 });
    c.two('DZ', 'diode', [10, 16], 'u', 4, ZENER(12), 'zener'); H.gnd('DZ.0');
    H.w('RZ.1', 'DZ.1'); H.w('DZ.1', [14, 12], 'Q1.b');
    H.w('Q1.e', [28, 14]);
    c.two('RL', 'res', [22, 14], 'd', 4, { r: 100 }); H.gnd('RL.1');
    c.sym('S1', 'vswitch', [28, 16], 'md', { von: 2.5, voff: 2.5, ron: 0.05, roff: 1e9 });
    H.w([28, 14], 'S1.a');
    c.two('RX', 'res', [28, 18], 'd', 4, { r: 60 }); H.w('S1.b', 'RX.0'); H.gnd('RX.1');
    c.two('VC', 'vpwl', [34, 15], 'd', 4, { points: [[0, 0], [0.02, 0], [0.0201, 5], [0.04, 5]] });
    H.w('S1.c+', 'VC.0'); H.gnd('VC.1'); H.gnd('S1.c-');
    H.tp('VOUT', [20, 14]); H.tp('VZ', [12, 12]); H.i('I load', 'RL');
  });

  // ---- RTC battery backup
  def({ slug: 'rtc-battery-backup-schottky-or-coin-cell-power-failure', category: 'Power management', name: "Real-time clock backup: two Schottky diodes OR the main supply and a coin cell",
    description: "A coin cell keeps a real-time clock running when the main 3.3 V disappears. Two Schottky diodes OR the main supply and the cell onto the clock rail. While the main supply is present the rail is 3.00 V and the cell delivers only 1.5 nA of leakage. When the main supply fails at 50 ms the rail falls to 2.69 V and the cell supplies the load, 0.82 mA here. The main supply comes back at 101 ms. A 3.3 kΩ load is used so that the current is visible, a real clock draws about 1 µA.",
    tags: ['rtc', 'battery backup', 'schottky', 'coin cell', 'or-ing'],
    sim: sim(0.15, 0.015, 1e-4, 4, {}) }, c => {
    const H = hand(c);
    c.two('V1', 'vpwl', [4, 8], 'd', 4, { points: [[0, 3.3], [0.05, 3.3], [0.051, 0], [0.1, 0], [0.101, 3.3], [0.15, 3.3]] }); H.gnd('V1.1'); H.lab('VMAIN', 'V1.0');
    c.two('D1', 'diode', [6, 8], 'r', 4, SCH, 'schottky'); H.w('V1.0', 'D1.0');
    c.two('B1', 'battery', [4, 16], 'd', 4, { r: 15 }, 'coin'); H.gnd('B1.1');
    c.two('D2', 'diode', [6, 16], 'r', 4, SCH, 'schottky'); H.w('B1.0', 'D2.0');
    H.w('D1.1', [12, 8], [12, 12]); H.w('D2.1', [12, 16], [12, 12]);
    H.w([12, 12], [18, 12]); H.lab('VRTC', [12, 12]);
    c.two('C1', 'cap', [14, 12], 'd', 4, { c: 10e-6 }); H.gnd('C1.1');
    c.two('RL', 'res', [18, 12], 'd', 4, { r: 3300 }); H.gnd('RL.1');
    H.pr('VMAIN', 'V1.0'); H.pr('VRTC', [16, 12]); H.i('I cell', 'B1');
  });

  // ---- LDO enable pin undervoltage lockout
  def({ slug: 'ldo-enable-pin-undervoltage-lockout-divider-li-ion', category: 'Power management', name: "Li-ion undervoltage lockout with a voltage divider on the LDO enable pin",
    description: "A resistor divider (100 kΩ and 51 kΩ) on the enable pin of a 3.0 V LDO turns the output off when the cell falls to 3.05 V, where EN crosses the 1.0 V enable threshold. EN is about 0.33 times the cell voltage. The output holds 3.00 V from 4.2 V down to 3.05 V, drops to zero at 72 ms and comes back at 128 ms when the recovering cell passes the same 3.05 V. With R2 of 75 kΩ the output stays on down to 2.6 V.",
    tags: ['ldo', 'enable', 'uvlo', 'li-ion', 'divider'],
    sim: sim(0.2, 0.02, 2e-4, 5, {}) }, c => {
    const H = hand(c);
    c.two('V1', 'vpwl', [4, 10], 'd', 4, { points: [[0, 4.2], [0.1, 2.6], [0.2, 4.2]] }); H.gnd('V1.1'); H.lab('VBAT', 'V1.0');
    c.two('R1', 'res', [10, 5], 'd', 6, { r: 100000 }); H.lab('VBAT', 'R1.0');
    c.two('R2', 'res', [10, 11], 'd', 4, { r: 51000 }); H.gnd('R2.1');
    c.sym('U1', 'ldo', [20, 10], 'r', { vset: 3.0, vdo: 0.2, ven_on: 1.0 }, 'en5');
    H.w('U1.in', [14, 9], [14, 6]); H.lab('VBAT', [14, 6]);
    H.w('R1.1', 'U1.en');
    H.gnd('U1.gnd'); H.w('U1.gnd', 'U1.nc');
    c.two('CO', 'cap', [26, 10], 'd', 4, { c: 1e-6 }); H.gnd('CO.1');
    H.w('U1.out', [30, 10]);
    c.two('RL', 'res', [30, 10], 'd', 4, { r: 100 }); H.gnd('RL.1');
    H.pr('VBAT', 'V1.0'); H.tp('EN', [12, 11]); H.tp('VOUT', [28, 10]);
  });

  // ---- zener shunt regulator
  def({ slug: 'zener-shunt-regulator-line-regulation-ramp-5v1', category: 'Power management', name: "Zener shunt regulator for 5.1 V with a ramping input voltage",
    description: "A 5.1 V zener in parallel with a 1 kΩ load, fed through 220 Ω, holds the load at 5.13 V when the input is 8 V, 5.19 V at 12 V and 5.24 V at 16 V. The zener current rises from 8.1 mA to 43 mA to take up the difference, so the 8 V change in the input moves the output by only 0.11 V, 1.4 percent of the output.",
    tags: ['zener', 'shunt regulator', 'line regulation', 'reference'],
    sim: sim(0.04, 0.004, 1e-4, 18, {}) }, c => {
    const H = hand(c);
    c.two('V1', 'vpwl', [4, 8], 'd', 4, { points: [[0, 8], [0.04, 16]] }); H.gnd('V1.1'); H.lab('VIN', 'V1.0');
    c.two('RS', 'res', [4, 8], 'r', 6, { r: 220 });
    H.w('RS.1', [18, 8]);
    c.two('DZ', 'diode', [12, 12], 'u', 4, ZENER(5.1), 'zener'); H.gnd('DZ.0'); H.w('DZ.1', [12, 8]);
    c.two('RL', 'res', [18, 8], 'd', 4, { r: 1000 }); H.gnd('RL.1');
    H.pr('VIN', 'V1.0'); H.tp('VOUT', [15, 8]); H.i('I zener', 'DZ'); H.i('I source', 'RS');
  });
}
