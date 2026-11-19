import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX4a, batch 2: sensor circuits, hand-placed.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const NPN = { is: 6.734e-15, bf: 200, br: 0.7371, vaf: 74, cje: 4.5e-12, cjc: 3.6e-12 };
const FET = { vto: 2, kp: 0.5 };

// NE555 astable on a hand layout: R1 from VCC to DIS, timing part R2 between DIS and THR, timing part C to ground
function astable(c, H, o) {
  H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
  c.sym('U1', 'timer555', [20, 14], 'r', {});
  H.w('U1.reset', 'U1.vcc'); H.lab('VCC', 'U1.vcc'); H.gnd('U1.gnd');
  c.two('R1', 'res', [10, 4], 'd', 4, { r: o.r1 }); H.lab('VCC', 'R1.0');
  c.two('R2', o.t2type || 'res', [10, 8], 'd', 4, o.t2);
  c.two('C1', o.ctype || 'cap', [10, 12], 'd', 4, o.c); H.gnd('C1.1');
  H.w('R1.1', 'R2.0');
  H.w('R2.1', [14, 12], 'U1.trig'); H.w([14, 12], [14, 14], 'U1.thr');
  H.w('R1.1', [8, 8], [8, 19], [14, 19], [14, 16], 'U1.dis');
  c.two('CC', 'cap', [21, 20], 'd', 4, { c: 10e-9 }); H.w('U1.ctrl', 'CC.0'); H.gnd('CC.1');
  H.w('U1.out', [28, 14]); H.lab('OUT', [28, 14]); c.add('TP1', 'tp', [[28, 14]], {}, 'pad');
  H.tp('OUT', [26, 14]); H.pr('TIMING', [10, 12]);
}

export default function (def) {
  // ---- water level detector with a Darlington pair
  def({ slug: 'water-level-detector-darlington-probes-led', category: 'Sensors', name: "Water level detector: two probes, a Darlington pair and an LED",
    description: "Two metal probes dip into a tank. When water touches both, a small current flows from the 5 V rail through the water (100 kΩ here) and a 1 kΩ resistor into the base of a Darlington pair, which lights an LED through 330 Ω. The water arrives at 10 ms and the LED current rises from 0.7 nA to 9.5 mA. A 100 kΩ resistor holds the base low when the probes are dry and sets the limit at about 280 kΩ of water resistance.",
    tags: ['water level', 'darlington', 'probe', 'led', 'transistor'],
    sim: sim(0.04, 0.004, 1e-5, 6, {}) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 6, { v: 5 }, 'VCC');
    c.sym('S1', 'vswitch', [10, 6], 'r', { von: 2.5, voff: 2.5, ron: 0.1, roff: 1e9 });
    H.w('V1.0', 'S1.a');
    c.two('VW', 'vpwl', [9, 10], 'd', 4, { points: [[0, 0], [0.01, 0], [0.0105, 5], [0.04, 5]] });
    H.w('S1.c+', 'VW.0'); H.gnd('VW.1'); H.gnd('S1.c-');
    c.two('RW', 'res', [12, 6], 'r', 6, { r: 100000 });
    c.two('R1', 'res', [18, 6], 'r', 4, { r: 1000 });
    c.two('RB', 'res', [22, 12], 'd', 4, { r: 100000 }); H.gnd('RB.1');
    H.w('R1.1', [22, 6], [22, 12], [24, 12]);
    c.sym('Q1', 'npn', [26, 12], 'r', NPN);
    c.sym('Q2', 'npn', [30, 16], 'r', NPN);
    H.w('Q1.b', [24, 12]);
    H.w('Q1.c', [27, 8]); H.lab('VCC', [27, 8]);
    H.w('Q1.e', [27, 16], 'Q2.b');
    H.gnd('Q2.e');
    c.two('RL', 'res', [31, 6], 'd', 4, { r: 330 }); H.lab('VCC', 'RL.0');
    c.two('D1', 'led', [31, 10], 'd', 4, { color: 'red' });
    H.w('RL.1', 'D1.0'); H.w('D1.1', 'Q2.c');
    H.tp('PROBE', [18, 6]); H.tp('BASE', [22, 9]); H.i('I led', 'D1');
  });

  // ---- mains zero-crossing detector with an optocoupler
  def({ slug: 'mains-zero-crossing-detector-bridge-optocoupler', category: 'Sensors', name: "Mains zero-crossing detector: a diode bridge, one resistor and an optocoupler",
    description: "A 68 kΩ resistor feeds the 230 V mains (325 V peak, 50 Hz) through a diode bridge into the LED of an optocoupler. The LED is on except for a short time around each zero crossing, so the output on the logic side is low almost all the time and goes high for about 0.38 ms at every zero crossing, 100 pulses a second. Dimmers and zero-cross switches use this pulse as the timing reference.",
    tags: ['zero crossing', 'mains', 'optocoupler', 'bridge', 'phase'],
    sim: sim(0.04, 0.004, 1e-5, 6, {}) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 10], 'd', 4, { amp: 325, freq: 50 }); H.gnd('V1.1');
    c.two('R1', 'res', [8, 10], 'r', 6, { r: 68000 }); H.w('V1.0', 'R1.0');
    H.w('R1.1', [16, 10]);
    c.two('D1', 'diode', [16, 10], 'u', 4, {}, 'rectifier');
    c.two('D3', 'diode', [16, 14], 'u', 4, {}, 'rectifier');
    c.two('D2', 'diode', [28, 10], 'u', 4, {}, 'rectifier');
    c.two('D4', 'diode', [28, 14], 'u', 4, {}, 'rectifier');
    H.w('D1.1', [22, 6], 'D2.1'); H.w('D3.0', [22, 14], 'D4.0');
    H.gnd([28, 10]);
    c.sym('OP', 'opto', [36, 10], 'r', {});
    H.w([22, 6], [22, 3], [33, 3], 'OP.anode');
    H.w([22, 14], [22, 17], [33, 17], 'OP.cathode');
    c.two('RP', 'res', [39, 5], 'd', 4, { r: 10000 }); H.lab('VCC', 'RP.0');
    H.w('RP.1', 'OP.collector'); H.gnd('OP.emitter');
    H.vsrc('V5', 'vdc', 46, 5, { v: 5 }, 'VCC');
    H.w('OP.collector', [44, 9]); H.lab('OUT', [44, 9]);
    H.tp('OUT', [42, 9]); H.i('I led', 'OP', 'anode');
  });

  // ---- 0-10 V to 4-20 mA converter
  def({ slug: 'voltage-to-current-converter-0-10v-to-4-20ma-loop', category: 'Sensors', name: "0 to 10 V to 4 to 20 mA converter with an op-amp and a MOSFET",
    description: "An op-amp forces the voltage across a 250 Ω sense resistor to follow 1 V + 0.4 x VIN. Resistors of 10 kΩ, 20 kΩ and 10 kΩ scale the input and mix in a 5 V reference for the 1 V offset. The MOSFET passes whatever current that needs, so the loop carries 4.00 mA at 0 V in and 20.00 mA at 10 V in, whatever the load, until the 24 V supply runs out. The current stays at 20.00 mA up to a 900 Ω load and drops to 19.2 mA with 1 kΩ.",
    tags: ['4-20 ma', 'current loop', 'voltage to current', 'op-amp', 'mosfet'],
    sim: sim(0.06, 0.006, 1e-4, 6, {}) }, c => {
    const H = hand(c);
    c.sym('U1', 'opamp', [24, 14], 'mx', {}, '3pin');
    c.two('V1', 'vpwl', [4, 13], 'd', 4, { points: [[0, 0], [0.005, 0], [0.05, 10], [0.06, 10]] }); H.gnd('V1.1');
    H.lab('VIN', 'V1.0');
    c.two('RA', 'res', [10, 13], 'r', 6, { r: 10000 }); H.w('V1.0', 'RA.0');
    c.two('RB', 'res', [16, 7], 'd', 6, { r: 20000 }); H.lab('VREF', 'RB.0');
    c.two('RC', 'res', [16, 13], 'd', 4, { r: 10000 }); H.gnd('RC.1');
    H.w('RA.1', [21, 13]);
    H.vsrc('VR', 'vdc', 4, 22, { v: 5 }, 'VREF');
    c.sym('Q1', 'nmos', [32, 15], 'r', FET);
    H.w('U1.out', [30, 14], 'Q1.g');
    c.two('RS', 'res', [33, 18], 'd', 4, { r: 250 }); H.gnd('RS.1');
    H.w('Q1.s', 'RS.0');
    H.w('RS.0', [19, 18], [19, 15], 'U1.in-');
    c.two('RL', 'res', [33, 6], 'd', 4, { r: 500 }); H.lab('V24', 'RL.0');
    H.w('RL.1', [33, 10], 'Q1.d');
    H.vsrc('VL', 'vdc', 40, 6, { v: 24 }, 'V24');
    H.tp('VS', [28, 18]); H.pr('VIN', 'V1.0'); H.i('I loop', 'RL');
  });

  // ---- humidity sensor in a 555 astable
  def({ slug: 'capacitive-humidity-sensor-555-frequency-output', category: 'Sensors', name: "Capacitive humidity sensor that sets the frequency of a 555 oscillator",
    description: "A capacitive humidity sensor (180 pF at 55 %RH, rising by about 0.34 pF per %RH) is the timing capacitor of an NE555 astable with 10 kΩ and 330 kΩ. The output frequency is 1.44 / ((R1 + 2 R2) C) = 11.93 kHz at 55 %RH and falls to 11.19 kHz at 90 %RH, where the capacitance is 191.9 pF. A counter or a frequency to voltage converter can read the humidity from it.",
    tags: ['humidity', 'capacitive sensor', '555', 'frequency output'],
    sim: sim(2e-3, 2e-4, 4e-7, 6, {}) }, c => {
    const H = hand(c);
    astable(c, H, { r1: 10000, t2: { r: 330000 }, c: { c: 180e-12 } });
  });

  // ---- NTC temperature to frequency
  def({ slug: 'ntc-temperature-to-frequency-converter-555', category: 'Sensors', name: "NTC thermistor temperature to frequency converter with a 555 timer",
    description: "A 10 kΩ NTC thermistor (B = 3950) is the second resistor of an NE555 astable with a 1 kΩ first resistor and a 10 nF capacitor. The output frequency is 6.79 kHz at 25 °C, 17.4 kHz at 50 °C and 2.09 kHz at 0 °C, so a microcontroller can measure temperature by counting pulses, without an analog to digital converter.",
    tags: ['ntc', 'temperature', '555', 'frequency output'],
    sim: sim(2e-3, 2e-4, 4e-7, 6, {}) }, c => {
    const H = hand(c);
    astable(c, H, { r1: 1000, t2type: 'ntc', t2: { r25: 10000, beta: 3950, t_amb: 25 }, c: { c: 10e-9 } });
  });

  // ---- thermocouple amplifier with open-circuit detection
  def({ slug: 'thermocouple-amplifier-open-circuit-burnout-detection', category: 'Sensors', name: "Type K thermocouple amplifier that flags a broken sensor lead",
    description: "A type K thermocouple (about 41 µV/K) feeds a non-inverting amplifier of gain 100 on a single 5 V supply. A 10 MΩ resistor pulls the input towards 5 V, so a broken wire sends the output to the top rail. With the hot junction at 250 °C and the cold end at 25 °C the output is 0.915 V, about 4.1 mV per °C. When the lead opens at 30 ms the output goes to 5.0 V, a level that no real reading can reach.",
    tags: ['thermocouple', 'burnout', 'open circuit', 'op-amp'],
    sim: sim(0.06, 0.006, 1e-4, 6, {}) }, c => {
    const H = hand(c);
    c.sym('U1', 'opamp', [24, 12], 'r', {}, '5pin');
    H.vsrc('V5', 'vdc', 4, 2, { v: 5 }, 'VP5');
    c.two('TC', 'tcouple', [4, 15], 'd', 4, { t_hot: 250, t_cold: 25 }, 'K'); H.gnd('TC.1');
    c.sym('S1', 'vswitch', [10, 15], 'r', { von: 2.5, voff: 2.5, ron: 0.1, roff: 1e9 });
    H.w('TC.0', 'S1.a');
    c.two('VF', 'vpwl', [9, 19], 'd', 4, { points: [[0, 5], [0.03, 5], [0.0305, 0], [0.06, 0]] });
    H.w('S1.c+', 'VF.0'); H.gnd('VF.1'); H.gnd('S1.c-');
    c.two('RU', 'res', [13, 9], 'd', 6, { r: 10e6 }); H.lab('VP5', 'RU.0');
    H.w('S1.b', [13, 15], [21, 15], 'U1.in+');
    c.two('RG', 'res', [19, 11], 'l', 4, { r: 1000 }); H.gnd('RG.1');
    H.w('RG.0', 'U1.in-');
    c.two('RF', 'res', [19, 6], 'r', 6, { r: 99000 });
    H.w('RG.0', [19, 6]);
    H.w('RF.1', [30, 6], [30, 12], 'U1.out');
    H.lab('VP5', 'U1.v+'); H.gnd('U1.v-');
    H.lab('VOUT', [30, 12]); H.tp('VOUT', [28, 12]); H.tp('TCIN', [12, 15]);
  });

  // ---- proximity sensor with a 555
  def({ slug: 'capacitive-proximity-touch-plate-555-frequency-shift', category: 'Sensors', name: "Capacitive proximity and touch sensor: a plate that shifts the frequency of a 555",
    description: "A copper plate of about 10 pF is the timing capacitor of an NE555 astable with 10 kΩ and 1 MΩ, which runs at 71.0 kHz. A hand near the plate adds a few picofarads and the frequency falls: with 15 pF it is 47.5 kHz. A microcontroller can count the frequency and compare it with the free-air value to detect a hand or a touch, with no moving parts and through a layer of plastic.",
    tags: ['proximity', 'touch', 'capacitive', '555', 'frequency shift'],
    sim: sim(2e-4, 2e-5, 5e-8, 6, {}) }, c => {
    const H = hand(c);
    astable(c, H, { r1: 10000, t2: { r: 1000000 }, c: { c: 10e-12 } });
  });
}
