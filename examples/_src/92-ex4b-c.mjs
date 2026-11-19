import { hand, sim, TL072, D1N4148 } from './_ex4b.mjs';

// 0.9.0 examples run, agent EX4b, batch C: op-amp circuits, hand-placed (TL072 on internal +-15 V rails).
const OP = TL072;
const A = (c, id, x, y, o = 'r', p = OP) => c.sym(id, 'opamp', [x, y], o, p, '3pin');

export default function (def) {
  // 4 bit R-2R ladder driven by four square waves that count 0 to 15, buffered by a follower
  def({ slug: 'r-2r-ladder-4-bit-dac-op-amp-buffer-counting-ramp', category: 'Op-amp circuits', name: 'R-2R ladder DAC with an op-amp buffer: four bits counting up make a 16-step staircase',
    description: 'Four square waves of 5 V, with periods of 2, 4, 8 and 16 ms, drive a 10 kΩ and 20 kΩ R-2R ladder. The ladder gives 5 V times the binary number divided by 16 and a TL072 follower isolates it from the load, so the output climbs from 0 to 4.69 V in 16 steps of 0.3125 V, one every millisecond.',
    tags: ['r-2r', 'dac', 'ladder', 'buffer', 'staircase'],
    sim: sim(0.016, 1e-5, 6) }, c => {
    const H = hand(c);
    const bit = (k, x) => {
      const per = 2e-3 * 2 ** k;
      c.two('R2R' + k, 'res', [x, 12], 'd', 4, { r: 20e3 });
      c.two('B' + k, 'vpulse', [x, 16], 'd', 4, { v1: 0, v2: 5, delay: per / 2, width: per / 2, period: per, rise: 1e-7, fall: 1e-7 }); H.gnd('B' + k + '.1');
    };
    [0, 1, 2, 3].forEach((k, i) => bit(k, 10 + 8 * i));
    c.two('RT', 'res', [8, 12], 'd', 4, { r: 20e3 }); H.gnd('RT.1'); H.w('RT.0', [10, 12]);
    [0, 1, 2].forEach(i => { c.two('RS' + i, 'res', [10 + 8 * i, 12], 'r', 4, { r: 10e3 }); H.w('RS' + i + '.1', [18 + 8 * i, 12]); });
    A(c, 'U1', 41, 11);
    H.w([34, 12], 'U1.in+'); H.w('U1.in-', [38, 8], [47, 8], [47, 11], 'U1.out');
    H.tp('B0', [10, 16]); H.tp('B3', [34, 16]); H.tp('DAC', [47, 11]); H.tp('LADDER', [34, 12]);
  });

  // triangle and square generator: integrator and Schmitt trigger in one loop
  def({ slug: 'triangle-square-function-generator-integrator-schmitt-trigger', category: 'Op-amp circuits', name: 'Triangle and square wave generator: an integrator and a Schmitt trigger in one loop',
    description: 'A Schmitt trigger flips the square wave whenever the integrator output reaches about plus or minus 5 V, and the integrator turns the square wave into a linear ramp. The pair oscillates at 1.42 kHz with a 9.8 V peak-to-peak triangle and a 26 V peak-to-peak square wave, and the frequency follows R2 over R1 and the integrator time constant.',
    tags: ['function generator', 'triangle', 'schmitt trigger', 'integrator', 'oscillator'],
    sim: sim(0.008, 5e-6, 15, { simulate: { stop: 0.008, maxStep: 1.25e-5, uic: true } }) }, c => {
    const H = hand(c);
    A(c, 'U2', 7, 13); H.w('U2.in-', [2, 12]); H.gnd([2, 12]);
    A(c, 'U1', 17, 13);
    c.two('R', 'res', [10, 12], 'r', 4, { r: 10e3 }); H.w('U2.out', [10, 12]);
    c.two('CI', 'cap', [16, 8], 'r', 4, { c: 47e-9, ic: -1 });
    H.w('U1.in-', [14, 8], 'CI.0'); H.w('CI.1', [24, 8], [24, 13], 'U1.out');
    H.w('U1.in+', [14, 16]); H.gnd([14, 16]);
    c.two('R2', 'res', [4, 18], 'r', 4, { r: 27e3 }); H.w('U2.in+', [4, 18]); H.w('R2.1', [10, 18], [10, 13]);
    c.two('R1', 'res', [4, 22], 'r', 4, { r: 10e3 }); H.w([4, 18], [4, 22]); H.w('R1.1', [24, 22], [24, 13]);
    H.tp('SQUARE', [10, 13]); H.tp('TRIANGLE', [24, 13]);
  });

  // inverting gain of 1001 with an input offset voltage of 2 mV and a trim network
  def({ slug: 'inverting-amplifier-gain-1000-input-offset-voltage-null-trim', category: 'Op-amp circuits', name: 'Input offset voltage in a gain-1000 amplifier: 2 mV becomes 2 V at the output until it is trimmed',
    description: 'An inverting amplifier with 1 kΩ and 1 MΩ amplifies a 1 mV, 100 Hz signal by 1000, but the 2 mV input offset voltage of the op-amp is amplified by 1001 and puts a 2 V DC error on the output. A 10 kΩ trimmer between the supplies injects an opposing voltage of up to 3.2 mV at the non-inverting input and nulls it.',
    tags: ['offset voltage', 'trim', 'dc error', 'inverting amplifier'],
    sim: sim(0.04, 2e-5, 4) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 12], 'd', 4, { amp: 1e-3, freq: 100 }); H.gnd('V1.1');
    c.two('R1', 'res', [8, 12], 'r', 4, { r: 1000 }); H.w('V1.0', 'R1.0');
    A(c, 'U1', 17, 13, 'r', { ...OP, vos: 2e-3 });
    H.w('R1.1', 'U1.in-');
    c.two('RF', 'res', [16, 8], 'r', 4, { r: 1e6 }); H.w('U1.in-', [14, 8], 'RF.0'); H.w('RF.1', [22, 8], [22, 13], 'U1.out');
    c.two('RB', 'res', [14, 14], 'd', 4, { r: 100 }); H.gnd('RB.1'); H.w('U1.in+', 'RB.0');
    c.two('RA', 'res', [8, 14], 'r', 4, { r: 470e3 }); H.w('RA.1', [12, 14], [14, 14]);
    c.sym('P1', 'pot', [8, 20], 'r', { r: 10e3, pos: 0.5 });
    H.w('P1.wiper', 'RA.0');
    H.lab('+15V', 'P1.a'); H.lab('-15V', 'P1.b');
    c.two('VP', 'vdc', [20, 20], 'd', 4, { v: 15 }); H.lab('+15V', 'VP.0'); H.gnd('VP.1');
    c.two('VN', 'vdc', [26, 20], 'd', 4, { v: -15 }); H.lab('-15V', 'VN.0'); H.gnd('VN.1');
    H.tp('OUT', [22, 13]); H.tp('IN', [4, 12]); H.tp('TRIM', [8, 18]);
  });

  // guitar overdrive: non-inverting gain of 46 with two diodes across the feedback resistor
  def({ slug: 'guitar-overdrive-diode-clipper-in-feedback-loop', category: 'Op-amp circuits', name: 'Guitar overdrive: an op-amp with two diodes in the feedback loop clips a 100 mV signal to 0.54 V',
    description: 'A non-inverting TL072 stage has a gain of 1 + 100 kΩ / 2.2 kΩ = 46.5 for small signals. Two 1N4148 diodes in anti-parallel across the 100 kΩ feedback resistor take over once the feedback voltage reaches about 0.6 V, so the gain collapses and a 100 mV, 400 Hz input comes out clipped at 0.54 V instead of 4.6 V. A 100 pF capacitor rounds off the highest harmonics.',
    tags: ['overdrive', 'distortion', 'clipping', 'guitar', 'audio'],
    sim: sim(0.01, 5e-6, 2) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 11], 'd', 4, { amp: 0.1, freq: 400 }); H.gnd('V1.1');
    c.two('C1', 'cap', [8, 11], 'r', 4, { c: 100e-9 }); H.w('V1.0', 'C1.0');
    c.two('RI', 'res', [12, 11], 'd', 4, { r: 1e6 }); H.gnd('RI.1'); H.w('C1.1', [14, 11]);
    A(c, 'U1', 17, 12, 'mx'); H.w('U1.in+', [14, 11]);
    H.w('U1.in-', [14, 17]);
    c.two('RG', 'res', [14, 17], 'd', 4, { r: 2200 }); H.gnd('RG.1');
    H.w([14, 17], [16, 17]); H.w('U1.out', [20, 17]); H.w([20, 12], [24, 12]);
    c.two('RF', 'res', [16, 17], 'r', 4, { r: 100e3 });
    c.two('CF', 'cap', [16, 19], 'r', 4, { c: 100e-12 }); H.w([16, 17], [16, 19]); H.w([20, 17], [20, 19]);
    c.two('D1', 'diode', [16, 21], 'r', 4, D1N4148); H.w([16, 19], [16, 21]); H.w([20, 19], [20, 21]);
    c.two('D2', 'diode', [20, 23], 'l', 4, D1N4148); H.w([16, 21], [16, 23]); H.w([20, 21], [20, 23]);
    H.tp('IN', [4, 11]); H.tp('OUT', [24, 12]);
  });

  // electret microphone preamp, inverting gain of 100
  def({ slug: 'electret-microphone-preamp-op-amp-gain-100', category: 'Op-amp circuits', name: 'Electret microphone preamp: bias resistor, coupling capacitor and an inverting amplifier of gain 100',
    description: 'An electret capsule needs a DC bias current, here 5 V through 2.2 kΩ. The signal across it is only about 9 mV peak at 94 dB SPL, a loud voice at close range, so a 1 µF capacitor blocks the bias and a TL072 inverting stage with 10 kΩ and 1 MΩ amplifies it by 100 to 0.92 V peak. The input capacitor and resistor roll off below 16 Hz.',
    tags: ['electret', 'microphone', 'preamplifier', 'audio'],
    sim: sim(0.01, 5e-6, 2) }, c => {
    const H = hand(c);
    c.two('VB', 'vdc', [4, 5], 'd', 4, { v: 5 }); H.gnd('VB.1');
    c.two('RB', 'res', [13, 5], 'd', 4, { r: 2200 }); H.w('VB.0', 'RB.0');
    c.sym('MK', 'mic', [10, 9], 'r', { sens: -42, spl: 94, tone_f: 1000, i_d: 0.5e-3 }); H.gnd('MK.gnd');
    H.w('MK.out', 'RB.1');
    c.two('C1', 'cap', [15, 9], 'r', 4, { c: 1e-6 }); H.w('MK.out', 'C1.0');
    c.two('RIN', 'res', [19, 9], 'r', 4, { r: 10e3 }); H.w('C1.1', 'RIN.0');
    A(c, 'U1', 30, 13); H.w('RIN.1', [27, 9], 'U1.in-');
    H.w('U1.in+', [27, 16]); H.gnd([27, 16]);
    c.two('RF', 'res', [29, 5], 'r', 4, { r: 1e6 }); H.w([27, 9], [27, 5], 'RF.0'); H.w('RF.1', [36, 5], [36, 13], 'U1.out');
    H.tp('MIC', [13, 9]); H.tp('OUT', [36, 13]);
  });

  // single op-amp relaxation oscillator
  def({ slug: 'op-amp-relaxation-oscillator-square-wave-450hz', category: 'Op-amp circuits', name: 'Single op-amp relaxation oscillator: a 450 Hz square wave from one resistor, one capacitor and a divider',
    description: 'The output of the op-amp charges a 100 nF capacitor through 10 kΩ. When the capacitor voltage passes the threshold set by the two 10 kΩ divider resistors, half of the output voltage, the output flips to the other rail and the capacitor charges the other way. The result is a square wave of 450 Hz, with a triangular wave across the capacitor between plus and minus 6.6 V.',
    tags: ['relaxation oscillator', 'astable', 'square wave', 'op-amp'],
    sim: sim(0.02, 5e-6, 15, { simulate: { stop: 0.02, maxStep: 1.25e-5, uic: true } }) }, c => {
    const H = hand(c);
    A(c, 'U1', 17, 13);
    H.w('U1.in-', [12, 12]);
    c.two('C', 'cap', [12, 12], 'd', 4, { c: 100e-9, ic: 1 }); H.gnd('C.1');
    c.two('RT', 'res', [16, 8], 'r', 4, { r: 10e3 }); H.w('U1.in-', [14, 8], 'RT.0'); H.w('RT.1', [24, 8], [24, 13], 'U1.out');
    H.w('U1.in+', [14, 16]);
    c.two('R2', 'res', [14, 16], 'd', 4, { r: 10e3 }); H.gnd('R2.1');
    c.two('R1', 'res', [14, 16], 'r', 4, { r: 10e3 }); H.w('R1.1', [24, 16], [24, 13]);
    H.tp('OUT', [24, 13]); H.tp('CAP', [14, 12]); H.tp('REF', [14, 16]);
  });
}
