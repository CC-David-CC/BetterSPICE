import { withLay } from './_lay.mjs';

// Audio circuits: buffers, mixers, effects, class-D, crossover. Audio signals are sine tones at 300 Hz to 3 kHz.
const sim = (stop, speed, dt = 5e-6, vRange = 5) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const oa = (L, id, at, ip, im, out) => L.sym(id, 'opamp', at, 'r', {}, '3pin', [ip, im, out]);
const sine = (L, id, x, y, net, amp, f, off = 0) => L.two(id, 'vsin', [x, y], 'd', 4, { amp, freq: f, offset: off }, undefined, [net, 'GND']);

const mixF = [[0.5, 300], [0.3, 1000], [0.2, 2300]];

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Audio';

  def({ slug: 'jfet-guitar-input-buffer', category: cat, name: 'JFET source-follower input buffer for a guitar',
    description: 'Guitar pickups need a very high input impedance. A JFET source follower (1 MΩ gate resistor, 4.7 kΩ source resistor) loads the pickup with 1 MΩ and still drives the next stage with a low impedance. The gain is slightly below one (about 0.83) and the stage adds no phase inversion. The input is a 440 Hz, 0.5 V tone.',
    sim: sim(10e-3, 1e-3, 1e-5, 9) }, L => {
    L.vdc('VS', 3, 4, 9, 'V9'); sine(L, 'VI', 9, 4, 'IN', 0.5, 440);
    L.two('CI', 'cap', [20, 14], 'r', 6, { c: 22e-9 }, undefined, ['IN', 'G']);
    L.two('RG', 'res', [30, 20], 'd', 6, { r: 1e6 }, undefined, ['G', 'GND']);
    L.sym('Q1', 'njf', [34, 18], 'r', { vto: -2, beta: 1e-3 }, undefined, ['V9', 'G', 'S']);
    L.two('RS', 'res', [38, 24], 'd', 6, { r: 4700 }, undefined, ['S', 'GND']);
    L.two('CO', 'cap', [42, 22], 'r', 6, { c: 10e-6 }, undefined, ['S', 'OUT']);
    L.two('RL', 'res', [52, 22], 'd', 6, { r: 100000 }, undefined, ['OUT', 'GND']);
    probes(L, 'IN', 'S', 'OUT');
  });

  def({ slug: 'class-d-amplifier-half-bridge', category: cat, name: 'Class-D audio amplifier (comparator + half-bridge + LC)',
    description: 'A comparator compares the 1 kHz audio with a 100 kHz triangle, producing a PWM signal whose duty cycle follows the audio. A CMOS half-bridge switches the 12 V supply with it (almost no power is lost in the switches) and an LC low-pass filter removes the 100 kHz carrier, leaving an amplified copy of the audio at the 8 Ω load. The output is inverted relative to the input.',
    sim: { dt: 2e-7, speed: 2e-4, vRange: 12, simulate: { stop: 3e-3, maxStep: 5e-7 } } }, L => {
    L.vdc('V12', 3, 4, 12, 'V12'); L.vdc('VG', 9, 4, 5, 'VCC');
    sine(L, 'VA', 15, 4, 'AUDIO', 1.5, 1000, 2.5);
    L.two('VT', 'vfunc', [21, 4], 'd', 4, { wave: 'triangle', freq: 100000, vpp: 5, levels: 'from0' }, undefined, ['TRI', 'GND']);
    L.sym('U1', 'comparator', [34, 20], 'r', {}, undefined, ['AUDIO', 'TRI', 'PWM', 'V12', 'GND']);
    L.sym('P1', 'pmos', [52, 14], 'mx', { vto: -2, kp: 20, lambda: 0.01, bodyDiode: 1 }, 'power', ['SW', 'PWM', 'V12']);
    L.sym('N1', 'nmos', [52, 26], 'r', { vto: 2, kp: 20, lambda: 0.01, bodyDiode: 1 }, 'power', ['SW', 'PWM', 'GND']);
    L.two('L1', 'ind', [60, 20], 'r', 6, { l: 100e-6 }, undefined, ['SW', 'LC']);
    L.two('C1', 'cap', [68, 20], 'd', 4, { c: 1e-6 }, undefined, ['LC', 'GND']);
    L.two('CO', 'cap', [74, 20], 'r', 6, { c: 100e-6 }, undefined, ['LC', 'OUT']);
    L.two('RL', 'res', [84, 20], 'd', 6, { r: 8 }, undefined, ['OUT', 'GND']);
    probes(L, 'AUDIO', 'TRI', 'PWM', 'LC', 'OUT');
  });

  def({ slug: 'audio-mixer-three-inputs', category: cat, name: 'Three-input audio mixer (inverting summing amplifier)',
    description: 'The virtual ground at the op-amp’s inverting input keeps the three sources from loading each other: each 10 kΩ input resistor adds its own current into the summing node and the 10 kΩ feedback resistor turns the sum into a voltage, OUT = −(IN1 + IN2 + IN3) for equal resistors. Changing one input resistor changes only that channel’s level.',
    sim: sim(5e-3, 5e-4, 5e-6) }, L => {
    mixF.forEach(([a, f], i) => sine(L, 'V' + (i + 1), 3 + i * 6, 4, 'IN' + (i + 1), a, f));
    mixF.forEach((_, i) => L.two('R' + (i + 1), 'res', [26, 12 + i * 5], 'r', 6, { r: 10000 }, undefined, ['IN' + (i + 1), 'SUM']));
    oa(L, 'U1', [46, 20], 'GND', 'SUM', 'OUT');
    L.two('RF', 'res', [38, 8], 'r', 14, { r: 10000 }, undefined, ['SUM', 'OUT']);
    probes(L, 'IN1', 'IN2', 'IN3', 'OUT');
  });

  def({ slug: 'tremolo-lfo-multiplier', category: cat, name: 'Tremolo: audio multiplied by a low-frequency oscillator',
    description: 'Tremolo is amplitude modulation: an analog multiplier (AD633 style) multiplies the 1 kHz tone by a control voltage that swings between 1 V and 9 V at 8 Hz, so the output level rises and falls between 10 % and 90 % of the input eight times a second. The LFO would normally come from an oscillator; here it is a sine source riding on a DC level.',
    sim: sim(0.13, 1.3e-2, 1e-5, 10) }, L => {
    L.vdc('VP', 3, 4, 15, 'VPOS'); L.vdc('VN', 9, 4, -15, 'VNEG');
    sine(L, 'VA', 15, 4, 'AUDIO', 1, 1000);
    L.two('VD', 'vdc', [21, 4], 'd', 4, { v: 5 }, undefined, ['LFO', 'MIDL']);
    L.two('VL', 'vsin', [27, 4], 'd', 4, { amp: 4, freq: 8, offset: 0 }, undefined, ['MIDL', 'GND']);
    L.sym('U1', 'mult', [44, 24], 'r', {}, undefined, ['AUDIO', 'GND', 'LFO', 'GND', 'GND', 'OUT', 'VPOS', 'VNEG']);
    probes(L, 'AUDIO', 'LFO', 'OUT');
  });

  def({ slug: 'overdrive-diode-clipping-stage', category: cat, name: 'Overdrive: op-amp gain stage with diode clipping',
    description: 'The Tube Screamer principle: a non-inverting op-amp stage with a gain of 22 amplifies the guitar signal until two anti-parallel silicon diodes across the feedback resistor start to conduct and clamp it. Loud notes are flattened into a soft-edged square-ish wave (harmonic distortion) while quiet ones stay almost clean. A 0.3 V, 1 kHz input is already clipped hard.',
    sim: sim(4e-3, 4e-4, 4e-6) }, L => {
    sine(L, 'VI', 3, 4, 'IN', 0.3, 1000);
    oa(L, 'U1', [26, 18], 'IN', 'FB', 'OUT');
    L.two('RF', 'res', [22, 6], 'r', 12, { r: 100000 }, undefined, ['FB', 'OUT']);
    L.two('D1', 'diode', [22, 9], 'r', 12, {}, 'signal', ['FB', 'OUT']);
    L.two('D2', 'diode', [22, 12], 'r', 12, {}, 'signal', ['OUT', 'FB']);
    L.two('RG', 'res', [16, 24], 'd', 6, { r: 4700 }, undefined, ['FB', 'GND']);
    probes(L, 'IN', 'OUT');
  });

  def({ slug: 'speaker-crossover-lc-2way', category: cat, name: 'Two-way loudspeaker crossover (3 kHz, 12 dB/octave)',
    description: 'A second-order Butterworth crossover splits the amplifier signal at 3 kHz: an L-C low-pass (0.6 mH series, 4.7 µF shunt) feeds the 8 Ω woofer and a C-L high-pass (4.7 µF series, 0.6 mH shunt) feeds the 8 Ω tweeter (Q = R / (ω0 L) = 0.707 for both: L = 1.414 R / ω0, C = 1 / (ω0² L)). At the crossover frequency both are 3 dB down and 90° from the input, so 180° from each other (a 12 dB/octave tweeter is usually wired in reverse); run the AC analysis to see the two responses cross.',
    ac: ['V1', 50, 50000], sim: sim(2e-3, 2e-4, 2e-6, 5) }, L => {
    L.two('V1', 'vsin', [3, 4], 'd', 4, { amp: 2, freq: 3000, offset: 0 }, undefined, ['IN', 'GND']);
    L.two('L1', 'ind', [20, 12], 'r', 6, { l: 0.6e-3 }, undefined, ['IN', 'WOOF']);
    L.two('C1', 'cap', [28, 12], 'd', 4, { c: 4.7e-6 }, undefined, ['WOOF', 'GND']);
    L.two('R1', 'res', [34, 12], 'd', 4, { r: 8 }, undefined, ['WOOF', 'GND']);
    L.two('C2', 'cap', [20, 28], 'r', 6, { c: 4.7e-6 }, undefined, ['IN', 'TWEET']);
    L.two('L2', 'ind', [28, 28], 'd', 4, { l: 0.6e-3 }, undefined, ['TWEET', 'GND']);
    L.two('R2', 'res', [34, 28], 'd', 4, { r: 8 }, undefined, ['TWEET', 'GND']);
    probes(L, 'IN', 'WOOF', 'TWEET');
  });

  def({ slug: 'headphone-amplifier-buffer', category: cat, name: 'Headphone amplifier: op-amp buffer with an output resistor',
    description: 'A unity-gain op-amp buffer drives 32 Ω headphones through a 47 Ω series resistor, which isolates the op-amp from cable capacitance and limits the current. The resistor and the headphone form a divider, so the headphone voltage is 32 / (47 + 32) = 0.41 of the buffer output: a 1 V peak input gives 0.41 V peak and about 5 mW of peak power per ear (2.6 mW average).',
    sim: sim(4e-3, 4e-4, 4e-6) }, L => {
    sine(L, 'VI', 3, 4, 'IN', 1, 1000);
    oa(L, 'U1', [24, 18], 'IN', 'OUT', 'OUT');
    L.two('RO', 'res', [32, 18], 'r', 6, { r: 47 }, undefined, ['OUT', 'PHONE']);
    L.two('RH', 'res', [42, 18], 'd', 6, { r: 32 }, undefined, ['PHONE', 'GND']);
    probes(L, 'IN', 'OUT', 'PHONE');
  });

  def({ slug: 'audio-envelope-follower', category: cat, name: 'Audio envelope follower',
    description: 'An envelope follower turns an audio signal into a slowly changing voltage that shows its loudness, the control signal for compressors, auto-wah and noise gates. A 2 kHz tone whose level is swept at 10 Hz (by an analog multiplier) goes through a diode peak detector with a 10 ms RC: ENV follows the level of the tone, not the tone itself.',
    sim: sim(0.15, 1.5e-2, 1e-5, 5) }, L => {
    L.vdc('VP', 3, 4, 15, 'VPOS'); L.vdc('VN', 9, 4, -15, 'VNEG');
    sine(L, 'VA', 15, 4, 'CARRIER', 2, 2000);
    L.two('VD', 'vdc', [21, 4], 'd', 4, { v: 6 }, undefined, ['MODV', 'MIDM']);
    L.two('VL', 'vsin', [27, 4], 'd', 4, { amp: 4, freq: 10, offset: 0 }, undefined, ['MIDM', 'GND']);
    L.sym('U1', 'mult', [44, 24], 'r', {}, undefined, ['CARRIER', 'GND', 'MODV', 'GND', 'GND', 'AM', 'VPOS', 'VNEG']);
    L.two('D1', 'diode', [56, 24], 'r', 4, {}, 'schottky', ['AM', 'ENV']);
    L.two('C1', 'cap', [62, 24], 'd', 4, { c: 1e-6 }, undefined, ['ENV', 'GND']);
    L.two('R1', 'res', [68, 24], 'd', 4, { r: 10000 }, undefined, ['ENV', 'GND']);
    probes(L, 'MODV', 'AM', 'ENV');
  });

  def({ slug: 'diode-soft-limiter', category: cat, name: 'Diode limiter protecting an audio input',
    description: 'Two anti-parallel silicon diodes to ground after a 1 kΩ series resistor limit any signal to about ±0.66 V: below that they hardly conduct and the signal passes unchanged, above it they shunt the excess to ground. A 2 V tone at the input is clipped to ±0.66 V; the same trick, with LEDs or Schottky diodes, protects ADC and microphone inputs.',
    sim: sim(4e-3, 4e-4, 4e-6) }, L => {
    sine(L, 'VI', 3, 4, 'IN', 2, 1000);
    L.two('R1', 'res', [14, 12], 'r', 6, { r: 1000 }, undefined, ['IN', 'OUT']);
    L.two('D1', 'diode', [26, 12], 'd', 4, {}, 'signal', ['OUT', 'GND']);
    L.two('D2', 'diode', [32, 12], 'd', 4, {}, 'signal', ['GND', 'OUT']);
    probes(L, 'IN', 'OUT');
  });
}

// ---------------------------------------------------------------------------------------------------------------
const pp = (R, n, a, b) => { const w = R.win(n, a, b); return w.max - w.min; };
export const checks = {
  'jfet-guitar-input-buffer': R => { const g = pp(R, 'OUT', 4e-3, 10e-3) / pp(R, 'IN', 4e-3, 10e-3); return g > 0.7 && g < 0.95 ? [] : [`gain ${g.toFixed(2)}`]; },
  'class-d-amplifier-half-bridge': R => { const p = pp(R, 'OUT', 1.5e-3, 3e-3); return p > 4 && p < 9 ? [] : [`output ${p.toFixed(2)} V p-p`]; },
  'audio-mixer-three-inputs': R => R.each(0.25e-3, 18, (t) => { const want = -mixF.reduce((s, [a, f]) => s + a * Math.sin(2 * Math.PI * f * t), 0), g = R.v('OUT', t); return Math.abs(g - want) < 0.05 ? undefined : `OUT ${g.toFixed(3)}, expected ${want.toFixed(3)}`; }, { phase: 0.5, t0: 0.2e-3 }),
  'tremolo-lfo-multiplier': R => { const a = pp(R, 'OUT', 29e-3, 33e-3), b = pp(R, 'OUT', 91e-3, 95e-3); return a > 3 * b && a > 1.2 ? [] : [`level at LFO peak ${a.toFixed(2)} V p-p, at trough ${b.toFixed(2)} V p-p`]; },
  'overdrive-diode-clipping-stage': R => { const w = R.win('OUT', 1e-3, 4e-3); const ok = w.max < 1.4 && w.max > 0.7 && w.min > -1.4 && w.min < -0.7; return ok ? [] : [`output ${w.min.toFixed(2)}..${w.max.toFixed(2)} V`]; },
  'speaker-crossover-lc-2way': R => { const i = pp(R, 'IN', 1e-3, 2e-3), a = pp(R, 'WOOF', 1e-3, 2e-3) / i, b = pp(R, 'TWEET', 1e-3, 2e-3) / i; return a > 0.55 && a < 0.85 && b > 0.55 && b < 0.85 ? [] : [`woofer ${a.toFixed(2)}, tweeter ${b.toFixed(2)} of the input at 3 kHz`]; },
  'headphone-amplifier-buffer': R => { const g = pp(R, 'PHONE', 1e-3, 4e-3) / pp(R, 'IN', 1e-3, 4e-3); return Math.abs(g - 32 / 79) < 0.03 ? [] : [`gain ${g.toFixed(3)}, expected 0.405`]; },
  'audio-envelope-follower': R => { const w = R.win('ENV', 50e-3, 150e-3); return w.max - w.min > 0.5 && w.max > 1 ? [] : [`envelope ${w.min.toFixed(2)}..${w.max.toFixed(2)} V`]; },
  'diode-soft-limiter': R => { const w = R.win('OUT', 1e-3, 4e-3); return w.max < 0.85 && w.max > 0.45 && w.min > -0.85 && w.min < -0.45 ? [] : [`output ${w.min.toFixed(2)}..${w.max.toFixed(2)} V`]; },
};

/** CK audit: AC check of the crossover (outside reference: Butterworth, Q = R / (w0 L) = 0.707 for both sections). */
export const acChecks = {
  'speaker-crossover-lc-2way': A => [...A.near('WOOF', 3000, -3.01, 0.3, 'woofer at 3 kHz'), ...A.near('TWEET', 3000, -3.01, 0.3, 'tweeter at 3 kHz'),
    ...A.near('WOOF', 300, 0, 0.1, 'woofer pass band'), ...A.near('TWEET', 30000, 0, 0.1, 'tweeter pass band'), ...(Math.abs(A.ph('WOOF', 3000) + 90) < 3 && Math.abs(A.ph('TWEET', 3000) - 90) < 3 ? [] : ['phases at 3 kHz are not -90 / +90 degrees'])],
};
