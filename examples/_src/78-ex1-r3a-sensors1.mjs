import { hand, sim, ledLoad, windowCmp } from './_r3a.mjs';

// 0.9.0 examples run, agent EX1 round 3a, batch 1: analog sensors (asensor, bridge_sensor, hall, isense_hall), hand-placed.
export default function (def) {
  def({ slug: 'tmp36-thermostat-fan-hysteresis', category: 'Sensors', name: 'TMP36 temperature sensor thermostat that switches a 12 V fan with hysteresis',
    description: 'A TMP36 class analog temperature sensor (0.5 V plus 10 mV per degree) feeds a comparator through 10 kΩ. A divider sets the reference at 0.80 V and 1 MΩ of positive feedback gives about 5 degrees of hysteresis. The comparator drives an N-channel MOSFET: the 12 V fan switches on when the sensor reads above 31 degrees and off again below 26 degrees. At 35 degrees the fan runs and draws its rated 50 mA.',
    tags: ['asensor', 'tmp36', 'thermostat', 'fan', 'hysteresis'],
    sim: sim(5e-3, 5e-4, 1e-5, 12) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    H.vsrc('V2', 'vdc', 4, 16, { v: 12 }, 'V12');
    c.sym('U1', 'asensor', [14, 12], 'r', { x: 35, sens: 0.01, offset: 0.5 }, 'temp');
    H.lab('VCC', 'U1.vcc'); H.gnd('U1.gnd');
    c.two('R1', 'res', [20, 12], 'r', 4, { r: 10000 });
    H.w('U1.out', 'R1.0');
    c.two('R2', 'res', [21, 0], 'd', 4, { r: 42200 }); H.lab('VCC', 'R2.0');
    c.two('R3', 'res', [21, 4], 'd', 4, { r: 8060 }); H.gnd('R3.1');
    c.sym('U2', 'comparator', [30, 11], 'r', { hyst: 0 });
    H.lab('VCC', 'U2.v+'); H.gnd('U2.v-');
    H.w('R1.1', 'U2.in+');
    H.w([21, 4], [27, 4], 'U2.in-');
    c.two('RH', 'res', [28, 18], 'r', 4, { r: 1e6 });
    H.w('U2.out', [36, 11], [36, 18], 'RH.1'); H.w('RH.0', [25, 18], [25, 12]);
    c.sym('Q1', 'nmos', [40, 12], 'r', { vto: 2, kp: 20 }, 'power');
    H.w([36, 12], 'Q1.g'); H.gnd('Q1.s');
    c.two('M1', 'dcmotor', [41, 6], 'd', 4, { v_rated: 12 }, 'fan'); H.lab('V12', 'M1.0');
    c.two('D1', 'diode', [44, 10], 'u', 4, {}, 'schottky');
    H.w('Q1.d', 'D1.0'); H.w('M1.0', [44, 6]);
    H.tp('TEMP', [18, 12]); H.tp('REF', [24, 4]); H.tp('GATE', [37, 12]); H.tp('FAN', [41, 10]);
    H.i('I fan', 'M1');
  });

  def({ slug: 'pressure-sensor-window-detector-two-alarms', category: 'Sensors', name: 'Pressure sensor with a window detector: low-pressure and high-pressure alarm lamps',
    description: 'An MPX5010 class pressure sensor (0.2 V plus 0.45 V per kilopascal, ratiometric to its 5 V supply) watches a tank. Two comparators compare its output with a low reference of 1.53 V and a high reference of 3.80 V, which are 3 kPa and 8 kPa. Between them both lamps are off, above 8 kPa the red lamp lights and below 3 kPa the yellow lamp lights. At 9 kPa the sensor reads 4.25 V and the red lamp is on.',
    tags: ['asensor', 'pressure', 'window comparator', 'alarm'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 6, { v: 5 }, 'VCC');
    c.sym('U1', 'asensor', [14, 14], 'r', { x: 9, sens: 0.45, offset: 0.2, ratiometric: 1, vcc_ref: 5 }, 'pressure');
    H.lab('VCC', 'U1.vcc'); H.gnd('U1.gnd');
    const w = windowCmp(H, { ox: 24, oy: 14, from: 'U1.out', hi: [12100, 38300], lo: [34800, 15400], ids: { rh1: 'R1', rh2: 'R2', rl1: 'R3', rl2: 'R4', uh: 'U2', ul: 'U3' } });
    H.w(w.hiOut, [44, 10]); ledLoad(H, '5', 44, 10, 'red');
    H.w(w.loOut, [42, 19], [42, 22], [44, 22]); ledLoad(H, '6', 44, 22, 'yellow');
    H.tp('PRESS', [20, 14]); H.tp('HI', [27, 6]); H.tp('LO', [27, 22]); H.tp('HIGH', [41, 10]); H.tp('LOW', [41, 19]);
    H.i('I red', 'R5'); H.i('I yellow', 'R6');
  });

  def({ slug: 'load-cell-scale-instrumentation-amp-overload-alarm', category: 'Sensors', name: 'Load cell scale: instrumentation amplifier and an overload alarm',
    description: 'A 350 Ω load cell rated 2 mV/V is excited with 5 V, so its full-scale output is 10 mV. An instrumentation amplifier with a 124 Ω gain resistor (gain 400) turns that into 0 to 4 V. A comparator with a 3.59 V reference lights the overload lamp at just under 90 percent of the rated load. At 75 percent load the bridge gives 7.5 mV, the output is 3.0 V and the lamp is off.',
    tags: ['bridge_sensor', 'load cell', 'inamp', 'scale', 'overload'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 6, { v: 5 }, 'VCC');
    c.sym('U1', 'bridge_sensor', [10, 14], 'r', { r_bridge: 350, sens: 2, x: 0.75, zero: 0 }, 'loadcell');
    H.lab('VCC', 'U1.exc+'); H.gnd('U1.exc-');
    c.sym('U2', 'inamp', [30, 14], 'r', { rf: 24700, rail: 0.05 }, 'rg');
    c.two('RG', 'res', [23, 15], 'd', 4, { r: 124 });
    H.w('U1.out+', [16, 13], [16, 11], 'U2.in+');
    H.w('U1.out-', [19, 15], [19, 13], 'U2.in-');
    H.w('U2.rg1', 'RG.0'); H.w('U2.rg2', [26, 17], [26, 19], 'RG.1');
    H.lab('VCC', 'U2.v+'); H.w('U2.ref', [29, 23], [31, 23], 'U2.v-'); H.gnd([31, 23]);
    c.two('R5', 'res', [40, 0], 'd', 4, { r: 10000 }); H.lab('VCC', 'R5.0');
    c.two('R6', 'res', [40, 4], 'd', 4, { r: 25500 }); H.gnd('R6.1');
    c.sym('U3', 'comparator', [46, 13], 'r', {}); H.lab('VCC', 'U3.v+'); H.gnd('U3.v-');
    H.w('U2.out', 'U3.in+'); H.w([40, 4], [43, 4], 'U3.in-');
    H.w('U3.out', [52, 13]); ledLoad(H, '7', 52, 13, 'red');
    c.vd('BRIDGE', [16, 12], [19, 14]);
    H.tp('WEIGHT', [38, 14]); H.tp('LIMIT', [41, 4]); H.tp('ALARM', [50, 13]);
    H.i('I lamp', 'R7');
  });

  def({ slug: 'pressure-bridge-sensor-offset-trim-0-5-to-4-5-v', category: 'Sensors', name: 'Pressure bridge sensor with an offset trim that gives a 0.5 to 4.5 V output',
    description: 'A 3.5 kΩ pressure bridge (4 mV/V full scale, 0.4 mV/V offset at zero pressure) is amplified by an instrumentation amplifier with gain 200. A 98 mV reference, buffered by an op-amp and applied to the REF pin, cancels the sensor offset so that the output sits at 0.50 V at zero pressure and 4.49 V at full scale. A 1 kΩ and 100 nF filter at the output suits an ADC input. At 60 percent of full scale the output is 2.90 V.',
    tags: ['bridge_sensor', 'pressure', 'inamp', 'offset', 'ADC'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 6, { v: 5 }, 'VCC');
    c.sym('U1', 'bridge_sensor', [10, 14], 'r', { r_bridge: 3500, sens: 4, x: 0.6, zero: 0.4 }, 'pressure');
    H.lab('VCC', 'U1.exc+'); H.gnd('U1.exc-');
    c.sym('U2', 'inamp', [30, 14], 'r', { rf: 24700, rail: 0.05 }, 'rg');
    c.two('RG', 'res', [23, 15], 'd', 4, { r: 249 });
    H.w('U1.out+', [16, 13], [16, 11], 'U2.in+');
    H.w('U1.out-', [19, 15], [19, 13], 'U2.in-');
    H.w('U2.rg1', 'RG.0'); H.w('U2.rg2', [26, 17], [26, 19], 'RG.1');
    H.lab('VCC', 'U2.v+'); H.gnd('U2.v-');
    c.sym('U4', 'opamp', [35, 27], 'ml', {}, '3pin');
    H.w('U4.out', [29, 27], 'U2.ref');
    H.w('U4.out', [32, 24], [38, 24], 'U4.in-');
    c.two('R7', 'res', [44, 22], 'd', 4, { r: 49900 }); H.lab('VCC', 'R7.0');
    c.two('R8', 'res', [44, 26], 'd', 4, { r: 1000 }); H.gnd('R8.1');
    H.w([44, 26], [41, 26], [41, 28], 'U4.in+');
    c.two('R9', 'res', [36, 14], 'r', 4, { r: 1000 });
    c.two('C1', 'cap', [40, 14], 'd', 4, { c: 100e-9 }); H.gnd('C1.1');
    H.w('U2.out', 'R9.0'); H.w('R9.1', [44, 14]); H.lab('VOUT', [44, 14]);
    c.vd('BRIDGE', [16, 12], [19, 14]);
    H.tp('REF', [31, 27]); H.tp('VOUT', [42, 14]);
  });

  def({ slug: 'linear-hall-magnet-polarity-and-strength-indicator', category: 'Sensors', name: 'Linear Hall sensor as a magnet polarity and strength indicator',
    description: 'A linear Hall sensor (SS49E class) outputs 2.5 V with no field and changes by 14 mV per millitesla. A window detector with references at 2.77 V and 2.23 V, which are plus and minus 19 mT, lights the green lamp for a north pole stronger than 19 mT and the red lamp for a south pole stronger than 19 mT. With 35 mT of north field the sensor gives 2.99 V and the green lamp is on.',
    tags: ['hall', 'linear', 'window comparator', 'magnet', 'polarity'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 6, { v: 5 }, 'VCC');
    c.sym('U1', 'hall', [14, 14], 'r', { b: 35, sens: 14 }, 'linear');
    H.lab('VCC', 'U1.vcc'); H.gnd('U1.gnd');
    const w = windowCmp(H, { ox: 24, oy: 14, from: 'U1.out', hi: [22100, 27400], lo: [27400, 22100], ids: { rh1: 'R1', rh2: 'R2', rl1: 'R3', rl2: 'R4', uh: 'U2', ul: 'U3' } });
    H.w(w.hiOut, [44, 10]); ledLoad(H, '5', 44, 10, 'green');
    H.w(w.loOut, [42, 19], [42, 22], [44, 22]); ledLoad(H, '6', 44, 22, 'red');
    H.tp('HALL', [20, 14]); H.tp('HI', [27, 6]); H.tp('LO', [27, 22]); H.tp('NORTH', [41, 10]); H.tp('SOUTH', [41, 19]);
    H.i('I green', 'R5'); H.i('I red', 'R6');
  });

  def({ slug: 'acs712-motor-stall-detector-delayed-alarm', category: 'Sensors', name: 'Motor stall detector with an ACS712 Hall current sensor and a delayed alarm',
    description: 'A 12 V brushed motor (3 A stall current) is wired through the primary of an ACS712-5B style Hall sensor, which outputs 2.5 V plus 185 mV per ampere. A 100 kΩ and 2.2 µF filter averages the reading for about 0.2 s and a comparator trips at 2.77 V, which is 1.5 A. The start-up current peak of the free motor is too brief to trip it, a jammed shaft keeps the current at 3 A and lights the alarm after about 0.15 s.',
    tags: ['isense_hall', 'acs712', 'motor', 'stall', 'alarm'],
    sim: sim(0.8, 0.08, 1e-4, 12) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    H.vsrc('V2', 'vpwl', 8, 13, { points: [[0, 0], [0.01, 0], [0.011, 12], [0.8, 12]] });
    c.sym('U1', 'isense_hall', [18, 14], 'r', { sens: 0.185 });
    H.w('V2.0', 'U1.ip+'); H.lab('VCC', 'U1.vcc'); H.gnd('U1.gnd');
    H.w('U1.ip-', [12, 15], [12, 22]);
    c.two('M1', 'dcmotor', [12, 22], 'd', 4, { v_rated: 12, i_stall: 3, t_load: 0 }); H.gnd('M1.1');
    c.two('C2', 'cap', [21, 15], 'd', 4, { c: 1e-9 }); H.gnd('C2.1');
    c.two('R1', 'res', [23, 13], 'r', 4, { r: 100000 });
    c.two('C1', 'cap', [27, 13], 'd', 4, { c: 2.2e-6 }); H.gnd('C1.1');
    H.w('U1.out', 'R1.0');
    c.two('R2', 'res', [30, 0], 'd', 4, { r: 20000 }); H.lab('VCC', 'R2.0');
    c.two('R3', 'res', [30, 4], 'd', 4, { r: 24900 }); H.gnd('R3.1');
    c.sym('U2', 'comparator', [36, 14], 'r', {}); H.lab('VCC', 'U2.v+'); H.gnd('U2.v-');
    H.w('R1.1', [30, 13], [30, 15], 'U2.in+');
    H.w([30, 4], [33, 4], 'U2.in-');
    H.w('U2.out', [44, 14]); ledLoad(H, '4', 44, 14, 'red');
    H.tp('SENSE', [22, 13]); H.tp('FILT', [29, 13]); H.tp('REF', [31, 4]); H.tp('ALARM', [42, 14]);
    H.i('I motor', 'M1');
  });
}
