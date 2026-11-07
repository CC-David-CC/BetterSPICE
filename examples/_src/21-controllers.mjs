// Controller-IC examples (pwmctl, gatedrv): UC3843 boost, TL494 buck, TPS40200 buck with a
// bootstrapped high-side driver, transition-mode PFC, LLC half bridge.
import { vert, horz } from './_h.mjs';

const SK = { is: 3e-5, n: 1.1, rs: 0.03, bv: 60, cj0: 1.1e-10 };
const NMOS = { vto: 2, kp: 20 };

/** Wire `len` units from `pt` in direction (dx, dy) and put label `name` at the end. */
function tag(c, pt, dx, dy, name, len = 1) {
  const e = [pt[0] + dx * len, pt[1] + dy * len];
  c.wire(pt, e);
  c.label(name, e);
  return e;
}

/** pwmctl at origin o (rotation 0) with the 9 standard pins taken to labels. */
function pwm9(c, id, o, p, variant, names) {
  c.sym(id, 'pwmctl', o, 'r', p, variant);
  const n = { vin: 'VCC', fb: 'FB', comp: 'COMP', ss: 'SS', en: 'VCC', rt: 'RT', cs: 'CS', gate: 'GATE', ...names };
  for (const k of ['vin', 'fb', 'comp', 'ss', 'en', 'rt']) tag(c, c.pin(id, k), -1, 0, n[k]);
  for (const k of ['cs', 'gate']) tag(c, c.pin(id, k), 1, 0, n[k]);
  const g = c.pin(id, 'gnd');
  c.wire(g, [g[0], g[1] + 1]);
  c.gnd([g[0], g[1] + 1]);
}

/** SS cap and RT resistor to ground from labels SS / RT, in a column at x from y. */
function ssRt(c, x, y) {
  c.label('SS', [x, y]);
  vert(c, 'CSS', 'cap', x, y, y + 6, { c: 1e-7 });
  c.gnd([x, y + 6]);
  c.label('RT', [x + 3, y]);
  vert(c, 'RRT', 'res', x + 3, y, y + 6, { r: 10e3 });
  c.gnd([x + 3, y + 6]);
}

export default function (def) {
  const cat = 'Power management';

  def({ slug: 'uc3843-boost-12v-to-24v', category: cat, name: 'UC3843 current-mode boost 12 V → 24 V',
    description: 'U1 (UC3843-class peak-current-mode controller, 100 kHz) turns M1 on at every clock tick and off when the current-sense voltage on RS reaches (COMP − 1.4 V) / 3. Slope compensation (30 mV/µs) keeps the inner loop stable at 50 % duty and 150 ns of leading-edge blanking hides the turn-on spike. The error amplifier compares FB with 2.5 V: R1/R2 set 2.5 × (1 + 86.4k/10k) = 24 V; RC/CC/CP compensate the outer loop. Watch I L1 ramp up and down every cycle and V out settle at 24 V after the 2 ms soft start. At the default 0.5 A load the inductor current falls to zero before each clock (discontinuous mode: 4.4 µs on, 4.2 µs falling, 1.4 µs idle), so the duty is 44 %, not the 50 % of 1 − 12 / 24.',
    sim: { dt: 1e-7, speed: 1e-3, vRange: 30, simulate: { stop: 0.01, maxStep: 2e-7 } } }, c => {
    vert(c, 'VIN', 'vdc', 2, 4, 14, { v: 12 }); c.label('VCC', [2, 4]); c.gnd([2, 14]);
    pwm9(c, 'U1', [12, 10], { fsw: 1e5, vref: 2.5, uvlo_on: 8.4, uvlo_off: 7.6, slope: 3e4, ss_time: 2e-3, dmax: 0.9, blanking: 1.5e-7 }, 'cmode');
    // power stage
    c.label('VCC', [20, 4]);
    horz(c, 'L1', 'ind', 4, 20, 26, { l: 22e-6, dcr: 0.02 });
    c.sym('M1', 'nmos', [25, 10], 'r', NMOS); // d (26,8) g (23,10) s (26,12)
    c.wire([26, 4], [26, 8]);
    tag(c, [23, 10], -1, 0, 'GATE');
    vert(c, 'RS', 'res', 26, 12, 18, { r: 0.1 }); c.gnd([26, 18]);
    tag(c, [26, 12], 1, 0, 'CS');
    horz(c, 'D1', 'diode', 4, 26, 32, SK, { variant: 'schottky' });
    c.label('VOUT', [32, 4]);
    vert(c, 'C1', 'cap', 32, 4, 12, { c: 100e-6, esr: 0.02 }); c.gnd([32, 12]);
    vert(c, 'RL', 'res', 35, 4, 12, { r: 48 }); c.wire([32, 4], [35, 4]); c.gnd([35, 12]);
    vert(c, 'R1', 'res', 38, 4, 10, { r: 86400 }); c.wire([35, 4], [38, 4]);
    vert(c, 'R2', 'res', 38, 10, 16, { r: 10000 }); c.gnd([38, 16]);
    tag(c, [38, 10], 1, 0, 'FB');
    // compensation
    c.label('COMP', [4, 20]);
    vert(c, 'RC', 'res', 4, 20, 26, { r: 20000 });
    vert(c, 'CC', 'cap', 4, 26, 32, { c: 1e-8 }); c.gnd([4, 32]);
    c.wire([4, 20], [7, 20]);
    vert(c, 'CP', 'cap', 7, 20, 26, { c: 2.2e-10 }); c.gnd([7, 26]);
    ssRt(c, 10, 22);
    c.v('V out', [32, 4]).v('GATE', [23, 10]).v('CS', [27, 12]).v('COMP', [4, 20]).i('I L1', 'L1');
  });

  def({ slug: 'tl494-buck-12v-to-5v', category: cat, name: 'TL494 voltage-mode buck 12 V → 5 V',
    description: 'U1 (TL494-class voltage-mode PWM, 100 kHz) compares COMP with its 2 V sawtooth: the duty is (COMP − 0.5 V) / 2 V. S1 (the switch it drives) chops 12 V, D1 freewheels and L1/C1 average it to 5 V for the 5 Ω load. The error amplifier integrates FB − 0.8 V on CC (680 nF, a slow loop that stays below the 2.3 kHz LC resonance); the reference ramps up over 1 ms (soft start). V out reaches 5.0 V in about 6 ms without overshoot.',
    sim: { dt: 1e-7, speed: 1e-3, vRange: 14, simulate: { stop: 0.008, maxStep: 2e-7 } } }, c => {
    vert(c, 'VIN', 'vdc', 2, 4, 14, { v: 12 }); c.label('VCC', [2, 4]); c.gnd([2, 14]);
    pwm9(c, 'U1', [12, 10], { fsw: 1e5, vref: 0.8 }, 'vmode', { cs: 'CSN' });
    c.label('CSN', [17, 13]); c.gnd([17, 13]);
    // power stage: voltage-controlled switch from VCC to SW
    c.label('VCC', [20, 4]);
    c.sym('S1', 'vswitch', [24, 4], 'r', { ron: 0.05, roff: 1e7, von: 6, voff: 5 }); // a (22,4) b (26,4) c+ (23,6) c- (25,6)
    c.wire([20, 4], [22, 4]);
    tag(c, [23, 6], 0, 1, 'GATE', 2);
    c.wire([25, 6], [25, 7]); c.gnd([25, 7]);
    c.wire([26, 4], [28, 4]);
    c.label('SW', [28, 4]);
    vert(c, 'D1', 'diode', 28, 4, 12, SK, { variant: 'schottky', flip: true }); c.gnd([28, 12]);
    horz(c, 'L1', 'ind', 4, 28, 34, { l: 47e-6, dcr: 0.02 });
    c.label('VOUT', [34, 4]);
    vert(c, 'C1', 'cap', 34, 4, 12, { c: 100e-6, esr: 0.02 }); c.gnd([34, 12]);
    vert(c, 'RL', 'res', 37, 4, 12, { r: 5 }); c.wire([34, 4], [37, 4]); c.gnd([37, 12]);
    vert(c, 'R1', 'res', 40, 4, 10, { r: 52500 }); c.wire([37, 4], [40, 4]);
    vert(c, 'R2', 'res', 40, 10, 16, { r: 10000 }); c.gnd([40, 16]);
    tag(c, [40, 10], 1, 0, 'FB');
    c.label('COMP', [4, 20]);
    vert(c, 'CC', 'cap', 4, 20, 26, { c: 6.8e-7 }); c.gnd([4, 26]);
    ssRt(c, 10, 22);
    c.v('V out', [34, 4]).v('SW', [28, 4]).v('COMP', [4, 20]).i('I L1', 'L1');
  });

  def({ slug: 'tps40200-buck-bootstrap-driver', category: cat, name: 'Buck controller with a bootstrapped high-side NMOS',
    description: 'A TPS40200-class voltage-mode controller (U1, 200 kHz, 0.7 V reference) drives an N-channel high-side switch through U2, a high-side gate driver (high_boot): HO swings between HS (= SW) and VB, and CB is recharged by U2’s internal bootstrap diode from VDD each time SW falls below ground while D1 freewheels. R1/R2 set 0.7 × (1 + 37.4k/10k) = 3.32 V at 1 A. Compare V(HO) with V(SW): the gate rides 11 V above the switch node.',
    sim: { dt: 5e-8, speed: 5e-4, vRange: 25, simulate: { stop: 0.008, maxStep: 1e-7 } } }, c => {
    vert(c, 'VIN', 'vdc', 2, 4, 14, { v: 12 }); c.label('VCC', [2, 4]); c.gnd([2, 14]);
    pwm9(c, 'U1', [12, 10], { fsw: 2e5, vref: 0.7 }, 'vmode', { cs: 'CSN' });
    c.label('CSN', [17, 13]); c.gnd([17, 13]);
    c.sym('U2', 'gatedrv', [26, 14], 'r', {}, 'high_boot'); // in (23,14) vdd (25,9) gnd (26,19) ho (29,13) hs (29,15) vb (27,9)
    tag(c, [23, 14], -1, 0, 'GATE');
    tag(c, [25, 9], 0, -1, 'VCC');
    c.wire([26, 19], [26, 20]); c.gnd([26, 20]);
    c.wire([27, 9], [27, 7]); c.label('VB', [27, 7]);
    tag(c, [29, 13], 1, 0, 'HO');
    tag(c, [29, 15], 1, 0, 'SW');
    c.label('VB', [34, 4]);
    horz(c, 'CB', 'cap', 4, 34, 40, { c: 1e-7 });
    c.label('SW', [40, 4]);
    // high-side switch: drain VCC, source SW
    c.sym('M1', 'nmos', [45, 10], 'r', NMOS); // d (46,8) g (43,10) s (46,12)
    tag(c, [46, 8], 0, -1, 'VCC');
    tag(c, [43, 10], -1, 0, 'HO');
    c.wire([46, 12], [46, 14]); c.label('SW', [46, 14]);
    vert(c, 'D1', 'diode', 46, 14, 22, SK, { variant: 'schottky', flip: true }); c.gnd([46, 22]);
    horz(c, 'L1', 'ind', 14, 46, 52, { l: 22e-6, dcr: 0.02 });
    c.label('VOUT', [52, 14]);
    vert(c, 'C1', 'cap', 52, 14, 22, { c: 100e-6, esr: 0.02 }); c.gnd([52, 22]);
    vert(c, 'RL', 'res', 55, 14, 22, { r: 3.3 }); c.wire([52, 14], [55, 14]); c.gnd([55, 22]);
    vert(c, 'R1', 'res', 58, 14, 20, { r: 37400 }); c.wire([55, 14], [58, 14]);
    vert(c, 'R2', 'res', 58, 20, 26, { r: 10000 }); c.gnd([58, 26]);
    tag(c, [58, 20], 1, 0, 'FB');
    c.label('COMP', [4, 20]);
    vert(c, 'CC', 'cap', 4, 20, 26, { c: 1e-6 }); c.gnd([4, 26]);
    ssRt(c, 10, 22);
    c.v('V out', [52, 14]).v('SW', [46, 14]).v('HO', [30, 13]).v('VB', [27, 7]).i('I L1', 'L1');
  });

  def({ slug: 'pfc-transition-mode-boost', category: 'Power management', name: 'Transition-mode PFC: line current follows the sine',
    description: 'An L6562-class transition-mode PFC (U1) boosts the rectified 120 V line into a 400 V bus (VO stands for the bus capacitor held by the next stage). COMP is held at 1.5 V, so every on-time lasts 5 µs; the next cycle starts when the inductor current returns to zero (RSH → E1 → ZCD on RT). The peak inductor current is then Vin(t) · ton / L, and its average, Vin(t) · ton / (2 L), follows the line voltage: a sinusoidal input current at power factor ≈ 1. The switching frequency drops near the line peak and rises near the zero crossings.',
    sim: { dt: 2e-7, speed: 1e-3, vRange: 400, simulate: { stop: 0.01, maxStep: 5e-7 } } }, c => {
    vert(c, 'V1', 'vsin', 2, 4, 14, { amp: 170, freq: 50 }); c.label('AC', [2, 4]); c.label('AC2', [2, 14]);
    vert(c, 'RF', 'res', 5, 14, 22, { r: 1e6 }); c.wire([2, 14], [5, 14]); c.gnd([5, 22]);
    c.sym('B1', 'bridge', [12, 9], 'r'); // ac1 (10,9) ac2 (14,9) + (12,7) - (12,11)
    tag(c, [10, 9], -1, 0, 'AC');
    tag(c, [14, 9], 1, 0, 'AC2');
    tag(c, [12, 7], 0, -1, 'RECT');
    c.wire([12, 11], [12, 13]); c.label('RET', [12, 13]);
    vert(c, 'RSH', 'res', 12, 13, 19, { r: 0.1 }); c.gnd([12, 19]);
    c.sym('E1', 'vcvs', [20, 16], 'r', { gain: 10 }); // + (20,14) - (20,18) c+ (18,15) c- (18,17)
    tag(c, [20, 14], 0, -1, 'ZCD');
    c.wire([20, 18], [20, 19]); c.gnd([20, 19]);
    c.wire([18, 15], [17, 15]); c.gnd([17, 15]);
    tag(c, [18, 17], -1, 0, 'RET');
    vert(c, 'VCC1', 'vdc', 26, 14, 22, { v: 15 }); c.label('VCC', [26, 14]); c.gnd([26, 22]);
    vert(c, 'VC', 'vdc', 29, 14, 22, { v: 1.5 }); c.label('COMP', [29, 14]); c.gnd([29, 22]);
    pwm9(c, 'U1', [38, 30], { ton: 1e-5, ss_time: 0 }, 'pfc_tm', { fb: 'FBG', cs: 'CSN', rt: 'ZCD', ss: 'SS' });
    c.label('FBG', [32, 21]); c.gnd([32, 21]);
    c.label('CSN', [42, 21]); c.gnd([42, 21]);
    c.label('SS', [32, 40]);
    vert(c, 'CSS', 'cap', 32, 40, 46, { c: 1e-7 }); c.gnd([32, 46]);
    c.label('RECT', [44, 4]);
    horz(c, 'L1', 'ind', 4, 44, 50, { l: 5e-4 });
    c.sym('M1', 'nmos', [49, 10], 'r', { vto: 3, kp: 20 }); // d (50,8) g (47,10) s (50,12)
    c.wire([50, 4], [50, 8]);
    tag(c, [47, 10], -1, 0, 'GATE');
    c.wire([50, 12], [50, 13]); c.gnd([50, 13]);
    horz(c, 'D1', 'diode', 4, 50, 56, { is: 1e-9, n: 1.5 });
    c.label('BUS', [56, 4]);
    vert(c, 'VO', 'vdc', 56, 4, 12, { v: 400 }); c.gnd([56, 12]);
    c.v('Rectified line', [12, 6]).v('GATE', [46, 10]).v('ZCD', [20, 13]).i('I L1', 'L1');
  });

  def({ slug: 'llc-half-bridge-resonance', category: 'Power management', name: 'LLC half bridge at resonance',
    description: 'U1 (pwmctl llc, 13-pin form) drives a half bridge (S1 high side, S2 low side, D1/D2 body diodes) at 50 % duty with 100 ns dead time. The square wave on SW feeds the series resonant tank Lr (50 µH) / Cr (50 nF), resonant at 1/(2π√(Lr·Cr)) = 100.7 kHz, with Lm (250 µH) and the 100 Ω load in parallel. Running at resonance the tank current is a clean sine and the load sees close to the fundamental, 2·Vbus/π = 64 V peak (about 59 V here, after the dead time and the body diodes). Change fmin/fmax (the frequency range of U1) below or above 100 kHz to see the LLC gain curve: more gain below resonance, less above.',
    sim: { dt: 5e-8, speed: 1e-5, vRange: 110, simulate: { stop: 6e-4, maxStep: 2e-7 } } }, c => {
    vert(c, 'VB', 'vdc', 2, 4, 14, { v: 100 }); c.label('BUS', [2, 4]); c.gnd([2, 14]);
    vert(c, 'VCC1', 'vdc', 5, 4, 14, { v: 12 }); c.label('VCC', [5, 4]); c.gnd([5, 14]);
    c.sym('U1', 'pwmctl', [14, 14], 'r', { fmin: 100.69e3, fmax: 100.7e3, deadtime: 1e-7, sync: 1 }, 'llc');
    for (const [k, n] of [['vin', 'VCC'], ['fb', 'FBG'], ['comp', 'COMP'], ['ss', 'SS'], ['en', 'VCC'], ['rt', 'RT']]) tag(c, c.pin('U1', k), -1, 0, n);
    for (const [k, n] of [['cs', 'CSN'], ['gate', 'GATE'], ['sw', 'SW'], ['boot', 'BOOT'], ['ho', 'HO'], ['lo', 'LO']]) tag(c, c.pin('U1', k), 1, 0, n);
    const g = c.pin('U1', 'gnd'); c.wire(g, [g[0], g[1] + 1]); c.gnd([g[0], g[1] + 1]);
    c.label('FBG', [2, 20]); c.gnd([2, 20]);
    c.label('CSN', [5, 20]); c.gnd([5, 20]);
    c.label('COMP', [2, 26]);
    vert(c, 'CC', 'cap', 2, 26, 32, { c: 1e-8 }); c.gnd([2, 32]);
    c.label('GATE', [5, 26]);
    vert(c, 'RG', 'res', 5, 26, 32, { r: 1e5 }); c.gnd([5, 32]);
    ssRt(c, 8, 26);
    // floating 12 V high-side supply BOOT - SW
    c.label('BOOT', [24, 4]);
    vert(c, 'VBT', 'vdc', 24, 4, 10, { v: 12 }, { len: 4 }); c.label('SW', [24, 10]);
    // half bridge
    c.label('BUS', [30, 2]);
    c.sym('S1', 'vswitch', [32, 6], 'd', { ron: 0.05, roff: 1e7, von: 6, voff: 5 }); // a (32,4) b (32,8) c+ (30,5) c- (30,7)
    c.wire([30, 2], [32, 2], [32, 4]);
    tag(c, [30, 5], -1, 0, 'HO');
    tag(c, [30, 7], -1, 0, 'SW');
    c.wire([32, 8], [32, 12]); c.label('SW', [32, 12]);
    c.sym('S2', 'vswitch', [32, 14], 'd', { ron: 0.05, roff: 1e7, von: 6, voff: 5 }); // a (32,12) b (32,16) c+ (30,13) c- (30,15)
    tag(c, [30, 13], -1, 0, 'LO');
    c.wire([30, 15], [29, 15]); c.gnd([29, 15]);
    c.wire([32, 16], [32, 18]); c.gnd([32, 18]);
    vert(c, 'D1', 'diode', 36, 2, 12, { is: 1e-9, n: 1.5 }, { flip: true }); c.wire([32, 2], [36, 2]); c.label('SW', [36, 12]);
    vert(c, 'D2', 'diode', 39, 12, 18, { is: 1e-9, n: 1.5 }, { flip: true }); c.label('SW', [39, 12]); c.gnd([39, 18]);
    // resonant tank and load
    c.label('SW', [42, 8]);
    horz(c, 'LR', 'ind', 8, 42, 48, { l: 5e-5 });
    horz(c, 'CR', 'cap', 8, 48, 54, { c: 5e-8 });
    c.label('VO', [54, 8]);
    vert(c, 'LM', 'ind', 54, 8, 16, { l: 2.5e-4 }); c.gnd([54, 16]);
    vert(c, 'RL', 'res', 58, 8, 16, { r: 100 }); c.wire([54, 8], [58, 8]); c.gnd([58, 16]);
    c.v('SW', [42, 8]).v('V load', [58, 8]).i('I Lr', 'LR');
  });
}
