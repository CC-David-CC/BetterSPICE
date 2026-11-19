import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX4a, batch 6: RF circuits, hand-placed.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const QRF = { is: 6.734e-15, bf: 200, br: 0.7371, vaf: 74, cje: 4.5e-12, cjc: 3.6e-12 };
const SCH = { is: 1e-8, n: 1, rs: 0.5, cj0: 1e-12 };

export default function (def) {
  // ---- Colpitts oscillator
  def({ slug: 'colpitts-lc-oscillator-10mhz-bjt', category: 'RF', name: "Colpitts LC oscillator at 10 MHz with a bipolar transistor",
    description: "A transistor with a tank of L1 (2.2 µH) and two 220 pF capacitors in series (110 pF) oscillates at 1 / (2 pi sqrt(L C)) = 10.2 MHz. The capacitive divider C1 and C2 feeds part of the emitter signal back to the base. When the 9 V supply is applied at t = 0 the oscillation starts by itself, grows for about 15 µs and settles at 6.4 V peak to peak at the output with a frequency of 10.17 MHz.",
    tags: ['colpitts', 'lc oscillator', 'bjt', '10 mhz'],
    sim: sim(20e-6, 2e-6, 2e-9, 12, {}) }, c => {
    const H = hand(c);
    c.two('V1', 'vpwl', [4, 4], 'd', 4, { points: [[0, 0], [1e-6, 9], [10e-6, 9]] }); H.gnd('V1.1'); H.lab('VCC', 'V1.0');
    c.sym('Q1', 'npn', [20, 14], 'r', QRF);
    c.two('RB', 'res', [14, 6], 'd', 8, { r: 15000 }); H.lab('VCC', 'RB.0');
    c.two('R2', 'res', [14, 14], 'd', 4, { r: 10000 }); H.gnd('R2.1');
    H.w('RB.1', [18, 14]);
    c.two('CC', 'cap', [8, 14], 'r', 4, { c: 1e-9 }); H.w('CC.1', [14, 14]);
    c.two('L1', 'ind', [8, 14], 'd', 4, { l: 2.2e-6 }); H.gnd('L1.1');
    H.w('Q1.c', [21, 6]); H.lab('VCC', [21, 6]);
    H.w('Q1.e', [21, 18]);
    c.two('C2', 'cap', [21, 18], 'd', 4, { c: 220e-12 }); H.gnd('C2.1');
    c.two('RE', 'res', [25, 18], 'd', 4, { r: 2200 }); H.gnd('RE.1');
    H.w([21, 18], [25, 18]);
    c.two('C1', 'cap', [21, 18], 'l', 4, { c: 220e-12 }); H.w('C1.1', [17, 14]);
    c.two('CO', 'cap', [25, 18], 'r', 4, { c: 100e-12 });
    c.two('RL', 'res', [29, 18], 'd', 4, { r: 1000 }); H.gnd('RL.1');
    H.tp('VE', [23, 18]); H.tp('OUT', [29, 18]); H.tp('BASE', [16, 14]);
  });

  // ---- AM envelope detector
  def({ slug: 'am-envelope-detector-diode-rc-455khz', category: 'RF', name: "AM envelope detector with a diode and an RC filter, 455 kHz carrier",
    description: "An AM signal is a carrier with two sidebands. Here a 455 kHz carrier of 1 V and two sidebands of 0.2 V at 454 kHz and 456 kHz, three sources in series, make a carrier that is 40 percent modulated with a 1 kHz tone. A Schottky diode with a 10 kΩ and 2.2 nF filter follows the peaks, so DET moves between 0.31 V and 1.12 V, and a 1 µF capacitor removes the DC and leaves the 1 kHz tone at 0.83 V peak to peak.",
    tags: ['am', 'envelope detector', 'diode', 'demodulator'],
    sim: sim(3e-3, 3e-4, 2e-7, 4, {}) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 12], 'd', 4, { amp: 1, freq: 455e3 }); H.gnd('V1.1');
    c.two('V2', 'vsin', [4, 8], 'd', 4, { amp: 0.2, freq: 456e3 });
    c.two('V3', 'vsin', [4, 4], 'd', 4, { amp: 0.2, freq: 454e3 }); H.lab('RF', 'V3.0');
    c.two('D1', 'diode', [6, 4], 'r', 4, SCH, 'schottky'); H.w('V3.0', 'D1.0');
    H.w('D1.1', [22, 4]);
    c.two('R1', 'res', [14, 4], 'd', 4, { r: 10000 }); H.gnd('R1.1');
    c.two('C1', 'cap', [18, 4], 'd', 4, { c: 2.2e-9 }); H.gnd('C1.1');
    c.two('CC', 'cap', [22, 4], 'r', 4, { c: 1e-6 });
    c.two('RL', 'res', [26, 4], 'd', 4, { r: 100000 }); H.gnd('RL.1');
    H.pr('RF', 'V3.0'); H.tp('DET', [12, 4]); H.tp('AUDIO', [26, 4]);
  });

  // ---- 7th-order Butterworth low-pass
  def({ slug: 'butterworth-lc-low-pass-7th-order-100mhz-50-ohm', category: 'RF', name: "Seventh-order Butterworth LC low-pass filter for 100 MHz in a 50 ohm system",
    description: "A ladder of four capacitors (15, 56, 56, 15 pF) and three inductors (100, 160, 100 nH) between a 50 Ω source and a 50 Ω load forms a seventh-order Butterworth low-pass filter with its -3 dB point at 100 MHz. The passband is flat within 0.2 dB up to 80 MHz, and the response falls by 10.6 dB at 120 MHz, 42 dB at 200 MHz and 67 dB at 300 MHz below the passband. The 6.02 dB level at the load is the divider of the two 50 Ω resistors.",
    tags: ['butterworth', 'lc filter', 'low-pass', '50 ohm', 'harmonic filter'],
    sim: sim(1e-7, 1e-8, 1e-10, 2, { ac: { source: 'V1', fStart: 1e6, fStop: 1e9, ppd: 40 } }) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 8], 'd', 4, { amp: 1, freq: 50e6 }); H.gnd('V1.1');
    c.two('RS', 'res', [4, 8], 'r', 4, { r: 50 });
    c.two('C1', 'cap', [8, 8], 'd', 4, { c: 15e-12 }); H.gnd('C1.1');
    c.two('L2', 'ind', [8, 8], 'r', 6, { l: 100e-9 });
    c.two('C3', 'cap', [14, 8], 'd', 4, { c: 56e-12 }); H.gnd('C3.1');
    c.two('L4', 'ind', [14, 8], 'r', 6, { l: 160e-9 });
    c.two('C5', 'cap', [20, 8], 'd', 4, { c: 56e-12 }); H.gnd('C5.1');
    c.two('L6', 'ind', [20, 8], 'r', 6, { l: 100e-9 });
    c.two('C7', 'cap', [26, 8], 'd', 4, { c: 15e-12 }); H.gnd('C7.1');
    c.two('RL', 'res', [30, 8], 'd', 4, { r: 50 }); H.gnd('RL.1');
    H.w('L6.1', 'RL.0');
    H.pr('SRC', 'RS.0'); H.tp('LOAD', [28, 8]);
  });

  // ---- pi matching network
  def({ slug: 'pi-matching-network-10-to-50-ohm-13-56-mhz', category: 'RF', name: "Pi matching network that matches a 10 ohm amplifier output to a 50 ohm load at 13.56 MHz",
    description: "A power amplifier stage with an optimum load of 10 Ω must drive a 50 Ω antenna at 13.56 MHz. A pi network of 2.4 nF, 159 nH and 1.17 nF, designed for a loaded Q of 5, transforms the 50 Ω down to 10 Ω. At 13.56 MHz the source delivers all of its available power, which shows as +0.97 dB at the load above the divider level. The network is a low-pass filter too: the second harmonic at 27.12 MHz is 25 dB down and the third at 40.68 MHz 37 dB.",
    tags: ['pi network', 'impedance matching', '13.56 mhz', 'power amplifier'],
    sim: sim(1e-6, 1e-7, 2e-10, 2, { ac: { source: 'V1', fStart: 1e6, fStop: 100e6, ppd: 60 } }) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 8], 'd', 4, { amp: 1, freq: 13.56e6 }); H.gnd('V1.1');
    c.two('RS', 'res', [4, 8], 'r', 4, { r: 10 });
    c.two('C1', 'cap', [8, 8], 'd', 4, { c: 2.4e-9 }); H.gnd('C1.1');
    c.two('L1', 'ind', [8, 8], 'r', 6, { l: 159e-9 });
    c.two('C2', 'cap', [14, 8], 'd', 4, { c: 1.17e-9 }); H.gnd('C2.1');
    c.two('RL', 'res', [18, 8], 'd', 4, { r: 50 }); H.gnd('RL.1');
    H.w('L1.1', 'RL.0');
    H.pr('SRC', 'RS.0'); H.tp('LOAD', [16, 8]); H.tp('PA', [8, 8]);
  });

  // ---- RF limiter
  def({ slug: 'schottky-diode-rf-limiter-protects-receiver-input', category: 'RF', name: "Schottky diode RF limiter that protects a receiver input from a strong signal",
    description: "Two Schottky diodes in anti-parallel across a 50 Ω line limit the voltage at the input of a receiver to about 0.45 V peak, which is 3 dBm, however strong the signal is. A 10 MHz signal of 5 V peak behind 50 Ω, a very strong 24 dBm, is clipped to 0.45 V at the LNA. A weak signal of 0.2 V passes unchanged at 0.1 V and a signal of 1 V is already limited to 0.35 V.",
    tags: ['rf limiter', 'schottky', 'receiver protection', 'clamp'],
    sim: sim(4e-6, 4e-7, 5e-9, 8, {}) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 8], 'd', 4, { amp: 5, freq: 10e6 }); H.gnd('V1.1');
    c.two('RS', 'res', [4, 8], 'r', 4, { r: 50 });
    H.w('RS.1', [12, 8]);
    c.two('D1', 'diode', [12, 8], 'd', 4, SCH, 'schottky'); H.gnd('D1.1');
    c.two('D2', 'diode', [16, 12], 'u', 4, SCH, 'schottky'); H.gnd('D2.0'); H.w('D2.1', [12, 8], [16, 8]);
    c.two('RL', 'res', [20, 8], 'd', 4, { r: 50 }); H.gnd('RL.1');
    H.w([16, 8], [20, 8]);
    H.pr('SRC', 'RS.0'); H.tp('LNA', [18, 8]);
  });

  // ---- varactor-tuned tank
  def({ slug: 'varactor-tuned-lc-tank-voltage-controlled-resonance', category: 'RF', name: "Varactor-tuned LC tank: a DC voltage moves the resonance from 26 to 46 MHz",
    description: "A 1 µH inductor in parallel with a varactor diode (40 pF at 0 V) resonates where 1 / (2 pi sqrt(L C)) says. The varactor is reverse biased through a 100 kΩ resistor from the tuning voltage and coupled to the tank by a 1 nF capacitor, so the tuning voltage changes its capacitance and with it the resonant frequency. The AC sweep shows a peak at 25.7 MHz at 0 V, 33.5 MHz at 2 V, 39.8 MHz at 5 V and 46.0 MHz at 10 V.",
    tags: ['varactor', 'lc tank', 'voltage tuned', 'vco', 'resonance'],
    sim: sim(1e-6, 1e-7, 2e-10, 2, { ac: { source: 'V1', fStart: 10e6, fStop: 100e6, ppd: 100 } }) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 8], 'd', 4, { amp: 1, freq: 40e6 }); H.gnd('V1.1');
    c.two('RS', 'res', [4, 8], 'r', 6, { r: 10000 });
    H.w('RS.1', [18, 8]);
    c.two('L1', 'ind', [14, 8], 'd', 4, { l: 1e-6 }); H.gnd('L1.1');
    c.two('CB', 'cap', [18, 8], 'd', 4, { c: 1e-9 });
    c.two('DV', 'diode', [18, 16], 'u', 4, { cj0: 40e-12, bv: 30 }, 'varactor'); H.gnd('DV.0');
    H.w('CB.1', 'DV.1');
    c.two('RT', 'res', [18, 12], 'r', 6, { r: 100000 });
    H.vsrc('VT', 'vdc', 28, 10, { v: 2 }, 'VTUNE');
    H.w('RT.1', [26, 12], [26, 10]); H.lab('VTUNE', [26, 10]);
    H.pr('TANK', [14, 8]);
  });

  // ---- open stub notch
  def({ slug: 'transmission-line-open-stub-notch-filter-900mhz', category: 'RF', name: "Open transmission-line stub as a notch filter at 900 MHz",
    description: "A quarter-wave open stub across a 50 Ω line looks like a short circuit at its resonant frequency and so removes that frequency from the signal. Here a 55 mm ideal line (50 Ω, velocity factor 0.66) is a quarter wave at 900 MHz. The AC sweep shows a notch at 900 MHz that is more than 69 dB deep, 9.6 dB of attenuation at 800 MHz and 1.0 GHz, and a second notch at 2.7 GHz, where the stub is three quarters of a wavelength long. Elsewhere the level is the -6.02 dB of the two 50 Ω resistors.",
    tags: ['transmission line', 'open stub', 'notch filter', 'quarter wave', '900 mhz'],
    sim: sim(2e-8, 2e-9, 1e-11, 2, { ac: { source: 'V1', fStart: 50e6, fStop: 3e9, ppd: 100 } }) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 8], 'd', 4, { amp: 1, freq: 900e6 }); H.gnd('V1.1');
    c.two('RS', 'res', [4, 8], 'r', 4, { r: 50 });
    H.w('RS.1', [20, 8]);
    c.two('RL', 'res', [20, 8], 'd', 4, { r: 50 }); H.gnd('RL.1');
    c.sym('T1', 'tline', [13, 13], 'md', { len: 0.055, z0: 50, vf: 0.66 }, 'ideal');
    H.w('T1.a+', [12, 8]); H.gnd('T1.a-'); H.gnd('T1.b-');
    H.w('T1.b+', [12, 18], [8, 18]); c.add('TP1', 'tp', [[8, 18]], {}, 'pad');
    H.pr('SRC', 'RS.0'); H.tp('LOAD', [16, 8]);
  });
}
