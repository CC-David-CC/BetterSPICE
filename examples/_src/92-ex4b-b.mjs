import { hand, sim, TL072, skStage, skLPvals, skHPvals, e24 } from './_ex4b.mjs';

// 0.9.0 examples run, agent EX4b, batch B: active filters, hand-placed (unity-gain Sallen-Key sections on TL072).
const OP = TL072;

export default function (def) {
  // fourth order Bessel and Butterworth low-pass at 1 kHz, same input, step response and frequency response
  def({ slug: 'bessel-vs-butterworth-4th-order-low-pass-step-overshoot', category: 'Filters', name: 'Bessel and Butterworth 4th-order low-pass filters at 1 kHz: overshoot against flat response',
    description: 'Two fourth-order Sallen-Key low-pass filters with the same 1 kHz corner and the same 100 Hz square wave. The Butterworth filter has the flatter passband and a sharper knee but overshoots the step by 11 percent. The Bessel filter gives up some sharpness and overshoots by less than one percent, because its delay is almost constant.',
    tags: ['bessel', 'butterworth', 'sallen-key', 'step response', 'low-pass'],
    sim: sim(0.02, 4e-6, 1.5), ac: ['V1', 10, 20e3] }, c => {
    const H = hand(c);
    c.two('V1', 'vsquare', [4, 22], 'd', 4, { vlo: 0, vhi: 1, freq: 100 }); H.gnd('V1.1');
    H.w('V1.0', [4, 12], [8, 12]); H.w([4, 22], [2, 22], [2, 36], [8, 36]);
    const bes = [[1.430, 0.5219], [1.603, 0.8055]], but = [[1, 0.5412], [1, 1.3066]];
    bes.forEach(([r, q], i) => skStage(H, c, 'B' + (i + 1), 8 + 17 * i, 12, 'lp', skLPvals(1000 * r, q), OP));
    but.forEach(([r, q], i) => skStage(H, c, 'W' + (i + 1), 8 + 17 * i, 36, 'lp', skLPvals(1000 * r, q), OP));
    H.tp('BESSEL', [42, 12]); H.tp('BUTTER', [42, 36]); H.tp('IN', [4, 12]);
  });

  // Chebyshev 0.5 dB, fourth order, passband edge 1 kHz
  def({ slug: 'chebyshev-0-5db-4th-order-low-pass-passband-ripple', category: 'Filters', name: 'Chebyshev 0.5 dB 4th-order low-pass at 1 kHz: steeper skirt for 0.5 dB of passband ripple',
    description: 'Two Sallen-Key sections on TL072 op-amps make a fourth-order Chebyshev low-pass whose gain wobbles by about 0.5 dB inside the passband up to 1 kHz. In exchange the stopband falls much faster than a Butterworth of the same order: at 2 kHz the response is 30 dB down against 24 dB for a Butterworth.',
    tags: ['chebyshev', 'sallen-key', 'low-pass', 'passband ripple'],
    sim: sim(0.01, 5e-6, 1.5), ac: ['V1', 10, 20e3] }, c => {
    const H = hand(c);
    const eps = Math.sqrt(10 ** 0.05 - 1), a = Math.asinh(1 / eps) / 4;
    const st = [1, 2].map(k => { const th = (2 * k - 1) * Math.PI / 8, sg = Math.sinh(a) * Math.sin(th), wd = Math.cosh(a) * Math.cos(th); const f0 = Math.hypot(sg, wd); return [f0, f0 / (2 * sg)]; });
    c.two('V1', 'vsin', [4, 12], 'd', 4, { amp: 1, freq: 1000 }); H.gnd('V1.1'); H.w('V1.0', [8, 12]);
    st.forEach(([f0, q], i) => skStage(H, c, 'S' + (i + 1), 8 + 17 * i, 12, 'lp', skLPvals(1000 * f0, q), OP));
    H.tp('IN', [4, 12]); H.tp('OUT', [42, 12]);
  });

  // 80 Hz rumble filter: 1st-order buffered RC then a 2nd-order Sallen-Key high-pass, Butterworth 3rd order
  def({ slug: 'butterworth-3rd-order-high-pass-80hz-rumble-filter', category: 'Filters', name: 'Butterworth 3rd-order high-pass at 80 Hz: a rumble filter for microphones and turntables',
    description: 'A buffered first-order RC high-pass followed by a unity-gain Sallen-Key high-pass with Q of 1 gives a third-order Butterworth response with its corner at 80 Hz. Mains hum at 50 Hz is down 12 dB and 20 Hz rumble 36 dB, while everything above 300 Hz passes untouched.',
    tags: ['butterworth', 'high-pass', 'rumble filter', 'audio'],
    sim: sim(0.08, 2e-5, 1.5), ac: ['V1', 5, 2000] }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 12], 'd', 4, { amp: 1, freq: 80 }); H.gnd('V1.1'); H.w('V1.0', [8, 12]);
    c.two('C0', 'cap', [8, 12], 'r', 4, { c: 100e-9 }); c.two('R0', 'res', [12, 12], 'd', 4, { r: 20e3 }); H.gnd('R0.1');
    c.sym('U0', 'opamp', [15, 11], 'r', OP, '3pin');
    H.w('U0.in-', [12, 8], [21, 8], [21, 11], 'U0.out'); H.w([21, 11], [21, 12]);
    skStage(H, c, 'S', 21, 12, 'hp', skHPvals(80, 1, 100e-9), OP);
    H.tp('IN', [4, 12]); H.tp('MID', [21, 12]); H.tp('OUT', [38, 12]);
  });

  // telephone voice band 300 Hz to 3.4 kHz
  def({ slug: 'voice-band-pass-300hz-3-4khz-telephone-filter', category: 'Filters', name: 'Voice band-pass 300 Hz to 3.4 kHz: a high-pass and a low-pass section in series',
    description: 'A second-order Butterworth Sallen-Key high-pass at 300 Hz followed by a second-order low-pass at 3.4 kHz makes the classic telephone voice band. Gain is 0 dB in the middle of the band, falls to 3 dB at the two corners, and the response is down 12 dB at 150 Hz and 7 kHz. Use it ahead of a speech codec or a radio audio stage.',
    tags: ['band-pass', 'voice', 'telephone', 'sallen-key'],
    sim: sim(0.01, 5e-6, 1.5), ac: ['V1', 20, 30e3] }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 12], 'd', 4, { amp: 1, freq: 1000 }); H.gnd('V1.1'); H.w('V1.0', [8, 12]);
    skStage(H, c, 'H', 8, 12, 'hp', skHPvals(300, 0.7071, 47e-9), OP);
    skStage(H, c, 'L', 25, 12, 'lp', skLPvals(3400, 0.7071), OP);
    H.tp('IN', [4, 12]); H.tp('HPOUT', [25, 12]); H.tp('OUT', [42, 12]);
  });

  // 6th-order Butterworth anti-alias filter, 2 kHz corner, for a 10 kS/s converter
  def({ slug: 'butterworth-6th-order-anti-alias-filter-10ksps', category: 'Filters', name: 'Butterworth 6th-order anti-alias filter at 2 kHz for a 10 kS/s converter',
    description: 'Three Sallen-Key sections with Q of 0.52, 0.71 and 1.93 make a sixth-order Butterworth low-pass with its corner at 2 kHz. A converter sampling at 10 kS/s folds anything above 5 kHz back into the band, so the filter must be far down by then: it is about 48 dB down at 5 kHz while a 1 kHz signal passes with almost no loss.',
    tags: ['anti-alias', 'butterworth', 'adc', 'sallen-key'],
    sim: sim(0.01, 5e-6, 1.5), ac: ['V1', 10, 50e3] }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 12], 'd', 4, { amp: 1, freq: 1000 }); H.gnd('V1.1'); H.w('V1.0', [8, 12]);
    [0.5176, 0.7071, 1.9319].forEach((q, i) => skStage(H, c, 'S' + (i + 1), 8 + 17 * i, 12, 'lp', skLPvals(2000, q, 4.7e3 * 1), OP));
    H.tp('IN', [4, 12]); H.tp('OUT', [59, 12]);
  });

  // doubly terminated 5th-order Butterworth LC low-pass for 50 ohm, 10 MHz
  def({ slug: 'lc-butterworth-5th-order-low-pass-50-ohm-10mhz', category: 'Filters', name: 'LC Butterworth 5th-order low-pass for a 50 Ω system, 10 MHz corner',
    description: 'A doubly terminated ladder with 200 pF, 1.3 µH, 620 pF, 1.3 µH and 200 pF makes a fifth-order Butterworth low-pass for a 50 Ω transmitter output at 10 MHz. It is 6 dB down at DC because of the two 50 Ω terminations and flat across the band. At 10 MHz it is 3 dB lower and at the second harmonic, 20 MHz, 30 dB below the passband level.',
    tags: ['lc filter', 'butterworth', 'harmonic filter', '50 ohm', 'rf'],
    sim: sim(2e-6, 2e-9, 1.2), ac: ['V1', 1e6, 1e9] }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 12], 'd', 4, { amp: 1, freq: 10e6 }); H.gnd('V1.1');
    c.two('RS', 'res', [8, 12], 'r', 4, { r: 50 }); H.w('V1.0', 'RS.0');
    c.two('C1', 'cap', [14, 12], 'd', 4, { c: 200e-12 }); H.gnd('C1.1'); H.w('RS.1', [14, 12]);
    c.two('L2', 'ind', [14, 12], 'r', 4, { l: 1.3e-6 });
    c.two('C3', 'cap', [20, 12], 'd', 4, { c: 620e-12 }); H.gnd('C3.1'); H.w('L2.1', [20, 12]);
    c.two('L4', 'ind', [20, 12], 'r', 4, { l: 1.3e-6 });
    c.two('C5', 'cap', [26, 12], 'd', 4, { c: 200e-12 }); H.gnd('C5.1'); H.w('L4.1', [26, 12]);
    c.two('RL', 'res', [30, 12], 'd', 4, { r: 50 }); H.gnd('RL.1'); H.w([26, 12], 'RL.0');
    H.tp('IN', [14, 12]); H.tp('OUT', [30, 12]);
  });
}
