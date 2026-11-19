import { hand, sim, ledLoad, windowCmp } from './_r3a.mjs';

// 0.9.0 examples run, agent EX1 round 3a, batch 2: light and sound sensors (ldr, mic, photodiode), hand-placed.
export default function (def) {
  def({ slug: 'ldr-sun-tracker-direction-indicator', category: 'Sensors', name: 'Two photoresistors as a sun tracker that tells which way to turn',
    description: 'Two photoresistors (CdS cells, 15 kΩ at 10 lux) form a divider between 5 V and ground, one facing left and one facing right. When both see the same light the middle point sits at 2.5 V. A window detector with limits at 2.86 V and 2.14 V lights a green lamp when the left cell is clearly brighter and a yellow lamp when the right one is, so a tracker knows which way to turn. With 200 lux on the left and 100 lux on the right the middle point is 3.1 V and the green lamp is on.',
    tags: ['ldr', 'photoresistor', 'sun tracker', 'window comparator'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    c.two('LA', 'ldr', [14, 8], 'd', 4, { r10: 15000, gamma: 0.7, lux: 200 }); H.lab('VCC', 'LA.0');
    c.two('LB', 'ldr', [14, 12], 'd', 4, { r10: 15000, gamma: 0.7, lux: 100 }); H.gnd('LB.1');
    const w = windowCmp(H, { ox: 24, oy: 12, from: [14, 12], hi: [21500, 28700], lo: [28700, 21500], ids: { rh1: 'R1', rh2: 'R2', rl1: 'R3', rl2: 'R4', uh: 'U2', ul: 'U3' } });
    H.w(w.hiOut, [44, 8]); ledLoad(H, '5', 44, 8, 'green');
    H.w(w.loOut, [42, 17], [42, 20], [44, 20]); ledLoad(H, '6', 44, 20, 'yellow');
    H.tp('POS', [19, 12]); H.tp('HI', [27, 4]); H.tp('LO', [27, 20]); H.tp('LEFT', [41, 8]); H.tp('RIGHT', [41, 17]);
    H.i('I green', 'R5'); H.i('I yellow', 'R6');
  });

  def({ slug: 'mems-microphone-sound-level-alarm-peak-detector', category: 'Sensors', name: 'MEMS microphone sound level alarm with an amplifier and a peak detector',
    description: 'An analog MEMS microphone (sensitivity -38 dBV per pascal, 0.9 V output bias) on a 3.3 V supply is AC-coupled into an inverting amplifier with gain 21 around a 1.65 V mid-rail. A Schottky peak detector and a comparator light an alarm lamp when the 1 kHz sound is louder than about 97 dB SPL. At 94 dB the peak detector reaches 1.86 V and the alarm is off, at 100 dB it reaches 2.20 V and the alarm is on.',
    tags: ['mic', 'mems', 'sound level', 'peak detector', 'alarm'],
    sim: sim(0.04, 0.004, 5e-6, 3.3) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 3.3 }, 'VCC');
    c.sym('U1', 'mic', [14, 15], 'r', { sens: -38, spl: 94, tone_f: 1000 }, 'mems_analog');
    H.lab('VCC', 'U1.vdd'); H.gnd('U1.gnd');
    c.two('C1', 'cap', [19, 15], 'r', 4, { c: 1e-6 });
    c.two('RI', 'res', [25, 15], 'r', 4, { r: 2200 });
    H.w('U1.out', 'C1.0'); H.w('C1.1', 'RI.0');
    c.sym('U2', 'opamp', [36, 16], 'r', { rail: 0.05 }, '5pin');
    H.lab('VCC', 'U2.v+'); H.gnd('U2.v-'); H.lab('VMID', 'U2.in+');
    H.w('RI.1', 'U2.in-');
    c.two('RF', 'res', [31, 10], 'r', 4, { r: 47000 });
    H.w([31, 15], 'RF.0'); H.w('U2.out', [42, 16], [42, 10], 'RF.1');
    c.two('R3', 'res', [14, 26], 'd', 4, { r: 100000 }); H.lab('VCC', 'R3.0');
    c.two('R4', 'res', [14, 30], 'd', 4, { r: 100000 }); H.gnd('R4.1');
    c.two('C3', 'cap', [18, 30], 'd', 4, { c: 10e-6 }); H.gnd('C3.1');
    H.w('R3.1', [18, 30]); H.lab('VMID', [18, 30]);
    c.two('D1', 'diode', [45, 16], 'r', 4, { is: 1e-7, n: 1.05, rs: 1 }, 'schottky');
    H.w([42, 16], 'D1.0');
    c.two('CP', 'cap', [49, 16], 'd', 4, { c: 100e-9 }); H.gnd('CP.1');
    c.two('RD', 'res', [51, 16], 'd', 4, { r: 1e6 }); H.gnd('RD.1');
    H.w('D1.1', [53, 16], [53, 18], [55, 18]);
    c.two('R5', 'res', [52, 4], 'd', 4, { r: 33200 }); H.lab('VCC', 'R5.0');
    c.two('R6', 'res', [52, 8], 'd', 4, { r: 51100 }); H.gnd('R6.1');
    c.sym('U3', 'comparator', [58, 17], 'r', {}); H.lab('VCC', 'U3.v+'); H.gnd('U3.v-');
    H.w([52, 8], [55, 8], [55, 16]); H.w([55, 18], 'U3.in+');
    H.w('U3.out', [66, 17]); ledLoad(H, '7', 66, 17, 'red');
    H.tp('MIC', [18, 15]); H.tp('OUT', [41, 16]); H.tp('PEAK', [50, 16]); H.tp('REF', [54, 8]); H.tp('ALARM', [63, 17]);
  });
}
