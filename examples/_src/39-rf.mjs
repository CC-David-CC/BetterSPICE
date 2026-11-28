import { sch, SIM, TAU, OP, Q3904, D4148, zen, eng } from './_k.mjs';

export default function (def) {
  const cat = 'RF';
  const N = (S, id, col, row, c, b, e, p = Q3904) => S.p(id, 'npn', col, row, 'r', [c, b, e], p);
  const GE = { is: 2e-7, n: 1.05, rs: 5, bv: 30, cj0: 1e-12 }; // germanium-like point-contact detector diode

  def({ slug: 'l-match-50-to-200-ohm', category: cat, name: 'L-network impedance match, 50 Ω to 200 Ω at 10 MHz',
    description: 'A series inductor (1.38 µH) and a shunt capacitor (138 pF) transform the 200 Ω load to look like 50 Ω to the source (Q = 1.73). The upper circuit connects source and load directly and delivers 1.6 V peak to the load. The matched network delivers 2 V: the load receives the maximum available power (25 % more voltage and 56 % more power than the direct connection).',
    ac: ['V1', 1e6, 1e8], sim: SIM(2e-9, 1.2e-6, 2.5, 1e-7) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 2, freq: 10e6 }, 0, 0.5);
    S.R('RS', 'SRC', 'IN', 50, 1.3, -0.6);
    S.R('RLD', 'IN', 0, 200, 2.4, 0.5, 'v');
    S.R('RS2', 'SRC', 'IN2', 50, 1.3, 2.9);
    S.L('L1', 'IN2', 'LM', 1.378e-6, 2.4, 2.9);
    S.C('C1', 'LM', 0, 137.8e-12, 3.4, 4.0, 'v');
    S.R('RLM', 'LM', 0, 200, 4.1, 4.0, 'v');
    S.v('V source', 'SRC').v('V load direct', 'IN').v('V load matched', 'LM');
  });

  def({ slug: 'pi-and-t-attenuator-10db', category: cat, name: 'Pi and T resistive attenuators, 10 dB in 50 Ω',
    description: 'The classic 10 dB pads between 50 Ω source and load: the pi pad (96 Ω, 71 Ω, 96 Ω) and the T pad (26 Ω, 35 Ω, 26 Ω). Both keep a 50 Ω match at input and output and attenuate by exactly 3.16, 1 V in giving 0.316 V out at every frequency up to where parasitics matter.',
    ac: ['V1', 1e5, 1e9], sim: SIM(1e-8, 2e-6, 1.2, 1e-7) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 2, freq: 1e6 }, 0, 1.5);
    S.R('RS1', 'SRC', 'P1', 50, 1.3, -0.4);
    S.R('R1', 'P1', 0, 96.2, 2.0, 0.8, 'v'); S.R('R2', 'P1', 'P2', 71.1, 2.8, -0.4); S.R('R3', 'P2', 0, 96.2, 3.6, 0.8, 'v');
    S.R('RL1', 'P2', 0, 50, 4.4, 0.8, 'v');
    S.R('RS2', 'SRC', 'T1', 50, 1.3, 3.4);
    S.R('R4', 'T1', 'TM', 26.0, 2.4, 3.4); S.R('R5', 'TM', 'T2', 26.0, 3.4, 3.4); S.R('R6', 'TM', 0, 35.1, 2.9, 4.8, 'v');
    S.R('RL2', 'T2', 0, 50, 4.4, 4.8, 'v');
    S.v('V source', 'SRC').v('V in (pi)', 'P1').v('V out (pi)', 'P2').v('V in (T)', 'T1').v('V out (T)', 'T2');
  });

  def({ slug: 'am-modulator-multiplier-with-detector', category: cat, name: 'AM generation with an analog multiplier and diode detection',
    description: 'W = X·Y/10 + Z: with the 100 kHz carrier on Y and Z and a 2 kHz, 5 V message on X, the output is the carrier × (1 + X/10), 50 % amplitude modulation. A diode, a 1 nF capacitor and a 20 kΩ resistor (τ = 20 µs, between carrier and message periods) recover the 2 kHz envelope.',
    sim: SIM(1e-7, 1.5e-3, 4, 1.5e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VP', 'VCC', 15, 0, -0.4); S.V('VN', 'vdc', 0, 'VEE', { v: 15 }, 0, 0.9);
    S.V('VM', 'vsin', 'MSG', 0, { amp: 5, freq: 2000 }, 0, 2.6);
    S.V('VC', 'vsin', 'CAR', 0, { amp: 2, freq: 100000 }, 1.0, 2.6);
    S.p('U1', 'mult', 2.5, 0.8, 'r', ['MSG', 0, 'CAR', 0, 'CAR', 'AM', 'VCC', 'VEE'], { scale: 10 });
    S.D('D1', 'AM', 'DET', GE, 4.0, 0.8, 'h');
    S.C('C1', 'DET', 0, 1e-9, 4.8, 1.8, 'v'); S.R('R1', 'DET', 0, 20000, 5.5, 1.8, 'v');
    S.v('V message', 'MSG').v('V AM wave', 'AM').v('V detected', 'DET');
  });

  def({ slug: 'crystal-radio-am-receiver', category: cat, name: 'Crystal-radio style AM receiver (tuned LC, diode detector)',
    description: 'The "antenna" is a 200 kHz carrier with two 5 kHz sidebands (together an AM wave with 50 % modulation, built from three series sources). L1 = 1 mH and C1 = 586 pF (plus the 47 pF antenna capacitor) tune to 200 kHz. D1 and C2 rectify and filter the carrier away, leaving the 5 kHz audio across R2, which a coupling capacitor passes to the earphone resistance.',
    sim: SIM(5e-8, 8e-4, 1.5, 8e-5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'A1', 0, { amp: 1, freq: 200e3 }, 0, 1.5);
    S.V('V2', 'vsin', 'A2', 'A1', { amp: 0.25, freq: 195e3 }, 0, 0.3);
    S.V('V3', 'vsin', 'ANT', 'A2', { amp: 0.25, freq: 205e3 }, 0, -0.9);
    S.C('CA', 'ANT', 'TK', 47e-12, 1.5, -0.5);
    S.L('L1', 'TK', 0, 1e-3, 2.4, 0.7, 'v'); S.C('C1', 'TK', 0, 586e-12, 3.1, 0.7, 'v');
    S.R('RQ', 'TK', 0, 200000, 3.8, 0.7, 'v');
    S.D('D1', 'TK', 'DET', GE, 4.8, -0.5, 'h');
    S.C('C2', 'DET', 0, 1e-9, 5.7, 0.7, 'v'); S.R('R2', 'DET', 0, 100000, 6.4, 0.7, 'v');
    S.C('C3', 'DET', 'EAR', 100e-9, 5.6, -0.8); S.R('R3', 'EAR', 0, 8000, 6.5, -0.0 + 2.2, 'v');
    S.v('V antenna', 'ANT').v('V tuned', 'TK').v('V detected', 'DET').v('V audio', 'EAR');
  });

  def({ slug: 'multiplier-mixer-downconversion', category: cat, name: 'Mixer: multiplier down-conversion (110 kHz RF with 100 kHz LO)',
    description: 'An analog multiplier forms the product of the RF input (110 kHz) and the local oscillator (100 kHz), producing the difference frequency (10 kHz) and the sum (210 kHz). The RC low-pass after it (corner 16 kHz) passes the 10 kHz intermediate frequency and attenuates the sum by about 22 dB.',
    sim: SIM(1e-7, 1e-3, 1.2, 1e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VP', 'VCC', 15, 0, -0.4); S.V('VN', 'vdc', 0, 'VEE', { v: 15 }, 0, 0.9);
    S.V('VR', 'vsin', 'RF', 0, { amp: 1, freq: 110000 }, 0, 2.6);
    S.V('VL', 'vsin', 'LO', 0, { amp: 10, freq: 100000 }, 1.0, 2.6);
    S.p('U1', 'mult', 2.5, 0.8, 'r', ['RF', 0, 'LO', 0, 0, 'MIX', 'VCC', 'VEE'], { scale: 10 });
    S.R('R1', 'MIX', 'IF', 1000, 3.8, 0.8); S.C('C1', 'IF', 0, 10e-9, 4.6, 1.9, 'v');
    S.v('V RF', 'RF').v('V mixer out', 'MIX').v('V IF', 'IF');
  });

  def({ slug: 'single-diode-mixer', category: cat, name: 'Single-diode mixer',
    description: 'A 1 MHz local oscillator (2 V) and a 1.1 MHz signal (0.5 V) are added and applied to a diode. Its non-linearity creates the sum and difference frequencies (and harmonics). The RC low-pass on the output keeps the 100 kHz difference.',
    sim: SIM(1e-8, 5e-5, 2, 5e-6) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('VL', 'vsin', 'LO', 0, { amp: 2, freq: 1e6 }, 0, 0.8);
    S.V('VR', 'vsin', 'SUM', 'LO', { amp: 0.5, freq: 1.1e6 }, 0, -0.4);
    S.R('RS', 'SUM', 'A', 50, 1.3, -0.5);
    S.D('D1', 'A', 'M', D4148, 2.3, 0.2, 'v');
    S.R('RM', 'M', 0, 1000, 3.1, 0.9, 'v');
    S.R('RF', 'M', 'IF', 1500, 3.9, -0.3); S.C('CF', 'IF', 0, 1e-9, 4.6, 0.9, 'v');
    S.v('V sum', 'A').v('V mixer', 'M').v('V IF', 'IF');
  });

  def({ slug: 'tuned-if-amplifier-10p7mhz', category: cat, name: 'Tuned IF amplifier at 10.7 MHz',
    description: 'A common-emitter stage with a parallel LC tank load (2.2 µH, 100 pF) resonating at 10.7 MHz: the gain peaks there and falls on both sides (the frequency-response plot shows the band: -3 dB from 10.33 to 10.88 MHz, 0.55 MHz wide, peaking at 10.57 MHz with a gain of 340). A 10.7 MHz input of 5 mV amplitude gives about 1.3 V at the output (gain of roughly 270).',
    ac: ['V1', 3e6, 3e7], sim: SIM(5e-9, 1.5e-6, 12, 1e-7) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 9, 0, 0.5);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 0.005, freq: 10.7e6 }, 0, 2.5);
    S.C('CIN', 'SRC', 'B', 1e-9, 1.2, 2.0);
    S.R('R1', 'VCC', 'B', 33000, 1.9, -0.4, 'v'); S.R('R2', 'B', 0, 10000, 1.9, 2.2, 'v');
    N(S, 'Q1', 3.2, 1.0, 'C', 'B', 'E');
    S.R('RE', 'E', 0, 470, 4.1, 2.3, 'v'); S.C('CE', 'E', 0, 10e-9, 4.8, 2.3, 'v');
    S.L('L1', 'VCC', 'C', 2.2e-6, 4.1, -0.7, 'v'); S.C('C1', 'VCC', 'C', 100.6e-12, 4.8, -0.7, 'v');
    S.C('CO', 'C', 'OUT', 1e-9, 5.5, 0.4); S.R('RL', 'OUT', 0, 10000, 6.3, 1.6, 'v');
    S.v('V in', 'SRC').v('V collector', 'C').v('V out', 'OUT');
  });

  def({ slug: 'bias-tee', category: cat, name: 'Bias tee: combining DC and RF',
    description: 'An RF choke (100 µH) feeds 5 V DC onto the line while a 1 nF capacitor passes the 10 MHz signal and blocks the DC from the source. The 50 Ω load sees both: 5 V DC with the 1 V RF riding on top, and neither source disturbs the other.',
    ac: ['V1', 1e5, 1e9], sim: SIM(5e-9, 1.2e-6, 7, 1e-7) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 10e6 }, 0, 1.2);
    S.R('RS', 'SRC', 'IN', 50, 1.3, 0.0);
    S.C('C1', 'IN', 'OUT', 1e-9, 2.4, 0.0);
    S.DC('VDC', 'VB', 5, 2.4, -1.6);
    S.L('L1', 'VB', 'OUT', 100e-6, 3.5, -1.6, 'h');
    S.R('RL', 'OUT', 0, 50, 4.4, 1.2, 'v');
    S.v('V source', 'SRC').v('V line', 'OUT');
  });

  def({ slug: 'crystal-resonance-sweep', category: cat, name: 'Quartz crystal: series and parallel resonance',
    description: 'A 10 MHz crystal (Butterworth-Van Dyke model: motional branch plus shunt capacitance) in series with 50 Ω and a 50 Ω load. The frequency response shows a very narrow pass at the series resonance and a notch just above it at the parallel resonance. The Q is tens of thousands. The series resonance is at 9.9985 MHz and the notch at 10.010 MHz. The 20 µs transient barely rings (the crystal needs about 0.5 ms), so the AC sweep is the real content.',
    ac: ['V1', 9.95e6, 10.1e6], sim: SIM(1e-8, 2e-5, 1.2, 1e-6) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 10e6 }, 0, 0.8);
    S.R('RS', 'SRC', 'IN', 50, 1.3, 0.0);
    S.p('X1', 'xtal', 2.5, 0.0, 'r', ['IN', 'OUT'], { freq: 10e6, cl: 20e-12 });
    S.R('RL', 'OUT', 0, 50, 3.6, 0.8, 'v');
    S.v('V source', 'SRC').v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'lumped-wilkinson-power-divider', category: cat, name: 'Lumped-element Wilkinson power divider, 10 MHz',
    description: 'Each λ/4 section is replaced by its pi equivalent (1.13 µH with 225 pF at both ends) and the two outputs are tied through a 100 Ω isolation resistor. The input splits equally: 0.707 of the input voltage reaches each 50 Ω port, and the isolation resistor carries no current when both ports are loaded equally.',
    ac: ['V1', 1e6, 5e7], sim: SIM(2e-9, 1.2e-6, 1.2, 1e-7) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 2, freq: 10e6 }, 0, 1.4);
    S.R('RS', 'SRC', 'IN', 50, 1.3, 0.8);
    S.C('CI1', 'IN', 0, 450e-12, 2.2, 2.0, 'v');
    S.L('LA', 'IN', 'O1', 1.125e-6, 3.4, -0.2); S.L('LB', 'IN', 'O2', 1.125e-6, 3.4, 1.8);
    S.C('CA', 'O1', 0, 225e-12, 4.5, 0.8, 'v'); S.C('CB', 'O2', 0, 225e-12, 4.5, 3.0, 'v');
    S.R('RI', 'O1', 'O2', 100, 5.2, 0.8, 'v');
    S.R('R1', 'O1', 0, 50, 6.0, -0.2, 'v'); S.R('R2', 'O2', 0, 50, 6.0, 1.8, 'v');
    S.v('V source', 'SRC').v('V in', 'IN').v('V port 1', 'O1').v('V port 2', 'O2');
  });

  def({ slug: 'lumped-quarter-wave-transformer', category: cat, name: 'Lumped quarter-wave impedance transformer, 50 Ω to 100 Ω',
    description: 'A λ/4 line of Z = 70.7 Ω (√(50 × 100)) matches a 100 Ω load to a 50 Ω source. Here it is replaced by its lumped pi equivalent (1.125 µH with 225 pF at each end) at 10 MHz: the voltage on the load rises to 1.41 V for a 2 V source, the matched value, instead of 1.33 V when connected directly.',
    ac: ['V1', 2e6, 5e7], sim: SIM(2e-9, 1.2e-6, 2.5, 1e-7) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 2, freq: 10e6 }, 0, 0.8);
    S.R('RS', 'SRC', 'IN', 50, 1.3, 0.0);
    S.C('CA', 'IN', 0, 225e-12, 2.3, 1.1, 'v');
    S.L('L1', 'IN', 'OUT', 1.125e-6, 3.3, 0.0);
    S.C('CB', 'OUT', 0, 225e-12, 4.3, 1.1, 'v'); S.R('RL', 'OUT', 0, 100, 5.0, 1.1, 'v');
    S.v('V source', 'SRC').v('V in', 'IN').v('V load', 'OUT');
  });

  def({ slug: 'fm-vco-and-frequency-to-voltage', category: cat, name: 'FM generation with a VCO and diode-pump frequency demodulation',
    description: 'A 1 kHz message (2.5 V ± 1 V) tunes a VCO block (100 kHz centre, 20 kHz per volt, so ±20 kHz deviation). A capacitor-diode pump turns every cycle into a fixed charge packet, so the filtered average voltage is proportional to the instantaneous frequency and recovers the message.',
    sim: SIM(5e-8, 3e-3, 6, 3e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'MSG', 0, { amp: 1, freq: 1000, offset: 2.5 }, 0, 1.0);
    S.p('X1', 'vco', 2.3, 0.8, 'r', ['MSG', 'FM', 0], { f0: 50000, kvco: 20000, vhi: 5, tr: 1e-8 });
    S.C('C1', 'FM', 'P', 100e-12, 3.9, 0.0);
    S.D('D1', 0, 'P', D4148, 4.5, 1.3, 'v'); S.D('D2', 'P', 'AV', D4148, 5.1, 0.0, 'h');
    S.C('C2', 'AV', 0, 10e-9, 5.9, 1.3, 'v'); S.R('R2', 'AV', 0, 22000, 6.6, 1.3, 'v');
    S.v('V message', 'MSG').v('V FM', 'FM').v('V demod', 'AV');
  });
}

/** CK audit: numeric checks of what the descriptions claim (outside reference: hand calculation). */
export const checks = {
  // 50 -> 200 ohm L-match at 10 MHz: direct connection 2 V x 200 / 250 = 1.6 V peak, matched 2.0 V peak (25 % more voltage, 56 % more power).
  'l-match-50-to-200-ohm': R => {
    const bad = [], d = R.win('LOAD_DIRECT', 8e-7, 1.2e-6), m = R.win('LOAD_MATCHED', 8e-7, 1.2e-6);
    if (!(d.max > 1.55 && d.max < 1.65)) bad.push(`direct load ${d.max.toFixed(3)} V peak, expected 1.6 V`);
    if (!(m.max > 1.9 && m.max < 2.1)) bad.push(`matched load ${m.max.toFixed(3)} V peak, expected 2.0 V`);
    return bad;
  },
};
