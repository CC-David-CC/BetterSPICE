import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX1 round 3b, batch A (rf): SAW filters, attenuators, gain blocks, antennas, baluns, differential pairs.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });

export default function (def) {
  def({ slug: 'saw-433-mhz-transmitter-harmonic-filter-chip-antenna', category: 'RF', name: 'A 433.92 MHz transmitter: gain block, 3 dB pad, SAW filter and a chip antenna',
    description: 'The 433.92 MHz carrier of a key-fob transmitter leaves a gain block (12 dB, 50 Ω) through a 3 dB pad, a SAW band-pass filter (1.5 MHz wide, 2.5 dB loss) and into a chip antenna. The filter passes the carrier and removes the second harmonic at 867.84 MHz. The pad keeps the filter looking at a clean 50 Ω. An AC sweep from 300 MHz to 1.5 GHz shows the pass band and the harmonic rejection.',
    tags: ['saw', 'rfamp', 'attenuator', 'antenna', '433 MHz'],
    sim: { dt: 1e-11, speed: 1e-8, vRange: 2, simulate: { stop: 1.2e-6, maxStep: 1e-11 }, ac: { source: 'V1', fStart: 428e6, fStop: 440e6, ppd: 40000 } } }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 12], 'd', 4, { amp: 1, freq: 433.92e6 }); H.gnd('V1.1');
    c.two('RS', 'res', [8, 12], 'r', 5, { r: 50 }); H.w('V1.0', 'RS.0');
    c.sym('PA', 'rfamp', [20, 12], 'r', { gain_db: 12, f3db: 3e9, p1db: 20 });
    c.two('VB', 'vdc', [14, 4], 'd', 4, { v: 3.3 }); H.lab('VCC', 'VB.0'); H.gnd('VB.1');
    H.lab('VCC', 'PA.vcc'); H.gnd('PA.gnd');
    H.w('RS.1', 'PA.in');
    c.sym('AT', 'attenuator', [32, 12], 'r', { atten_db: 3 });
    H.w('PA.out', 'AT.in'); H.gnd('AT.gnd');
    c.sym('F1', 'saw', [44, 12], 'r', { f0: 433.92e6, bw: 1.5e6, il_db: 2.5 });
    H.w('AT.out', 'F1.in'); H.gnd('F1.gnd');
    c.sym('ANT', 'antenna', [49, 10], 'r', { r_rad: 50 }, 'chip');
    H.w('F1.out', 'ANT.feed'); H.gnd('ANT.gnd');
    H.pr('SRC', 'RS.0'); H.tp('PAIN', 'PA.in'); H.tp('PAOUT', 'PA.out'); H.tp('SAWIN', 'AT.out'); H.tp('FEED', 'F1.out');
  });

  def({ slug: 'ferrite-feedthrough-clean-supply-for-433-mhz-receiver-lna', category: 'RF', name: 'A ferrite bead and a feed-through capacitor keep switching noise off the supply of a 433 MHz LNA',
    description: 'The 3.3 V rail of a small radio board carries 200 mV peak to peak of 2 MHz noise from a switching converter. A 600 Ω ferrite bead and a 100 nF feed-through capacitor between the rail and the supply pin of the low-noise amplifier make a second-order low-pass filter with its corner at 0.5 MHz. The amplifier input is a 50 Ω antenna and its output is a 50 Ω load. The AC sweep shows the filter and the transient shows the noise at the supply pin.',
    tags: ['ferrite', 'cap3', 'rfamp', 'antenna', 'supply filter', 'emc'],
    sim: sim(6e-6, 6e-7, 5e-9, 4, { ac: { source: 'VN', fStart: 1e5, fStop: 1e9, ppd: 40 } }) }, c => {
    const H = hand(c);
    c.two('VN', 'vpulse', [4, 8], 'd', 4, { v1: 3.2, v2: 3.4, rise: 20e-9, fall: 20e-9, width: 230e-9, period: 500e-9 }); H.gnd('VN.1');
    c.two('FB1', 'ferrite', [8, 8], 'r', 5, { z100: 600, dcr: 0.15, irated: 0.5 }); H.w('VN.0', 'FB1.0');
    c.sym('C3', 'cap3', [20, 8], 'r', { c: 100e-9, l_thru: 2e-9, rdc: 0.01 });
    H.w('FB1.1', 'C3.in'); H.gnd('C3.gnd');
    c.two('CB', 'cap', [28, 8], 'd', 4, { c: 10e-6, esr: 3 }); H.gnd('CB.1');
    c.sym('PA', 'rfamp', [34, 14], 'r', { gain_db: 18, f3db: 3e9, p1db: 10, nf_db: 1.2, icc: 8e-3 });
    H.w('C3.out', [34, 8], 'PA.vcc'); H.gnd('PA.gnd');
    c.sym('ANT', 'antenna', [26, 12], 'r', { r_rad: 50 }, 'mono');
    H.w('ANT.feed', 'PA.in');
    c.two('RL', 'res', [42, 14], 'd', 4, { r: 50 }); H.w('PA.out', 'RL.0'); H.gnd('RL.1');
    H.tp('RAW', 'VN.0'); H.tp('NOISE', [15, 8]); H.tp('VCC', [31, 8]);
  });

  def({ slug: 'balun-1-1-half-wave-dipole-868-mhz-saw-pad-return-loss', category: 'RF', name: 'An 868 MHz half-wave dipole fed through a 1:1 balun, a SAW filter and a 3 dB pad',
    description: 'The coax from a 868 MHz transmitter is unbalanced, a half-wave dipole is balanced, and a 1:1 balun joins them. The dipole has 73 Ω radiation resistance, so it is a little mismatched to the 50 Ω line. The 3 dB pad ahead of the SAW filter (2 MHz wide, 2.5 dB loss) halves the reflection that the transmitter sees, measured in decibels. The AC sweep shows the pass band and the level of the reflection at the input.',
    tags: ['balun', 'antenna', 'dipole', 'saw', 'attenuator', 'return loss'],
    sim: { dt: 1e-11, speed: 1e-8, vRange: 2, simulate: { stop: 1e-6, maxStep: 1e-11 }, ac: { source: 'V1', fStart: 860e6, fStop: 876e6, ppd: 40000 } } }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 12], 'd', 4, { amp: 1, freq: 868e6 }); H.gnd('V1.1');
    c.two('RS', 'res', [8, 12], 'r', 5, { r: 50 }); H.w('V1.0', 'RS.0');
    c.sym('AT', 'attenuator', [20, 12], 'r', { atten_db: 3 });
    H.w('RS.1', 'AT.in'); H.gnd('AT.gnd');
    c.sym('F1', 'saw', [32, 12], 'r', { f0: 868e6, bw: 2e6, il_db: 2.5 });
    H.w('AT.out', 'F1.in'); H.gnd('F1.gnd');
    c.sym('BL', 'balun', [44, 12], 'r', {}, '1:1');
    H.w('F1.out', 'BL.unbal'); H.gnd('BL.gnd');
    c.sym('ANT', 'antenna', [53, 14], 'ml', { r_rad: 73 }, 'dipole');
    H.w('BL.bal+', [54, 11], 'ANT.feed+'); H.w('BL.bal-', [52, 13], 'ANT.feed-');
    c.two('RB', 'res', [50, 13], 'd', 4, { r: 1e6 }); H.gnd('RB.1');
    H.pr('SRC', 'RS.0'); H.tp('IN', [14, 12]); H.tp('SAWIN', [26, 12]); H.tp('SAWOUT', [38, 12]); H.tp('FEEDP', [50, 11]); c.vd('FEEDD', [50, 11], [49, 13]);
  });

  def({ slug: 'balun-1-2-twisted-pair-100-ohm-balanced-antenna-feed', category: 'RF', name: 'A 1:2 balun feeds a balanced 100 Ω antenna through 5 m of twisted pair',
    description: 'A 50 Ω transmitter feeds a balanced antenna of 100 Ω through 5 m of twisted pair. The 1:2 balun turns the unbalanced 50 Ω into a balanced 100 Ω, which is what the twisted pair carries (its differential impedance is about 100 Ω) and what the antenna presents. With every part at 100 Ω the line is matched and the voltage at the transmitter does not change with frequency. With a 200 Ω antenna the line shows standing waves.',
    tags: ['balun', 'tline_diff', 'antenna', 'twisted pair', 'matching'],
    sim: { dt: 1e-10, speed: 1e-8, vRange: 2, simulate: { stop: 2e-7, maxStep: 1e-10 }, ac: { source: 'V1', fStart: 1e7, fStop: 3e8, ppd: 200 } } }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 12], 'd', 4, { amp: 1, freq: 100e6 }); H.gnd('V1.1');
    c.two('RS', 'res', [8, 12], 'r', 5, { r: 50 }); H.w('V1.0', 'RS.0');
    c.sym('BL', 'balun', [22, 12], 'r', { lp: 5e-6 }, '1:2');
    H.w('RS.1', 'BL.unbal'); H.gnd('BL.gnd');
    c.two('RB', 'res', [29, 13], 'd', 4, { r: 1e6 }); H.gnd('RB.1');
    c.sym('T1', 'tline_diff', [36, 12], 'r', { len: 5 }, 'twisted');
    H.w('BL.bal+', 'T1.a1'); H.w('BL.bal-', 'T1.a2');
    H.w('T1.refa', 'T1.refb'); H.gnd('T1.refa');
    c.sym('ANT', 'antenna', [46, 13], 'ml', { r_rad: 100 }, 'dipole');
    H.w('T1.b1', [47, 11], 'ANT.feed+'); H.w('T1.b2', [45, 13], 'ANT.feed-');
    H.pr('SRC', 'RS.0'); H.tp('IN', [15, 12]); c.vd('LINEIN', [30, 11], [30, 13]); c.vd('LOAD', [43, 11], [43, 13]);
  });

  def({ slug: 'differential-microstrip-pair-100-ohm-termination-reflections', category: 'RF', name: 'A 100 Ω differential microstrip pair on FR-4: matched, then with the termination removed',
    description: 'Two 10 Ω CMOS drivers send a 1 V differential edge down a 20 cm edge-coupled microstrip pair on FR-4 (0.15 mm traces, 0.2 mm gap, 0.1 mm above the plane). The pair is about 100 Ω differential, and a 100 Ω resistor across the two traces ends it, so the edge arrives after 1.15 ns and nothing bounces. Take the resistor away and the far end overshoots to more than twice the final level and the pair rings.',
    tags: ['tline_diff', 'microstrip', 'differential pair', 'termination', 'signal integrity'],
    sim: sim(3e-8, 3e-9, 2e-11, 2, {}) }, c => {
    const H = hand(c);
    c.two('VP', 'vpulse', [4, 6], 'd', 4, { v1: 0, v2: 0.5, delay: 2e-9, rise: 2e-10, fall: 2e-10, width: 1e-8, period: 2e-8 }); H.gnd('VP.1');
    c.two('VN', 'vpulse', [4, 16], 'd', 4, { v1: 0.5, v2: 0, delay: 2e-9, rise: 2e-10, fall: 2e-10, width: 1e-8, period: 2e-8 }); H.gnd('VN.1');
    c.two('RP', 'res', [8, 6], 'r', 5, { r: 10 }); H.w('VP.0', 'RP.0');
    c.two('RN', 'res', [8, 16], 'r', 5, { r: 10 }); H.w('VN.0', 'RN.0');
    c.sym('T1', 'tline_diff', [26, 12], 'r', { len: 0.2, w: 0.15e-3, s: 0.2e-3, h: 0.1e-3, er: 4.2 }, 'microstrip');
    H.w('RP.1', [23, 6], 'T1.a1'); H.w('RN.1', [21, 16], [21, 13], 'T1.a2');
    H.w('T1.refa', 'T1.refb'); H.gnd('T1.refa');
    c.two('RT', 'res', [36, 11], 'd', 4, { r: 100 });
    H.w('T1.b1', 'RT.0'); H.w('T1.b2', [32, 13], [32, 15], 'RT.1');
    H.tp('A1', [23, 9]); H.tp('B1', [34, 11]); H.tp('B2', [32, 14]); c.vd('LINEIN', [23, 9], [21, 14]); c.vd('LOAD', [34, 11], [32, 14]);
  });

  def({ slug: 'vcxo-pull-against-reference-xor-phase-detector', category: 'RF', name: 'A voltage-controlled crystal oscillator pulled against a reference and an XOR phase detector',
    description: 'A 1 MHz reference oscillator and a 1 MHz voltage-controlled crystal oscillator (VCXO, 400 ppm pull range) go to an XOR gate and an RC filter. With the control voltage at mid-supply the two run at the same frequency and the filter output stays put. At 1 ms the control voltage steps to 5 V, the VCXO runs 400 Hz fast, the phase between the two drifts, and the filter output rises and falls as a triangle at the 400 Hz difference. This is the front end of a crystal phase-locked loop.',
    tags: ['xo', 'vcxo', 'phase detector', 'xor', 'crystal oscillator'],
    sim: sim(3.5e-3, 3.5e-4, 5e-8, 6, {}) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vdc', 4, 6, { v: 5 }, 'V5');
    c.sym('XR', 'xo', [18, 10], 'r', { freq: 1e6, startup: 1e-6, tr: 20e-9, idd: 1e-3 }, 'xo');
    H.lab('V5', 'XR.vdd'); H.lab('V5', 'XR.en'); H.gnd('XR.gnd');
    c.sym('XV', 'xo', [18, 24], 'r', { freq: 1e6, pull: 400, startup: 1e-6, tr: 20e-9, idd: 1e-3 }, 'vcxo');
    H.lab('V5', 'XV.vdd'); H.gnd('XV.gnd');
    c.two('VC', 'vpwl', [6, 22], 'd', 4, { points: [[0, 2.5], [1e-3, 2.5], [1.001e-3, 5], [3.5e-3, 5]] }); H.gnd('VC.1');
    H.w('VC.0', [14, 22], 'XV.vc');
    c.sym('G1', 'xor', [34, 17], 'r', {});
    H.w('XR.out', [28, 10], [28, 16], 'G1.in1'); H.w('XV.out', [28, 24], [28, 18], 'G1.in2');
    c.two('RF', 'res', [40, 17], 'r', 5, { r: 10000 }); H.w('G1.out', 'RF.0');
    c.two('CF', 'cap', [45, 17], 'd', 4, { c: 1e-9 }); H.w('RF.1', 'CF.0'); H.gnd('CF.1');
    H.tp('REF', 'XR.out'); H.tp('VCO', 'XV.out'); H.tp('XOR', 'G1.out'); H.tp('PD', 'CF.0'); H.pr('VC', 'VC.0');
  });
}
