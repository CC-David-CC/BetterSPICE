import { sch, SIM, TAU, OP, Q3904, Q3906, QTIP, NM, PM, NS, PS, J2N, D4148, zen, eng } from './_k.mjs';

export default function (def) {
  const cat = 'Transistor amplifiers';
  const MN = { vto: 2, kp: 0.1, lambda: 0.01 };
  const N = (S, id, col, row, c, b, e, p = Q3904) => S.p(id, 'npn', col, row, 'r', [c, b, e], p);
  const P = (S, id, col, row, c, b, e, p = Q3906) => S.p(id, 'pnp', col, row, 'r', [c, b, e], p);
  const supply = (S, v, col = 0, row = 0) => S.DC('VCC', 'VCC', v, col, row);

  def({ slug: 'bjt-bias-fixed-vs-divider', category: cat, name: 'BJT bias stability: fixed bias versus divider bias',
    description: 'Top row: base resistor from the rail (fixed bias). Bottom row: divider plus emitter resistor. Left column uses β = 100, right column β = 300. When β triples the fixed-bias collector voltage falls from about 6 V into saturation, while the divider-biased collector moves by only about 0.1 V.',
    sim: SIM(1e-4, 5e-3, 13, 1e-3) }, c => {
    const S = sch(c, { W: 14, H: 15 });
    supply(S, 12, 0, 0.7);
    [[100, 1], [300, 4]].forEach(([bf, col], i) => {
      const q = { ...Q3904, bf };
      S.R('RB' + i, 'VCC', 'B' + i, 470000, col, -0.2);
      S.R('RC' + i, 'VCC', 'C' + i, 2200, col + 0.7, -0.2, 'v');
      N(S, 'QF' + i, col + 1.2, 0.7, 'C' + i, 'B' + i, 0, q);
      S.v('V fixed β=' + bf, 'C' + i);
      S.R('R1' + i, 'VCC', 'D' + i, 33000, col, 1.7, 'v');
      S.R('R2' + i, 'D' + i, 0, 6800, col, 2.6, 'v');
      S.R('RCD' + i, 'VCC', 'E' + i, 2200, col + 0.7, 1.7, 'v');
      N(S, 'QD' + i, col + 1.2, 2.2, 'E' + i, 'D' + i, 'X' + i, q);
      S.R('RE' + i, 'X' + i, 0, 1000, col + 1.7, 2.7, 'v');
      S.v('V divider β=' + bf, 'E' + i);
    });
  });

  def({ slug: 'common-base-amplifier', category: cat, name: 'Common-base amplifier',
    description: 'The signal enters at the emitter and leaves at the collector while the base is held at AC ground by C2. The stage has high voltage gain (mid-band gm·RC‖RL ≈ 115, non-inverting), a low input resistance (1/gm ≈ 27 Ω) and wide bandwidth: at 1 kHz the 10 µF input capacitor (16 Ω) in series with that 27 Ω costs 14 %, so 5 mV in gives about 0.49 V out (gain about 98).',
    ac: ['V1', 100, 1e9], sim: SIM(2e-6, 4e-3, 12) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 12, 0, 1);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 0.005, freq: 1000 }, 0, -0.1);
    S.C('CIN', 'SRC', 'E', 10e-6, 1, 0);
    S.R('RE', 'E', 0, 2200, 1.6, 1, 'v');
    S.R('R1', 'VCC', 'B', 33000, 2.4, -0.5, 'v');
    S.R('R2', 'B', 0, 10000, 2.4, 1, 'v');
    S.C('C2', 'B', 0, 10e-6, 3.1, 1, 'v');
    N(S, 'Q1', 3.7, 0.3, 'C', 'B', 'E');
    S.R('RC', 'VCC', 'C', 4700, 4.6, -0.8, 'v');
    S.C('COUT', 'C', 'OUT', 10e-6, 5.2, 0.3);
    S.R('RL', 'OUT', 0, 10000, 5.9, 1, 'v');
    S.v('V in', 'SRC').v('V emitter', 'E').v('V out', 'OUT');
  });

  def({ slug: 'common-emitter-degenerated', category: cat, name: 'Common-emitter amplifier with emitter degeneration',
    description: 'Leaving RE unbypassed gives local feedback: the gain falls to about −RC‖RL/(RE + r_e) = −3 but becomes stable and linear, with a much higher input resistance. Compare the output of this 0.5 V input with the bypassed amplifier, whose gain depends on the 1/gm of the transistor.',
    ac: ['V1', 10, 1e8], sim: SIM(2e-6, 4e-3, 12) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 12, 0, 1);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 0.5, freq: 1000 }, 0, -0.1);
    S.C('CIN', 'SRC', 'B', 10e-6, 1, 0);
    S.R('R1', 'VCC', 'B', 47000, 1.6, -0.9, 'v'); S.R('R2', 'B', 0, 10000, 1.6, 1, 'v');
    N(S, 'Q1', 2.8, 0.3, 'C', 'B', 'E');
    S.R('RC', 'VCC', 'C', 4700, 3.7, -0.8, 'v');
    S.R('RE', 'E', 0, 1000, 3.7, 1.1, 'v');
    S.C('COUT', 'C', 'OUT', 10e-6, 4.4, 0.3);
    S.R('RL', 'OUT', 0, 10000, 5.1, 1, 'v');
    S.v('V in', 'SRC').v('V collector', 'C').v('V out', 'OUT');
  });

  def({ slug: 'two-stage-rc-coupled-amplifier', category: cat, name: 'Two-stage RC-coupled common-emitter amplifier',
    description: 'Two partially bypassed common-emitter stages (100 Ω unbypassed in each emitter) in cascade: the stage gains of about −23 multiply to roughly 500, so 2 mV in gives about 1 V out, in phase overall. The coupling capacitors set the low-frequency limit.',
    ac: ['V1', 10, 1e8], sim: SIM(2e-6, 4e-3, 12) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 12, 0, 1.5);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 0.002, freq: 1000 }, 0, 0.2);
    S.C('C1', 'SRC', 'B1', 10e-6, 1, 0.5);
    S.R('RA', 'VCC', 'B1', 56000, 1.7, -0.7, 'v'); S.R('RB', 'B1', 0, 10000, 1.7, 1, 'v');
    N(S, 'Q1', 2.9, 0.5, 'C1', 'B1', 'E1');
    S.R('RC1', 'VCC', 'C1', 4700, 3.8, -0.5, 'v');
    S.R('RE1', 'E1', 'F1', 100, 3.8, 1.0, 'v'); S.R('RF1', 'F1', 0, 910, 3.8, 1.8, 'v'); S.C('CE1', 'F1', 0, 100e-6, 4.5, 1.8, 'v');
    S.C('C2', 'C1', 'B2', 10e-6, 5.2, 0.5);
    S.R('RC', 'VCC', 'B2', 56000, 5.9, -0.7, 'v'); S.R('RD', 'B2', 0, 10000, 5.9, 1, 'v');
    N(S, 'Q2', 7.1, 0.5, 'C2', 'B2', 'E2');
    S.R('RC2', 'VCC', 'C2', 4700, 8.0, -0.5, 'v');
    S.R('RE2', 'E2', 'F2', 100, 8.0, 1.0, 'v'); S.R('RF2', 'F2', 0, 910, 8.0, 1.8, 'v'); S.C('CE2', 'F2', 0, 100e-6, 8.7, 1.8, 'v');
    S.C('C3', 'C2', 'OUT', 10e-6, 9.4, 0.5);
    S.R('RL', 'OUT', 0, 10000, 10.1, 1.0, 'v');
    S.v('V in', 'SRC').v('V stage 1', 'C1').v('V out', 'OUT');
  });

  def({ slug: 'darlington-emitter-follower', category: cat, name: 'Darlington emitter follower',
    description: 'Two transistors in cascade give β ≈ β1·β2 and a V_BE of about 1.3 V. The base draws about 1/40 000 of the emitter current (1/(β + 1)² for β = 200, simulated: 0.1 µA against 2 to 7.5 mA), so the 1 kΩ load is driven from a 100 kΩ source: the 235 kΩ bias divider, not the transistors, now sets the input resistance.',
    ac: ['V1', 10, 1e8], sim: SIM(2e-6, 4e-3, 12) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 12, 0, 1);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 2, freq: 1000 }, 0, -0.1);
    S.R('RS', 'SRC', 'S1', 100000, 0.9, -0.3);
    S.C('CIN', 'S1', 'B', 10e-6, 1.8, -0.3);
    S.R('R1', 'VCC', 'B', 470000, 2.5, -0.9, 'v'); S.R('R2', 'B', 0, 470000, 2.5, 1.2, 'v');
    N(S, 'Q1', 3.7, 0.2, 'VCC', 'B', 'M'); N(S, 'Q2', 4.8, 0.7, 'VCC', 'M', 'E');
    S.R('RE', 'E', 0, 1000, 5.5, 1.5, 'v');
    S.C('COUT', 'E', 'OUT', 47e-6, 6.2, 0.7);
    S.R('RL', 'OUT', 0, 1000, 6.9, 1.5, 'v');
    S.v('V base', 'B').v('V mid', 'M').v('V emitter', 'E').v('V out', 'OUT');
  });

  def({ slug: 'sziklai-pair-follower', category: cat, name: 'Sziklai (complementary feedback) pair follower',
    description: 'An NPN drives a PNP in a feedback loop: the pair behaves like one NPN with β ≈ β1·β2 but only a single V_BE (about 0.7 V) between input and output, instead of the Darlington\'s 1.3 V. A 3 V sine at the base appears at the emitter minus 0.65 V.',
    sim: SIM(2e-6, 4e-3, 12) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 12, 0, 1);
    S.V('V1', 'vsin', 'IN', 0, { amp: 3, freq: 1000, offset: 6 }, 0, -0.1);
    N(S, 'Q1', 1.8, 0.3, 'K', 'IN', 'OUT');
    P(S, 'Q2', 3.2, -0.7, 'OUT', 'K', 'VCC');
    S.R('R1', 'VCC', 'K', 10000, 2.5, 1.3, 'v');
    S.R('RL', 'OUT', 0, 1000, 4.1, 1.0, 'v');
    S.v('V in', 'IN').v('V out', 'OUT').v('V Q1 collector', 'K');
  });

  def({ slug: 'widlar-current-source', category: cat, name: 'Widlar current source',
    description: 'The emitter resistor RE (1 kΩ) in the mirror output transistor lets a 1 mA reference produce only about 65 µA: V_T·ln(Iref/Iout) = Iout·RE. While the supply sweeps 5 V to 15 V the reference current changes by 3:1 but the output current only by about ±20 %.',
    sim: SIM(1e-4, 0.02, 15, 2e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vfunc', 'VCC', 0, { wave: 'triangle', freq: 100, vpp: 10, levels: 'custom', offset: 10 }, 0, 0);
    S.R('RREF', 'VCC', 'REF', 11300, 1, -0.5, 'v');
    N(S, 'Q1', 2, 0.3, 'REF', 'REF', 0);
    N(S, 'Q2', 3.2, 0.3, 'LOAD', 'REF', 'E2');
    S.R('RE', 'E2', 0, 1000, 3.9, 1.3, 'v');
    S.R('RL', 'VCC', 'LOAD', 47000, 3.9, -0.8, 'v');
    S.v('V supply', 'VCC').v('V ref', 'REF').v('V load', 'LOAD').i('I load', 'RL').i('I ref', 'RREF');
  });

  def({ slug: 'wilson-current-mirror', category: cat, name: 'Wilson current mirror',
    description: 'Three NPNs: Q3 is the diode, Q2 mirrors it, and Q1 sits in the output with its base on the reference node. The feedback holds the output current within 1 % of 1 mA at a much higher output resistance than the simple mirror, for any collector voltage from 2 to 14 V.',
    sim: SIM(1e-4, 0.02, 15, 2e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 15, 0, 0);
    S.R('RREF', 'VCC', 'A', 13600, 1, 0, 'v');
    N(S, 'Q1', 2.4, 0.3, 'OUT', 'A', 'C');
    N(S, 'Q2', 1.2, 1.3, 'A', 'C', 0);
    N(S, 'Q3', 2.4, 1.3, 'C', 'C', 0);
    S.V('V2', 'vfunc', 'VT', 0, { wave: 'triangle', freq: 100, vpp: 12, levels: 'custom', offset: 8 }, 3.5, 0.9);
    S.R('RL', 'VT', 'OUT', 100, 3.5, -0.4, 'v');
    S.v('V out node', 'OUT').v('V ref node', 'A').i('I out', 'RL').i('I ref', 'RREF');
  });

  def({ slug: 'cascode-current-mirror', category: cat, name: 'Cascode current mirror',
    description: 'Q3 and Q4 are stacked on the Q1/Q2 mirror and keep Q2\'s collector voltage nearly constant, so the output current ignores the Early effect: the 1 mA reference is copied to within 2 % (the base currents) and the copy changes by only 0.14 % while the output terminal moves from 2 V to 14 V.',
    sim: SIM(1e-4, 0.02, 15, 2e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 15, 0, 0);
    S.R('RREF', 'VCC', 'B3', 13600, 1, 0, 'v');
    N(S, 'Q3', 2.4, -0.4, 'B3', 'B3', 'B1'); N(S, 'Q4', 3.6, -0.4, 'OUT', 'B3', 'C2');
    N(S, 'Q1', 2.4, 1.1, 'B1', 'B1', 0); N(S, 'Q2', 3.6, 1.1, 'C2', 'B1', 0);
    S.V('V2', 'vfunc', 'VT', 0, { wave: 'triangle', freq: 100, vpp: 12, levels: 'custom', offset: 8 }, 4.9, 0.7);
    S.R('RL', 'VT', 'OUT', 100, 4.9, -0.5, 'v');
    S.v('V out node', 'OUT').i('I out', 'RL').i('I ref', 'RREF');
  });

  def({ slug: 'mosfet-current-mirror', category: cat, name: 'MOSFET current mirror',
    description: 'M1 is diode-connected and M2 shares its V_GS, so a 1 mA reference is copied to the output (to within the channel-length modulation) while the output terminal sweeps 2 V to 14 V. The small ramp in the output current is the λ·V_DS term.',
    sim: SIM(1e-4, 0.02, 15, 2e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 15, 0, 0);
    S.R('RREF', 'VCC', 'G', 13300, 1, 0, 'v');
    S.p('M1', 'nmos', 2.4, 0.5, 'r', ['G', 'G', 0], MN);
    S.p('M2', 'nmos', 3.6, 0.5, 'r', ['OUT', 'G', 0], MN);
    S.V('V2', 'vfunc', 'VT', 0, { wave: 'triangle', freq: 100, vpp: 12, levels: 'custom', offset: 8 }, 4.9, 0.7);
    S.R('RL', 'VT', 'OUT', 100, 4.9, -0.5, 'v');
    S.v('V gate', 'G').v('V out node', 'OUT').i('I out', 'RL').i('I ref', 'RREF');
  });

  def({ slug: 'led-referenced-current-source', category: cat, name: 'LED-referenced constant-current source',
    description: 'A red LED holds the base at about 1.7 V. V_BE drops 0.65 V so RE = 1 kΩ carries about 1.05 mA and the collector current follows. The supply ramps 5 V to 15 V and the load current stays flat (the LED also acts as a temperature-compensation junction).',
    sim: SIM(1e-4, 0.02, 15, 2e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vfunc', 'VCC', 0, { wave: 'triangle', freq: 100, vpp: 10, levels: 'custom', offset: 10 }, 0, 0);
    S.R('R1', 'VCC', 'B', 4700, 1, 0, 'v');
    S.p('LED1', 'led', 1, 1.1, 'v', ['B', 0], { color: 'red' });
    N(S, 'Q1', 2.3, 0.3, 'C', 'B', 'E');
    S.R('RE', 'E', 0, 1000, 3.0, 1.2, 'v');
    S.R('RL', 'VCC', 'C', 2200, 3.0, -0.8, 'v');
    S.v('V supply', 'VCC').v('V base', 'B').v('V collector', 'C').i('I load', 'RL');
  });

  def({ slug: 'class-b-push-pull-crossover', category: cat, name: 'Class B push-pull stage: crossover distortion',
    description: 'A complementary emitter-follower pair with no bias: neither transistor conducts while |Vin| < 0.65 V, leaving a dead zone around each zero crossing. A 3 V sine into 100 Ω comes out with flat notches. The class AB circuit removes them.',
    sim: SIM(2e-6, 4e-3, 4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VP', 'VCC', 12, 0, -0.2); S.V('VN', 'vdc', 0, 'VEE', { v: 12 }, 0, 0.9);
    S.V('V1', 'vsin', 'IN', 0, { amp: 3, freq: 1000 }, 1, 0.35);
    N(S, 'Q1', 2.3, -0.4, 'VCC', 'IN', 'OUT'); P(S, 'Q2', 2.3, 1.1, 'VEE', 'IN', 'OUT');
    S.R('RL', 'OUT', 0, 100, 3.2, 0.35, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'class-ab-vbe-multiplier', category: cat, name: 'Class AB output stage with V_BE multiplier bias',
    description: 'Q3 with R3/R4 (1 kΩ each) forms a 1.3 V bias source between the bases of the output pair, which stops them from switching off and removes the crossover notch. The 3 V sine into 100 Ω is reproduced smoothly. The emitter resistors share current and stabilise the idle current.',
    sim: SIM(2e-6, 4e-3, 4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VP', 'VCC', 12, 0, -0.2); S.V('VN', 'vdc', 0, 'VEE', { v: 12 }, 0, 0.9);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 3, freq: 1000 }, 0, 2.4);
    S.C('CIN', 'SRC', 'BT', 10e-6, 1, 2.0);
    S.R('RB1', 'VCC', 'BT', 2200, 1.7, -0.8, 'v'); S.R('RB2', 'BB', 'VEE', 2200, 1.7, 1.9, 'v');
    N(S, 'Q3', 2.9, 0.6, 'BT', 'TAP', 'BB', Q3904);
    S.R('R3', 'BT', 'TAP', 1000, 3.6, -0.6, 'v'); S.R('R4', 'TAP', 'BB', 1000, 3.6, 1.7, 'v');
    N(S, 'Q1', 5.2, -0.5, 'VCC', 'BT', 'E1', { ...Q3904 }); P(S, 'Q2', 5.2, 1.8, 'VEE', 'BB', 'E2');
    S.R('RE1', 'E1', 'OUT', 1, 6.1, 0.0, 'h'); S.R('RE2', 'E2', 'OUT', 1, 6.1, 1.3, 'h');
    S.R('RL', 'OUT', 0, 100, 7.0, 0.65, 'v');
    S.v('V in', 'SRC').v('V bias top', 'BT').v('V bias bottom', 'BB').v('V out', 'OUT');
  });

  def({ slug: 'class-a-inductor-load-amplifier', category: cat, name: 'Class A amplifier with choke load',
    description: 'A 100 mH choke feeds the collector of a single transistor biased at about 20 mA. The choke carries the DC and, since its current cannot change instantly, lets the collector swing above the 12 V rail as well as below it (here from 8 V to nearly 14 V for a 50 mV input, the theoretical limit is 2 VCC), which a resistor load cannot do.',
    sim: SIM(2e-6, 4e-3, 26) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 12, 0, 1);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 0.05, freq: 1000 }, 0, -0.2);
    S.C('CIN', 'SRC', 'B', 10e-6, 1, 0);
    S.R('R1', 'VCC', 'B', 4700, 1.8, -0.9, 'v'); S.R('R2', 'B', 0, 820, 1.8, 1, 'v');
    N(S, 'Q1', 3.0, 0.3, 'C', 'B', 'E', { ...Q3904, bf: 100 });
    S.L('L1', 'VCC', 'C', 0.1, 3.9, -0.9, 'v', { dcr: 2 });
    S.R('RE', 'E', 0, 47, 3.9, 1.1, 'v'); S.C('CE', 'E', 0, 470e-6, 4.5, 1.1, 'v');
    S.C('COUT', 'C', 'OUT', 47e-6, 5.2, 0.3);
    S.R('RL', 'OUT', 0, 100, 5.9, 1, 'v');
    S.v('V in', 'SRC').v('V collector', 'C').v('V out', 'OUT');
  });

  def({ slug: 'class-c-tuned-amplifier', category: cat, name: 'Class C tuned RF amplifier',
    description: 'The base is self-biased negative by the drive, so the transistor conducts for only short pulses at the peaks of the 1 MHz drive. The LC tank (10 µH, 2.53 nF, resonant at 1 MHz) rings between the pulses and restores a clean sine of nearly 2 × VCC peak-to-peak on the collector.',
    sim: SIM(4e-9, 3e-5, 26, 1e-5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 12, 0, 1);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 3, freq: 1e6 }, 0, 0);
    S.C('CIN', 'SRC', 'B', 1e-9, 1, 0.3);
    S.R('RB', 'B', 0, 4700, 1.7, 1.2, 'v');
    N(S, 'Q1', 2.8, 0.3, 'C', 'B', 0);
    S.L('L1', 'VCC', 'C', 10e-6, 3.7, -1.4, 'v'); S.C('C1', 'VCC', 'C', 2.53e-9, 4.4, -1.4, 'v');
    S.R('RP', 'VCC', 'C', 20000, 5.1, -1.4, 'v');
    S.v('V drive', 'SRC').v('V base', 'B').v('V collector', 'C');
  });

  def({ slug: 'class-d-half-bridge-amplifier', category: cat, name: 'Class D amplifier: PWM half-bridge and LC filter',
    description: 'A comparator compares a 1 kHz, 2 V-peak sine with a 200 kHz triangle to make a PWM signal that drives a P/N MOSFET half-bridge from 12 V. The 100 µH / 1 µF output filter (cut-off about 16 kHz) removes the switching and leaves the 1 kHz sine on the 8 Ω load (a coupling capacitor removes the 6 V mid-rail offset).',
    sim: SIM(2e-8, 3e-3, 14, 5e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 12, 0, 0);
    S.V('V1', 'vsin', 'SIN', 0, { amp: 2, freq: 1000, offset: 6 }, 0, 1.3);
    S.V('V2', 'vfunc', 'TRI', 0, { wave: 'triangle', freq: 200000, vpp: 6, levels: 'custom', offset: 6 }, 0.9, 1.3);
    S.p('U1', 'comparator', 2.5, 0.2, 'r', ['SIN', 'TRI', 'PWM', 'VCC', 0], { tpd: 5e-8 });
    S.p('MP', 'pmos', 4.4, -0.3, 'r', ['SW', 'PWM', 'VCC'], PM);
    S.p('MN', 'nmos', 4.4, 1.0, 'r', ['SW', 'PWM', 0], NM);
    S.L('L1', 'SW', 'OUT', 100e-6, 5.5, 0.35);
    S.C('C1', 'OUT', 0, 1e-6, 6.2, 1.2, 'v'); S.C('CB', 'OUT', 'LD', 100e-6, 6.6, 0.35); S.R('RL', 'LD', 0, 8, 7.4, 1.2, 'v');
    S.v('V sine', 'SIN').v('V pwm', 'PWM').v('V switch', 'SW').v('V out', 'OUT').v('V load', 'LD');
  });

  def({ slug: 'mosfet-source-follower', category: cat, name: 'MOSFET common-drain (source follower)',
    description: 'The source follows the gate one V_GS below (about 1.5 V to 2 V) with a gain just under 1 and a very high input resistance. Here a 100 kΩ source drives a 4.7 kΩ load through the follower without loss.',
    ac: ['V1', 10, 1e9], sim: SIM(2e-6, 4e-3, 12) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 12, 0, 1);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 1000 }, 0, -0.1);
    S.R('RS1', 'SRC', 'S1', 100000, 0.9, -0.3);
    S.C('CIN', 'S1', 'G', 1e-6, 1.8, -0.3);
    S.R('R1', 'VCC', 'G', 1e6, 2.5, -0.9, 'v'); S.R('R2', 'G', 0, 1e6, 2.5, 1.2, 'v');
    S.p('M1', 'nmos', 3.7, 0.2, 'r', ['VCC', 'G', 'S'], MN);
    S.R('RS', 'S', 0, 2200, 4.5, 1.2, 'v');
    S.C('COUT', 'S', 'OUT', 10e-6, 5.2, 0.4);
    S.R('RL', 'OUT', 0, 4700, 5.9, 1.2, 'v');
    S.v('V gate', 'G').v('V source', 'S').v('V out', 'OUT');
  });

  def({ slug: 'mosfet-common-gate-amplifier', category: cat, name: 'MOSFET common-gate amplifier',
    description: 'Signal in at the source, out at the drain, gate bypassed to AC ground: a non-inverting stage with gain ≈ gm·RD, low input resistance (1/gm) and good high-frequency behaviour, the MOSFET counterpart of the common-base amplifier.',
    ac: ['V1', 100, 1e9], sim: SIM(2e-6, 4e-3, 14) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 12, 0, 1);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 0.05, freq: 1000 }, 0, -0.1);
    S.C('CIN', 'SRC', 'S', 10e-6, 1, 0);
    S.R('RS', 'S', 0, 1000, 1.7, 1.2, 'v');
    S.R('R1', 'VCC', 'G', 1e6, 2.4, -0.7, 'v'); S.R('R2', 'G', 0, 470000, 2.4, 1.3, 'v'); S.C('CG', 'G', 0, 10e-6, 3.1, 1.3, 'v');
    S.p('M1', 'nmos', 3.9, 0.3, 'r', ['D', 'G', 'S'], MN);
    S.R('RD', 'VCC', 'D', 3300, 4.8, -0.7, 'v');
    S.C('COUT', 'D', 'OUT', 10e-6, 5.5, 0.3);
    S.R('RL', 'OUT', 0, 10000, 6.2, 1.2, 'v');
    S.v('V in', 'SRC').v('V source', 'S').v('V drain', 'D').v('V out', 'OUT');
  });

  def({ slug: 'cmos-inverter-transfer-curve', category: cat, name: 'CMOS inverter: transfer curve and shoot-through current',
    description: 'A slow 0 V to 5 V triangle on the input of a complementary pair. The output flips near VDD/2 and the supply current has a sharp spike there, where both transistors conduct (shoot-through). Outside the transition the current is zero.',
    sim: SIM(2e-6, 0.01, 6, 1e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VDD', 'VDD', 5, 0, 0);
    S.V('V1', 'vfunc', 'IN', 0, { wave: 'triangle', freq: 200, vpp: 5, levels: 'from0' }, 0, 1.3);
    S.p('MP', 'pmos', 2, -0.3, 'r', ['OUT', 'IN', 'VDD'], PS);
    S.p('MN', 'nmos', 2, 1.0, 'r', ['OUT', 'IN', 0], NS);
    S.v('V in', 'IN').v('V out', 'OUT').i('I VDD', 'VDD');
  });

  def({ slug: 'cmos-inverter-load-capacitance', category: cat, name: 'CMOS inverter driving a capacitive load',
    description: 'A 100 kHz square wave into the pair, which drives 2 nF: the edges become exponentials set by the transistors\' on-resistance (the high-side P-channel is the weaker one, so the rise is slower than the fall). The supply current pulses charge and discharge the load.',
    sim: SIM(1e-8, 3e-5, 6, 1e-5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VDD', 'VDD', 5, 0, 0);
    S.V('V1', 'vsquare', 'IN', 0, { vlo: 0, vhi: 5, freq: 100000 }, 0, 1.3);
    S.p('MP', 'pmos', 2, -0.3, 'r', ['OUT', 'IN', 'VDD'], PS);
    S.p('MN', 'nmos', 2, 1.0, 'r', ['OUT', 'IN', 0], NS);
    S.C('CL', 'OUT', 0, 2e-9, 3.1, 1.2, 'v');
    S.v('V in', 'IN').v('V out', 'OUT').i('I VDD', 'VDD');
  });

  def({ slug: 'jfet-common-source-amplifier', category: cat, name: 'JFET common-source amplifier (self-bias)',
    description: 'The 1 MΩ gate resistor holds the gate at 0 V. The source resistor makes V_GS negative by the drain-current drop (self-bias). With the source bypassed the gain is gm·RD, here about 10: 0.1 V in, about 1 V out inverted, with very high input resistance.',
    ac: ['V1', 10, 1e8], sim: SIM(2e-6, 4e-3, 16) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 15, 0, 1);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 0.1, freq: 1000 }, 0, -0.1);
    S.C('CIN', 'SRC', 'G', 100e-9, 1, 0);
    S.R('RG', 'G', 0, 1e6, 1.7, 1.2, 'v');
    S.p('J1', 'njf', 2.8, 0.3, 'r', ['D', 'G', 'S'], J2N);
    S.R('RD', 'VCC', 'D', 4700, 3.7, -0.8, 'v');
    S.R('RS', 'S', 0, 1000, 3.7, 1.2, 'v'); S.C('CS', 'S', 0, 100e-6, 4.4, 1.2, 'v');
    S.C('COUT', 'D', 'OUT', 1e-6, 4.4, -0.2);
    S.R('RL', 'OUT', 0, 100000, 5.1, 0.7, 'v');
    S.v('V in', 'SRC').v('V drain', 'D').v('V source', 'S').v('V out', 'OUT');
  });

  def({ slug: 'jfet-current-regulator', category: cat, name: 'JFET constant-current regulator',
    description: 'A JFET with its gate tied to the source through RS (220 Ω) acts as a two-terminal current limiter: the current settles near 2.5 mA once the drain voltage exceeds the pinch-off region (about 2 V) and stays there while the supply sweeps from 0 to 15 V.',
    sim: SIM(1e-4, 0.02, 16, 2e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vfunc', 'VCC', 0, { wave: 'triangle', freq: 100, vpp: 15, levels: 'from0' }, 0, 0);
    S.R('RL', 'VCC', 'D', 1000, 1, 0, 'v');
    S.p('J1', 'njf', 2.3, 0.4, 'r', ['D', 0, 'S'], J2N);
    S.R('RS', 'S', 0, 220, 3.1, 1.3, 'v');
    S.v('V supply', 'VCC').v('V drain', 'D').i('I load', 'RL');
  });

  def({ slug: 'bjt-schmitt-trigger', category: cat, name: 'Emitter-coupled Schmitt trigger',
    description: 'Two transistors share RE. The divider from Q1\'s collector sets Q2\'s base. As the input triangle rises Q1 takes over and the output (Q2 collector) snaps high at an input of 5.4 V. On the way down it snaps back low at 3.6 V, so the two thresholds differ by about 1.8 V.',
    sim: SIM(2e-6, 4e-3, 13) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 12, 0, 1);
    S.V('V1', 'vfunc', 'IN', 0, { wave: 'triangle', freq: 500, vpp: 8, levels: 'from0' }, 0, 0.1);
    S.R('RC1', 'VCC', 'C1', 1000, 1.7, -0.8, 'v');
    N(S, 'Q1', 2.9, 0.3, 'C1', 'IN', 'E');
    S.R('RA', 'C1', 'B2', 2200, 3.9, -0.9);
    S.R('RB', 'B2', 0, 4700, 3.9, 1.2, 'v');
    N(S, 'Q2', 5.1, 0.3, 'OUT', 'B2', 'E');
    S.R('RC2', 'VCC', 'OUT', 1000, 5.9, -0.8, 'v');
    S.R('RE', 'E', 0, 470, 6.7, 1.2, 'v');
    S.v('V in', 'IN').v('V c1', 'C1').v('V out', 'OUT').v('V emitter', 'E');
  });

  def({ slug: 'bjt-phase-splitter', category: cat, name: 'Unity-gain phase splitter',
    description: 'With RC = RE = 1 kΩ the same collector current gives opposite signals at the collector (inverted) and emitter (in phase), each about 0.98 of the input: a single-transistor way to drive a push-pull stage from one input.',
    sim: SIM(2e-6, 4e-3, 12) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    supply(S, 12, 0, 1);
    S.V('V1', 'vsin', 'SRC', 0, { amp: 2, freq: 1000 }, 0, -0.1);
    S.C('CIN', 'SRC', 'B', 10e-6, 1, 0);
    S.R('R1', 'VCC', 'B', 47000, 1.7, -0.8, 'v'); S.R('R2', 'B', 0, 22000, 1.7, 1.1, 'v');
    N(S, 'Q1', 2.9, 0.3, 'C', 'B', 'E');
    S.R('RC', 'VCC', 'C', 1000, 3.8, -0.8, 'v'); S.R('RE', 'E', 0, 1000, 3.8, 1.2, 'v');
    S.C('C2', 'C', 'OUTC', 10e-6, 4.5, -0.2); S.R('RL1', 'OUTC', 0, 10000, 5.2, 0.5, 'v');
    S.C('C3', 'E', 'OUTE', 10e-6, 4.5, 1.2); S.R('RL2', 'OUTE', 0, 10000, 5.2, 1.9, 'v');
    S.v('V in', 'SRC').v('V collector', 'OUTC').v('V emitter', 'OUTE');
  });

  def({ slug: 'mosfet-voltage-controlled-resistor', category: cat, name: 'MOSFET as a voltage-controlled resistor',
    description: 'For small drain-source signals the transistor works in the triode region as a resistor controlled by the gate: Rds ≈ 1/(kp·(Vgs − Vt)). A 20 Hz gate ramp (3 V to 8 V) slides it from about 500 Ω to 100 Ω, so the 5 kHz, 0.1 V tone through the 1 kΩ divider changes amplitude.',
    sim: SIM(1e-5, 0.05, 0.3, 5e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 0.1, freq: 5000 }, 0, 0);
    S.R('R1', 'IN', 'OUT', 1000, 1, 0);
    S.p('M1', 'nmos', 2.3, 0.4, 'r', ['OUT', 'G', 0], { vto: 2, kp: 0.002, lambda: 0 });
    S.V('V2', 'vfunc', 'G', 0, { wave: 'triangle', freq: 20, vpp: 5, levels: 'custom', offset: 5.5 }, 1.2, 1.2);
    S.v('V in', 'IN').v('V out', 'OUT').v('V gate', 'G');
  });
}
