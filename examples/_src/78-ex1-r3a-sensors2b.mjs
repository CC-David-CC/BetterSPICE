import { hand, sim, ledLoad } from './_r3a.mjs';

// 0.9.0 examples run, agent EX1 round 3a, batch 2b: electret microphone and photodiode circuits, hand-placed.
export default function (def) {
  def({ slug: 'electret-microphone-1khz-tone-detector-band-pass', category: 'Sensors', name: 'Electret microphone tone detector with a 1 kHz band-pass filter',
    description: 'An electret microphone biased through 2.2 kΩ listens for a 1 kHz beep. A multiple-feedback band-pass filter (centre 1 kHz, Q of 8, gain about 36) lifts the tone, a peak detector and a comparator light the lamp. At 94 dB SPL the 1 kHz tone gives a peak of 0.40 V at the filter output and the lamp is on, the same sound at 3 kHz is attenuated by 22 dB and the lamp stays off.',
    tags: ['mic', 'electret', 'band-pass', 'tone detector', 'peak detector'],
    sim: sim(0.06, 0.006, 5e-6, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    c.sym('U1', 'mic', [14, 14], 'r', { sens: -42, spl: 94, tone_f: 1000 }, 'electret');
    H.gnd('U1.gnd');
    c.two('RB', 'res', [17, 10], 'd', 4, { r: 2200 }); H.lab('VCC', 'RB.0');
    c.two('C1', 'cap', [19, 14], 'r', 4, { c: 1e-6 });
    c.two('R1', 'res', [25, 14], 'r', 4, { r: 1000 });
    H.w([17, 14], 'C1.0'); H.w('C1.1', 'R1.0');
    c.two('R2', 'res', [29, 14], 'd', 4, { r: 1470 });
    c.two('CA', 'cap', [31, 14], 'r', 4, { c: 10e-9 });
    c.two('CB', 'cap', [31, 7], 'r', 4, { c: 10e-9 });
    c.sym('U2', 'opamp', [42, 15], 'r', { rail: 0.05 }, '5pin');
    H.lab('VCC', 'U2.v+'); H.gnd('U2.v-');
    H.w('R2.1', [29, 20], [37, 20], [37, 16], 'U2.in+'); H.lab('VMID', [33, 20]);
    H.w('R1.1', 'CA.0'); H.w('CA.1', 'U2.in-');
    H.w([29, 14], [29, 7], 'CB.0');
    c.two('R3', 'res', [37, 10], 'r', 4, { r: 255000 });
    H.w([37, 14], 'R3.0');
    H.w('U2.out', [48, 15], [48, 7], 'CB.1'); H.w('R3.1', [48, 10]);
    c.two('R5', 'res', [14, 24], 'd', 4, { r: 10000 }); H.lab('VCC', 'R5.0');
    c.two('R6', 'res', [14, 28], 'd', 4, { r: 10000 }); H.gnd('R6.1');
    c.two('C3', 'cap', [18, 28], 'd', 4, { c: 10e-6 }); H.gnd('C3.1');
    H.w('R5.1', [18, 28]); H.lab('VMID', [18, 28]);
    c.two('D1', 'diode', [51, 15], 'r', 4, { is: 1e-7, n: 1.05, rs: 1 }, 'schottky');
    H.w([48, 15], 'D1.0');
    c.two('CP', 'cap', [55, 15], 'd', 4, { c: 100e-9 }); H.gnd('CP.1');
    c.two('RD', 'res', [57, 15], 'd', 4, { r: 1e6 }); H.gnd('RD.1');
    H.w('D1.1', [59, 15], [59, 17], [61, 17]);
    c.two('R9', 'res', [58, 3], 'd', 4, { r: 47500 }); H.lab('VCC', 'R9.0');
    c.two('R10', 'res', [58, 7], 'd', 4, { r: 53600 }); H.gnd('R10.1');
    c.sym('U3', 'comparator', [64, 16], 'r', {}); H.lab('VCC', 'U3.v+'); H.gnd('U3.v-');
    H.w([58, 7], [61, 7], [61, 15]); H.w([61, 17], 'U3.in+');
    H.w('U3.out', [72, 16]); ledLoad(H, '7', 72, 16, 'green');
    H.tp('MIC', [18, 14]); H.tp('BPF', [46, 15]); H.tp('PEAK', [56, 15]); H.tp('REF', [60, 7]); H.tp('ALARM', [69, 16]);
  });

  def({ slug: 'photodiode-light-beam-intruder-alarm-schmitt-trigger', category: 'Sensors', name: 'Light beam intruder alarm with a photodiode, a transimpedance amplifier and a Schmitt trigger',
    description: 'An infrared beam falls on a photodiode (50 nA per lux, 800 lux of beam light gives 40 µA). A transimpedance amplifier with 22 kΩ turns that into 0.88 V and a comparator that trips below 0.52 V and releases above 0.71 V keeps the alarm lamp off while the beam is present. When someone breaks the beam only room light of 50 lux is left, the amplifier gives 55 mV and the lamp lights.',
    tags: ['photodiode', 'transimpedance', 'light barrier', 'comparator', 'intruder alarm'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    c.two('D2', 'photodiode', [14, 24], 'u', 4, { lux: 800 }, 'ir'); H.gnd('D2.0');
    c.sym('U1', 'opamp', [26, 19], 'r', { rail: 0.05 }, '5pin');
    H.lab('VCC', 'U1.v+'); H.gnd('U1.v-'); H.gnd('U1.in+');
    H.w('D2.1', [14, 18], 'U1.in-');
    c.two('RF', 'res', [18, 14], 'r', 4, { r: 22000 });
    c.two('CF', 'cap', [18, 11], 'r', 4, { c: 10e-12 });
    H.w([18, 18], 'RF.0'); H.w([18, 14], [18, 11]); H.w('RF.1', [32, 14], [32, 19], 'U1.out'); H.w([22, 14], [22, 11]);
    c.two('R1', 'res', [34, 19], 'r', 4, { r: 10000 });
    H.w([32, 19], 'R1.0');
    c.two('R5', 'res', [38, 22], 'd', 4, { r: 82000 }); H.lab('VCC', 'R5.0');
    c.two('R6', 'res', [38, 26], 'd', 4, { r: 10000 }); H.gnd('R6.1');
    c.sym('U2', 'comparator', [46, 19], 'r', {}); H.lab('VCC', 'U2.v+'); H.gnd('U2.v-');
    H.w('R1.1', [40, 19], [40, 18], 'U2.in-'); H.w('U2.in+', [41, 20], [41, 26], 'R5.1');
    c.two('RH', 'res', [41, 23], 'r', 4, { r: 220000 });
    H.w('U2.out', [52, 19]); H.w([50, 19], [50, 23], 'RH.1');
    ledLoad(H, '7', 52, 19, 'red');
    H.tp('TIA', [33, 19]); H.tp('REF', [41, 22]); H.tp('ALARM', [51, 19]);
    H.i('I lamp', 'R7');
  });

  def({ slug: 'photodiode-logarithmic-light-meter-diode-feedback', category: 'Sensors', name: 'Photodiode light meter with a logarithmic response over four decades',
    description: 'A silicon photodiode (50 nA per lux) feeds an op-amp whose feedback element is a diode, so the output voltage follows the logarithm of the light: about 60 mV per decade of illuminance from 1 lux to 10 000 lux, with a 1 nF capacitor keeping the stage stable. The same output covers dim rooms and full sunlight, which suits an MCU ADC with a 1.1 V reference. At 100 lux the output is 0.52 V.',
    tags: ['photodiode', 'logarithmic amplifier', 'light meter', 'diode'],
    sim: sim(5e-3, 5e-4, 1e-5, 1) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    c.two('D1', 'photodiode', [14, 20], 'u', 4, { lux: 100 }, 'pin'); H.gnd('D1.0');
    c.sym('U1', 'opamp', [28, 15], 'r', { rail: 0.05 }, '5pin');
    H.lab('VCC', 'U1.v+'); H.gnd('U1.v-'); H.gnd('U1.in+');
    H.w('D1.1', [14, 14], 'U1.in-');
    c.two('DF', 'diode', [34, 9], 'l', 4, {}, 'signal');
    H.w([20, 14], [20, 9], 'DF.1');
    H.w('DF.0', [36, 9], [36, 15], 'U1.out');
    c.two('CF', 'cap', [24, 6], 'r', 4, { c: 1e-9 });
    H.w([20, 9], [20, 6], 'CF.0'); H.w('CF.1', [36, 6], [36, 9]);
    c.two('RO', 'res', [38, 15], 'r', 4, { r: 1000 });
    c.two('CO', 'cap', [42, 15], 'd', 4, { c: 100e-9 }); H.gnd('CO.1');
    H.w([36, 15], 'RO.0'); H.w('RO.1', 'CO.0'); H.w('CO.0', [46, 15]); H.lab('ADC', [46, 15]);
    H.tp('LOG', [36, 12]); H.tp('ADC', [44, 15]);
  });
}
