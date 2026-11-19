import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX4a, batch 3: protection circuits, hand-placed.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const SCH = { is: 1e-8, n: 1, rs: 0.5, cj0: 7e-12 };
const ZENER = (bv) => ({ bv, ibv: 5e-3, rs: 2 });

export default function (def) {
  // ---- MOSFET gate protection
  def({ slug: 'mosfet-gate-protection-zener-series-resistor-pulldown', category: 'Protection', name: "MOSFET gate protection: a series resistor, a zener and a pull-down against a voltage spike",
    description: "A power MOSFET switches a 12 Ω load from a driver that overshoots: the 10 V gate drive has a 28 V spike on its edge, and a power MOSFET gate is rated for about 20 V. The 22 Ω series resistor limits the current, a 15 V zener from gate to source clamps the spike at 16.2 V with 0.54 A through it, and a 10 kΩ pull-down holds the gate low whenever the driver is off. Without the zener the gate sees the full 27.9 V.",
    tags: ['mosfet', 'gate protection', 'zener', 'spike', 'gate resistor'],
    sim: sim(3e-3, 3e-4, 2e-7, 30, {}) }, c => {
    const H = hand(c);
    H.vsrc('V12', 'vdc', 4, 4, { v: 12 }, 'V12');
    c.two('VG', 'vpwl', [4, 14], 'd', 4, { points: [[0, 0], [0.001, 0], [0.001001, 28], [0.001005, 28], [0.001006, 10], [0.002, 10], [0.002001, 0], [0.003, 0]] }); H.gnd('VG.1');
    c.two('RG', 'res', [6, 14], 'r', 6, { r: 22 }); H.w('VG.0', 'RG.0');
    c.two('RGS', 'res', [12, 14], 'd', 4, { r: 10000 }); H.gnd('RGS.1');
    c.two('DZ', 'diode', [15, 18], 'u', 4, ZENER(15), 'zener'); H.gnd('DZ.0');
    c.sym('Q1', 'nmos', [19, 14], 'r', { vto: 3, kp: 20 }, 'power');
    H.w('RG.1', 'Q1.g');
    c.two('RL', 'res', [20, 6], 'd', 6, { r: 12 }); H.lab('V12', 'RL.0');
    H.w('RL.1', 'Q1.d'); H.gnd('Q1.s');
    H.tp('DRV', [6, 14]); H.tp('GATE', [14, 14]); H.tp('DRAIN', [20, 12]); H.i('I zener', 'DZ');
  });

  // ---- op-amp input protection
  def({ slug: 'op-amp-input-protection-series-resistor-schottky-clamps', category: 'Protection', name: "Op-amp input protection with a series resistor and two Schottky clamp diodes",
    description: "A 5 V op-amp buffer sees an input signal that swings from -20 V to +20 V. A 10 kΩ series resistor and two Schottky diodes (BAT54 class) to the supply rails hold the op-amp pin between -0.32 V and 5.31 V, and the diode current is at most 1.5 mA. The output follows the signal inside 0 to 5 V and stays at 0 V or 5 V outside it, so the op-amp input is never taken beyond its absolute maximum ratings.",
    tags: ['op-amp', 'input protection', 'schottky', 'clamp', 'overvoltage'],
    sim: sim(0.02, 0.002, 2e-5, 25, {}) }, c => {
    const H = hand(c);
    H.vsrc('V5', 'vdc', 4, 22, { v: 5 }, 'VP5');
    c.two('VS', 'vpwl', [4, 12], 'd', 4, { points: [[0, -20], [0.01, 20], [0.02, -20]] }); H.gnd('VS.1');
    c.two('RS', 'res', [6, 12], 'r', 6, { r: 10000 }); H.w('VS.0', 'RS.0');
    H.w('RS.1', [16, 12]);
    c.two('D1', 'diode', [16, 12], 'u', 4, SCH, 'schottky'); H.lab('VP5', 'D1.1');
    c.two('D2', 'diode', [16, 20], 'u', 4, SCH, 'schottky'); H.gnd('D2.0');
    H.w('D2.1', [16, 12]);
    c.sym('U1', 'opamp', [26, 12], 'r', {}, '5pin');
    H.w([16, 12], [20, 12], [20, 13], 'U1.in+');
    H.w('U1.out', [32, 12], [32, 8], [21, 8], [21, 11], 'U1.in-');
    H.lab('VP5', 'U1.v+'); H.gnd('U1.v-');
    H.lab('OUT', [32, 12]);
    H.tp('IN', [16, 12]); H.pr('VIN', 'VS.0'); H.pr('OUT', [32, 10]); H.i('I d1', 'D1');
  });

  // ---- efuse with an adjustable current limit
  def({ slug: 'electronic-fuse-adjustable-current-limit-resistor-short-test', category: 'Protection', name: "Electronic fuse with an adjustable current limit that cuts off a shorted load",
    description: "An e-fuse (TPS2595 class) passes 12 V to a 12 Ω load, which draws 1 A. Its current limit is 100 000 / R(ILIM), 2.5 A with a 40 kΩ resistor. At 20 ms a 1 Ω short is added across the load, which would draw more than 11 A. The e-fuse holds the current at 2.5 A, so the output falls to 2.3 V, and it switches the output off after about 2 ms.",
    tags: ['efuse', 'current limit', 'load switch', 'short circuit', 'ilim'],
    sim: sim(0.04, 0.004, 1e-5, 14, {}) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 8, { v: 12 }, 'VIN');
    c.sym('U1', 'loadsw', [16, 10], 'r', { k_ilim: 1e5 }, 'efuse'); H.gnd('U1.gnd');
    H.w('V1.0', [10, 8], [10, 9], 'U1.vin'); H.w('U1.en', [10, 11], [10, 9]);
    c.two('RIL', 'res', [22, 11], 'd', 4, { r: 40000 }); H.w('U1.ilim', 'RIL.0'); H.gnd('RIL.1');
    H.w('U1.vout', [30, 9]);
    c.two('CO', 'cap', [24, 9], 'd', 4, { c: 10e-6 }); H.gnd('CO.1');
    c.two('RL', 'res', [28, 9], 'd', 4, { r: 12 }); H.gnd('RL.1');
    c.sym('S1', 'vswitch', [34, 12], 'md', { von: 2.5, voff: 2.5, ron: 0.05, roff: 1e9 });
    H.w([30, 9], [34, 9], 'S1.a');
    c.two('RF', 'res', [34, 14], 'd', 4, { r: 0.95 }); H.w('S1.b', 'RF.0'); H.gnd('RF.1');
    c.two('VF', 'vpwl', [40, 11], 'd', 4, { points: [[0, 0], [0.02, 0], [0.0201, 5], [0.04, 5]] });
    H.w('S1.c+', 'VF.0'); H.gnd('VF.1'); H.gnd('S1.c-');
    H.tp('VOUT', [26, 9]); H.pr('VIN', 'V1.0'); H.i('I load', 'U1', 'vout');
  });

  // ---- polarity-insensitive DC input
  def({ slug: 'polarity-insensitive-dc-input-bridge-rectifier-reverse-plug', category: 'Protection', name: "Polarity-insensitive DC input: a bridge rectifier that accepts the plug either way round",
    description: "A bridge rectifier after the DC jack makes the board work whichever way round the power plug is connected. A 12 V source is connected normally for the first 20 ms and reversed after that. The output is 10.23 V in both cases: 12 V less two diode drops of 0.89 V at 85 mA. With the 100 µF capacitor the output dips only to 10.18 V while the plug turns over, and with 1 µF it falls to 6.4 V.",
    tags: ['reverse polarity', 'bridge rectifier', 'dc input', 'barrel jack'],
    sim: sim(0.04, 0.004, 5e-5, 14, {}) }, c => {
    const H = hand(c);
    c.two('V1', 'vpwl', [4, 8], 'd', 4, { points: [[0, 12], [0.02, 12], [0.0201, -12], [0.04, -12]] });
    c.sym('BR', 'bridge', [12, 10], 'r', {});
    H.w('V1.0', [10, 8], 'BR.ac1');
    H.w('V1.1', [4, 16], [16, 16], [16, 10], 'BR.ac2');
    H.gnd('BR.-');
    H.w('BR.+', [12, 6], [24, 6]); H.lab('VOUT', [12, 6]);
    c.two('C1', 'cap', [18, 6], 'd', 4, { c: 100e-6 }); H.gnd('C1.1');
    c.two('RL', 'res', [24, 6], 'd', 4, { r: 120 }); H.gnd('RL.1');
    H.tp('JP', [4, 8]); H.tp('JM', [4, 12]); H.tp('VOUT', [14, 6]);
  });

  // ---- 24 V digital input
  def({ slug: 'industrial-24v-digital-input-divider-zener-clamp-3v3', category: 'Protection', name: "24 V digital input for a 3.3 V microcontroller: divider, zener clamp and filter",
    description: "Industrial sensors and switches work at 24 V and the wiring picks up surges. A 22 kΩ and 2.2 kΩ divider scales 24 V to 2.18 V, a valid logic high for a 3.3 V microcontroller. A 3.6 V zener clamps surges and a 1 nF capacitor filters them. A 60 V surge at 3 ms reaches the pin as only 3.56 V with 0.95 mA in the zener, where the divider alone would give 5.45 V.",
    tags: ['digital input', '24 v', 'zener clamp', 'surge', 'microcontroller'],
    sim: sim(5e-3, 5e-4, 1e-6, 8, {}) }, c => {
    const H = hand(c);
    c.two('V1', 'vpwl', [4, 8], 'd', 4, { points: [[0, 0], [0.001, 0], [0.0011, 24], [0.003, 24], [0.0030001, 60], [0.0031, 60], [0.0031001, 24], [0.005, 24]] }); H.gnd('V1.1');
    c.two('R1', 'res', [6, 8], 'r', 6, { r: 22000 }); H.w('V1.0', 'R1.0');
    H.w('R1.1', [14, 8]);
    c.two('DZ', 'diode', [14, 12], 'u', 4, ZENER(3.6), 'zener'); H.gnd('DZ.0');
    c.two('R2', 'res', [18, 8], 'd', 4, { r: 2200 }); H.gnd('R2.1');
    c.two('C1', 'cap', [22, 8], 'd', 4, { c: 1e-9 }); H.gnd('C1.1');
    H.w([14, 8], [26, 8]); c.add('TP1', 'tp', [[26, 8]], {}, 'pad');
    H.tp('PIN', [24, 8]); H.pr('FIELD', 'V1.0'); H.i('I zener', 'DZ');
  });

  // ---- ideal-diode reverse battery protection
  def({ slug: 'ideal-diode-reverse-battery-protection-versus-schottky', category: 'Protection', name: "Reverse battery protection with an ideal-diode switch compared with a Schottky diode",
    description: "A 12 V supply that is later connected the wrong way round (-12 V from 20 ms) feeds two 12 Ω loads, one through an ideal-diode load switch (30 mΩ) and one through a 1 A Schottky diode. Both block the reverse voltage and the outputs fall to zero. In the normal direction the ideal diode drops 0.03 V at 1 A where the Schottky drops 0.36 V, so the outputs are 11.97 V and 11.64 V. With 3 Ω loads (4 A) the drops are 0.12 V and 0.48 V. The ideal diode wastes 0.03 W at 1 A, the Schottky 0.36 W.",
    tags: ['ideal diode', 'reverse battery', 'schottky', 'load switch'],
    sim: sim(0.04, 0.004, 1e-4, 14, {}) }, c => {
    const H = hand(c);
    c.two('V1', 'vpwl', [4, 12], 'd', 4, { points: [[0, 0], [0.001, 12], [0.02, 12], [0.0201, -12], [0.04, -12]] }); H.gnd('V1.1'); H.lab('VIN', 'V1.0');
    H.w('V1.0', [10, 12], [10, 9]);
    c.sym('U1', 'loadsw', [16, 9], 'r', {}, 'ideal_diode');
    H.w([10, 9], 'U1.in'); H.w('U1.ce', [10, 10]); H.gnd('U1.gnd');
    H.w('U1.out', [30, 9]);
    c.two('CO', 'cap', [24, 9], 'd', 4, { c: 22e-6 }); H.gnd('CO.1');
    c.two('RL', 'res', [30, 9], 'd', 4, { r: 12 }); H.gnd('RL.1');
    H.w([10, 12], [10, 22]);
    c.two('D1', 'diode', [12, 22], 'r', 4, { is: 5e-6, n: 1.05, rs: 0.03, cj0: 100e-12 }, 'schottky'); H.w([10, 22], 'D1.0');
    H.w('D1.1', [30, 22]);
    c.two('C2', 'cap', [24, 22], 'd', 4, { c: 22e-6 }); H.gnd('C2.1');
    c.two('R2', 'res', [30, 22], 'd', 4, { r: 12 }); H.gnd('R2.1');
    H.pr('VIN', 'V1.0'); H.tp('VIDEAL', [27, 9]); H.tp('VSCH', [27, 22]);
  });
}
