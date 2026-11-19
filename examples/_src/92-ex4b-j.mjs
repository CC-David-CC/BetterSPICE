import { hand, sim, Q2N3904, cloneSheet } from './_ex4b.mjs';

// 0.9.0 examples run, agent EX4b, batch J: two discrete regulator variants cloned from existing hand-drawn sheets,
// a phase-shift network, a parallel resonant tank and an emitter bypass comparison.
export default function (def) {
  def({ slug: 'buck-voltage-mode-regulator-soft-start-reference-ramp', category: 'Discrete switching regulators', name: 'Voltage-mode buck regulator with a soft-start reference ramp: inductor inrush against start-up time',
    description: 'The P-channel voltage-mode buck regulator is started with its reference ramped from 0 to 2.5 V over 8 ms, which also ramps the output from 0 to 5 V. The output capacitor is charged gently, so the inductor current peaks at 1.40 A instead of the 1.55 A it reaches when the reference is applied in 3 ms, and the output overshoots by 0.13 V instead of 0.33 V. No line or load step is applied here.',
    tags: ['buck', 'soft start', 'voltage mode', 'inrush current', 'reference ramp'],
    sim: { dt: 2e-7, speed: 0.0005, vRange: 18, simulate: { stop: 0.012, maxStep: 2e-7 } } }, c => {
    cloneSheet(c, 'discrete-switching-regulators/buck-regulator-line-and-load-step.bsc', d => {
      for (const p of d.parts) {
        if (p.id === 'V1') p.p = { points: [[0, 12], [1, 12]] };
        if (p.id === 'VL') p.p = { points: [[0, 0], [1, 0]] };
        if (p.id === 'VREF') p.p = { points: [[0, 0], [0.008, 2.5], [1, 2.5]] };
      }
    });
  });

  def({ slug: 'flyback-peak-current-mode-line-step-rejection', category: 'Discrete switching regulators', name: 'Peak-current-mode flyback regulator under a 24 V to 36 V line step: the duty cycle drops from 22 to 14 percent at once',
    description: 'The 24 V to 5 V flyback regulator with a latch and a current comparator is hit with an input step from 24 V to 36 V at 8 ms. Because each cycle ends when the primary current reaches the level set by the error amplifier, the peak current stays at 1.06 A and the duty cycle falls at once from 22 percent to 14 percent. The output rises by 0.2 V while the integrator catches up and is back to 5.0 V after about 3 ms.',
    tags: ['flyback', 'peak current mode', 'line regulation', 'line step', 'latch'],
    sim: { dt: 2e-7, speed: 0.0005, vRange: 60, simulate: { stop: 0.012, maxStep: 2e-7 } } }, c => {
    cloneSheet(c, 'discrete-switching-regulators/flyback-peak-current-mode-sr-latch.bsc', d => {
      for (const p of d.parts) if (p.id === 'V1') { p.type = 'vpwl'; p.p = { points: [[0, 24], [0.008, 24], [0.00802, 36], [1, 36]] }; }
    });
  });

  def({ slug: 'rc-phase-shift-network-three-section-180-degrees-at-650hz', category: 'Filters', name: 'Three-section RC phase-shift network: 180 degrees of phase at 650 Hz with 29 dB of loss',
    description: 'Three high-pass RC sections of 10 nF and 10 kΩ in a row each add up to 90 degrees of phase lead. Together they reach exactly 180 degrees at f = 1 / (2π √6 R C) = 650 Hz, where the loaded network attenuates the signal by a factor of 29. An amplifier with a gain above 29 closes the loop to make the classic phase-shift oscillator.',
    tags: ['phase shift', 'rc network', 'oscillator', 'high-pass', 'ladder'],
    sim: sim(0.01, 5e-6, 1), ac: ['V1', 10, 20e3] }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 8], 'd', 4, { amp: 1, freq: 650 }); H.gnd('V1.1');
    const secs = [8, 12, 16];
    secs.forEach((x, i) => {
      c.two('C' + (i + 1), 'cap', [x, 8], 'r', 4, { c: 10e-9 }); c.two('R' + (i + 1), 'res', [x + 4, 8], 'd', 4, { r: 10e3 }); H.gnd('R' + (i + 1) + '.1');
    });
    H.w('V1.0', 'C1.0'); H.w('C1.1', 'C2.0'); H.w('C2.1', 'C3.0');
    H.tp('IN', [4, 8]); H.tp('N1', [12, 8]); H.tp('N2', [16, 8]); H.tp('OUT', [20, 8]);
  });

  def({ slug: 'parallel-resonant-tank-current-magnification-16khz', category: 'Basics', name: 'Parallel resonant tank at 16 kHz: the circulating current is 10 times the current drawn from the source',
    description: 'A 1 mH coil with 10 Ω of series resistance and a 100 nF capacitor form a parallel resonant circuit at 15.9 kHz, fed from a 1 V source through 10 kΩ. At resonance the tank impedance rises to about 1 kΩ and the source supplies only 91 µA, but 0.91 mA circulates between the coil and the capacitor, a magnification equal to the quality factor Q = 10.',
    tags: ['resonance', 'parallel rlc', 'q factor', 'tank circuit', 'current magnification'],
    sim: sim(0.002, 2e-7, 1.2), ac: ['V1', 1e3, 1e5] }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 8], 'd', 4, { amp: 1, freq: 15915 }); H.gnd('V1.1');
    c.two('RS', 'res', [8, 8], 'r', 4, { r: 10e3 }); H.w('V1.0', 'RS.0');
    c.two('L1', 'ind', [14, 8], 'd', 4, { l: 1e-3, dcr: 10 }); c.two('C1', 'cap', [18, 8], 'd', 4, { c: 100e-9 });
    H.gnd('L1.1'); H.gnd('C1.1'); H.w('RS.1', 'L1.0'); H.w('L1.0', 'C1.0');
    H.tp('TANK', [14, 8]); H.i('I source', 'RS'); H.i('I coil', 'L1'); H.i('I cap', 'C1');
  });

  def({ slug: 'common-emitter-emitter-bypass-capacitor-gain-and-low-frequency-corner', category: 'Transistor amplifiers', name: 'Emitter bypass capacitor: a common-emitter stage with and without 100 µF across the emitter resistor',
    description: 'Two identical common-emitter stages with a 1 kΩ collector resistor and 470 Ω in the emitter differ only in the bypass capacitor. Without it the emitter resistor feeds back almost all of the signal and the gain from a 1 kΩ source is only 1.9, about the ratio of the two resistors. With 100 µF across it the emitter is grounded for signals and the gain is 55, 35 dB, above a corner of 105 Hz where the capacitor stops being a short circuit.',
    tags: ['common emitter', 'bypass capacitor', 'emitter degeneration', 'gain', 'low-frequency response'],
    sim: sim(0.002, 2e-6, 1), ac: ['VA', 1, 1e6] }, c => {
    const H = hand(c);
    const stage = (tag, y, bypass) => {
      if (tag === 'A') { c.two('VA', 'vsin', [2, y + 6], 'd', 4, { amp: 0.001, freq: 1e3 }); H.gnd('VA.1'); H.lab('SIN', 'VA.0'); }
      c.two('RS' + tag, 'res', [4, y + 6], 'r', 4, { r: 1000 }); H.lab('SIN', 'RS' + tag + '.0'); if (tag === 'A') H.w('VA.0', 'RSA.0');
      c.two('CI' + tag, 'cap', [8, y + 6], 'r', 4, { c: 10e-6 }); H.w('RS' + tag + '.1', 'CI' + tag + '.0');
      c.two('R1' + tag, 'res', [12, y + 2], 'd', 4, { r: 68e3 }); H.lab('VCC', 'R1' + tag + '.0');
      c.two('R2' + tag, 'res', [12, y + 6], 'd', 4, { r: 12e3 }); H.gnd('R2' + tag + '.1');
      c.sym('Q' + tag, 'npn', [16, y + 6], 'r', Q2N3904); H.w('CI' + tag + '.1', 'Q' + tag + '.b');
      c.two('RC' + tag, 'res', [17, y], 'd', 4, { r: 1000 }); H.lab('VCC', 'RC' + tag + '.0'); H.w('RC' + tag + '.1', 'Q' + tag + '.c');
      c.two('RE' + tag, 'res', [17, y + 8], 'd', 4, { r: 470 }); H.gnd('RE' + tag + '.1');
      if (bypass) { c.two('CE' + tag, 'cap', [20, y + 8], 'd', 4, { c: 100e-6 }); H.gnd('CE' + tag + '.1'); H.w([17, y + 8], 'CE' + tag + '.0'); }
      H.w('Q' + tag + '.c', [22, y + 4]);
      H.tp('OUT ' + tag, [22, y + 4]);
    };
    stage('A', 4, true); stage('B', 26, false);
    c.two('VCCS', 'vdc', [30, 4], 'd', 4, { v: 12 }); H.gnd('VCCS.1'); H.lab('VCC', 'VCCS.0');
  });
}
