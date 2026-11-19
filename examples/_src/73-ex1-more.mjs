import { withLay } from './_lay.mjs';

// 0.9.0 examples run, agent EX1: clamps, protection, rectification and switching parts that had no example.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));

export default function (def0) {
  const def = withLay(def0);

  def({ slug: 'bav99-series-diode-pair-input-clamp', category: 'Diode circuits', name: 'BAV99 diode pair clamping a sensor input to the supply rails',
    description: 'A BAV99 is two diodes in series in one package. The mid point goes to the signal, the top cathode to 5 V and the bottom anode to ground, so the signal cannot go more than one diode drop above 5 V or below ground. A 1 kΩ resistor limits the clamp current: a 12 V amplitude sine at 1 kHz is held between -0.7 V and 5.7 V before it reaches the ADC input.',
    tags: ['diode2', 'bav99', 'clamp', 'adc input'],
    sim: sim(3e-3, 3e-4, 5e-6, 12) }, L => {
    L.supply(3, 4);
    L.vsn('VI', 9, 4, 'SRC', { amp: 12, freq: 1000 });
    L.two('R1', 'res', [18, 8], 'r', 6, { r: 1000 }, undefined, ['SRC', 'ADC']);
    L.sym('D1', 'diode2', [30, 12], 'r', {}, 'series', ['GND', 'ADC', 'VCC']);
    L.two('C1', 'cap', [40, 12], 'd', 4, { c: 1e-9 }, undefined, ['ADC', 'GND']);
    probes(L, 'SRC', 'ADC');
  });

  def({ slug: 'bat54c-schottky-or-ing-two-supplies', category: 'Diode circuits', name: 'Two supplies OR-ed with a BAT54C common-cathode Schottky pair',
    description: 'A BAT54C holds two Schottky diodes with a common cathode. Connected to a 5 V USB rail and a 4.2 V battery, the common cathode takes whichever input is higher, less a diode drop of about 0.44 V at 45 mA, and the weaker source is blocked. Here USB is present until 10 ms and then removed, and the load switches to the battery without a break.',
    tags: ['diode2', 'bat54c', 'or-ing', 'schottky'],
    sim: sim(20e-3, 2e-3, 2e-5, 6) }, L => {
    L.vpl('VU', 3, 4, 'USB', [[0, 5], [10e-3, 5], [10.1e-3, 0], [20e-3, 0]]);
    L.vdc('VB', 9, 4, 4.2, 'BATT');
    L.sym('D1', 'diode2', [24, 14], 'r', { kind: 'schottky' }, 'cc', ['USB', 'BATT', 'LOAD']);
    L.two('C1', 'cap', [34, 12], 'd', 4, { c: 10e-6 }, undefined, ['LOAD', 'GND']);
    L.two('RL', 'res', [42, 12], 'd', 4, { r: 100 }, undefined, ['LOAD', 'GND']);
    probes(L, 'USB', 'BATT', 'LOAD');
  });

  def({ slug: 'esd-array-usb-data-line-protection', category: 'Protection', name: 'USB data lines protected by a two-channel ESD array with a VBUS rail',
    description: 'A two-channel TVS array with a supply pin (USBLC6 class) sits at the USB connector on D+, D- and VBUS. It steers a fast transient to the supply rail or ground through its steering diodes and a clamp. A 15 V, 100 ns spike from a 100 Ω source on D+ is held to 5.8 V at the protected side, the 5 V VBUS rail plus the drop of a steering diode.',
    tags: ['esd', 'usblc6', 'tvs', 'usb'],
    sim: sim(2e-6, 2e-7, 2e-9, 16) }, L => {
    L.vpl('VT', 3, 4, 'SRC', [[0, 0], [0.5e-6, 0], [0.5e-6 + 5e-9, 15], [0.5e-6 + 100e-9, 15], [0.5e-6 + 105e-9, 0], [2e-6, 0]]);
    L.vdc('VB', 9, 4, 5, 'VBUS'); L.label('VBUS'); L.label('DM');
    L.two('RS', 'res', [16, 8], 'r', 6, { r: 100 }, undefined, ['SRC', 'DP']);
    L.sym('U1', 'esd', [32, 20], 'r', { vrwm: 5, vc: 12, ipp: 5 }, '2ch_vbus', ['DP', 'DM', 'VBUS', 'GND']);
    L.two('RD', 'res', [44, 12], 'd', 4, { r: 10000 }, undefined, ['DP', 'GND']);
    L.two('RM', 'res', [48, 12], 'd', 4, { r: 10000 }, undefined, ['DM', 'GND']);
    probes(L, 'SRC', 'DP');
  });

  def({ slug: 'bridge-rectifier-smoothing-capacitor', category: 'Power management', name: 'Bridge rectifier with a smoothing capacitor from a 12 V transformer',
    description: 'A 12 V RMS transformer secondary (17 V peak, 50 Hz), floating across the two AC pins, feeds a bridge rectifier module and a 2200 µF capacitor. Two diodes conduct at a time, so the output peaks about 2 V below the 17 V peak, at 15.0 V, and the capacitor supplies the 100 Ω load between the charging pulses: the output averages 14.7 V with a 100 Hz ripple of 0.56 V peak to peak.',
    tags: ['bridge', 'rectifier', 'smoothing'],
    sim: sim(0.08, 8e-3, 1e-4, 18) }, L => {
    L.two('VT', 'vsin', [3, 4], 'd', 4, { amp: 17, freq: 50 }, undefined, ['AC1', 'AC2']);
    L.sym('B1', 'bridge', [22, 12], 'r', { irated: 10 }, undefined, ['AC1', 'AC2', 'VP', 'GND']);
    L.two('C1', 'cap', [34, 10], 'd', 5, { c: 2200e-6, esr: 0.05 }, undefined, ['VP', 'GND']);
    L.two('RL', 'res', [42, 10], 'd', 5, { r: 100 }, undefined, ['VP', 'GND']);
    probes(L, 'AC1', 'VP');
    L.probeI('I load', 'RL');
  });

  def({ slug: 'igbt-low-side-solenoid-driver', category: 'Power management', name: 'IGBT low-side switch for a 24 V solenoid',
    description: 'An IGBT switches a 24 V solenoid (48 Ω, 0.5 A) from a 15 V gate drive. A freewheel diode across the solenoid carries the current when the IGBT turns off. With the gate high the IGBT saturates at 0.92 V across it and the solenoid receives 23.1 V and 0.48 A; a 100 Hz, 50 percent duty drive repeats the pulse.',
    tags: ['igbt', 'solenoid', 'low side'],
    sim: sim(20e-3, 2e-3, 1e-5, 24) }, L => {
    L.vdc('V24', 3, 4, 24, 'V24');
    L.vsq('VG', 9, 4, 'GATE', 100, { vlo: 0, vhi: 15 });
    L.two('RG', 'res', [16, 16], 'r', 5, { r: 100 }, undefined, ['GATE', 'G']);
    L.two('SO', 'ind', [28, 6], 'd', 6, { l: 20e-3, dcr: 48 }, undefined, ['V24', 'C']);
    L.two('D1', 'diode', [34, 6], 'd', 6, {}, 'rectifier', ['C', 'V24']);
    L.sym('Q1', 'igbt', [30, 18], 'r', { vth: 5, kp: 1, vce_sat: 1.5 }, undefined, ['C', 'G', 'GND']);
    probes(L, 'GATE', 'C');
    L.probeI('I solenoid', 'SO');
  });
}
