import { withLay } from './_lay.mjs';

// 0.9.0 examples run, agent EX1: sensors built around part types that had fewer than three examples.
const sim = (stop, speed, dt = 1e-4, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Sensors';

  def({ slug: 'pir-night-light-ldr', category: cat, name: 'Motion-activated night light with a PIR module and a photoresistor',
    description: 'A PIR module raises its output to 3.3 V when it sees movement. An AND gate lets the signal through only when a photoresistor divider says it is dark, and a power MOSFET switches a 12 V, 5 W lamp. In the dark with motion the lamp draws 0.42 A; in daylight the gate blocks the PIR and the lamp stays off.',
    tags: ['pir', 'ldr', 'lamp', 'night light'],
    sim: sim(0.3, 0.03, 1e-4, 12) }, L => {
    L.supply(3, 4); L.vdc('V12', 9, 4, 12, 'V12');
    L.sym('S1', 'pir', [22, 10], 'r', { motion: 1, t_hold: 2 }, undefined, ['VCC', 'MOT', 'GND']);
    L.two('RA', 'res', [20, 24], 'd', 4, { r: 10000 }, undefined, ['VCC', 'DK']);
    L.two('R1', 'ldr', [20, 32], 'd', 4, { r10: 15000, gamma: 0.7, lux: 2 }, undefined, ['DK', 'GND']);
    L.vdc('VR', 28, 24, 2.5, 'REF');
    L.sym('U1', 'comparator', [42, 30], 'r', {}, undefined, ['DK', 'REF', 'DARK', 'VCC', 'GND']);
    L.sym('U2', 'gate', [58, 20], 'r', { vcc: 5 }, 'and2', ['MOT', 'DARK', 'EN']);
    L.sym('Q1', 'nmos', [76, 22], 'r', { vto: 2, kp: 10, lambda: 0.01 }, 'power', ['LO', 'EN', 'GND']);
    L.two('LP', 'lamp', [78, 8], 'd', 8, { v_rated: 12, p_rated: 5 }, 'lamp', ['V12', 'LO']);
    probes(L, 'MOT', 'DK', 'DARK', 'EN', 'LO');
    L.probeI('I lamp', 'LP');
  });

  def({ slug: 'rtd-pt100-bridge-inamp', category: cat, name: 'Pt100 temperature sensor in a bridge with an instrumentation amplifier',
    description: 'A Pt100 platinum sensor (100 Ω at 0 degrees, 138.5 Ω at 100 degrees) sits in one arm of a bridge whose other arm is a fixed 100 Ω, each arm fed through 1 kΩ from 5 V. The bridge is balanced at 0 degrees. An instrumentation amplifier with Rg = 5.49 kΩ (gain 10) turns the small difference into about 1.5 V at 100 degrees.',
    tags: ['rtd', 'pt100', 'inamp', 'bridge'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, L => {
    L.supply(3, 4);
    L.two('R1', 'res', [20, 10], 'd', 4, { r: 1000 }, undefined, ['VCC', 'A']);
    L.two('R2', 'res', [20, 18], 'd', 4, { r: 100 }, undefined, ['A', 'GND']);
    L.two('R3', 'res', [30, 10], 'd', 4, { r: 1000 }, undefined, ['VCC', 'B']);
    L.two('RT', 'rtd', [30, 18], 'd', 4, { r0: 100, t_amb: 100 }, 'pt100', ['B', 'GND']);
    L.sym('U1', 'inamp', [52, 22], 'r', { rf: 24700, rail: 0.05 }, 'rg', ['B', 'A', 'RG1', 'RG2', 'GND', 'OUT', 'VCC', 'GND']);
    L.two('RG', 'res', [42, 30], 'r', 4, { r: 5490 }, undefined, ['RG1', 'RG2']);
    L.ledh('D1', 60, 22, 'OUT', 'green', 4700);
    probes(L, 'A', 'B', 'OUT');
  });

  def({ slug: 'strain-gauge-cantilever-full-bridge', category: cat, name: 'Cantilever load sensor: four strain gauges in a full bridge',
    description: 'Four 350 Ω strain gauges are bonded to a bending beam: two on top stretch and two underneath compress, so the bridge gives four times the signal of a single gauge. With gauge factor 2 and 500 microstrain the bridge output is 5 V × 2 × 500 µε = 5 mV, which an instrumentation amplifier with Rg = 100 Ω (gain 495) lifts to about 2.5 V.',
    tags: ['strain', 'gauge', 'inamp', 'full bridge'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, L => {
    L.supply(3, 4);
    L.two('G1', 'strain', [30, 10], 'd', 4, { r0: 350, gf: 2, strain: -500 }, undefined, ['VCC', 'SP']);
    L.two('G2', 'strain', [30, 18], 'd', 4, { r0: 350, gf: 2, strain: 500 }, undefined, ['SP', 'GND']);
    L.two('G3', 'strain', [20, 10], 'd', 4, { r0: 350, gf: 2, strain: 500 }, undefined, ['VCC', 'SN']);
    L.two('G4', 'strain', [20, 18], 'd', 4, { r0: 350, gf: 2, strain: -500 }, undefined, ['SN', 'GND']);
    L.sym('U1', 'inamp', [52, 22], 'r', { rf: 24700, rail: 0.05 }, 'rg', ['SP', 'SN', 'RG1', 'RG2', 'GND', 'OUT', 'VCC', 'GND']);
    L.two('RG', 'res', [42, 30], 'r', 4, { r: 100 }, undefined, ['RG1', 'RG2']);
    L.ledh('D1', 60, 22, 'OUT', 'green', 4700);
    probes(L, 'SP', 'SN', 'OUT');
  });

  def({ slug: 'mq2-smoke-gas-alarm', category: cat, name: 'MQ-2 smoke and gas alarm with a comparator',
    description: 'An MQ-2 sensor has a 33 Ω heater that needs 5 V and a sensing element whose resistance falls as gas appears: 10 kΩ at 574 ppm of LPG. With a 10 kΩ load resistor the divider output rises with gas concentration. A comparator against a 2.0 V threshold lights the alarm LED once the concentration passes about 230 ppm.',
    tags: ['gas', 'mq-2', 'alarm'],
    sim: sim(0.2, 0.02, 1e-4, 5) }, L => {
    L.supply(3, 4); L.vdc('VT', 44, 6, 2.0, 'THR');
    L.sym('S1', 'gas', [24, 24], 'r', { ppm: 1000 }, 'mq2', ['VCC', 'GND', 'VCC', 'SIG']);
    L.two('RL', 'res', [32, 28], 'd', 4, { r: 10000 }, undefined, ['SIG', 'GND']);
    L.sym('U1', 'comparator', [48, 22], 'r', {}, undefined, ['SIG', 'THR', 'ALARM', 'VCC', 'GND']);
    L.ledh('D1', 56, 22, 'ALARM', 'red', 470);
    probes(L, 'SIG', 'ALARM');
  });

  def({ slug: 'photodiode-lux-meter-tia', category: cat, name: 'Photodiode light meter with a transimpedance amplifier',
    description: 'A BPW34-style photodiode at zero bias delivers 50 nA per lux. A transimpedance amplifier with a 100 kΩ feedback resistor turns that into 5 mV per lux, so 400 lux reads 2.0 V. A 10 pF capacitor across the resistor keeps the stage stable against the diode capacitance.',
    tags: ['photodiode', 'transimpedance', 'light meter'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, L => {
    L.supply(3, 4);
    L.two('D1', 'photodiode', [22, 22], 'u', 4, { lux: 400 }, 'pin', ['GND', 'INM']);
    L.sym('U1', 'opamp', [44, 18], 'r', { rail: 0 }, '5pin', ['GND', 'INM', 'OUT', 'VCC', 'GND']);
    L.two('RF', 'res', [30, 8], 'r', 12, { r: 100000 }, undefined, ['INM', 'OUT']);
    L.two('CF', 'cap', [30, 12], 'r', 12, { c: 10e-12 }, undefined, ['INM', 'OUT']);
    L.ledh('D2', 52, 18, 'OUT', 'green', 4700);
    probes(L, 'INM', 'OUT');
  });

  def({ slug: 'phototransistor-light-switch', category: cat, name: 'Phototransistor dark switch for a lamp',
    description: 'A phototransistor feeds a 22 kΩ resistor to ground: light drives current through it and lifts the node, darkness lets the node fall to zero. A Schmitt-trigger inverter cleans the slow edge and an NPN transistor lights a 5 V lamp when the surroundings get dark. At 20 lux the sensor node sits near 0.4 V and the lamp is on.',
    tags: ['phototransistor', 'dark switch', 'lamp'],
    sim: sim(0.1, 0.01, 1e-4, 5) }, L => {
    L.supply(3, 4);
    L.two('Q1', 'phototr', [20, 6], 'd', 4, { lux: 20 }, '2pin', ['VCC', 'SENS']);
    L.two('RL', 'res', [20, 14], 'd', 5, { r: 22000 }, undefined, ['SENS', 'GND']);
    L.sym('U1', 'gate', [36, 12], 'r', { vcc: 5 }, 'inv_st', ['SENS', 'DARK']);
    L.two('RB', 'res', [44, 12], 'r', 4, { r: 1000 }, undefined, ['DARK', 'B']);
    L.sym('Q2', 'npn', [54, 16], 'r', {}, undefined, ['LC', 'B', 'GND']);
    L.two('LP', 'lamp', [56, 4], 'd', 8, { v_rated: 5, p_rated: 1 }, 'lamp', ['VCC', 'LC']);
    probes(L, 'SENS', 'DARK', 'LC');
    L.probeI('I lamp', 'LP');
  });

  def({ slug: 'peltier-tec-pwm-drive', category: cat, name: 'Peltier cooler driven by a buck stage from 12 V',
    description: 'A thermoelectric (Peltier) module of 2 Ω is powered by a small buck converter: a high-side P-channel MOSFET switches 12 V at 20 kHz and 50 percent duty, a Schottky diode freewheels, and a 100 µH inductor with 47 µF smooths the result to about 6 V. The module then carries a steady 3 A, which is gentler on the junctions than a raw PWM current.',
    tags: ['peltier', 'tec', 'buck', 'pmos'],
    sim: sim(3e-3, 3e-4, 5e-8, 12) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12');
    L.vsq('VG', 9, 4, 'GATE', 20000, { vhi: 12, duty: 0.5 });
    L.sym('P1', 'pmos', [24, 14], 'mx', { vto: -2, kp: 10, lambda: 0.01 }, 'power', ['SW', 'GATE', 'V12']);
    L.two('D1', 'diode', [32, 20], 'u', 6, {}, 'schottky', ['GND', 'SW']);
    L.two('L1', 'ind', [34, 14], 'r', 8, { l: 100e-6 }, undefined, ['SW', 'OUT']);
    L.two('C1', 'cap', [46, 14], 'd', 6, { c: 47e-6 }, undefined, ['OUT', 'GND']);
    L.two('TE', 'peltier', [54, 14], 'd', 8, { r: 2 }, undefined, ['OUT', 'GND']);
    probes(L, 'GATE', 'SW', 'OUT');
    L.probeI('I module', 'TE');
  });

  def({ slug: 'saw-filter-lna-receiver-chain', category: 'RF', name: '433 MHz receiver front end: SAW filter, low-noise amplifier and attenuator',
    description: 'An antenna signal (modelled as a 50 Ω source) passes a 433.92 MHz SAW filter with 2.5 dB insertion loss, an amplifier gain block of 15 dB and a 6 dB pad that sets the level and the output match. The sweep from 428 to 440 MHz shows the narrow pass band and the net gain at the centre.',
    tags: ['saw', 'rfamp', 'attenuator', 'receiver'],
    sim: { dt: 2e-11, speed: 1e-8, vRange: 1, simulate: { stop: 2e-6, maxStep: 2e-11 }, ac: { source: 'V1', fStart: 4.28e8, fStop: 4.4e8, ppd: 5000 } } }, L => {
    L.vsn('V1', 3, 4, 'SRC', { amp: 0.1, freq: 433.92e6 }); L.vdc('V5', 9, 4, 3.3, 'VCC');
    L.two('RS', 'res', [16, 10], 'r', 5, { r: 50 }, undefined, ['SRC', 'A']);
    L.sym('F1', 'saw', [28, 14], 'r', { f0: 433.92e6, bw: 1e6, il_db: 2.5 }, undefined, ['A', 'B', 'GND']);
    L.sym('U1', 'rfamp', [42, 14], 'r', { gain_db: 15, f3db: 2e9 }, undefined, ['B', 'C', 'VCC', 'GND']);
    L.sym('AT', 'attenuator', [56, 14], 'r', { atten_db: 6 }, undefined, ['C', 'OUT', 'GND']);
    L.two('RL', 'res', [66, 14], 'd', 4, { r: 50 }, undefined, ['OUT', 'GND']);
    probes(L, 'A', 'B', 'C', 'OUT');
  });

  def({ slug: 'rf-transmitter-pa-pad-dipole', category: 'RF', name: 'RF transmit chain: power gain block, pad, balun and dipole',
    description: 'A 433.92 MHz carrier from a 50 Ω source drives a gain block of 20 dB, then a 3 dB pad that isolates it from the antenna, a 1:1 balun and a 73 Ω half-wave dipole (a radiation resistance load). The balun turns the unbalanced cable into the balanced feed the dipole needs, and a 1 MΩ resistor gives the floating feed a DC path to ground to drain static charge.',
    tags: ['rfamp', 'attenuator', 'balun', 'antenna'],
    ac: ['V1', 4e8, 4.7e8], sim: { dt: 1e-10, speed: 4e-9, vRange: 2, simulate: { stop: 2e-8, maxStep: 1e-10 } } }, L => {
    L.vsn('V1', 3, 4, 'SRC', { amp: 0.01, freq: 433.92e6 }); L.vdc('V5', 9, 4, 3.3, 'VCC');
    L.two('RS', 'res', [16, 10], 'r', 5, { r: 50 }, undefined, ['SRC', 'A']);
    L.sym('U1', 'rfamp', [28, 14], 'r', { gain_db: 20, f3db: 2e9, p1db: 20 }, undefined, ['A', 'B', 'VCC', 'GND']);
    L.sym('AT', 'attenuator', [42, 14], 'r', { atten_db: 3 }, undefined, ['B', 'C', 'GND']);
    L.sym('T1', 'balun', [56, 14], 'r', {}, '1:1', ['C', 'GND', 'BP', 'BN']);
    L.sym('ANT', 'antenna', [70, 14], 'r', { r_rad: 73 }, 'dipole', ['BP', 'BN']);
    L.two('RB', 'res', [66, 22], 'd', 4, { r: 1e6 }, undefined, ['BN', 'GND']);
    probes(L, 'A', 'B', 'C', 'BP');
  });

  def({ slug: 'balun-1-4-folded-dipole-match', category: 'RF', name: 'A 1:4 balun matching 50 Ω coax to a 200 Ω folded dipole',
    description: 'A folded dipole has about 200 Ω radiation resistance, four times the 50 Ω of the cable, and it is balanced. A 1:4 balun is both: it steps the impedance up by four (turns ratio 2) and converts to the balanced feed. With the match the source delivers its full available power. A 1 MΩ resistor from one feed leg to ground drains static charge.',
    tags: ['balun', 'antenna', 'folded dipole', 'matching'],
    ac: ['V1', 4e8, 4.7e8], sim: { dt: 1e-10, speed: 4e-9, vRange: 2, simulate: { stop: 2e-8, maxStep: 1e-10 } } }, L => {
    L.vsn('V1', 3, 4, 'SRC', { amp: 1, freq: 433.92e6 });
    L.two('RS', 'res', [16, 10], 'r', 5, { r: 50 }, undefined, ['SRC', 'A']);
    L.sym('T1', 'balun', [32, 14], 'r', {}, '1:4', ['A', 'GND', 'BP', 'BN']);
    L.sym('ANT', 'antenna', [48, 14], 'r', { r_rad: 200 }, 'dipole', ['BP', 'BN']);
    L.two('RB', 'res', [44, 22], 'd', 4, { r: 1e6 }, undefined, ['BN', 'GND']);
    probes(L, 'A', 'BP');
  });
}
