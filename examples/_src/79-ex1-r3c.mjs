import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX1 round 3b, batch C (audio): audio power amplifier modules.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });

export default function (def) {
  def({ slug: 'class-d-btl-speaker-amplifier-li-ion-powered', category: 'Audio', name: 'A class D bridge-tied amplifier driving an 8 Ω speaker from a Li-ion cell',
    description: 'A class D bridge-tied-load (BTL) amplifier module powers an 8 Ω speaker from a 3.7 V Li-ion cell. The module has a gain of 12 V/V (21.6 dB), so a 1 kHz tone of 100 mV peak gives a 1.2 V peak across the speaker. Bridge drive swings both ends of the speaker in opposite directions, so the voltage across it can reach nearly twice that of a single-ended amplifier on the same cell. At 500 mV input the amplifier clips at the supply.',
    tags: ['audioamp', 'class d', 'btl', 'speaker', 'li-ion'],
    sim: sim(0.06, 0.006, 1e-5, 6, {}) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vdc', 4, 6, { v: 3.7 }, 'VBAT');
    c.two('CD', 'cap', [22, 5], 'd', 4, { c: 10e-6, esr: 0.05 }); H.lab('VBAT', 'CD.0'); H.gnd('CD.1');
    c.two('VIN', 'vsin', [4, 12], 'd', 4, { amp: 0.1, freq: 1000 }); H.gnd('VIN.1');
    c.two('CI1', 'cap', [8, 12], 'r', 4, { c: 1e-6 }); H.w('VIN.0', 'CI1.0');
    c.two('CI2', 'cap', [21, 14], 'r', 4, { c: 1e-6 }); H.gnd('CI2.0');
    c.sym('U1', 'audioamp', [30, 14], 'r', { gain: 12, rail: 0.3, iq: 4e-3 }, 'btl');
    H.w('CI1.1', 'U1.in+'); H.w('CI2.1', 'U1.in-');
    H.lab('VBAT', 'U1.vdd'); H.gnd('U1.gnd');
    H.lab('VBAT', 'U1.sd');
    c.two('SP', 'speaker', [40, 13], 'd', 4, { z: 8 });
    H.w('U1.out+', 'SP.0'); H.w('U1.out-', [36, 15], [36, 17], 'SP.1');
    H.tp('IN', [14, 12]); H.tp('OUTP', [37, 13]); H.tp('OUTN', [36, 16]);
    H.i('I speaker', 'SP'); H.i('I cell', 'VS');
  });

  def({ slug: 'headphone-amplifier-single-ended-output-coupling-capacitor', category: 'Audio', name: 'A single-ended headphone amplifier with an output coupling capacitor and its bass corner',
    description: 'A single-ended audio amplifier module with a gain of 4 runs from 5 V and drives 32 Ω headphones. Its output rests at half the supply, so a 220 µF capacitor keeps that DC voltage off the headphones. The capacitor and the 32 Ω load form a high-pass filter with a corner at 22.6 Hz, and the 1 µF input capacitor with the 20 kΩ input resistance of the module adds another at 8 Hz. An AC sweep from 5 Hz to 100 kHz shows both and a flat gain of 12 dB above them.',
    tags: ['audioamp', 'headphone', 'coupling capacitor', 'high-pass'],
    sim: sim(0.02, 0.002, 1e-5, 6, { ac: { source: 'VIN', fStart: 5, fStop: 1e5, ppd: 40 } }) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vdc', 4, 6, { v: 5 }, 'VCC');
    c.two('VIN', 'vsin', [4, 15], 'd', 4, { amp: 0.2, freq: 1000 }); H.gnd('VIN.1');
    c.two('CIN', 'cap', [8, 15], 'r', 4, { c: 1e-6 }); H.w('VIN.0', 'CIN.0');
    c.sym('U1', 'audioamp', [26, 16], 'r', { gain: 4, rail: 0.3, iq: 3e-3 }, 'se');
    H.w('CIN.1', 'U1.in'); H.lab('VCC', 'U1.vdd'); H.lab('VCC', 'U1.sd'); H.gnd('U1.gnd');
    c.two('CO', 'cap', [32, 16], 'r', 4, { c: 220e-6 }); H.w('U1.out', 'CO.0');
    c.two('HP', 'res', [40, 16], 'd', 4, { r: 32 }); H.w('CO.1', 'HP.0'); H.gnd('HP.1');
    H.tp('IN', [16, 15]); H.tp('OUT', [30, 16]); H.tp('HEAD', [38, 16]);
    H.i('I head', 'HP');
  });

  def({ slug: 'p-channel-jfet-voltage-controlled-attenuator-volume', category: 'Audio', name: 'A P-channel JFET as a voltage-controlled resistor: an electronic volume control',
    description: 'A P-channel JFET with its source at ground acts as a resistor from the signal line to ground, and the voltage on its gate sets that resistance, from about 250 Ω at 0 V to an open circuit above 2 V. With a 10 kΩ series resistor it is an attenuator with a control voltage, as in the volume and compressor circuits of audio gear. A 1 kHz tone of 100 mV and a gate ramp from 0 V to 3 V over 100 ms take the output from 2.5 mV, 32 dB down, to the full 100 mV at 2.1 V on the gate and above.',
    tags: ['pjf', 'jfet', 'voltage-controlled resistor', 'attenuator', 'volume control'],
    sim: sim(0.1, 0.01, 2e-5, 1, {}) }, c => {
    const H = hand(c);
    c.two('VIN', 'vsin', [4, 12], 'd', 4, { amp: 0.1, freq: 1000 }); H.gnd('VIN.1');
    c.two('R1', 'res', [8, 12], 'r', 10, { r: 10000 }); H.w('VIN.0', 'R1.0');
    c.sym('J1', 'pjf', [26, 14], 'r', { vto: 2, beta: 1e-3 });
    H.w('R1.1', 'J1.d'); H.gnd('J1.s');
    c.two('VC', 'vpwl', [10, 22], 'd', 4, { points: [[0, 0], [0.1, 3]] }); H.gnd('VC.1');
    H.w('VC.0', [24, 22], [24, 14], 'J1.g');
    c.sym('U1', 'opamp', [38, 13], 'r', {});
    H.w('J1.d', [29, 12], [29, 14], 'U1.in+');
    H.w('U1.out', [43, 13], [43, 9], [33, 9], [33, 12], 'U1.in-');
    c.two('RO', 'res', [45, 13], 'd', 4, { r: 10000 }); H.w([43, 13], 'RO.0'); H.gnd('RO.1');
    H.tp('X', [24, 12]); H.tp('VC', [14, 22]); H.tp('OUT', 'U1.out');
  });
}
