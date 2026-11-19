import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX4a, batch 1: audio circuits, hand-placed.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });

export default function (def) {
  def({ slug: 'baxandall-bass-treble-tone-control-op-amp', category: 'Audio', name: 'Baxandall bass and treble tone control around one op-amp',
    description: "The classic hi-fi tone control: an inverting op-amp stage whose input and feedback arms each contain a bass pot with capacitors across its two halves and a treble pot in series with two capacitors. With both pots centred the response is flat at 0 dB from 20 Hz to 20 kHz. The bass pot gives +20.1 dB or -20.1 dB at 20 Hz, the treble pot gives +9.5 dB or -9.4 dB at 10 kHz, and 1 kHz moves by only about 1 dB.",
    tags: ['baxandall', 'tone control', 'op-amp', 'pot', 'filter'],
    sim: sim(5e-3, 5e-4, 5e-6, 0.5, { ac: { source: 'V1', fStart: 20, fStop: 20000, ppd: 20 } }) }, c => {
    const H = hand(c);
    c.sym('U1', 'opamp', [36, 14], 'r', {}, '3pin');
    H.vsrc('V1', 'vsin', 4, 12, { amp: 0.1, freq: 1000 }, 'VIN');
    H.w('V1.0', [8, 12]); H.w([8, 8], [8, 20]);
    c.two('R1', 'res', [8, 8], 'r', 6, { r: 10000 });
    c.sym('P1', 'pot', [18, 8], 'mx', { r: 100000, pos: 0.5 });
    H.w('R1.1', 'P1.a');
    c.two('C1', 'cap', [14, 8], 'd', 5, { c: 22e-9 });
    c.two('C2', 'cap', [22, 8], 'd', 5, { c: 22e-9 });
    H.w('P1.b', 'C2.0');
    c.two('R2', 'res', [22, 8], 'r', 6, { r: 10000 });
    H.w('P1.wiper', [18, 13]);
    H.w([14, 13], 'U1.in-');
    c.two('C3', 'cap', [8, 20], 'r', 4, { c: 4.7e-9 });
    c.two('R3', 'res', [12, 20], 'r', 4, { r: 1500 });
    c.sym('P2', 'pot', [24, 20], 'r', { r: 100000, pos: 0.5 });
    H.w('R3.1', 'P2.a');
    c.two('R4', 'res', [26, 20], 'r', 4, { r: 1500 });
    c.two('C4', 'cap', [30, 20], 'r', 4, { c: 4.7e-9 });
    H.w('P2.wiper', [24, 13]);
    H.gnd('U1.in+');
    H.w('U1.out', [41, 14]); H.w([41, 8], [41, 20]);
    H.w('R2.1', [41, 8]); H.w('C4.1', [41, 20]);
    H.lab('VOUT', [41, 14]);
    H.pr('VIN', 'V1.0'); H.pr('VOUT', [41, 12]);
  });

  // ---- twin-T notch
  def({ slug: 'twin-t-notch-filter-50-hz-hum-remover', category: 'Audio', name: 'Twin-T notch filter that removes 50 Hz hum from an audio signal',
    description: "A twin-T network (two 31.6 kΩ resistors with a 200 nF capacitor to ground, two 100 nF capacitors with a 15.8 kΩ resistor to ground) followed by a unity-gain op-amp removes one narrow band of frequencies. It is tuned to 50.4 Hz and gives -49 dB at 50 Hz while a 1 kHz tone passes with only -0.2 dB. The source is a 0.5 V 1 kHz tone mixed with 0.5 V of 50 Hz mains hum and the output is the clean tone.",
    tags: ['notch', 'twin-t', 'hum', 'filter', 'op-amp'],
    sim: sim(0.06, 0.006, 1e-5, 1.5, { ac: { source: 'V2', fStart: 10, fStop: 10000, ppd: 40 } }) }, c => {
    const H = hand(c);
    c.sym('U1', 'opamp', [28, 10], 'r', {}, '3pin');
    c.two('V2', 'vsin', [4, 10], 'd', 4, { amp: 0.5, freq: 1000 });
    c.two('V1', 'vsin', [4, 14], 'd', 4, { amp: 0.5, freq: 50 }); H.gnd('V1.1');
    H.w('V2.0', [8, 10]); H.w([8, 6], [8, 16]); H.lab('VIN', [8, 10]);
    c.two('R1', 'res', [8, 6], 'r', 6, { r: 31600 });
    c.two('R2', 'res', [14, 6], 'r', 6, { r: 31600 });
    c.two('C3', 'cap', [14, 6], 'd', 4, { c: 200e-9 }); H.gnd('C3.1');
    c.two('C1', 'cap', [8, 16], 'r', 4, { c: 100e-9 });
    c.two('C2', 'cap', [12, 16], 'r', 4, { c: 100e-9 });
    c.two('R3', 'res', [12, 16], 'd', 4, { r: 15800 }); H.gnd('R3.1');
    H.w('R2.1', [22, 6], [22, 11], 'U1.in+'); H.w('C2.1', [22, 16], [22, 11]);
    H.w('U1.out', [33, 10], [33, 4], [24, 4], [24, 9], 'U1.in-');
    H.lab('VOUT', [33, 10]);
    H.pr('VIN', [8, 10]); H.tp('VOUT', [33, 8]);
  });

  // ---- class AB output stage
  const QN = { is: 1e-14, bf: 100, br: 1, vaf: 100, cje: 20e-12, cjc: 10e-12 };
  def({ slug: 'class-ab-complementary-emitter-follower-diode-bias', category: 'Audio', name: 'Class AB complementary emitter-follower output stage with diode bias',
    description: "Two complementary transistors share the load: the NPN follows the positive half of the signal and the PNP the negative half. Two diodes between their bases hold the bias voltage at two junction drops so that both conduct a little at all times, about 10 mA each here, and the dead zone of a plain class B stage disappears. A 1 V 1 kHz signal gives 0.88 V peak across an 8 Ω load. With 10 kΩ bias resistors the idle current falls to 1.2 mA and each transistor switches off near the zero crossing.",
    tags: ['class ab', 'push-pull', 'power amplifier', 'crossover distortion', 'bjt'],
    sim: sim(5e-3, 5e-4, 5e-6, 3, {}) }, c => {
    const H = hand(c);
    H.vsrc('VP', 'vdc', 4, 4, { v: 12 }, 'VP');
    c.two('VN', 'vdc', [4, 30], 'u', 4, { v: 12 }); H.gnd('VN.0'); H.lab('VN', 'VN.1');
    c.two('R1', 'res', [20, 6], 'd', 4, { r: 1000 }); H.lab('VP', 'R1.0');
    c.two('D1', 'diode', [20, 10], 'd', 4, {}, 'signal');
    c.two('D2', 'diode', [20, 18], 'd', 4, {}, 'signal');
    H.w('D1.1', 'D2.0');
    c.two('R2', 'res', [20, 22], 'd', 4, { r: 1000 }); H.lab('VN', 'R2.1');
    H.w('D2.1', 'R2.0');
    c.sym('Q1', 'npn', [24, 10], 'r', QN);
    c.sym('Q2', 'pnp', [24, 22], 'mx', QN);
    H.w('Q1.b', [20, 10]); H.w('Q2.b', [20, 22]);
    H.w('Q1.c', [25, 6]); H.lab('VP', [25, 6]);
    H.w('Q2.c', [25, 26]); H.lab('VN', [25, 26]);
    c.two('RE1', 'res', [25, 12], 'd', 4, { r: 0.47 });
    c.two('RE2', 'res', [25, 16], 'd', 4, { r: 0.47 });
    H.w('Q2.e', 'RE2.1');
    c.two('RL', 'res', [32, 16], 'd', 4, { r: 8 }); H.gnd('RL.1');
    H.w('RE1.1', [32, 16]);
    c.two('VS', 'vsin', [8, 16], 'd', 4, { amp: 1, freq: 1000 }); H.gnd('VS.1');
    c.two('C1', 'cap', [10, 16], 'r', 4, { c: 100e-6 });
    H.w('VS.0', 'C1.0'); H.w('C1.1', [20, 16]);
    H.lab('IN', [16, 16]);
    H.tp('OUT', [29, 16]); H.pr('VIN', 'VS.0');
    H.i('I Q1', 'RE1'); H.i('I Q2', 'RE2');
  });

  // ---- balanced line receiver
  def({ slug: 'balanced-line-receiver-difference-amplifier-hum-rejection', category: 'Audio', name: 'Balanced line receiver: a difference amplifier that cancels the hum picked up by the cable',
    description: "A balanced audio cable carries the signal as two opposite voltages (here +0.5 V and -0.5 V at 1 kHz) while hum from the surroundings, 1 V at 50 Hz, lands on both wires equally. A difference amplifier with four 10 kΩ resistors subtracts the two wires, so the signal appears with a gain of 1 (1 V peak at the output) and the hum cancels. With exact resistors the leftover hum is below 1 µV, and with R2 only 1 % high it is 5 mV.",
    tags: ['balanced line', 'difference amplifier', 'common mode', 'hum', 'op-amp'],
    sim: sim(0.06, 0.006, 1e-5, 2, {}) }, c => {
    const H = hand(c);
    c.sym('U1', 'opamp', [30, 12], 'mx', {}, '3pin');
    c.two('VA', 'vsin', [8, 6], 'd', 4, { amp: 0.5, freq: 1000 });
    c.two('VB', 'vsin', [12, 14], 'd', 4, { amp: 0.5, freq: 1000, phase: 180 });
    H.w('VA.1', [8, 18], 'VB.1');
    c.two('VCM', 'vsin', [10, 18], 'd', 4, { amp: 1, freq: 50 }); H.gnd('VCM.1');
    c.two('R1', 'res', [10, 6], 'r', 6, { r: 10000 }); H.w('VA.0', 'R1.0');
    c.two('R2', 'res', [20, 6], 'd', 4, { r: 10000 }); H.gnd('R2.1');
    H.w('R1.1', 'R2.0'); H.w('R2.0', [24, 6], [24, 11], 'U1.in+');
    c.two('R3', 'res', [14, 14], 'r', 6, { r: 10000 }); H.w('VB.0', 'R3.0');
    H.w('R3.1', [24, 14], [24, 13], 'U1.in-');
    c.two('R4', 'res', [24, 18], 'r', 6, { r: 10000 }); H.w([24, 14], [24, 18]);
    H.w('R4.1', [36, 18], [36, 12]); H.w('U1.out', [36, 12]);
    H.lab('VOUT', [36, 12]);
    H.tp('COLD', [12, 14]); H.tp('HOT', [8, 6]); H.pr('VOUT', [36, 14]); H.pr('CM', [8, 12]);
  });

  // ---- Zobel network
  def({ slug: 'zobel-network-flattens-loudspeaker-impedance', category: 'Audio', name: 'Zobel network that flattens the impedance a loudspeaker voice coil presents to the amplifier',
    description: "A loudspeaker is not a resistor: its voice coil inductance makes the impedance climb at high frequencies and the cone resonance makes a peak at 50 Hz. Here the voice coil is 6.5 Ω in series with 0.5 mH and the resonance is a parallel RLC, driven from an amplifier with 4 Ω output impedance. A Zobel network of 6.8 Ω and 10 µF across the terminals holds the load near 7 Ω above 300 Hz, so the level at the speaker stays within 0.25 dB from 300 Hz to 20 kHz instead of rising by 3.7 dB.",
    tags: ['zobel', 'loudspeaker', 'impedance', 'crossover', 'ac sweep'],
    sim: sim(5e-3, 5e-4, 5e-6, 2, { ac: { source: 'V1', fStart: 10, fStop: 100000, ppd: 40 } }) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vsin', 4, 8, { amp: 1, freq: 1000 }, 'AMP');
    c.two('RS', 'res', [6, 8], 'r', 4, { r: 4 }); H.w('V1.0', 'RS.0');
    c.two('RE', 'res', [10, 8], 'r', 4, { r: 6.5 });
    c.two('LE', 'ind', [14, 8], 'r', 4, { l: 0.5e-3 });
    c.two('RM', 'res', [18, 8], 'd', 4, { r: 40 }); H.gnd('RM.1');
    c.two('LM', 'ind', [22, 8], 'd', 4, { l: 40e-3 }); H.gnd('LM.1');
    c.two('CM', 'cap', [26, 8], 'd', 4, { c: 253e-6 }); H.gnd('CM.1');
    H.w('LE.1', [26, 8]);
    c.two('RZ', 'res', [10, 8], 'd', 4, { r: 6.8 });
    c.two('CZ', 'cap', [10, 12], 'd', 4, { c: 10e-6 }); H.gnd('CZ.1');
    H.pr('AMP', 'V1.0'); H.pr('SP', [10, 8]); c.vd('ISENSE', [6, 8], [10, 8]);
  });

  // ---- all-pass phase shifter
  def({ slug: 'all-pass-phase-shifter-op-amp-90-degrees', category: 'Audio', name: "All-pass phase shifter with one op-amp that delays a tone by 90 degrees at 1.59 kHz",
    description: "A first-order all-pass filter built from one op-amp and four parts: two 10 kΩ resistors in the inverting path, and a 10 kΩ resistor with a 10 nF capacitor in the non-inverting path. The gain is exactly 1 at every frequency but the phase falls from 0 degrees at low frequencies through -90 degrees at 1.59 kHz to -180 degrees at high frequencies. Phaser effects and phase-shift networks use several such stages.",
    tags: ['all-pass', 'phase shifter', 'op-amp', 'phaser'],
    sim: sim(4e-3, 4e-4, 5e-6, 2, { ac: { source: 'V1', fStart: 20, fStop: 20000, ppd: 40 } }) }, c => {
    const H = hand(c);
    c.sym('U1', 'opamp', [30, 12], 'r', {}, '3pin');
    H.vsrc('V1', 'vsin', 4, 12, { amp: 1, freq: 1590 }, 'VIN');
    H.w('V1.0', [8, 12]); H.w([8, 6], [8, 16]);
    c.two('R1', 'res', [10, 6], 'r', 6, { r: 10000 }); H.w([8, 6], 'R1.0');
    H.w('R1.1', [22, 6], [22, 11], 'U1.in-');
    H.w([22, 6], [22, 3]);
    c.two('R2', 'res', [22, 3], 'r', 6, { r: 10000 });
    H.w('R2.1', [36, 3], [36, 12]); H.w('U1.out', [36, 12]); H.lab('VOUT', [36, 12]);
    c.two('R3', 'res', [10, 16], 'r', 6, { r: 10000 }); H.w([8, 16], 'R3.0');
    H.w('R3.1', [22, 16], [22, 13], 'U1.in+');
    c.two('C1', 'cap', [22, 16], 'd', 4, { c: 10e-9 }); H.gnd('C1.1');
    H.pr('VOUT', [36, 8]);
  });

  // ---- guitar tone control
  def({ slug: 'guitar-pickup-volume-tone-controls-resonance-sweep', category: 'Audio', name: "Electric guitar pickup with volume and tone controls: the resonance peak and the tone roll-off",
    description: "A guitar pickup is a 2.5 H coil of 6 kΩ with the cable capacitance (500 pF) across it, so it resonates near 4 kHz. The volume pot (500 kΩ) loads that resonance and the tone pot (250 kΩ in series with 22 nF) bleeds the high frequencies to ground. With the tone control fully open the AC sweep shows a peak of +3.9 dB at 4.2 kHz, with the tone at 0.1 it rolls off from 1 kHz and the peak is gone.",
    tags: ['guitar', 'pickup', 'tone control', 'resonance', 'passive'],
    sim: sim(4e-3, 4e-4, 5e-6, 2, { ac: { source: 'V1', fStart: 20, fStop: 20000, ppd: 40 } }) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vsin', 4, 8, { amp: 0.1, freq: 1000 }, 'EMF');
    c.two('RP', 'res', [4, 8], 'r', 4, { r: 6000 });
    c.two('LP', 'ind', [8, 8], 'r', 4, { l: 2.5 });
    c.two('CC', 'cap', [12, 8], 'd', 4, { c: 500e-12 }); H.gnd('CC.1');
    c.sym('RT', 'pot', [18, 10], 'd', { r: 250000, pos: 1 });
    c.two('CT', 'cap', [18, 12], 'd', 4, { c: 22e-9 }); H.gnd('CT.1');
    c.sym('VR', 'pot', [24, 12], 'd', { r: 500000, pos: 0.1 });
    H.w('LP.1', 'RT.a'); H.w('RT.a', [24, 8], 'VR.a');
    H.w('RT.wiper', [20, 12], 'RT.b');
    H.gnd('VR.b');
    H.w('VR.wiper', [32, 12]); H.lab('OUT', [32, 12]);
    c.two('RIN', 'res', [32, 12], 'd', 4, { r: 1e6 }); H.gnd('RIN.1');
    H.pr('EMF', 'V1.0'); H.pr('PU', [12, 8]); H.pr('OUT', [30, 12]);
  });

  // ---- Linkwitz-Riley 4th-order subwoofer low-pass
  const sk = (c, H, id, X0) => {
    const o = (n) => id + n;
    c.sym(o('U'), 'opamp', [X0 + 17, 12], 'mx', {}, '3pin');
    c.two(o('RA'), 'res', [X0, 12], 'r', 6, { r: 14000 });
    c.two(o('RB'), 'res', [X0 + 6, 12], 'r', 6, { r: 14000 });
    c.two(o('C2'), 'cap', [X0 + 12, 12], 'd', 4, { c: 100e-9 }); H.gnd(o('C2') + '.1');
    H.w(o('RB') + '.1', [X0 + 12, 11], o('U') + '.in+');
    c.two(o('C1'), 'cap', [X0 + 6, 8], 'r', 4, { c: 200e-9 });
    H.w(o('RA') + '.1', o('C1') + '.0');
    H.w(o('C1') + '.1', [X0 + 24, 8], [X0 + 24, 12]);
    H.w(o('U') + '.in-', [X0 + 14, 18], [X0 + 24, 18], [X0 + 24, 12]);
  };
  def({ slug: 'linkwitz-riley-4th-order-active-low-pass-subwoofer-80hz', category: 'Audio', name: "Linkwitz-Riley fourth-order active low-pass filter for a subwoofer at 80 Hz",
    description: "Two unity-gain Sallen-Key stages in series, each a Butterworth second-order low-pass with 14 kΩ resistors and 100 nF and 200 nF capacitors, make a Linkwitz-Riley fourth-order filter at 80 Hz. Each stage alone is 3.0 dB down at 80 Hz, the two together 5.9 dB (the LR4 value of 6 dB). The response is flat within 0.5 dB up to 40 Hz and falls by 24 dB per octave: -24.5 dB at 160 Hz, -48 dB at 320 Hz and -72 dB at 640 Hz.",
    tags: ['linkwitz-riley', 'subwoofer', 'low-pass', 'sallen-key', 'crossover'],
    sim: sim(0.15, 0.015, 2e-4, 2, { ac: { source: 'V1', fStart: 10, fStop: 1000, ppd: 40 } }) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vsin', 4, 12, { amp: 1, freq: 40 }, 'VIN');
    H.w('V1.0', [8, 12]);
    sk(c, H, 'S1', 8);
    sk(c, H, 'S2', 32);
    H.w('S1U.out', 'S2RA.0');
    H.lab('VOUT', [56, 12]); H.w('S2U.out', [56, 12]);
    H.pr('VIN', 'V1.0'); H.tp('VMID', [32, 12]); H.tp('VOUT', [54, 12]);
  });
}
