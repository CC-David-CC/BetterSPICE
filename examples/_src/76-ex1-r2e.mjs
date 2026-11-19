import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX1 round 2, batch E: smart-switch sense output (cccs), bidirectional current monitor (csa), OTA filter and tremolo,
// MQ-135 fan control (gas), IGBT pulse and chopper, boost converter ICs. Hand-placed.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const FET = { vto: 2, kp: 20 };

export default function (def) {
  def({ slug: 'cccs-smart-high-side-switch-current-sense-output', category: 'Power management', name: 'Smart high-side switch with a current-sense output that mirrors the load current at 1 to 2000',
    description: 'Smart power switches have a pin that outputs a small current in fixed proportion to the load current, for example 1 / 2000. A current-controlled current source of gain 1 / 2000 models that mirror in the switch. A 1 kΩ resistor and 100 nF on the sense pin turn the mirror current into 0.5 V per ampere of load current. The load is a 0 to 8 A triangle at 10 Hz and the sense voltage follows it from 0 to 4 V.',
    tags: ['cccs', 'smart switch', 'current sense', 'mirror'],
    sim: sim(0.1, 0.01, 1e-4, 6) }, c => {
    const H = hand(c);
    H.vsrc('V12', 'vdc', 4, 8, { v: 12 }, 'V12');
    c.sym('X1', 'cccs', [16, 14], 'r', { gain: 1 / 2000 });
    c.two('IL', 'ifunc', [8, 22], 'u', 4, { wave: 'triangle', freq: 10, ipp: 8, levels: 'from0' }); H.gnd('IL.0');
    H.w('V12.0', [10, 8], [10, 13], 'X1.s+');
    H.w('X1.s-', [8, 15], 'IL.1');
    H.w('X1.+', [19, 12]); H.gnd([19, 12]);
    c.two('RIS', 'res', [16, 18], 'd', 4, { r: 1000 }); H.w('X1.-', 'RIS.0'); H.gnd('RIS.1');
    c.two('CIS', 'cap', [20, 18], 'd', 4, { c: 100e-9 }); H.w('RIS.0', 'CIS.0'); H.gnd('CIS.1');
    H.tp('IS', [16, 17]);
    H.i('I load', 'IL');
  });

  def({ slug: 'csa-bidirectional-battery-current-monitor', category: 'Power management', name: 'Bidirectional battery current monitor: a current-sense amplifier around a 1.65 V reference',
    description: 'A 5 mΩ shunt in the battery lead carries current in both directions: discharge to the load and charge from a charger. A bidirectional current-sense amplifier with gain 50 and its REF pin at 1.65 V outputs 1.65 V at zero current and 0.25 V more for every ampere of discharge, or less for every ampere of charge. A triangle of load current from -6 A to +6 A at 10 Hz swings the output from 0.15 V to 3.15 V.',
    tags: ['csa', 'bidirectional', 'battery', 'shunt'],
    sim: sim(0.1, 0.01, 1e-4, 4) }, c => {
    const H = hand(c);
    c.two('V12', 'vdc', [4, 8], 'd', 4, { v: 12 }); H.gnd('V12.1');
    c.two('RS', 'res', [14, 8], 'r', 5, { r: 0.005 }); H.w('V12.0', 'RS.0');
    c.two('IL', 'ifunc', [32, 12], 'u', 4, { wave: 'triangle', freq: 10, ipp: 12, levels: 'custom', offset: 0 });
    H.w('RS.1', [32, 8], 'IL.1'); H.gnd('IL.0');
    c.sym('U1', 'csa', [22, 16], 'md', { gain: 50 }, 'bidir');
    H.w([11, 8], [11, 13], 'U1.in+'); H.w([26, 8], [26, 13], 'U1.in-');
    c.two('V33', 'vdc', [4, 16], 'd', 4, { v: 3.3 }); H.lab('VS', 'V33.0'); H.gnd('V33.1');
    H.lab('VS', 'U1.vs'); H.gnd('U1.gnd');
    c.two('VR', 'vdc', [24, 21], 'd', 4, { v: 1.65 }); H.w('U1.ref', 'VR.0'); H.gnd('VR.1');
    H.w('U1.out', [21, 22], [18, 22]); H.lab('OUT', [18, 22]); c.add('TP1', 'tp', [[18, 22]], {}, 'pad');
    H.pr('OUT', [21, 21]); H.pr('BAT', [8, 8]);
    H.i('I battery', 'RS');
  });

  const ota = (c, o) => {
    const H = hand(c);
    H.vsrc('VP', 'vdc', 4, 8, { v: 15 }, 'VP');
    c.two('VN', 'vdc', [4, 22], 'u', 4, { v: 15 }); H.gnd('VN.0'); H.lab('VN', 'VN.1');
    c.two('VI', 'vsin', [10, 10], 'd', 4, o.vi); H.gnd('VI.1');
    c.two('R1', 'res', [14, 10], 'r', 6, { r: 100000 }); H.w('VI.0', 'R1.0');
    c.two('R2', 'res', [20, 10], 'd', 4, { r: 1000 }); H.gnd('R2.1');
    c.sym('U1', 'ota', [28, 12], 'r', {});
    H.w('R1.1', [22, 10], [22, 11], 'U1.in+');
    H.lab('VP', 'U1.v+'); H.lab('VN', 'U1.v-');
    c.two('R5', 'res', [27, 19], 'd', 4, { r: o.r5 }); H.w('U1.iabc', 'R5.0');
    o.rest(c, H);
    return H;
  };

  def({ slug: 'ota-voltage-controlled-low-pass-filter', category: 'Audio', name: 'Voltage-controlled low-pass filter with an OTA, a capacitor and a buffer',
    description: 'An OTA (LM13700 class) charges a 1 nF capacitor with a current proportional to the difference between the input and the buffered output, which makes a one-pole low-pass filter. Its transconductance is set by the control current Iabc, 514 µA through a 56 kΩ resistor, so the cutoff is gm / (2π × 101 × C) = 15 kHz. A divider of 101 to 1 keeps the signal within the linear range of the OTA. The AC sweep shows -1.5 dB at 10 kHz and -16 dB at 100 kHz.',
    tags: ['ota', 'vcf', 'low-pass', 'filter'],
    sim: sim(2e-3, 2e-4, 1e-6, 2, { ac: { source: 'VI', fStart: 100, fStop: 1e6, ppd: 20 } }) }, c => {
    const H = ota(c, { vi: { amp: 1, freq: 1000 }, r5: 56000, rest: (c, H) => {
      c.two('R3', 'res', [14, 16], 'r', 6, { r: 100000 }); H.lab('VOUT', 'R3.0');
      c.two('R4', 'res', [22, 16], 'd', 4, { r: 1000 }); H.gnd('R4.1');
      H.w('R3.1', 'R4.0'); H.w([22, 16], [22, 13], 'U1.in-');
      c.two('C1', 'cap', [35, 12], 'd', 4, { c: 1e-9 }); H.gnd('C1.1');
      c.sym('U2', 'opamp', [40, 12], 'r', {}, '3pin');
      H.w('U1.out', [36, 12], [36, 13], 'U2.in+');
      H.w('U2.out', [46, 12], [46, 8], [34, 8], [34, 11], 'U2.in-'); H.lab('VOUT', [46, 12]);
      H.w('R5.1', [27, 23]); H.lab('VP', [27, 23]);
      H.tp('VOUT', [46, 10]); H.pr('OTO', [33, 12]);
    } });
  });

  def({ slug: 'ota-tremolo-amplitude-modulation', category: 'Audio', name: 'Tremolo effect: a 1 kHz tone whose level is varied at 4 Hz by the OTA bias current',
    description: 'The gain of an OTA is its transconductance, which is proportional to its control current Iabc. A 4 Hz sine on the control resistor varies Iabc between 103 µA and 389 µA, and with it the amplitude of a 1 kHz tone that passes through the OTA into a 10 kΩ load. This is the tremolo of a guitar amplifier. The output amplitude swings between 0.19 V and 0.72 V with a depth of 58 percent.',
    tags: ['ota', 'tremolo', 'amplitude modulation', 'audio'],
    sim: sim(0.5, 0.05, 2e-5, 2) }, c => {
    const H = ota(c, { vi: { amp: 1, freq: 1000 }, r5: 56000, rest: (c, H) => {
      H.gnd('U1.in-');
      c.two('RL', 'res', [34, 12], 'd', 4, { r: 10000 }); H.w('U1.out', 'RL.0'); H.gnd('RL.1');
      c.two('VC', 'vsin', [27, 25], 'd', 4, { amp: 8, freq: 4 }); H.w('R5.1', 'VC.0'); H.gnd('VC.1');
      H.tp('OUT', [32, 12]); H.pr('CTRL', [27, 24]);
    } });
  });

  def({ slug: 'mq135-air-quality-ventilation-fan', category: 'Sensors', name: 'MQ-135 air quality sensor that switches a ventilation fan with hysteresis',
    description: 'An MQ-135 sensor, which responds to CO2, ammonia and other indoor air pollutants, has a 33 Ω heater on 5 V and a sensing element whose resistance falls as the concentration rises. With a 10 kΩ load resistor the divider output rises with the concentration. A comparator with hysteresis switches a 12 V fan through a transistor when the sensor voltage passes 0.7 V, which is about 225 ppm. At 400 ppm the sensor voltage is 0.88 V and the fan runs.',
    tags: ['gas', 'mq-135', 'fan', 'hysteresis'],
    sim: sim(0.5, 0.05, 1e-3, 12) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vdc', 4, 8, { v: 5 }, 'VCC');
    H.vsrc('VR', 'vdc', 4, 16, { v: 0.7 }, 'REF');
    H.vsrc('V12', 'vdc', 4, 24, { v: 12 }, 'V12');
    c.sym('S1', 'gas', [16, 12], 'r', { ppm: 400 }, 'mq135');
    H.lab('VCC', 'S1.h1'); H.gnd('S1.h2'); H.lab('VCC', 'S1.a');
    c.two('RL', 'res', [22, 13], 'd', 4, { r: 10000 }); H.w('S1.b', 'RL.0'); H.gnd('RL.1');
    c.two('R1', 'res', [22, 13], 'r', 4, { r: 10000 });
    c.sym('U1', 'comparator', [34, 13], 'r', {});
    H.w('R1.1', [29, 13], [29, 14], 'U1.in+'); H.lab('REF', 'U1.in-'); H.lab('VCC', 'U1.v+'); H.gnd('U1.v-');
    c.two('RH', 'res', [29, 8], 'r', 8, { r: 1e6 }); H.w([29, 13], 'RH.0'); H.w('RH.1', [40, 8], [40, 13]);
    c.two('RB', 'res', [42, 13], 'r', 4, { r: 1000 }); H.w('U1.out', 'RB.0');
    c.sym('Q1', 'npn', [49, 15], 'r', {}); H.w('RB.1', [47, 13], 'Q1.b'); H.gnd('Q1.e');
    c.two('M1', 'dcmotor', [50, 8], 'd', 4, { v_rated: 12, rpm_noload: 2500, i_stall: 0.5 }, 'fan'); H.lab('V12', 'M1.0'); H.w('M1.1', 'Q1.c');
    c.two('D1', 'diode', [54, 12], 'u', 4, {}, 'rectifier'); H.w('M1.1', [50, 12], 'D1.0'); H.lab('V12', 'D1.1');
    H.tp('SIG', [20, 13]); H.tp('FAN', [52, 12]);
    H.i('I fan', 'M1');
  });

  def({ slug: 'igbt-capacitor-discharge-pulse-switch', category: 'Power management', name: 'IGBT that discharges a 470 µF capacitor into a coil with a 200 µs pulse',
    description: 'A capacitor bank of 470 µF charged to 100 V stores 2.4 J. An IGBT connects it to a 2 Ω, 20 µH coil for 200 µs, which gives a pulse of 46 A at its peak for flash tubes, solenoid launchers or spot welding. The IGBT is the right switch here: it handles 100 V and tens of amperes with a 15 V gate drive. A freewheel diode across the coil takes the coil current when the IGBT turns off. The capacitor loses 18 V in the pulse.',
    tags: ['igbt', 'capacitor discharge', 'pulse', 'coil'],
    sim: sim(1e-3, 1e-4, 2e-7, 110) }, c => {
    const H = hand(c);
    c.two('C1', 'cap', [6, 10], 'd', 4, { c: 470e-6, ic: 100, esr: 0.01 }); H.gnd('C1.1');
    c.two('L1', 'ind', [16, 10], 'd', 5, { l: 20e-6 });
    c.two('R1', 'res', [16, 15], 'd', 4, { r: 2 });
    c.two('D1', 'diode', [24, 19], 'u', 9, {}, 'rectifier');
    c.sym('Q1', 'igbt', [15, 22], 'r', { vth: 5, kp: 2, vce_sat: 2.5 });
    c.two('RG', 'res', [9, 22], 'r', 3, { r: 10 });
    c.two('VG', 'vpulse', [8, 22], 'd', 4, { v1: 0, v2: 15, delay: 100e-6, rise: 1e-7, fall: 1e-7, width: 200e-6, period: 1 });
    H.w('C1.0', [24, 10]); H.lab('BUS', [6, 10]);
    H.w('R1.1', [16, 19], [24, 19]); H.w([16, 19], 'Q1.c');
    H.w('RG.1', 'Q1.g'); H.w('VG.0', 'RG.0');
    H.gnd('VG.1'); H.gnd('Q1.e');
    H.pr('BUS', [10, 10]); H.tp('COLL', [20, 19]); H.pr('GATE', 'VG.0');
    H.i('I coil', 'L1');
  });

  def({ slug: 'boost-ic-synchronous-3v3-to-5v-hand-placed', category: 'Switching converters', name: 'Synchronous boost converter IC from one Li-ion cell: 3.3 V to 5 V at 0.5 A',
    description: 'A TPS61023-class synchronous boost converter raises 3.3 V from a cell to 5 V. Its low-side switch charges the 10 µH inductor and an internal synchronous switch passes the energy to the 22 µF output capacitor at 1.2 MHz, so no external diode is needed. The feedback divider 732 kΩ over 100 kΩ sets 0.6 V × (1 + 7.32) = 5.0 V. A 10 Ω load takes 0.5 A. The converter starts with a soft start.',
    tags: ['boostic', 'sync boost', 'tps61023', 'li-ion'],
    sim: sim(1.5e-3, 1.5e-4, 2e-8, 6) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 14, { v: 3.3 }, 'VIN');
    c.two('CIN', 'cap', [10, 12], 'd', 4, { c: 10e-6, esr: 0.01 }); H.lab('VIN', 'CIN.0'); H.gnd('CIN.1');
    c.two('L1', 'ind', [14, 8], 'r', 8, { l: 10e-6, dcr: 0.05 }); H.lab('VIN', 'L1.0');
    c.sym('U1', 'boostic', [28, 16], 'r', { vref: 0.6, fsw: 1.2e6, ilim: 4, ss_time: 3e-4 }, 'sync');
    H.w('L1.1', [28, 8], 'U1.sw');
    H.lab('VIN', 'U1.en'); H.lab('VIN', 'U1.vin'); H.gnd('U1.gnd');
    H.w('U1.vout', [34, 17], [46, 17]);
    c.two('CO', 'cap', [36, 17], 'd', 4, { c: 22e-6, esr: 0.01 }); H.gnd('CO.1');
    c.two('R1', 'res', [42, 17], 'd', 4, { r: 732000 });
    c.two('R2', 'res', [42, 21], 'd', 4, { r: 100000 }); H.gnd('R2.1');
    c.two('RL', 'res', [46, 17], 'd', 4, { r: 10 }); H.gnd('RL.1');
    H.lab('FB', 'U1.fb'); H.lab('FB', [42, 21]);
    H.tp('OUT', [38, 17]); H.pr('SW', [28, 9]);
    H.i('I L1', 'L1');
  });

  def({ slug: 'boost-ic-white-led-driver-constant-current', category: 'Switching converters', name: 'Boost converter IC driving a string of three white LEDs at a constant 20 mA',
    description: 'An MT3608-class boost IC regulates its FB pin at 0.6 V. Here the FB pin is connected to the top of a 30 Ω sense resistor in series with three white LEDs, so the converter raises the voltage until the LED current is 0.6 V / 30 Ω = 20 mA, whatever the battery voltage is. The output settles at 10.1 V, 9.55 V across the string and 0.6 V across the resistor, and the brightness stays constant while the cell discharges from 4.2 V to 3.0 V.',
    tags: ['boostic', 'led driver', 'constant current', 'mt3608'],
    sim: sim(2e-3, 2e-4, 2e-8, 12) }, c => {
    const H = hand(c);
    c.two('V1', 'vpwl', [4, 12], 'd', 4, { points: [[0, 4.2], [2e-3, 3.0]] }); H.lab('VIN', 'V1.0'); H.gnd('V1.1');
    c.two('CIN', 'cap', [10, 12], 'd', 4, { c: 10e-6, esr: 0.01 }); H.lab('VIN', 'CIN.0'); H.gnd('CIN.1');
    c.two('L1', 'ind', [14, 8], 'r', 8, { l: 22e-6, dcr: 0.05 }); H.lab('VIN', 'L1.0');
    c.sym('U1', 'boostic', [28, 16], 'r', { vref: 0.6, fsw: 1.2e6, ilim: 4, ss_time: 1e-4 }, 'async');
    H.w('L1.1', [31, 8], [31, 15]);
    H.lab('VIN', 'U1.en'); H.lab('VIN', 'U1.vin'); H.gnd('U1.gnd');
    c.two('D1', 'diode', [31, 8], 'r', 4, {}, 'schottky');
    H.w('D1.1', [42, 8]);
    c.two('CO', 'cap', [38, 8], 'd', 4, { c: 4.7e-6, esr: 0.02 }); H.gnd('CO.1');
    c.two('LD1', 'led', [42, 8], 'd', 3, { color: 'white' });
    c.two('LD2', 'led', [42, 11], 'd', 3, { color: 'white' });
    c.two('LD3', 'led', [42, 14], 'd', 3, { color: 'white' });
    c.two('RS', 'res', [42, 17], 'd', 4, { r: 30 }); H.gnd('RS.1');
    H.w('U1.fb', 'RS.0');
    H.tp('OUT', [40, 8]); H.tp('FB', [36, 17]);
    H.i('I led', 'LD1');
  });
}
