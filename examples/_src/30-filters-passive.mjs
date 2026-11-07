import { sch, SIM, TAU, twoTone, OP, eng } from './_k.mjs';

export default function (def) {
  const cat = 'Filters';

  def({ slug: 'rl-low-pass', category: cat, name: 'RL low-pass, 10 kHz',
    description: 'L1 in series, R1 across the output: fc = R/(2πL) = 10 kHz. The 100 kHz hash on the 1 kHz signal drops to a tenth while the signal passes; the inductor current stays smooth.',
    ac: ['V1', 100, 1e7], sim: SIM(1e-7, 2.5e-3, 2) }, c => {
    const S = sch(c);
    twoTone(S, 'IN', 0, 0, 1000, 1, 100000, 0.5);
    S.L('L1', 'IN', 'OUT', 1 / (TAU * 10000) * 1000, 1, 0);
    S.R('R1', 'OUT', 0, 1000, 2, 0, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'rl-high-pass', category: cat, name: 'RL high-pass, 10 kHz',
    description: 'R1 in series, L1 to ground: fc = R/(2πL) = 10 kHz. The inductor shorts the 1 kHz component to ground and passes the 100 kHz one.',
    ac: ['V1', 100, 1e7], sim: SIM(1e-7, 2.5e-3, 2) }, c => {
    const S = sch(c);
    twoTone(S, 'IN', 0, 0, 1000, 1, 100000, 0.5);
    S.R('R1', 'IN', 'OUT', 1000, 1, 0);
    S.L('L1', 'OUT', 0, 1 / (TAU * 10000) * 1000, 2, 0, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'rc-ladder-3rd-order', category: cat, name: 'Three-stage RC ladder low-pass',
    description: 'Three cascaded RC sections (1 kΩ / 100 nF) roll off at about −60 dB/decade. The 200 Hz tone passes with some loss, the 20 kHz tone is almost gone; compare with the single RC low-pass.',
    ac: ['V1', 1, 1e6], sim: SIM(1e-6, 0.02, 2) }, c => {
    const S = sch(c, { W: 12 });
    twoTone(S, 'IN', 0, 0, 200, 1, 20000, 0.3);
    S.R('R1', 'IN', 'A', 1000, 1, 0); S.C('C1', 'A', 0, 100e-9, 1.5, 1, 'v');
    S.R('R2', 'A', 'B', 1000, 2, 0); S.C('C2', 'B', 0, 100e-9, 2.5, 1, 'v');
    S.R('R3', 'B', 'OUT', 1000, 3, 0); S.C('C3', 'OUT', 0, 100e-9, 3.5, 1, 'v');
    S.v('V in', 'IN').v('V A', 'A').v('V B', 'B').v('V out', 'OUT');
  });

  def({ slug: 'lc-butterworth-low-pass-3', category: cat, name: 'LC Butterworth low-pass, 3rd order, 1 MHz',
    description: 'Doubly terminated 50 Ω π filter: C1 = C3 = 3.18 nF, L2 = 15.9 µH (g = 1, 2, 1). Flat to 1 MHz (−6 dB in the middle of a matched divider), then −60 dB/decade. 500 kHz passes, 5 MHz is removed.',
    ac: ['V1', 1e4, 1e8], sim: SIM(1e-9, 2e-5, 1) }, c => {
    const S = sch(c);
    const w = TAU * 1e6;
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 500e3 }, 0, 0);
    S.V('V2', 'vsin', 'SRC2', 'SRC', { amp: 0.5, freq: 5e6 }, 0, -1);
    S.R('RS', 'SRC2', 'IN', 50, 1, 0);
    S.C('C1', 'IN', 0, 1 / (w * 50), 1.5, 1, 'v');
    S.L('L2', 'IN', 'OUT', 2 * 50 / w, 2, 0);
    S.C('C3', 'OUT', 0, 1 / (w * 50), 2.5, 1, 'v');
    S.R('RL', 'OUT', 0, 50, 3, 1, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'lc-chebyshev-low-pass-5', category: cat, name: 'LC Chebyshev low-pass, 5th order, 0.5 dB ripple',
    description: 'Fifth-order 0.5 dB Chebyshev between 50 Ω ends with a 1 MHz ripple edge (C = 5.43 / 8.09 / 5.43 nF, L = 9.79 µH twice). Steeper than a Butterworth of the same order, at the price of passband ripple.',
    ac: ['V1', 1e5, 1e8], sim: SIM(1e-9, 2e-5, 1) }, c => {
    const S = sch(c, { W: 12 });
    const w = TAU * 1e6, g = [1.7058, 1.2296, 2.5408, 1.2296, 1.7058];
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 700e3 }, 0, 0);
    S.V('V2', 'vsin', 'SRC2', 'SRC', { amp: 0.5, freq: 3e6 }, 0, -1);
    S.R('RS', 'SRC2', 'N0', 50, 1, 0);
    S.C('C1', 'N0', 0, g[0] / (w * 50), 1.5, 1, 'v');
    S.L('L2', 'N0', 'N1', g[1] * 50 / w, 2, 0);
    S.C('C3', 'N1', 0, g[2] / (w * 50), 2.5, 1, 'v');
    S.L('L4', 'N1', 'N2', g[3] * 50 / w, 3, 0);
    S.C('C5', 'N2', 0, g[4] / (w * 50), 3.5, 1, 'v');
    S.R('RL', 'N2', 0, 50, 4.5, 1, 'v');
    S.v('V in', 'N0').v('V out', 'N2');
  });

  def({ slug: 'lc-high-pass-3', category: cat, name: 'LC high-pass, 3rd order, 1 MHz',
    description: 'The Butterworth low-pass turned inside out: shunt inductors (7.96 µH) and a series capacitor (1.59 nF) between 50 Ω ends. 100 kHz is blocked, 5 MHz goes through.',
    ac: ['V1', 1e4, 1e8], sim: SIM(1e-9, 2e-5, 1) }, c => {
    const S = sch(c);
    const w = TAU * 1e6;
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 5e6 }, 0, 0);
    S.V('V2', 'vsin', 'SRC2', 'SRC', { amp: 0.5, freq: 100e3 }, 0, -1);
    S.R('RS', 'SRC2', 'IN', 50, 1, 0);
    S.L('L1', 'IN', 0, 50 / w, 1.5, 1, 'v');
    S.C('C2', 'IN', 'OUT', 1 / (w * 100), 2, 0);
    S.L('L3', 'OUT', 0, 50 / w, 2.5, 1, 'v');
    S.R('RL', 'OUT', 0, 50, 3, 1, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'lc-double-tuned-band-pass', category: cat, name: 'Double-tuned band-pass, 1 MHz',
    description: 'Two parallel LC tanks (10 µH / 2.53 nF, f0 = 1 MHz) coupled by a 100 pF capacitor, as in an IF stage. The coupling sets the bandwidth; the 1 MHz carrier passes while 300 kHz and 3 MHz are rejected.',
    ac: ['V1', 1e5, 1e7], sim: SIM(2e-9, 3e-5, 1) }, c => {
    const S = sch(c, { W: 12 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 1e6 }, 0, 0);
    S.V('V2', 'vsin', 'SRC2', 'SRC', { amp: 1, freq: 300e3 }, 0, -1);
    S.R('RS', 'SRC2', 'T1', 5000, 1, 0);
    S.L('L1', 'T1', 0, 10e-6, 1.5, 1, 'v');
    S.C('C1', 'T1', 0, 2.533e-9, 2, 1, 'v');
    S.C('CC', 'T1', 'T2', 100e-12, 2.5, 0);
    S.L('L2', 'T2', 0, 10e-6, 3, 1, 'v');
    S.C('C2', 'T2', 0, 2.533e-9, 3.5, 1, 'v');
    S.R('RL', 'T2', 0, 5000, 4, 1, 'v');
    S.v('V in', 'T1').v('V out', 'T2');
  });

  def({ slug: 'lc-wave-trap', category: cat, name: 'Series LC wave trap, 1 MHz notch',
    description: 'A series LC branch (L1 = 10 µH, C1 = 2.53 nF) is a short at resonance, so it drains the 1 MHz interferer to ground through R1 while 100 kHz passes. Detune the trap by editing C1.',
    ac: ['V1', 1e5, 1e7], sim: SIM(2e-9, 3e-5, 1) }, c => {
    const S = sch(c);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 100e3 }, 0, 0);
    S.V('V2', 'vsin', 'IN', 'SRC', { amp: 1, freq: 1e6 }, 0, -1);
    S.R('R1', 'IN', 'OUT', 1000, 1, 0);
    S.L('L1', 'OUT', 'TRAP', 10e-6, 2, 0, 'v');
    S.C('C1', 'TRAP', 0, 2.533e-9, 2, 1.5, 'v');
    S.R('RL', 'OUT', 0, 100000, 3, 0, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  // second-order unity-gain Sallen-Key with equal resistors: C1 (feedback) = 2Q/(w0 R), C2 (to ground) = 1/(2Q w0 R)
  const skLP = (S, id, inn, out, f0, Q, R, col, row) => {
    const w0 = TAU * f0, c1 = 2 * Q / (w0 * R), c2 = 1 / (2 * Q * w0 * R);
    S.R(id + 'a', inn, id + 'A', R, col, row);
    S.R(id + 'b', id + 'A', id + 'B', R, col + 1, row);
    S.C(id + 'c1', id + 'A', out, c1, col + 1.5, row - 1);
    S.C(id + 'c2', id + 'B', 0, c2, col + 1.5, row + 1, 'v');
    S.p('U' + id, 'opamp', col + 2.5, row, 'r', [id + 'B', out, out], OP, '3pin');
  };

  def({ slug: 'sallen-key-bessel-low-pass', category: cat, name: 'Sallen-Key Bessel low-pass, 1 kHz',
    description: 'A 2nd-order unity-gain Sallen-Key tuned for Bessel response (Q = 0.577, −3 dB at 1 kHz): R = 10 kΩ, Kc1 = 14.4 nF, Kc2 = 10.8 nF. It trades roll-off steepness for the flattest group delay: a square wave passes with almost no overshoot.',
    ac: ['V1', 10, 1e5], sim: SIM(5e-6, 0.01, 1) }, c => {
    const S = sch(c, { W: 12 });
    S.V('V1', 'vsquare', 'IN', 0, { vlo: -0.5, vhi: 0.5, freq: 200 }, 0, 0);
    const f0 = 1000 * 1.2736;
    skLP(S, 'K', 'IN', 'OUT', f0, 0.5773, 10000, 1, 0);
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'sallen-key-chebyshev-low-pass', category: cat, name: 'Sallen-Key Chebyshev low-pass, 1 dB ripple',
    description: 'A 2nd-order Chebyshev (1 dB ripple, f0 = 1.05 kHz, Q = 0.957) with equal 10 kΩ resistors. Sharper knee than a Butterworth, with about 1 dB of ripple and visible overshoot on the square wave.',
    ac: ['V1', 10, 1e5], sim: SIM(5e-6, 0.01, 1) }, c => {
    const S = sch(c, { W: 12 });
    S.V('V1', 'vsquare', 'IN', 0, { vlo: -0.5, vhi: 0.5, freq: 200 }, 0, 0);
    skLP(S, 'K', 'IN', 'OUT', 1050, 0.9565, 10000, 1, 0);
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'sallen-key-butterworth-4th-order', category: cat, name: 'Butterworth low-pass, 4th order (two Sallen-Key stages)',
    description: 'Two cascaded unity-gain Sallen-Key sections with Q = 0.541 and 1.307 give a 4th-order Butterworth at 1 kHz: −80 dB/decade. The 300 Hz tone passes, the 10 kHz tone drops by about 80 dB.',
    ac: ['V1', 10, 1e5], sim: SIM(2e-6, 0.02, 1) }, c => {
    const S = sch(c, { W: 12 });
    twoTone(S, 'IN', 0, 0, 300, 1, 10000, 0.3);
    skLP(S, 'K', 'IN', 'MID', 1000, 0.5412, 10000, 1, 0);
    skLP(S, 'M', 'MID', 'OUT', 1000, 1.3066, 10000, 4.5, 0);
    S.v('V in', 'IN').v('V mid', 'MID').v('V out', 'OUT');
  });

  def({ slug: 'sallen-key-high-pass', category: cat, name: 'Sallen-Key high-pass, 1 kHz Butterworth',
    description: 'The dual of the low-pass: C1 = C2 = 10 nF, R1 = 11.25 kΩ (feedback) and R2 = 22.5 kΩ (to ground) give Q = 0.707 at 1 kHz. A 100 Hz hum is removed, a 5 kHz tone passes unchanged.',
    ac: ['V1', 10, 1e5], sim: SIM(2e-6, 0.03, 1) }, c => {
    const S = sch(c, { W: 12 });
    twoTone(S, 'IN', 0, 0, 100, 1, 5000, 0.5);
    S.C('C1', 'IN', 'A', 10e-9, 1, 0);
    S.C('C2', 'A', 'B', 10e-9, 2, 0);
    S.R('R1', 'A', 'OUT', 11250, 2.5, -1);
    S.R('R2', 'B', 0, 22500, 2.5, 1, 'v');
    S.p('U1', 'opamp', 3.5, 0, 'r', ['B', 'OUT', 'OUT'], OP, '3pin');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'mfb-low-pass', category: cat, name: 'Multiple-feedback low-pass, 1 kHz Butterworth',
    description: 'Inverting MFB (Rauch) low-pass with unity gain: R1 = R2 = R3 = 10 kΩ, C2 = 33.8 nF (to ground), C1 = 7.5 nF (feedback) (Q = 0.707). The output is the inverted, filtered input; with the same part count as a Sallen-Key it is less sensitive to the op-amp.',
    ac: ['V1', 10, 1e5], sim: SIM(2e-6, 0.02, 1) }, c => {
    const S = sch(c, { W: 12 });
    twoTone(S, 'IN', 0, 0, 300, 1, 10000, 0.3);
    const R = 10000, w0 = TAU * 1000, Q = 0.7071;
    const c2 = 3 * Q / (w0 * R), c1 = 1 / (w0 * w0 * R * R * c2);
    S.R('R1', 'IN', 'A', R, 1, 0);
    S.C('C2', 'A', 0, c2, 1.5, 1, 'v');
    S.R('R3', 'A', 'B', R, 2, 0);
    S.R('R2', 'A', 'OUT', R, 2.5, -1.4);
    S.C('C1', 'B', 'OUT', c1, 3.5, -1.4);
    S.p('U1', 'opamp', 3.5, 0, 'r', [0, 'B', 'OUT'], OP, '3pin');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'state-variable-filter', category: cat, name: 'State-variable filter: high-pass, band-pass and low-pass at once',
    description: 'Three op-amps (summer + two integrators, R = 15.9 kΩ, C = 10 nF) give simultaneous high-pass, band-pass and low-pass outputs at f0 = 1 kHz; the divider Ra/Rb sets Q = 1/(3β) = 10. A 1 kHz sine at resonance builds up (gain Q = 10 at the band-pass and low-pass outputs) over a few cycles.',
    ac: ['V1', 10, 1e5], sim: SIM(2e-6, 0.02, 2) }, c => {
    const S = sch(c, { W: 13, H: 14 });
    const R = 15915;
    S.V('V1', 'vsin', 'IN', 0, { amp: 0.1, freq: 1000 }, 0, 0);
    S.R('R1', 'IN', 'S', 10000, 1, 0);
    S.R('R2', 'LP', 'S', 10000, 1, -1);
    S.R('RF', 'HP', 'S', 10000, 2, -1);
    S.R('RA', 'BP', 'PL', 29000, 1.5, 1.2, 'h');
    S.R('RB', 'PL', 0, 1000, 2.3, 1.2, 'v');
    S.p('U1', 'opamp', 3, 0, 'r', ['PL', 'S', 'HP'], OP, '3pin');
    S.R('R3', 'HP', 'I1', R, 4, 0);
    S.C('C1', 'I1', 'BP', 10e-9, 5, -1);
    S.p('U2', 'opamp', 5, 0, 'r', [0, 'I1', 'BP'], OP, '3pin');
    S.R('R4', 'BP', 'I2', R, 6.2, 0);
    S.C('C2', 'I2', 'LP', 10e-9, 7.2, -1);
    S.p('U3', 'opamp', 7.2, 0, 'r', [0, 'I2', 'LP'], OP, '3pin');
    S.v('V in', 'IN').v('V hp', 'HP').v('V bp', 'BP').v('V lp', 'LP');
  });

  def({ slug: 'tow-thomas-biquad', category: cat, name: 'Tow-Thomas biquad band-pass, Q = 10',
    description: 'A lossy integrator, an integrator and an inverter in a loop (R = 15.9 kΩ, C = 10 nF, Rq = 159 kΩ): f0 = 1 kHz, Q = Rq/R = 10. Excite it with a 1 kHz sine and the band-pass output builds up over about Q cycles; the low-pass node follows 90° behind.',
    ac: ['V1', 10, 1e5], sim: SIM(2e-6, 0.03, 4) }, c => {
    const S = sch(c, { W: 13, H: 14 });
    const R = 15915;
    S.V('V1', 'vsin', 'IN', 0, { amp: 0.2, freq: 1000 }, 0, 0);
    S.R('R1', 'IN', 'S1', R, 1, 0);
    S.R('R2', 'INV', 'S1', R, 1.5, -1.4);
    S.R('RQ', 'S1', 'BP', 159000, 2.7, -1.4);
    S.C('C1', 'S1', 'BP', 10e-9, 2.7, -2.4);
    S.p('U1', 'opamp', 3, 0, 'r', [0, 'S1', 'BP'], OP, '3pin');
    S.R('R3', 'BP', 'S2', R, 4.2, 0);
    S.C('C2', 'S2', 'LPN', 10e-9, 5.2, -1.2);
    S.p('U2', 'opamp', 5.2, 0, 'r', [0, 'S2', 'LPN'], OP, '3pin');
    S.R('R4', 'LPN', 'S3', 10000, 6.4, 0);
    S.R('R5', 'S3', 'INV', 10000, 7.6, 0);
    S.p('U3', 'opamp', 7.6, 1.6, 'r', [0, 'S3', 'INV'], OP, '3pin');
    S.v('V in', 'IN').v('V bp', 'BP').v('V lp', 'LPN');
  });

  def({ slug: 'all-pass-first-order', category: cat, name: 'First-order all-pass phase shifter',
    description: 'R1 = R2 and C1 = 16 nF with R = 10 kΩ: unity gain at every frequency, phase falling from 0° to −180°, −90° at 1/(2πRC) = 1 kHz. V out lags V in by a quarter period; change R3 (the pot) to slide the phase.',
    ac: ['V1', 10, 1e5], sim: SIM(2e-6, 0.01, 1.5) }, c => {
    const S = sch(c, { W: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 1, freq: 1000 }, 0, 0);
    S.R('R3', 'IN', 'P', 10000, 1, 0);
    S.C('C1', 'P', 0, 15.9e-9, 1.5, 1, 'v');
    S.R('R1', 'IN', 'N', 10000, 1, -1.4);
    S.R('R2', 'N', 'OUT', 10000, 2.2, -1.4);
    S.p('U1', 'opamp', 3, 0, 'r', ['P', 'N', 'OUT'], OP, '3pin');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'speaker-crossover-2nd-order', category: cat, name: 'Two-way loudspeaker crossover, 2 kHz',
    description: 'Passive 2nd-order Butterworth crossover for 8 Ω drivers: woofer L = 0.90 mH + C = 7.03 µF, tweeter C = 7.03 µF + L = 0.90 mH (the same pair: both sections have Q = R / (ω0 L) = 0.707). A 500 Hz and an 8 kHz tone are sent to the right driver; the woofer gets the bass, the tweeter the treble.',
    ac: ['V1', 20, 2e5], sim: SIM(1e-6, 0.01, 2) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    twoTone(S, 'IN', 0, 0, 500, 1, 8000, 1);
    S.L('LW', 'IN', 'W', 0.9e-3, 1.5, -1);
    S.C('CW', 'W', 0, 7.03e-6, 2, 0.2, 'v');
    S.R('RW', 'W', 0, 8, 2.8, 0.2, 'v');
    S.C('CT', 'IN', 'T', 7.03e-6, 1.5, 2);
    S.L('LT', 'T', 0, 0.9e-3, 2, 3.2, 'v');
    S.R('RT', 'T', 0, 8, 2.8, 3.2, 'v');
    S.v('V in', 'IN').v('V woofer', 'W').v('V tweeter', 'T');
  });

  def({ slug: 'lc-pi-filter-supply-ripple', category: cat, name: 'CLC pi filter on a 12 V rail',
    description: 'C1 = 100 µF, L1 = 100 µH and C2 = 100 µF clean a 12 V rail carrying 1 V of 20 kHz switching ripple behind a 0.3 Ω source resistance RS (resonance near 1.6 kHz, far below the ripple). RD (4 Ω across L1) damps the inductor: the 1.6 kHz peak is 3.1 dB instead of 6.1 dB without it (RD of 100 Ω, as in an earlier version, changed nothing: the L1 / C2 resonance has Q = RD / sqrt(L / C) = 100), while the ripple still falls by about 40 dB (hand: L1 || RD about 4 Ω against the 0.13 Ω of C2 and its ESR at 20 kHz, with C1 and RS ahead).',
    ac: ['V2', 100, 1e6], sim: SIM(2e-7, 2e-3, 14) }, c => {
    const S = sch(c, { W: 13 });
    S.V('V1', 'vdc', 'RAW0', 0, { v: 12 }, 0, 0);
    S.V('V2', 'vsin', 'SRC', 'RAW0', { amp: 0.5, freq: 20000 }, 0, -1);
    S.R('RS', 'SRC', 'RAW', 0.3, 1, -2.2);
    S.C('C1', 'RAW', 0, 100e-6, 1.2, 1, 'v', { esr: 0.1 });
    S.L('L1', 'RAW', 'X', 100e-6, 2, 0, 'h', { dcr: 0.05 });
    S.R('RD', 'RAW', 'X', 4, 2, -1.2);
    S.C('C2', 'X', 0, 100e-6, 3, 1, 'v', { esr: 0.1 });
    S.R('RL', 'X', 0, 24, 4, 1, 'v');
    S.v('V raw', 'RAW').v('V filtered', 'X');
  });

  def({ slug: 'scope-probe-compensation', category: cat, name: 'Scope probe 10x compensation: over, under and correct',
    description: 'A 10x probe is a 9 MΩ / 1 MΩ divider; the scope input adds about 120 pF. Only when R1·C1 = R2·C2 (C1 = 13.3 pF) does the square wave arrive undistorted: 5 pF rounds the edge (under-compensated), 30 pF gives a spike (over-compensated).',
    sim: SIM(2e-6, 4e-3, 1, undefined, {}) }, c => {
    const S = sch(c, { W: 12, H: 12 });
    S.V('V1', 'vsquare', 'IN', 0, { vlo: 0, vhi: 10, freq: 500 }, 0, 1);
    [['U', 5e-12, 'under'], ['O', 13.33e-12, 'ok'], ['H', 30e-12, 'over']].forEach(([k, cc, nm], i) => {
      const y = -0.2, x = i * 3.4; // the three probes side by side (stacked, the sheet was a tall strip at 0.43)
      S.R('R1' + k, 'IN', 'A' + k, 9e6, 1.5 + x, y);
      S.C('C1' + k, 'IN', 'A' + k, cc, 1.5 + x, y - 1.2);
      S.R('R2' + k, 'A' + k, 0, 1e6, 2.5 + x, y + 0.8, 'v');
      S.C('C2' + k, 'A' + k, 0, 120e-12, 3.5 + x, y + 0.8, 'v');
      S.v('V ' + nm, 'A' + k);
    });
    S.v('V in', 'IN');
  });

  def({ slug: 'switched-capacitor-resistor', category: cat, name: 'Switched-capacitor "resistor" low-pass',
    description: 'Two switches (clocked by non-overlapping phases) shuttle C1 = 10 nF between IN and the integrating capacitor, emulating R = 1/(fclk·C1) = 10 kΩ at 10 kHz. With C2 = 100 nF the corner is 1/(2πRC2) ≈ 160 Hz and moves when you change the clock.',
    sim: SIM(1e-6, 0.02, 1.2) }, c => {
    const S = sch(c, { W: 12, H: 12 });
    S.V('V1', 'vsquare', 'IN', 0, { vlo: 0, vhi: 1, freq: 100 }, 0, 0);
    S.V('CK1', 'vpulse', 'PH1', 0, { v1: 0, v2: 5, width: 4.5e-5, period: 1e-4, rise: 1e-7, fall: 1e-7 }, 0, 1.6);
    S.V('CK2', 'vpulse', 'PH2', 0, { v1: 0, v2: 5, delay: 5e-5, width: 4.5e-5, period: 1e-4, rise: 1e-7, fall: 1e-7 }, 0, 3);
    S.p('S1', 'vswitch', 1.5, 0, 'r', ['IN', 'X', 'PH1', 0], { von: 2.5, voff: 2, ron: 10, roff: 1e9 });
    S.C('C1', 'X', 0, 10e-9, 2.5, 1, 'v');
    S.p('S2', 'vswitch', 3.5, 0, 'r', ['X', 'OUT', 'PH2', 0], { von: 2.5, voff: 2, ron: 10, roff: 1e9 });
    S.C('C2', 'OUT', 0, 100e-9, 4.5, 1, 'v');
    S.v('V in', 'IN').v('V x', 'X').v('V out', 'OUT');
  });
}

/** CK audit: AC check of the 2 kHz crossover (outside reference: Butterworth, -3 dB at 2 kHz, flat on both sides, no peaking). */
export const acChecks = {
  'speaker-crossover-2nd-order': A => [...A.near('WOOFER', 2000, -3.01, 0.3, 'woofer at 2 kHz'), ...A.near('TWEETER', 2000, -3.01, 0.3, 'tweeter at 2 kHz'),
    ...A.near('WOOFER', 200, 0, 0.1, 'woofer pass band'), ...A.near('TWEETER', 20000, 0, 0.1, 'tweeter pass band'), ...(A.peak('TWEETER').db < 0.1 && A.peak('WOOFER').db < 0.1 ? [] : ['a section peaks above 0.1 dB (Q above 0.707)'])],
};
