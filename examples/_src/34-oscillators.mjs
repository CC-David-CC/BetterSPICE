import { sch, SIM, TAU, OP, Q3904, Q3906, D4148, eng } from './_k.mjs';

export default function (def) {
  const cat = 'Oscillators';
  const N = (S, id, col, row, c, b, e, p = Q3904) => S.p(id, 'npn', col, row, 'r', [c, b, e], p);
  const P = (S, id, col, row, c, b, e, p = Q3906) => S.p(id, 'pnp', col, row, 'r', [c, b, e], p);
  const A = (S, id, col, row, nets, p = OP) => S.p(id, 'opamp', col, row, 'r', nets, p, '3pin');
  // supply that steps on at t = 1 us: the turn-on transient kicks LC oscillators into life
  const kick = (S, v, col, row) => S.V('VCC', 'vpulse', 'VCC', 0, { v1: 0, v2: v, rise: 1e-6, fall: 1e-6, width: 10, period: 20 }, col, row);
  const T555 = (S, id, col, row, nets) => S.p(id, 'timer555', col, row, 'r', nets, {});

  def({ slug: 'colpitts-oscillator-bjt', category: cat, name: 'Colpitts oscillator (common-base BJT, 1 MHz)',
    description: 'The tank L1 (10 µH) with the series pair C1 = C2 = 5.1 nF resonates at 1 MHz. The C1/C2 divider feeds part of the collector swing back to the emitter of a common-base stage. The turn-on step of the supply starts it, the amplitude grows over a few tens of cycles and is limited by the transistor.',
    sim: SIM(5e-9, 6e-5, 22, 1e-5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    kick(S, 9, 0, 1);
    S.R('R1', 'VCC', 'B', 47000, 1, -0.2, 'v'); S.R('R2', 'B', 0, 15000, 1, 1.0, 'v'); S.C('CB', 'B', 0, 2.2e-9, 1.7, 1.0, 'v');
    N(S, 'Q1', 2.8, 0.4, 'CN', 'B', 'X');
    S.L('L1', 'VCC', 'CN', 10e-6, 3.7, -1.0, 'v');
    S.C('C1', 'CN', 'X', 5.1e-9, 4.4, 0.2);
    S.C('C2', 'X', 0, 5.1e-9, 4.4, 1.5, 'v');
    S.R('RE', 'X', 0, 1000, 3.7, 1.5, 'v');
    S.C('CO', 'CN', 'OUT', 100e-12, 5.1, -0.8); S.R('RL', 'OUT', 0, 100000, 5.9, 0.0, 'v');
    S.v('V collector', 'CN').v('V emitter', 'X').v('V out', 'OUT');
  });

  def({ slug: 'hartley-oscillator-bjt', category: cat, name: 'Hartley oscillator (tapped inductor, about 1 MHz)',
    description: 'The tank is two 5 µH inductors in series with a 2.53 nF capacitor across them. The tap joins the supply, so collector and base are driven in antiphase and the common-emitter stage supplies the extra 180°. The supply step starts it and the swing settles at several volts around 1 MHz.',
    sim: SIM(5e-9, 6e-5, 22, 1e-5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    kick(S, 9, 0, 1);
    S.R('R1', 'VCC', 'B', 47000, 1, -0.2, 'v'); S.R('R2', 'B', 0, 12000, 1, 1.0, 'v');
    S.C('CC', 'BN', 'B', 10e-9, 1.8, 0.4);
    N(S, 'Q1', 2.9, 0.4, 'CN', 'B', 'E');
    S.R('RE', 'E', 0, 1000, 3.7, 1.5, 'v'); S.C('CE', 'E', 0, 100e-9, 4.3, 1.5, 'v');
    S.L('L1', 'CN', 'VCC', 5e-6, 4.0, -1.0, 'h'); S.L('L2', 'VCC', 'BN', 5e-6, 2.8, -1.0, 'h');
    S.C('CT', 'CN', 'BN', 2.53e-9, 3.4, -2.0);
    S.v('V collector', 'CN').v('V feedback', 'BN').v('V base', 'B');
  });

  def({ slug: 'clapp-oscillator-bjt', category: cat, name: 'Clapp oscillator (series-tuned Colpitts, about 3.5 MHz)',
    description: 'A Colpitts with a small capacitor C3 = 100 pF in series with the inductor: because C3 is much smaller than C1 and C2, the frequency (about 3.5 MHz with L = 25 µH: C3 alone would give 3.2 MHz, and C1 and C2 in series add a little) depends almost only on L and C3, and the transistor capacitances barely pull it. RFC supplies the collector.',
    sim: SIM(2e-9, 2e-5, 22, 4e-6) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    kick(S, 9, 0, 1);
    S.R('R1', 'VCC', 'B', 47000, 1, -0.2, 'v'); S.R('R2', 'B', 0, 15000, 1, 1.0, 'v'); S.C('CB', 'B', 0, 100e-9, 1.7, 1.0, 'v');
    N(S, 'Q1', 2.8, 0.4, 'CN', 'B', 'X');
    S.L('RFC', 'VCC', 'CN', 1e-3, 3.7, -1.0, 'v');
    S.C('C1', 'CN', 'X', 1e-9, 4.4, 0.2); S.C('C2', 'X', 0, 1e-9, 4.4, 1.5, 'v');
    S.R('RE', 'X', 0, 1000, 3.7, 1.5, 'v');
    S.C('C3', 'CN', 'T', 100e-12, 5.2, -1.0); S.L('L1', 'T', 0, 25e-6, 5.9, 0.2, 'v');
    S.v('V collector', 'CN').v('V emitter', 'X').v('V tank', 'T');
  });

  const QMV = { ...Q3904, rb: 100 };
  def({ slug: 'bjt-astable-multivibrator', category: cat, name: 'Transistor astable multivibrator',
    description: 'Two cross-coupled NPN stages: each collector drives the other base through a 1 µF capacitor that recharges through 47 kΩ. The transistors take turns conducting for about 0.69·R·C ≈ 33 and 35 ms (the base resistors are 47 kΩ and 51 kΩ), so the two collectors give complementary square waves at about 15 Hz ideal, 14.2 Hz measured (the 0.65 V base-emitter drop at a 5 V supply lengthens each half-period).',
    sim: (m => (m.simulate.method = 'gear', m))(SIM(5e-5, 0.4, 6, 0.05)) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 5, 0, 0.7);
    S.R('RC1', 'VCC', 'C1', 470, 1.4, -0.4, 'v'); S.R('RB1', 'VCC', 'B1', 47000, 1.8, 1.5, 'v');
    N(S, 'Q1', 2.4, 0.8, 'C1', 'B1', 0, QMV);
    S.C('CA', 'C1', 'B2', 1e-6, 3.3, -0.4);
    S.C('CB', 'C2', 'B1', 1e-6, 3.3, 1.9);
    N(S, 'Q2', 4.6, 0.8, 'C2', 'B2', 0, QMV);
    S.R('RC2', 'VCC', 'C2', 470, 5.4, -0.4, 'v'); S.R('RB2', 'VCC', 'B2', 51000, 4.0, 1.5, 'v');
    S.v('V c1', 'C1').v('V c2', 'C2').v('V b1', 'B1').v('V b2', 'B2');
  });

  def({ slug: 'bjt-monostable-multivibrator', category: cat, name: 'Transistor monostable (one-shot)',
    description: 'Q2 normally conducts through its 100 kΩ base resistor. A positive-going trigger (VT steps 0 to 5 V, through RT) turns Q1 on, its collector falls and C2 pulls Q2\'s base negative, and C2 holds Q2 off until it recharges (the trigger must end before the pulse does, here 150 ms against 76 ms): one output pulse per trigger of 0.1 s · ln((5 + 4.25) / (5 − 0.65)) ≈ 75 ms (76 ms measured, the ideal 0.69·R·C is 69 ms, but the base sits 4.25 V below ground at the start, not 5 V, and turns on at 0.65 V).',
    sim: SIM(1e-4, 0.4, 6, 0.05) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 5, 0, 0.7);
    S.V('VT', 'vpulse', 'TR', 0, { v1: 0, v2: 5, delay: 0.05, width: 0.15, period: 0.3, rise: 1e-4, fall: 1e-4 }, 0, 2.2);
    S.R('RT', 'TR', 'B1', 10000, 0.9, 2.2);
    S.R('RC1', 'VCC', 'C1', 1000, 1.4, -0.4, 'v'); S.R('RB1', 'B1', 0, 47000, 1.8, 3.5, 'v');
    N(S, 'Q1', 2.4, 0.8, 'C1', 'B1', 0);
    S.C('C2', 'C1', 'B2', 1e-6, 3.3, -0.4);
    S.R('RB2', 'VCC', 'B2', 100000, 4.0, 1.5, 'v');
    N(S, 'Q2', 4.6, 0.8, 'OUT', 'B2', 0);
    S.R('RC2', 'VCC', 'OUT', 1000, 5.4, -0.4, 'v');
    S.v('V trigger', 'TR').v('V c1', 'C1').v('V out', 'OUT');
  });

  def({ slug: 'bjt-bistable-flip-flop', category: cat, name: 'Transistor bistable (Eccles-Jordan flip-flop)',
    description: 'Two cross-coupled inverters with resistive feedback: one transistor is on, the other off, and the state is held. A short pulse on the SET input turns Q1 on (Q2 off) at 20 ms, and a pulse on RESET at 60 ms flips it back. Until the SET pulse both collectors sit at the unstable symmetric point (1.34 V), so the SET at 20 ms is the first real event.',
    sim: SIM(5e-5, 0.1, 6, 0.01) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 5, 0, 0.7);
    S.V('VS', 'vpulse', 'SET', 0, { v1: 0, v2: 5, delay: 0.02, width: 2e-3, period: 1, rise: 1e-5, fall: 1e-5 }, 0, 2.3);
    S.V('VR', 'vpulse', 'RST', 0, { v1: 0, v2: 5, delay: 0.06, width: 2e-3, period: 1, rise: 1e-5, fall: 1e-5 }, 6.5, 2.3);
    S.R('RS', 'SET', 'B1', 22000, 1.2, 2.3);
    S.R('RR', 'RST', 'B2', 22000, 5.4, 2.3);
    S.R('RC1', 'VCC', 'C1', 1000, 1.4, -0.4, 'v'); S.R('RF1', 'C1', 'B2', 10000, 3.4, -0.4);
    N(S, 'Q1', 2.4, 0.8, 'C1', 'B1', 0);
    N(S, 'Q2', 4.4, 0.8, 'C2', 'B2', 0);
    S.R('RC2', 'VCC', 'C2', 1000, 5.4, -0.4, 'v'); S.R('RF2', 'C2', 'B1', 10000, 3.4, 1.9);
    S.R('RG1', 'B1', 0, 47000, 1.6, 1.9, 'v'); S.R('RG2', 'B2', 0, 47000, 5.0, 1.9, 'v');
    S.v('V set', 'SET').v('V reset', 'RST').v('V c1', 'C1').v('V c2', 'C2');
  });

  def({ slug: 'wien-bridge-diode-limited', category: cat, name: 'Wien-bridge oscillator, 1 kHz, soft diode limiting (1.6 V peak)',
    description: 'R = 10 kΩ and C = 16 nF set 1 kHz. The gain 1 + Rf/Rg starts above 3 and the diodes across part of Rf shunt more of it as the swing grows, so the amplitude settles at about 1.6 V peak with low distortion instead of clipping at the supply.',
    sim: SIM(5e-6, 0.06, 4, 5e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    A(S, 'U1', 2.5, 0.5, ['P', 'N', 'OUT']);
    S.R('R1', 'OUT', 'M', 10000, 0.8, -0.8); S.C('C1', 'M', 'P', 16e-9, 1.5, -0.8);
    S.R('R2', 'P', 0, 10000, 1.2, 1.6, 'v'); S.C('C2', 'P', 0, 16e-9, 1.9, 1.6, 'v', { ic: 0.5 });
    S.R('RG', 'N', 0, 10000, 3.5, 1.7, 'v');
    S.R('RF1', 'OUT', 'F', 12000, 3.4, -1.9);
    S.R('RF2', 'F', 'N', 10000, 4.4, -0.8);
    S.D('D1', 'F', 'N', D4148, 5.6, -0.7, 'h'); S.D('D2', 'N', 'F', D4148, 5.6, 0.4, 'h');
    S.v('V out', 'OUT').v('V p', 'P');
  });

  def({ slug: '555-low-duty-astable', category: cat, name: '555 astable with diode: duty cycle below 50 %',
    description: 'A diode across R_B lets C charge through R_A only (1 kΩ) and discharge through R_B (10 kΩ) alone: high time about 9.5 µs (0.69·R_A·C is 6.9 µs, but the diode drop lowers the charging target to about 4.4 V, so ln 2 becomes ln 2.56), low time 0.69·R_B·C ≈ 69 µs (71 µs measured): about 12 % duty at 12.4 kHz, impossible with the plain astable.',
    sim: SIM(2e-7, 5e-4, 6, 5e-5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 5, 0, 0.5);
    T555(S, 'U1', 3.5, 0.5, [0, 'TH', 'OUT', 'VCC', 'CT', 'TH', 'DS', 'VCC']);
    S.C('CC', 'CT', 0, 10e-9, 3.8, 1.9, 'v');
    S.R('RA', 'VCC', 'DS', 1000, 1.8, -0.7, 'v'); S.R('RB', 'DS', 'TH', 10000, 1.8, 0.8);
    S.D('D1', 'DS', 'TH', D4148, 1.8, 2.0, 'h');
    S.C('CT1', 'TH', 0, 10e-9, 0.8, 1.5, 'v');
    S.v('V cap', 'TH').v('V out', 'OUT');
  });

  def({ slug: '555-voltage-controlled-oscillator', category: cat, name: '555 VCO: frequency modulation through the control pin',
    description: 'Driving the control pin (pin 5) moves the 555\'s comparator thresholds from the usual 2/3 and 1/3 of VCC, so the astable frequency follows the voltage there. A 50 Hz sine of ±2 V around 8 V swings the 4.8 kHz output (1.44 / ((RA + 2 RB) C) at the default 2/3 threshold) between 3.2 and 6.5 kHz, roughly ±35 % (frequency modulation).',
    sim: SIM(2e-7, 4e-2, 13, 4e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 12, 0, 0.5);
    S.DC('VB', 'VBS', 8, 0.9, 2.4);
    S.V('VM', 'vsin', 'CTRL', 'VBS', { amp: 2, freq: 50 }, 1.8, 2.4);
    T555(S, 'U1', 3.5, 0.5, [0, 'TH', 'OUT', 'VCC', 'CTRL', 'TH', 'DS', 'VCC']);
    S.R('RA', 'VCC', 'DS', 10000, 1.8, -0.7, 'v'); S.R('RB', 'DS', 'TH', 10000, 1.8, 0.8);
    S.C('CT', 'TH', 0, 10e-9, 0.9, 1.6, 'v');
    S.v('V out', 'OUT').v('V cap', 'TH').v('V control', 'CTRL');
  });

  def({ slug: '555-schmitt-trigger', category: cat, name: '555 as a Schmitt trigger',
    description: 'Trigger and threshold inputs joined: the output goes high below VCC/3 (1.7 V) and low above 2VCC/3 (3.3 V), so the noisy 4 V p-p input sine (0.5 to 4.5 V) becomes a clean inverted square wave with 1.7 V of hysteresis (the bipolar 555 output is 3.3 V when high, 1.7 V below VCC).',
    sim: SIM(1e-6, 4e-3, 6) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 5, 0, 0.5);
    S.V('V1', 'vsin', 'M', 0, { amp: 1.8, freq: 1000, offset: 2.5 }, 0.9, 2.2);
    S.V('V2', 'vsin', 'IN', 'M', { amp: 0.2, freq: 23000 }, 1.8, 2.2);
    T555(S, 'U1', 3.5, 0.5, [0, 'IN', 'OUT', 'VCC', 'CT', 'IN', 'IN', 'VCC']);
    S.C('CC', 'CT', 0, 10e-9, 3.8, 1.9, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: '555-sawtooth-oscillator', category: cat, name: '555 sawtooth generator (constant-current charge)',
    description: 'A PNP current source (about 1 mA) charges CC linearly instead of through a resistor. The 555 discharges it at 2/3 VCC and releases at 1/3 VCC, so the capacitor voltage is a nearly straight ramp from 3.8 V to 8 V rather than an exponential. The base divider puts the emitter at 9.1 V: a PNP source whose emitter sits below the top of the ramp would saturate and stop charging. Frequency: C·ΔV / I = 100 nF × 4 V / 1 mA gives 2.5 kHz. The simulation shows 2.3 kHz (the ramp is 4.2 V and the current falls to 0.95 mA as the collector rises).',
    sim: SIM(5e-7, 2e-3, 13, 2e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('VCC', 'VCC', 12, 0, 0.5);
    S.R('RB1', 'VCC', 'PB', 10000, 1.0, -0.8, 'v'); S.R('RB2', 'PB', 0, 24000, 1.0, 1.7, 'v');
    P(S, 'Q1', 2.2, 0.4, 'CAP', 'PB', 'PE');
    S.R('RE', 'VCC', 'PE', 2900, 2.9, -1.5, 'v');
    T555(S, 'U1', 4.8, 0.5, [0, 'CAP', 'OUT', 'VCC', 'CT', 'CAP', 'CAP', 'VCC']);
    S.C('CC', 'CAP', 0, 100e-9, 2.9, 1.8, 'v');
    S.C('CTL', 'CT', 0, 10e-9, 5.1, 1.9, 'v');
    S.v('V ramp', 'CAP').v('V out', 'OUT').i('I charge', 'CC');
  });

  def({ slug: 'triangle-square-function-generator', category: cat, name: 'Op-amp triangle and square wave generator',
    description: 'A Schmitt-trigger op-amp (output ±15 V) drives an integrator. The integrator output feeds back through R2 to the trigger, which flips whenever the triangle reaches ±(R2/R1)·Vsat = ±5 V. Frequency = R1/(4·R2·R3·C) ≈ 1.6 kHz (1.57 kHz in the simulation). An ideal circuit sits exactly at 0 V and never starts, so C1 begins with 0.5 V of charge. A real one starts from noise.',
    sim: SIM(1e-6, 4e-3, 16, 5e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    A(S, 'U1', 1.5, 0.5, ['P', 0, 'SQ']);
    S.R('R1', 'SQ', 'P', 30000, 0.7, -1.2); S.R('R2', 'TRI', 'P', 10000, 0.4, 1.8, 'H');
    S.R('R3', 'SQ', 'N2', 10000, 3.0, 0.5);
    A(S, 'U2', 4.4, 0.5, [0, 'N2', 'TRI']);
    S.C('C1', 'N2', 'TRI', 47e-9, 4.4, -1.4, 'h', { ic: 0.5 });
    S.v('V square', 'SQ').v('V triangle', 'TRI');
  });

  def({ slug: 'diac-relaxation-oscillator', category: cat, name: 'Diac relaxation oscillator',
    description: 'C1 charges through R1 (470 kΩ) from 50 V until it reaches the diac breakover voltage (32 V). The diac then conducts, dumps the charge into the 100 Ω load as a sharp pulse, and turns off again when C1 is down to about 26 V. This is the trigger circuit of a lamp dimmer.',
    sim: SIM(1e-6, 6e-2, 60, 6e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 50, 0, 0.5);
    S.R('R1', 'VIN', 'CAP', 470000, 1.2, -0.7, 'v');
    S.C('C1', 'CAP', 0, 22e-9, 1.2, 1.8, 'v');
    S.p('D1', 'diac', 2.6, 0.4, 'h', ['CAP', 'LD'], {});
    S.R('RL', 'LD', 0, 100, 3.6, 1.4, 'v');
    S.v('V cap', 'CAP').v('V load', 'LD');
  });

  def({ slug: 'neon-lamp-relaxation-oscillator', category: cat, name: 'Gas-discharge tube relaxation oscillator',
    description: 'A 150 V source charges C1 (1 nF) through 10 MΩ (τ = 10 ms). The gas discharge tube fires at about 105 V, pulls the capacitor down to about 82 V and extinguishes so the cycle restarts, about 250 times a second: a sawtooth, the classic neon-lamp flasher (10 ms × ln((150 − 82.7)/(150 − 104.9)) = 4.0 ms per cycle). Raise C for a slower flash.',
    sim: SIM(2e-6, 5e-2, 160, 5e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 150, 0, 0.5);
    S.R('R1', 'VIN', 'CAP', 1e7, 1.2, -0.7, 'v');
    S.C('C1', 'CAP', 0, 1e-9, 1.2, 1.8, 'v');
    S.p('G1', 'gdt', 2.6, 0.4, 'r', ['CAP', 'LD'], {});
    S.R('RL', 'LD', 0, 1000, 3.6, 1.4, 'v');
    S.v('V cap', 'CAP').v('V load', 'LD');
  });

  def({ slug: 'vco-block-voltage-to-frequency', category: cat, name: 'Voltage-controlled oscillator: control sweep',
    description: 'A behavioural VCO (f0 = 1 kHz, 1 kHz per volt) driven by a 0 V to 4 V ramp: the output frequency climbs from 1 kHz to 5 kHz over the sweep, so the pulses crowd together as the control voltage rises. The basic block of every PLL and frequency synthesiser.',
    sim: SIM(1e-6, 0.02, 6, 2e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vfunc', 'CT', 0, { wave: 'sawtooth', freq: 50, vpp: 4, levels: 'from0' }, 0, 0.5);
    S.p('X1', 'vco', 2.5, 0.5, 'r', ['CT', 'OUT', 0], { f0: 1000, kvco: 1000, vhi: 5 });
    S.v('V control', 'CT').v('V out', 'OUT');
  });

  def({ slug: 'joule-thief', category: cat, name: 'Joule thief (blocking oscillator, boosts 1.2 V to light an LED)',
    description: 'A single transistor and a two-winding transformer. The winding in the base circuit feeds back to switch the transistor on until the core saturates or the current peaks. The collapsing field then kicks the collector above the battery voltage, lighting a white LED from only 1.2 V in pulses every 0.3 ms or so.',
    sim: SIM(5e-7, 2e-3, 6, 2e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VB', 1.2, 0, 0.5);
    S.p('T1', 'xfmr', 2.6, 0.5, 'r', ['VB', 'CN', 'BX', 'VB'], { lp: 1e-3, ratio: 1, k: 0.98 });
    S.R('R1', 'BX', 'B', 1000, 2.6, 2.4);
    N(S, 'Q1', 4.4, 1.0, 'CN', 'B', 0);
    S.p('LED1', 'led', 4.4, -0.7, 'v', ['CN', 'VB'], { color: 'white' });
    S.v('V collector', 'CN').v('V base', 'B');
    S.i('I led', 'LED1');
  });
}

/** CK audit: numeric checks of what the descriptions claim (outside reference: hand calculation). */
export const checks = {
  // f = 1.44 / ((10 k + 2 x 10 k) 10 nF) = 4.8 kHz with the control pin at 8 V (2/3 of 12 V); 3.2 kHz at 10 V, 6.5 kHz at 6 V.
  '555-voltage-controlled-oscillator': R => { const bad = [], want = [[3e-3, 7e-3, 3200], [8e-3, 12e-3, 4870], [13e-3, 17e-3, 6500]]; for (const [a, b, f0] of want) { const f = R.freq('OUT', a, b, 5); if (Math.abs(f / f0 - 1) > 0.1) bad.push(`${(f).toFixed(0)} Hz at ${a * 1e3} ms, expected ${f0}`); } return bad; },
  // PNP source I = (12 - 9.1 V) / 2.9 k = 1 mA into 100 nF: the 3.8 to 8 V ramp takes about 440 us (2.3 kHz); with the old bias (emitter at 4.5 V) it saturated above 4.4 V and gave 1.5 kHz.
  '555-sawtooth-oscillator': R => { const f = R.freq('RAMP', 8e-4, 2e-3, 6), w = R.win('RAMP', 8e-4, 2e-3), bad = []; if (!(f > 2150 && f < 2450)) bad.push(`${f.toFixed(0)} Hz, expected 2.3 kHz`); if (!(w.min > 3.6 && w.min < 4.1 && w.max > 7.8 && w.max < 8.2)) bad.push(`ramp ${w.min.toFixed(2)}..${w.max.toFixed(2)} V, expected 3.8..8 V`); return bad; },
  // f = R1 / (4 R2 R3 C) = 1.6 kHz, triangle at +-(R2/R1) Vsat; the ideal circuit sits at 0 V forever unless C1 starts charged.
  'triangle-square-function-generator': R => {
    const bad = [], f = R.freq('SQUARE', 1e-3, 4e-3, 0), w = R.win('TRIANGLE', 1e-3, 4e-3);
    if (!(f > 1500 && f < 1650)) bad.push(`square wave ${f.toFixed(0)} Hz, expected 1.6 kHz (R1 / (4 R2 R3 C) = 1596 Hz)`);
    if (!(w.max > 4.7 && w.max < 5.3 && w.min < -4.7 && w.min > -5.3)) bad.push(`triangle ${w.min.toFixed(2)}..${w.max.toFixed(2)} V, expected +-5 V`);
    return bad;
  },
};
