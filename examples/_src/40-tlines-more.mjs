import { sch, SIM, TAU, D4148, eng } from './_k.mjs';

export default function (def) {
  const cat = 'Transmission lines';
  const FAST = (stop = 6e-8, vr = 2.5) => ({ dt: 2e-11, speed: stop / 30, vRange: vr, simulate: { stop, maxStep: 2e-11 } });
  const STEP = { v1: 0, v2: 2, delay: 1e-9, rise: 2e-10, fall: 2e-10, width: 3e-8, period: 6e-8 };
  // an ideal line given by its delay gets the physical length that delay means at velocity factor 0.66
  const TL = (S, id, col, row, a, b, p, variant = 'ideal') => S.p(id, 'tline', col, row, 'r', [a, 0, b, 0], { len: p.td ? Number((p.td * 0.66 * 2.998e8).toPrecision(3)) : 1, ...p }, variant);
  const SK = { is: 3e-5, n: 1.1, rs: 0.03, bv: 40, cj0: 1e-11 };

  def({ slug: 'tline-low-impedance-driver-open-end', category: cat, name: 'Low-impedance driver into an open line: reflection staircase',
    description: 'A 10 Ω driver sends a 2 V step into a 50 Ω, 5 ns line left open. The far end doubles each arriving wave, the near end re-reflects it with Γ = (10 − 50)/(10 + 50) = −0.67, and the far-end voltage climbs in steps of 10 ns round trips (3.3 V, then back down to 1.1 V, up again to 2.6 V...) ringing toward the final 2 V.',
    sim: FAST(1.2e-7, 4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vpulse', 'SRC', 0, { ...STEP, width: 1.1e-7, period: 2.4e-7 }, 0, 0.7);
    S.R('RS', 'SRC', 'NEAR', 10, 1.3, -0.3);
    TL(S, 'T1', 2.8, 0.7, 'NEAR', 'FAR', { z0: 50, td: 5e-9 });
    S.v('V near', 'NEAR').v('V far (open)', 'FAR');
  });

  def({ slug: 'tline-capacitive-discontinuity-tdr', category: cat, name: 'TDR of a capacitive discontinuity (shunt C in the line)',
    description: 'A 50 Ω source launches a 2 ps-edge step onto two 3 ns lines in series with a 10 pF shunt capacitor at the junction (a via or connector pad) and a 50 Ω termination. At the source the dip appears 6 ns after the edge: the capacitance briefly looks like a short, and the dip recovers with the time constant (Z0/2)·C = 0.25 ns.',
    sim: FAST(5e-8, 2.5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vpulse', 'SRC', 0, { ...STEP, rise: 1e-10, fall: 1e-10 }, 0, 0.7);
    S.R('RS', 'SRC', 'NEAR', 50, 1.3, -0.3);
    TL(S, 'T1', 2.8, 0.7, 'NEAR', 'JN', { z0: 50, td: 3e-9 });
    S.C('CD', 'JN', 0, 10e-12, 3.9, 1.8, 'v');
    TL(S, 'T2', 5.0, 0.7, 'JN', 'FAR', { z0: 50, td: 3e-9 });
    S.R('RL', 'FAR', 0, 50, 6.1, 1.5, 'v');
    S.v('V near (TDR)', 'NEAR').v('V junction', 'JN').v('V far', 'FAR');
  });

  def({ slug: 'tline-inductive-discontinuity-tdr', category: cat, name: 'TDR of an inductive discontinuity (series L in the line)',
    description: 'The same two-section line, but with 10 nH in series at the junction (a long via or a bond wire). The TDR trace at the source shows an upward bump 6 ns after the edge: the inductor first looks like an open circuit and then relaxes with time constant L/(2·Z0) = 0.1 ns.',
    sim: FAST(5e-8, 2.5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vpulse', 'SRC', 0, { ...STEP, rise: 1e-10, fall: 1e-10 }, 0, 0.7);
    S.R('RS', 'SRC', 'NEAR', 50, 1.3, -0.3);
    TL(S, 'T1', 2.8, 0.7, 'NEAR', 'JA', { z0: 50, td: 3e-9 });
    S.L('LD', 'JA', 'JB', 10e-9, 3.9, -0.3);
    TL(S, 'T2', 5.0, 0.7, 'JB', 'FAR', { z0: 50, td: 3e-9 });
    S.R('RL', 'FAR', 0, 50, 6.1, 1.5, 'v');
    S.v('V near (TDR)', 'NEAR').v('V far', 'FAR');
  });

  def({ slug: 'tline-impedance-step-50-to-75', category: cat, name: 'Impedance step between two lines (50 Ω to 75 Ω)',
    description: 'A 50 Ω line (3 ns) feeds a 75 Ω line (3 ns) terminated in 75 Ω. At the junction Γ = (75 − 50)/(75 + 50) = +0.2, so the TDR at the source shows a 0.2 V step on the 1 V incident wave 6 ns after the edge, and the load receives 1 + Γ... the transmitted wave T = 1.2 times the incident.',
    sim: FAST(5e-8, 2.5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vpulse', 'SRC', 0, { ...STEP, rise: 1e-10, fall: 1e-10 }, 0, 0.7);
    S.R('RS', 'SRC', 'NEAR', 50, 1.3, -0.3);
    TL(S, 'T1', 2.8, 0.7, 'NEAR', 'JN', { z0: 50, td: 3e-9 });
    TL(S, 'T2', 5.0, 0.7, 'JN', 'FAR', { z0: 75, td: 3e-9 });
    S.R('RL', 'FAR', 0, 75, 6.1, 1.5, 'v');
    S.v('V near (TDR)', 'NEAR').v('V junction', 'JN').v('V far', 'FAR');
  });

  def({ slug: 'tline-quarter-wave-transformer', category: cat, name: 'Quarter-wave transformer: 50 Ω source to 100 Ω load at 100 MHz',
    description: 'A line with Z0 = √(50 × 100) = 70.7 Ω and delay 2.5 ns (a quarter wavelength at 100 MHz) matches the 100 Ω load to the 50 Ω source: the load receives 1.41 V for a 2 V source (maximum power) and nothing is reflected at the input. At other frequencies the match degrades.',
    ac: ['V1', 1e7, 3e8], sim: FAST(8e-8, 2.5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 2, freq: 1e8 }, 0, 0.7);
    S.R('RS', 'SRC', 'NEAR', 50, 1.3, -0.3);
    TL(S, 'T1', 3.0, 0.7, 'NEAR', 'FAR', { z0: 70.7, td: 2.5e-9 });
    S.R('RL', 'FAR', 0, 100, 4.3, 1.5, 'v');
    S.v('V source', 'SRC').v('V line input', 'NEAR').v('V load', 'FAR');
  });

  def({ slug: 'tline-lc-ladder-vs-ideal-delay-line', category: cat, name: 'Lumped LC delay line versus an ideal transmission line',
    description: 'Eight LC sections (25 nH and 10 pF each, Z0 = 50 Ω, 0.5 ns per section) imitate a 4 ns line. The ladder (top) and the ideal line (bottom) both delay a 0.2 ns edge and are terminated in 50 Ω, but the ladder\'s bandwidth is limited: its edge rounds and rings (Gibbs-style) where the ideal line stays sharp.',
    sim: FAST(4e-8, 2.5) }, c => {
    const S = sch(c, { W: 8, H: 12, X0: 8 });
    S.V('V1', 'vpulse', 'SRC', 0, STEP, 0, 0.2);
    S.R('RS1', 'SRC', 'N0', 50, 1, -0.3);
    for (let i = 0; i < 8; i++) {
      S.L('L' + i, 'N' + i, 'N' + (i + 1), 25e-9, 2.0 + i * 0.9, -0.3);
      S.C('C' + i, 'N' + (i + 1), 0, 10e-12, 2.0 + i * 0.9, 0.7, 'v');
    }
    S.R('RT1', 'N8', 0, 50, 9.6, 0.7, 'v');
    S.R('RS2', 'SRC', 'IN', 50, 1, 2.4);
    TL(S, 'T1', 3.5, 2.8, 'IN', 'OUT', { z0: 50, td: 4e-9 });
    S.R('RT2', 'OUT', 0, 50, 5.0, 3.5, 'v');
    S.v('V ladder out', 'N8').v('V ideal out', 'OUT').v('V source', 'SRC');
  });

  def({ slug: 'tline-lossy-microstrip-edge-degradation', category: cat, name: 'Lossy FR4 microstrip: edge degradation over 1.5 m',
    description: 'A 1.5 m microstrip on FR4 (tan δ = 0.02, 0.2 mm dielectric, 0.35 mm trace, Z0 about 55 Ω, about 9 ns delay) carries a 3.3 V, 0.1 ns edge to a 50 Ω load. Skin-effect and dielectric losses attenuate the high-frequency content, so the far-end step arrives lower (2.1 V creeping slowly toward 2.4 V) than the lossless line below it (2.47 V at once).',
    sim: FAST(4e-8, 4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vpulse', 'SRC', 0, { v1: 0, v2: 3.3, delay: 1e-9, rise: 1e-10, fall: 1e-10, width: 2e-8, period: 4e-8 }, 0, 1.2);
    S.R('RS1', 'SRC', 'IN1', 15, 1.3, 0.0);
    TL(S, 'T1', 3.0, 0.1, 'IN1', 'OUT1', { len: 1.5, w: 0.35e-3, h: 0.2e-3, t: 35e-6, er: 4.3, tand: 0.02 }, 'microstrip');
    S.R('RT1', 'OUT1', 0, 50, 4.4, 1.0, 'v');
    S.R('RS2', 'SRC', 'IN2', 15, 1.3, 2.6);
    TL(S, 'T2', 3.0, 2.7, 'IN2', 'OUT2', { z0: 55, td: 8.8e-9 });
    S.R('RT2', 'OUT2', 0, 50, 4.4, 3.5, 'v');
    S.v('V lossy far', 'OUT1').v('V ideal far', 'OUT2');
  });

  def({ slug: 'tline-ac-termination', category: cat, name: 'AC (RC) termination of a clock line',
    description: 'A 3.3 V clock on a 50 Ω, 3 ns line is terminated with 50 Ω in series with 470 pF at the far end. The capacitor blocks DC, so no static current flows (unlike a parallel termination to ground), while the edges see 50 Ω and are absorbed without reflection.',
    sim: FAST(5e-8, 4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vpulse', 'SRC', 0, { v1: 0, v2: 3.3, delay: 1e-9, rise: 3e-10, fall: 3e-10, width: 1.2e-8, period: 2.4e-8 }, 0, 0.7);
    S.R('RS', 'SRC', 'NEAR', 10, 1.3, -0.3);
    TL(S, 'T1', 2.8, 0.7, 'NEAR', 'FAR', { z0: 50, td: 3e-9 });
    S.R('RT', 'FAR', 'M', 50, 4.0, 1.5, 'v'); S.C('CT', 'M', 0, 470e-12, 4.0, 3.2, 'v');
    S.C('CIN', 'FAR', 0, 4e-12, 5.0, 1.5, 'v');
    S.v('V near', 'NEAR').v('V far', 'FAR');
  });

  def({ slug: 'tline-thevenin-termination', category: cat, name: 'Thevenin (split) termination to 3.3 V and ground',
    description: 'Two 100 Ω resistors from the far end to 3.3 V and to ground present 50 Ω to the line and bias the idle level at 1.65 V. Edges are absorbed (no ringing at the receiver), at the cost of static current from the 3.3 V rail: 30 mA while the 10 Ω driver holds the line low, 2.8 mA while it holds it high (17 mA on average).',
    sim: FAST(5e-8, 4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 3.3, 0, 2.2);
    S.V('V1', 'vpulse', 'SRC', 0, { v1: 0, v2: 3.3, delay: 1e-9, rise: 3e-10, fall: 3e-10, width: 1.2e-8, period: 2.4e-8 }, 0, 0.7);
    S.R('RS', 'SRC', 'NEAR', 10, 1.3, -0.3);
    TL(S, 'T1', 2.8, 0.7, 'NEAR', 'FAR', { z0: 50, td: 3e-9 });
    S.R('RT1', 'VCC', 'FAR', 100, 4.2, -0.7, 'v'); S.R('RT2', 'FAR', 0, 100, 4.2, 1.9, 'v');
    S.v('V near', 'NEAR').v('V far', 'FAR').i('I rail', 'RT1');
  });

  def({ slug: 'tline-diode-clamp-termination', category: cat, name: 'Schottky diode clamp termination',
    description: 'Instead of matching the line, two Schottky diodes at the receiver clamp the far end to the rails: the overshoot of an unterminated line is limited to one diode drop above 3.3 V (and below ground), the ringing dies in a couple of round trips, and no static current flows once it has settled (the clamp passes about 40 mA at the first plateau and relaxes slowly: 3.40 V at 25 ns).',
    sim: FAST(6e-8, 5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 3.3, 0, 2.2);
    S.V('V1', 'vpulse', 'SRC', 0, { v1: 0, v2: 3.3, delay: 1e-9, rise: 3e-10, fall: 3e-10, width: 2.5e-8, period: 5e-8 }, 0, 0.7);
    S.R('RS', 'SRC', 'NEAR', 10, 1.3, -0.3);
    TL(S, 'T1', 2.8, 0.7, 'NEAR', 'FAR', { z0: 50, td: 3e-9 });
    S.D('D1', 'FAR', 'VCC', SK, 4.2, -0.5, 'v'); S.D('D2', 0, 'FAR', SK, 4.2, 1.9, 'v');
    S.C('CIN', 'FAR', 0, 4e-12, 5.0, 0.7, 'v');
    S.v('V near', 'NEAR').v('V far', 'FAR');
  });
}

/** CK audit: numeric checks of what the descriptions claim (outside reference: hand calculation). */
export const checks = {
  // 10 ohm driver, 2 V, open 50 ohm line: far end 2 x 1.667 = 3.33 V, then 3.33 - 2.22 = 1.11 V, then 1.11 + 1.48 = 2.59 V, then 1.60 V.
  'tline-low-impedance-driver-open-end': R => {
    const bad = [], want = [[5.5e-9, 9.5e-9, 'max', 3.333], [15.5e-9, 19.5e-9, 'min', 1.111], [25.5e-9, 29.5e-9, 'max', 2.593], [35.5e-9, 39.5e-9, 'min', 1.605]];
    for (const [a, b, k, v] of want) { const w = R.win('FAR', a, b)[k]; if (Math.abs(w - v) > 0.05) bad.push(`far end ${k} ${w.toFixed(3)} V at ${a * 1e9} ns, expected ${v}`); }
    return bad;
  },
};
