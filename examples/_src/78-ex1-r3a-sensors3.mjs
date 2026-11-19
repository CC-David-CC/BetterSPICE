import { hand, sim, ledLoad } from './_r3a.mjs';

// 0.9.0 examples run, agent EX1 round 3a, batch 3: phototransistor, PIR and PTC circuits, hand-placed.
export default function (def) {
  def({ slug: 'phototransistor-dusk-switch-relay-lamp', category: 'Sensors', name: 'Phototransistor dusk switch that closes a relay for a 12 V lamp',
    description: 'A phototransistor with a 10 MΩ base-emitter resistor sits below a 470 kΩ pull-up. In daylight (200 lux) it carries 200 µA and pulls the node to about 0.2 V, the MOSFET stays off and the relay is open. The base resistor makes the phototransistor turn on sharply between 30 and 50 lux. Below about 45 lux the node rises to 12 V, the MOSFET turns on and the relay switches the 12 V lamp.',
    tags: ['phototr', 'dusk', 'relay', 'lamp', 'night light'],
    sim: sim(0.03, 0.003, 5e-5, 12) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 12 }, 'V12');
    c.two('R1', 'res', [14, 6], 'd', 4, { r: 470000 }); H.lab('V12', 'R1.0');
    c.sym('U1', 'phototr', [13, 14], 'r', { lux: 200, s_lux: 1e-6 }, '3pin');
    H.w('R1.1', 'U1.collector'); H.gnd('U1.emitter');
    c.two('RE', 'res', [11, 14], 'd', 4, { r: 10e6 }); H.gnd('RE.1');
    c.sym('Q1', 'nmos', [23, 12], 'r', { vto: 2, kp: 20 }, 'power');
    H.w('R1.1', [21, 10], 'Q1.g'); H.gnd('Q1.s');
    c.sym('K1', 'relay', [30, 6], 'r', { vcoil: 12, rcoil: 400, t_op: 5e-3, t_rel: 3e-3 }, 'spst_no');
    H.w('Q1.d', [24, 9], 'K1.coil-');
    c.two('D1', 'diode', [26, 9], 'u', 6, {});
    H.w('D1.1', 'K1.coil+'); H.lab('V12', 'K1.coil+'); H.lab('V12', 'K1.com');
    c.two('LP', 'lamp', [36, 3], 'd', 4, { v_rated: 12, p_rated: 5 }, 'lamp');
    H.w('K1.no', 'LP.0'); H.gnd('LP.1');
    H.tp('DARK', [14, 11]); H.tp('LAMP', [34, 3]);
    H.i('I coil', 'K1', 'coil+');
  });

  def({ slug: 'phototransistor-light-to-frequency-converter', category: 'Sensors', name: 'Phototransistor light-to-frequency converter with a Schmitt trigger',
    description: 'The photocurrent of a phototransistor (1 µA per lux) charges a 10 nF capacitor linearly. A Schmitt-trigger buffer turns on a MOSFET that discharges the capacitor each time its voltage reaches the upper threshold, so the output frequency is proportional to the light: about 3.5 kHz at 100 lux, 7 kHz at 200 lux. The pulse output can be counted by a microcontroller.',
    tags: ['phototr', 'light to frequency', 'schmitt trigger', 'relaxation oscillator'],
    sim: sim(2e-3, 2e-4, 1e-7, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    c.sym('U1', 'phototr', [14, 12], 'r', { lux: 100, s_lux: 1e-6 }, '2pin');
    H.lab('VCC', 'U1.collector');
    c.sym('Q1', 'nmos', [14, 18], 'r', { vto: 2, kp: 20 });
    H.w('U1.emitter', 'Q1.d'); H.gnd('Q1.s');
    c.two('C1', 'cap', [18, 15], 'd', 4, { c: 10e-9 }); H.gnd('C1.1');
    H.w([15, 15], 'C1.0');
    c.sym('U2', 'gate', [24, 15], 'r', { vcc: 5 }, 'buf_st');
    H.w('C1.0', 'U2.in');
    H.w('U2.out', [27, 24], [10, 24], [10, 18], 'Q1.g');
    H.w('U2.out', [31, 15]); ledLoad(H, '5', 31, 15, 'green');
    H.tp('CAP', [16, 15]); H.tp('OUT', [28, 15]);
  });

  def({ slug: 'pir-intruder-alarm-arming-switch-latched-buzzer', category: 'Sensors', name: 'PIR intruder alarm with an arming input, a latch and a buzzer',
    description: 'A PIR module (3.3 V logic output) is gated by an ARM signal and sets an SR latch, which switches an active buzzer through a transistor. The alarm stays on after the movement has gone until a RESET pulse clears the latch. Armed from the start with movement present, the buzzer sounds at once. ARM is removed at 0.3 s, RESET pulses at 0.35 s and the alarm stops and stays off even though the PIR output is still high.',
    tags: ['pir', 'alarm', 'sr latch', 'buzzer', 'security'],
    sim: sim(0.6, 0.06, 1e-4, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    c.sym('U1', 'pir', [14, 12], 'r', { motion: 1, t_hold: 2 });
    H.lab('VCC', 'U1.vcc'); H.gnd('U1.gnd');
    H.vsrc('VA', 'vpwl', 8, 20, { points: [[0, 0], [0.001, 3.3], [0.3, 3.3], [0.301, 0], [0.6, 0]] });
    H.w('VA.0', [19, 20], [19, 14], [21, 14]);
    c.sym('U2', 'gate', [24, 13], 'r', { vcc: 3.3 }, 'and2');
    H.w('U1.out', [21, 12]);
    c.sym('U3', 'srlatch', [36, 13], 'r', { vdd: 3.3 });
    H.w('U2.out', [30, 13], [30, 12], 'U3.s');
    H.vsrc('VR', 'vpwl', 31, 18, { points: [[0, 0], [0.35, 0], [0.351, 3.3], [0.4, 3.3], [0.401, 0], [0.6, 0]] });
    H.w('VR.0', [31, 14], 'U3.r');
    c.two('RB', 'res', [41, 13], 'r', 4, { r: 1000 });
    H.w('U3.q', [40, 12], [40, 13], 'RB.0');
    c.sym('Q1', 'npn', [47, 13], 'r', {});
    H.w('RB.1', 'Q1.b'); H.gnd('Q1.e');
    c.two('BZ', 'buzzer', [48, 5], 'd', 4, { v_rated: 5 }, 'active'); H.lab('VCC', 'BZ.0');
    H.w('BZ.1', 'Q1.c');
    H.w('U3.qn', [39, 18]); ledLoad(H, '5', 39, 18, 'green');
    H.tp('PIR', [18, 12]); H.tp('ARM', [19, 17]); H.tp('SET', [28, 13]); H.tp('RESET', [31, 16]); H.tp('ALARM', [40, 12]); H.tp('BUZZ', [48, 10]);
  });

  def({ slug: 'pir-motion-toggle-light-flip-flop-mosfet', category: 'Sensors', name: 'PIR motion toggle light: each new detection switches the lamp on or off',
    description: 'A PIR module (3.3 V output) is enabled by an AND gate and clocks a toggle flip-flop, so every new detection flips the state of a 12 V lamp driven through a transistor. The enable input (for example a darkness signal) rises at 10 ms with movement present, the flip-flop toggles once and the lamp turns on. The hold time of the module is set to 10 ms here (a real module keeps its output high for seconds). Removing the movement and then moving again toggles the lamp off.',
    tags: ['pir', 'toggle', 'flip-flop', 'lamp', 'motion'],
    sim: sim(0.04, 0.004, 5e-5, 12) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 6, 8, { v: 5 });
    H.vsrc('V2', 'vdc', 26, 5, { v: 3.3 });
    H.vsrc('V3', 'vdc', 50, 6, { v: 12 });
    H.vsrc('VE', 'vpwl', 8, 20, { points: [[0, 0], [0.01, 0], [0.0101, 3.3], [0.04, 3.3]] });
    c.sym('U1', 'pir', [14, 12], 'r', { motion: 1, t_hold: 0.01 });
    H.w('V1.0', 'U1.vcc'); H.gnd('U1.gnd');
    c.sym('U4', 'gate', [24, 13], 'r', { vcc: 3.3 }, 'and2');
    H.w('U1.out', [21, 12]);
    H.w('VE.0', [19, 20], [19, 14], [21, 14]);
    c.sym('U2', 'tff', [34, 13], 'r', { vdd: 3.3 });
    H.w('U4.out', [29, 13], [29, 14], 'U2.clk');
    H.w('V2.0', [24, 5], [24, 10], [31, 10], 'U2.t');
    H.w('U2.s', [34, 5], [36, 5]); H.gnd([36, 5]); H.gnd('U2.r');
    c.two('RB', 'res', [37, 12], 'r', 4, { r: 100 });
    H.w('U2.q', 'RB.0');
    c.sym('Q1', 'nmos', [44, 12], 'r', { vto: 1.5, kp: 20 }, 'power');
    H.w('RB.1', 'Q1.g'); H.gnd('Q1.s');
    c.two('LP', 'lamp', [45, 6], 'd', 4, { v_rated: 12, p_rated: 5 }, 'lamp');
    H.w('V3.0', 'LP.0');
    H.w('LP.1', 'Q1.d');
    H.w('U2.qn', [37, 18]); ledLoad(H, '5', 37, 18, 'green');
    H.tp('PIR', [18, 12]); H.tp('EN', [19, 17]); H.tp('CLK', [29, 13]); H.tp('LAMP', [45, 10]);
    H.i('I lamp', 'LP');
  });

  def({ slug: 'kty81-silicon-temperature-sensor-overtemperature-alarm', category: 'Sensors', name: 'KTY81 silicon temperature sensor with an overtemperature alarm',
    description: 'A silicon temperature sensor (KTY81 class, 1 kΩ at 25 degrees, +0.79 percent per degree) forms a divider with a 2.7 kΩ resistor from 5 V, 1.35 V at 25 degrees. A comparator with a reference of 1.78 V, which is 80 degrees, and a little positive feedback lights the alarm lamp above about 81 degrees. At 100 degrees the sensor is 1.7 kΩ, the divider gives 1.93 V and the alarm is on.',
    tags: ['ptc', 'kty81', 'temperature sensor', 'comparator', 'alarm'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    c.two('R1', 'res', [14, 6], 'd', 4, { r: 2700 }); H.lab('VCC', 'R1.0');
    c.two('K1', 'ptc', [14, 10], 'd', 4, { r25: 1000, t_amb: 100 }, 'linear'); H.gnd('K1.1');
    c.two('R2', 'res', [16, 10], 'r', 4, { r: 10000 });
    H.w([14, 10], 'R2.0');
    c.two('R3', 'res', [21, 0], 'd', 4, { r: 10000 }); H.lab('VCC', 'R3.0');
    c.two('R4', 'res', [21, 4], 'd', 4, { r: 5490 }); H.gnd('R4.1');
    c.sym('U2', 'comparator', [26, 15], 'r', {}); H.lab('VCC', 'U2.v+'); H.gnd('U2.v-');
    H.w('R2.1', [20, 16], 'U2.in+');
    H.w([21, 4], [23, 4], 'U2.in-');
    c.two('RH', 'res', [22, 22], 'r', 4, { r: 1e6 });
    H.w('U2.out', [32, 15], [32, 22], 'RH.1'); H.w('RH.0', [20, 22], [20, 16]);
    H.w('U2.out', [36, 15]); ledLoad(H, '5', 36, 15, 'red');
    H.tp('SENSE', [15, 10]); H.tp('REF', [22, 4]); H.tp('ALARM', [34, 15]);
  });

  def({ slug: 'ptc-self-regulating-heater-switch-fuse', category: 'Sensors', name: 'Self-regulating PTC heater on 12 V with a switch and a fuse',
    description: 'A ceramic PTC heater element (25 Ω cold, switching at 80 degrees) is protected by a 2 A fuse and switched by a MOSFET. When the gate goes high at 0.5 s the cold element draws 0.48 A. As it warms up its resistance first falls a little, the current peaks at 0.76 A at 1.3 s, then the resistance rises steeply and the current settles at 0.24 A (2.9 W) after 2.5 s, where the heat it makes equals the heat it loses, without any thermostat. For this example the thermal time constant is set to 2 s so that the warm-up fits in 12 s.',
    tags: ['ptc', 'heater', 'self-regulating', 'fuse', 'mosfet'],
    sim: sim(12, 1.2, 5e-3, 12) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 12 }, 'V12');
    c.two('F1', 'fuse', [12, 4], 'r', 4, { irated: 2 }, 'slow'); H.lab('V12', 'F1.0');
    c.two('H1', 'ptc', [20, 4], 'd', 6, { r25: 25, dissipation: 0.05, tau: 2, t_c: 80 }, 'switching');
    H.w('F1.1', 'H1.0');
    c.sym('Q1', 'nmos', [21, 12], 'r', { vto: 2, kp: 20 }, 'power');
    H.w('H1.1', [22, 10], 'Q1.d'); H.gnd('Q1.s');
    H.vsrc('VG', 'vpwl', 12, 12, { points: [[0, 0], [0.5, 0], [0.501, 5], [12, 5]] });
    H.w('VG.0', 'Q1.g');
    H.tp('HEAT', [21, 10]);
    H.i('I heater', 'H1');
  });
}
