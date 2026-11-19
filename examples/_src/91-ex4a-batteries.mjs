import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX4a, batch 4: battery and charging circuits, hand-placed.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const FET = { vto: 2, kp: 0.5 };

export default function (def) {
  // ---- constant-current battery discharge tester
  def({ slug: 'constant-current-battery-discharge-tester-op-amp-mosfet', category: 'Batteries and charging', name: "Constant-current discharge tester for a battery with an op-amp, a MOSFET and a shunt",
    description: "An op-amp holds the voltage across a 0.5 Ω shunt at 0.25 V by driving the gate of an N-channel MOSFET, so the battery is discharged at 0.500 A whatever its voltage. A small 2 mAh Li-ion model (so that the whole discharge fits in 13 s of simulation) starts at 95 percent charge. Its voltage falls from 4.06 V at the start through 3.86 V at 3 s, 3.63 V at 9 s and 3.39 V at 12 s, and drops quickly to 3.09 V at 13 s, where the test stops just above the 3.0 V cut-off of the cell. Current times time gives the capacity.",
    tags: ['discharge tester', 'constant current', 'battery', 'capacity', 'op-amp'],
    sim: sim(13, 1.3, 0.02, 5, {}) }, c => {
    const H = hand(c);
    c.two('B1', 'battery', [4, 10], 'd', 4, { capacity_ah: 2e-3, soc: 0.95, r: 0.1 }, 'liion'); H.gnd('B1.1');
    c.sym('Q1', 'nmos', [12, 14], 'r', FET);
    H.w('B1.0', [4, 8], [13, 8], 'Q1.d');
    c.two('RS', 'res', [13, 16], 'd', 4, { r: 0.5 }); H.gnd('RS.1');
    H.w('Q1.s', 'RS.0');
    c.sym('U1', 'opamp', [22, 15], 'mx', {}, '3pin');
    H.w('RS.0', 'U1.in-'); H.lab('VREF', 'U1.in+');
    H.w('U1.out', [28, 15], [28, 24], [8, 24], [8, 14], 'Q1.g');
    H.vsrc('VR', 'vdc', 32, 10, { v: 0.25 }, 'VREF');
    H.tp('BAT', [4, 8]); H.tp('VS', [16, 16]); H.i('I load', 'RS');
  });

  // ---- coin cell with a pulsed load and a bulk capacitor
  def({ slug: 'coin-cell-pulse-load-voltage-sag-bulk-capacitor', category: 'Batteries and charging', name: "Coin cell with a pulsed load: why a small radio needs a bulk capacitor",
    description: "A CR2032-type coin cell has 15 Ω of internal resistance, so a radio burst of 29 mA pulls its voltage down by 0.4 V: 29 mA for 1 ms every 100 ms takes the supply from 3.0 V to 2.61 V, below the minimum of many chips. A 220 µF capacitor across the cell supplies most of the burst and the sag falls to 0.12 V (2.88 V at the end of the pulse). The cell then recharges the capacitor slowly between bursts.",
    tags: ['coin cell', 'pulse load', 'internal resistance', 'bulk capacitor', 'iot'],
    sim: sim(0.25, 0.025, 1e-4, 4, {}) }, c => {
    const H = hand(c);
    c.two('B1', 'battery', [4, 8], 'd', 4, { r: 15 }, 'coin'); H.gnd('B1.1');
    H.w('B1.0', [4, 6], [18, 6]); H.lab('VBAT', [4, 6]);
    c.two('C1', 'cap', [10, 6], 'd', 4, { c: 220e-6, esr: 0.5 }); H.gnd('C1.1');
    c.sym('S1', 'vswitch', [18, 10], 'md', { von: 2.5, voff: 2.5, ron: 0.1, roff: 1e9 });
    H.w([18, 6], 'S1.a');
    c.two('RLD', 'res', [18, 12], 'd', 4, { r: 100 }); H.w('S1.b', 'RLD.0'); H.gnd('RLD.1');
    c.two('VP', 'vpulse', [24, 9], 'd', 4, { v1: 0, v2: 5, delay: 0.01, rise: 1e-5, fall: 1e-5, width: 1e-3, period: 0.1 });
    H.w('S1.c+', 'VP.0'); H.gnd('VP.1'); H.gnd('S1.c-');
    H.pr('VBAT', [7, 6]); H.i('I load', 'RLD'); H.i('I cell', 'B1');
  });

  // ---- LiFePO4 CC/CV linear charger
  def({ slug: 'lifepo4-cc-cv-linear-charger-chgctl-pass-fet', category: 'Batteries and charging', name: "LiFePO4 cell charger with a charge controller: constant current, then constant voltage",
    description: "A LiFePO4 cell (3.2 V nominal, 3.6 V full) is charged from 5 V by a charge controller and an external P-channel pass switch. The controller holds 0.5 A, measured across a 0.1 Ω sense resistor, until the cell reaches 3.60 V, then holds 3.60 V and ends the charge when the current falls below 50 mA. A small 0.6 mAh cell model starts at 5 percent charge: its voltage climbs from 2.81 V to 3.30 V in 1 s, stays on the flat 3.3 to 3.4 V plateau until 3.5 s, reaches 3.59 V at 4.0 s and the charge ends at 4.2 s.",
    tags: ['chgctl', 'lifepo4', 'cc-cv', 'charger'],
    sim: sim(6, 0.6, 1e-3, 5, {}) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 6, { v: 5 }, 'VIN');
    c.sym('Q1', 'pmos', [20, 10], 'mx', { vto: -1.5, kp: 20 }, 'power');
    H.w('Q1.s', [21, 6]); H.lab('VIN', [21, 6]);
    c.sym('U1', 'chgctl', [10, 16], 'mx', { ichg: 0.5, vfloat: 3.6, iterm: 0.05, rsense: 0.1, vpre: 2.5, precharge: 0.05 }, 'cccv');
    H.lab('VIN', 'U1.vin');
    H.w('U1.gnd', [8, 10]); H.gnd([8, 10]);
    H.w('U1.gate', [16, 14], [16, 10], 'Q1.g');
    H.w('Q1.d', [21, 14]);
    c.two('RS', 'res', [21, 14], 'r', 5, { r: 0.1 });
    H.w('U1.cs', [19, 16], [19, 14], [21, 14]);
    H.w('U1.bat', [26, 18], [26, 14]);
    c.two('B1', 'battery', [32, 14], 'd', 4, { capacity_ah: 6e-4, soc: 0.05, r: 0.1 }, 'lifepo4'); H.gnd('B1.1');
    H.w('RS.1', 'B1.0');
    H.pr('BAT', [26, 14]); H.lab('BAT', [26, 14]); H.pr('CS', [21, 12]); H.lab('CS', [21, 12]);
    H.i('I charge', 'RS');
  });

  // ---- four-LED fuel gauge
  def({ slug: 'li-ion-fuel-gauge-four-led-comparator-ladder', category: 'Batteries and charging', name: "Li-ion fuel gauge with four LEDs and a comparator ladder",
    description: "A resistor ladder across the cell voltage gives four taps, and four comparators compare each tap with a 1.8 V reference. The four LEDs go out one after another as the cell voltage falls: D4 below 3.98 V, D3 below 3.78 V, D2 below 3.58 V and D1 below 3.29 V. The cell voltage here falls from 4.2 V to 3.0 V in 100 ms and the LEDs turn off at 18.5, 35.0, 51.3 and 76.0 ms. Each LED carries 8.4 mA while it is on.",
    tags: ['fuel gauge', 'li-ion', 'comparator', 'led bar', 'battery level'],
    sim: sim(0.12, 0.012, 2e-4, 5, {}) }, c => {
    const H = hand(c);
    const ys = [11, 19, 27, 35];
    c.two('RA', 'res', [10, 4], 'd', 8, { r: 45300 }); H.lab('VBAT', 'RA.0');
    c.two('RB', 'res', [10, 12], 'd', 8, { r: 4530 });
    c.two('RC', 'res', [10, 20], 'd', 8, { r: 2610 });
    c.two('RD', 'res', [10, 28], 'd', 8, { r: 2370 });
    c.two('RE', 'res', [10, 36], 'd', 8, { r: 45300 }); H.gnd('RE.1');
    ys.forEach((y, k) => {
      const n = k + 1, u = 'U' + n;
      c.sym(u, 'comparator', [24, y], 'r', {});
      H.w([10, y + 1], u + '.in+'); H.lab('VREF', u + '.in-');
      H.lab('VCC', u + '.v+'); H.gnd(u + '.v-');
      c.two('RL' + n, 'res', [27, y], 'r', 4, { r: 330 }); H.w(u + '.out', 'RL' + n + '.0');
      c.two('D' + n, 'led', [31, y], 'd', 4, { color: 'green' }); H.w('RL' + n + '.1', 'D' + n + '.0'); H.gnd('D' + n + '.1');
      H.i('I led' + n, 'D' + n);
    });
    c.two('VB', 'vpwl', [44, 6], 'd', 4, { points: [[0, 4.2], [0.1, 3.0], [0.12, 3.0]] }); H.lab('VBAT', 'VB.0'); H.gnd('VB.1');
    H.vsrc('V5', 'vdc', 44, 16, { v: 5 }, 'VCC');
    H.vsrc('VR', 'vdc', 44, 26, { v: 1.8 }, 'VREF');
    H.pr('VBAT', 'VB.0');
  });

  // ---- battery voltage measurement with a switched divider
  def({ slug: 'battery-voltage-measurement-switched-divider-zero-standby-drain', category: 'Batteries and charging', name: "Battery voltage measurement with a switched divider that draws no current in standby",
    description: "A divider of two 470 kΩ resistors halves the cell voltage for an ADC, but it would draw 4.3 µA all the time, which is a lot for a battery-powered sensor that sleeps. A P-channel MOSFET in series connects the divider only while the microcontroller pulls its gate low, for 2 ms every 100 ms. The 1 nF capacitor on the ADC node reaches 2.03 V, half of the 4.07 V cell voltage, at the end of the pulse, and the average current from the cell is 0.09 µA.",
    tags: ['battery monitor', 'voltage divider', 'adc', 'mosfet switch', 'standby current'],
    sim: sim(0.25, 0.025, 1e-4, 5, {}) }, c => {
    const H = hand(c);
    c.two('B1', 'battery', [4, 8], 'd', 4, { capacity_ah: 2, soc: 0.9, r: 0.1 }, 'liion'); H.gnd('B1.1');
    c.sym('Q1', 'pmos', [14, 10], 'mx', { vto: -1.5, kp: 0.5 });
    H.w('B1.0', [4, 6], [15, 6], 'Q1.s'); H.lab('VBAT', [4, 6]);
    c.two('VG', 'vpulse', [6, 10], 'd', 4, { v1: 3.3, v2: 0, delay: 0.02, rise: 1e-5, fall: 1e-5, width: 2e-3, period: 0.1 });
    H.w('VG.0', 'Q1.g'); H.gnd('VG.1');
    c.two('R1', 'res', [15, 12], 'd', 6, { r: 470000 }); H.w('Q1.d', 'R1.0');
    c.two('R2', 'res', [15, 18], 'd', 6, { r: 470000 }); H.gnd('R2.1');
    c.two('CA', 'cap', [19, 18], 'd', 4, { c: 1e-9 }); H.gnd('CA.1');
    H.w([15, 18], [22, 18]); c.add('TP1', 'tp', [[22, 18]], {}, 'pad');
    H.pr('VBAT', [8, 6]); H.tp('ADC', [17, 18]); H.i('I cell', 'B1');
  });
}
