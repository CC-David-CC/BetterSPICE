import { vert, horz } from './_h.mjs';
import { IRLZ44N, D1N5819 } from './_models.mjs';

// Mixed-signal building blocks (DEVICES.md): pin offsets at rotation 'r' relative to the origin O
// pfd: ref (-3,-1) fb (-3,1) up (3,-1) dn (3,1) gnd (0,4); vco / divider / filter / softstart / uvlo: in (-4,0) out (4,0) gnd (0,3)
// adc (bits n): ain (-3,-1) clk (-3,1) d0.. (3, ...) gnd; dac: d0.. (-3, ...) out (3,0) gnd; pid: in (-3,-1) sp (-3,1) out (3,0) gnd (0,5)
// deadtime: in (-3,0) outa (3,-1) outb (3,1) gnd (0,5); fsm: in0.. left, out0.. right, gnd bottom
const RR = { gain: 2e5, gbw: 1e6, slew: 1e6, rail: 0, rout: 50 };

export default function (def) {
  const cat = 'Mixed-signal';

  def({ slug: 'pll-lock', category: cat, name: 'PLL locking a VCO to 10× the reference',
    description: 'The phase-frequency detector compares the 10 kHz reference with the VCO divided by 10 and pulses UP or DN. The op-amp PI loop filter integrates UP − DN into V ctrl. V ctrl overshoots (3.6 V), rings, and settles at 1 V (within 20 mV after about 14 ms) with the VCO at exactly 100 kHz (20 kHz/V from f0 = 80 kHz). FOUT is within 1 % of 100 kHz after about 1 ms. Once locked, UP and DN shrink to tiny correction pulses.',
    sim: { dt: 1e-7, speed: 6.7e-4, vRange: 5, simulate: { stop: 0.02, maxStep: 2e-7 } } }, c => {
    c.add('VREF', 'vpulse', [[2, 11], [2, 15]], { v1: 0, v2: 5, rise: 1e-8, fall: 1e-8, width: 5e-5, period: 1e-4 });
    c.wire([2, 15], [2, 24]);
    c.wire([2, 11], [5, 11]);
    c.sym('U1', 'pfd', [8, 12], 'r', { vhi: 5 }); // ref (5,11) fb (5,13) up (11,11) dn (11,13) gnd (8,16)
    c.wire([5, 13], [4, 13]); c.label('FB', [4, 13]);
    c.wire([11, 11], [13, 11]); c.label('UP', [13, 11]);
    c.wire([11, 13], [13, 13]); c.label('DN', [13, 13]);
    c.wire([8, 16], [8, 24]);
    // PI loop filter: V ctrl = (UP - DN) (1 + s R2 C) / (s R1 C)
    c.sym('U2', 'opamp', [26, 12], 'r', RR, '5pin'); // in+ (23,13) in- (23,11) out (29,12) v+ (26,10) v- (26,14)
    c.label('DN', [16, 11]);
    horz(c, 'R1B', 'res', 11, 16, 20, { r: 10e3 });
    c.wire([20, 11], [23, 11]);
    c.wire([20, 11], [20, 7]);
    c.add('R2B', 'res', [[20, 7], [24, 7]], { r: 4700 });
    c.add('CB', 'cap', [[24, 7], [28, 7]], { c: 100e-9 });
    c.wire([28, 7], [29, 7], [29, 12]);
    c.label('UP', [16, 13]);
    horz(c, 'R1A', 'res', 13, 16, 20, { r: 10e3 });
    c.wire([20, 13], [23, 13]);
    vert(c, 'R2A', 'res', 20, 13, 19, { r: 4700 });
    vert(c, 'CA', 'cap', 20, 19, 24, { c: 100e-9 });
    c.wire([26, 10], [26, 9]); c.label('V5', [26, 9]);
    c.wire([26, 14], [26, 24]);
    c.wire([29, 12], [31, 12]);
    c.sym('U3', 'vco', [35, 12], 'r', { f0: 80e3, kvco: 20e3, vhi: 5 }); // ctrl (31,12) out (39,12) gnd (35,15)
    c.wire([35, 15], [35, 24]);
    c.wire([39, 12], [43, 12]);
    c.sym('U4', 'divider', [47, 12], 'r', { n: 10, vhi: 5 }); // in (43,12) out (51,12) gnd (47,15)
    c.wire([47, 15], [47, 24]);
    c.wire([51, 12], [53, 12]); c.label('FB', [53, 12]);
    vert(c, 'VCC', 'vdc', 56, 9, 24, { v: 5 });
    c.label('V5', [56, 9]);
    c.wire([2, 24], [56, 24]);
    c.gnd([14, 24]);
    c.label('VCTRL', [31, 12]).label('FOUT', [41, 12]).label('REF', [5, 11]);
    c.v('V ctrl', [31, 12]).v('Reference', [5, 11]).v('Divided VCO', [53, 12]).v('VCO out', [41, 12]).v('UP', [13, 11]).v('DN', [13, 13]);
  });

  def({ slug: 'sar-adc-dac-round-trip', category: cat, name: 'SAR ADC to DAC round trip (8 bit)',
    description: 'An 8-bit SAR ADC samples the 50 Hz sine on every rising edge of the 2 kHz clock and puts the code on D0–D7 (open the logic analyzer to see the bits count). The 8-bit DAC turns the code back into a voltage: V DAC is a 40-step staircase copy of the input, delayed by up to one clock period, and the RF-CF low-pass (160 Hz) smooths it back into a sine.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 5, simulate: { stop: 0.04, maxStep: 1e-5 } } }, c => {
    c.add('VIN', 'vsin', [[3, 11], [3, 15]], { amp: 2, freq: 50, offset: 2.5 });
    c.wire([3, 11], [11, 11]);
    c.wire([3, 15], [3, 25]);
    c.add('VCLK', 'vpulse', [[7, 13], [7, 17]], { v1: 0, v2: 5, rise: 1e-8, fall: 1e-8, width: 2.5e-4, period: 5e-4 });
    c.wire([7, 13], [11, 13]);
    c.wire([7, 17], [7, 25]);
    c.sym('U1', 'adc', [14, 12], 'r', { bits: 8, fs: 0, vref: 5, vhi: 5, arch: 'sar' }); // ain (11,11) clk (11,13) d0..d7 (17, 5..19) gnd (14,22)
    c.sym('U2', 'dac', [24, 12], 'r', { bits: 8, vref: 5, vhi: 5, tsettle: 1e-6 });     // d0..d7 (21, 5..19) out (27,12) gnd (24,23)
    for (let k = 0; k < 8; k++) c.wire([17, 5 + 2 * k], [21, 5 + 2 * k]);
    c.wire([14, 22], [14, 25]); c.wire([24, 23], [24, 25]);
    horz(c, 'RF', 'res', 12, 27, 33, { r: 10e3 });
    vert(c, 'CF', 'cap', 33, 12, 25, { c: 100e-9 });
    c.wire([3, 25], [33, 25]);
    c.gnd([10, 25]);
    c.label('VIN', [11, 11]).label('VDAC', [27, 12]).label('VREC', [33, 12]);
    c.v('V in', [11, 11]).v('V DAC', [27, 12]).v('Reconstructed', [33, 12]).v('Clock', [7, 13]).v('D7 (MSB)', [19, 19]).v('D0 (LSB)', [19, 5]);
  });

  def({ slug: 'fsm-traffic-light', category: cat, name: 'State machine traffic light with pedestrian button',
    description: 'The FSM block cycles red (30 ms) to green to yellow (10 ms) to red. Green lasts 80 ms unless the pedestrian button (in0) is pressed after the 20 ms minimum green: the press at 100 ms cuts green short, so the second green phase (no press) runs its full 80 ms. Edit the states and transitions in the inspector to make your own sequence.',
    sim: { dt: 1e-5, speed: 0.05, vRange: 5, simulate: { stop: 0.3, maxStep: 1e-4 } } }, c => {
    c.add('VBTN', 'vpwl', [[5, 10], [5, 14]], { points: [[0, 0], [0.1, 0], [0.1001, 5], [0.105, 5], [0.1051, 0], [0.3, 0]] });
    c.wire([5, 10], [9, 10]);
    c.wire([5, 14], [5, 22]);
    c.sym('U1', 'fsm', [12, 10], 'r', {
      inputs: 1, outputs: 3, clk: 0, vhi: 5, initial: 'red',
      states: [{ name: 'red', out: [1, 0, 0] }, { name: 'yellow', out: [0, 1, 0] }, { name: 'green', out: [0, 0, 1] }],
      transitions: [
        { from: 'red', to: 'green', after: 0.03 },
        { from: 'green', to: 'yellow', after: 0.02, when: 'in0' },
        { from: 'green', to: 'yellow', after: 0.08 },
        { from: 'yellow', to: 'red', after: 0.01 },
      ],
    }); // in0 (9,10) out0 (15,8) out1 (15,10) out2 (15,12) gnd (12,16)
    const lamp = [['red', 8, 28], ['yellow', 10, 24], ['green', 12, 20]];
    lamp.forEach(([color, y, x], k) => {
      c.wire([15, y], [x, y]);
      vert(c, 'R' + (k + 1), 'res', x, y, y + 5, { r: 330 });
      vert(c, 'D' + (k + 1), 'led', x, y + 5, 22, { color });
    });
    c.wire([12, 16], [12, 22]);
    c.wire([5, 22], [28, 22]);
    c.gnd([16, 22]);
    c.label('BTN', [9, 10]).label('RED', [15, 8]).label('YELLOW', [15, 10]).label('GREEN', [15, 12]);
    c.v('Button', [9, 10]).v('Red', [15, 8]).v('Yellow', [15, 10]).v('Green', [15, 12]);
  });

  def({ slug: 'digital-pid-motor-speed', category: cat, name: 'Digital PID block holding a motor’s speed',
    description: 'No code: the PID block samples TACH (speed / 4) and the setpoint at 1 kHz and sets the PWM modulator’s duty (0 V to 5 V = 0–100 %). The motor is modelled electrically (RA, LA, back-EMF E1, E2 + RM-CM give the 0.1 s mechanical time constant, SPEED volts = rad/s ÷ 100). The setpoint steps from 400 to 800 rad/s at 0.5 s and back at 1 s. Watch SPEED climb from standstill and follow each step within about 0.3 s while the PID output (duty) settles.',
    sim: { dt: 1e-5, speed: 0.2, vRange: 12, simulate: { stop: 1.5, maxStep: 5e-5 } } }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 22, { v: 12 });
    c.wire([2, 2], [16, 2]);
    c.add('RA', 'res', [[16, 2], [16, 5]], { r: 1 });
    c.add('LA', 'ind', [[16, 5], [16, 8]], { l: 1e-3 });
    c.sym('E1', 'vcvs', [16, 10], 'r', { gain: 1 }); // + (16,8) - (16,12) c+ (14,9) c- (14,11)
    c.wire([14, 9], [12, 9]); c.label('SPEED', [12, 9]);
    c.wire([14, 11], [12, 11]); c.gnd([12, 11]);
    c.wire([16, 12], [16, 13], [16, 14]);
    // RC snubber across the switch: damps LA ringing with the MOSFET capacitances in discontinuous conduction
    c.wire([16, 13], [10, 13]);
    vert(c, 'RSN', 'res', 10, 13, 17, { r: 10 });
    vert(c, 'CSN', 'cap', 10, 17, 22, { c: 100e-9 });
    c.add('DF', 'diode', [[16, 14], [20, 14]], { ...D1N5819, is: 3e-5, rs: 0.03, bv: 60 }, 'schottky');
    c.wire([20, 14], [20, 2]);
    c.wire([16, 2], [20, 2]);
    c.sym('M1', 'nmos', [15, 16], 'r', IRLZ44N, 'power'); // d (16,14) g (13,16) s (16,18)
    c.wire([13, 16], [11, 16]); c.label('PWM', [11, 16]);
    c.add('RS', 'res', [[16, 18], [16, 22]], { r: 0.1 });
    c.wire([16, 18], [18, 18]); c.label('IM', [18, 18]);
    c.wire([2, 22], [16, 22]);
    c.gnd([8, 22]);
    // mechanics: SPEED = 500 * (I * RS) through the RM-CM time constant
    c.sym('E2', 'vcvs', [30, 6], 'r', { gain: 500 }); // + (30,4) - (30,8) c+ (28,5) c- (28,7)
    c.wire([28, 5], [26, 5]); c.label('IM', [26, 5]);
    c.wire([28, 7], [26, 7], [26, 9]); c.gnd([26, 9]);
    c.wire([30, 8], [30, 10]); c.gnd([30, 10]);
    c.wire([30, 4], [32, 4]);
    horz(c, 'RM', 'res', 4, 32, 38, { r: 10000 });
    c.wire([38, 4], [42, 4]);
    vert(c, 'CM', 'cap', 38, 4, 10, { c: 10e-6, ic: 0 });
    c.gnd([38, 10]);
    c.label('SPEED', [42, 4]);
    c.add('RT', 'res', [[42, 4], [42, 8]], { r: 300000 });
    c.add('RB', 'res', [[42, 8], [42, 12]], { r: 100000 });
    c.gnd([42, 12]);
    c.wire([42, 8], [44, 8]); c.label('TACH', [44, 8]);
    // controller: PID block -> PWM modulator
    c.sym('U1', 'pid', [30, 18], 'r', { kp: 1, ki: 16, kd: 0, fs: 1000, out_min: 0, out_max: 4.75 }); // in (27,17) sp (27,19) out (33,18) gnd (30,23)
    c.wire([27, 17], [25, 17]); c.label('TACH', [25, 17]);
    c.wire([27, 19], [24, 19]);
    c.add('VSP', 'vpwl', [[24, 19], [24, 23]], { points: [[0, 1], [0.5, 1], [0.501, 2], [1, 2], [1.001, 1], [1.5, 1]] });
    c.gnd([24, 23]);
    c.gnd([30, 23]);
    c.wire([33, 18], [34, 18]);
    c.sym('U2', 'pwmgen', [38, 18], 'r', { freq: 2000, vramp_lo: 0, vramp_hi: 5, vhi: 5, tr: 1e-6 }); // ctrl (34,18) out (42,18) gnd (38,21)
    c.gnd([38, 21]);
    c.wire([42, 18], [44, 18]); c.label('PWM', [44, 18]);
    c.label('SETPOINT', [24, 19]).label('DUTY', [34, 18]);
    c.v('Speed (rad/s / 100)', [42, 4]).v('Setpoint (TACH units)', [24, 19]).v('TACH', [44, 8]).v('PID out', [34, 18]).i('I motor', 'RS');
  });

  def({ slug: 'deadtime-half-bridge', category: cat, name: 'Dead-time generator driving a half-bridge',
    description: 'The dead-time block splits one 100 kHz PWM into complementary HIN / LIN with 200 ns gaps. E1 (floating, referenced to SW) and E2 stand in for the high- and low-side gate drivers. In each gap both MOSFETs are off and the inductor current flows through M2’s body diode, so SW dips to about −0.8 V before M2 turns on: zoom into an edge. The bridge works as a 24 V to about 11.5 V synchronous buck into 6 Ω.',
    sim: { dt: 1e-8, speed: 2e-6, vRange: 24, simulate: { stop: 3e-3, maxStep: 2e-8 } } }, c => {
    c.add('VPWM', 'vpulse', [[2, 22], [2, 26]], { v1: 0, v2: 5, rise: 1e-8, fall: 1e-8, width: 5e-6, period: 1e-5 });
    c.wire([2, 22], [4, 22]);
    c.wire([2, 26], [2, 28]);
    c.sym('U1', 'deadtime', [7, 22], 'r', { td: 2e-7, vhi: 5 }); // in (4,22) outa (10,21) outb (10,23) gnd (7,27)
    c.wire([10, 21], [12, 21]); c.label('HIN', [12, 21]);
    c.wire([10, 23], [12, 23]); c.label('LIN', [12, 23]);
    c.wire([7, 27], [7, 28]);
    c.sym('M1', 'nmos', [19, 7], 'r', IRLZ44N, 'power');  // d (20,5) g (17,7) s (20,9)
    c.sym('M2', 'nmos', [19, 15], 'r', IRLZ44N, 'power'); // d (20,13) g (17,15) s (20,17)
    c.wire([20, 2], [20, 5]); c.wire([20, 9], [20, 13]); c.wire([20, 17], [20, 28]);
    c.sym('E1', 'vcvs', [15, 9], 'r', { gain: 2.4 }); // + (15,7) - (15,11) c+ (13,8) c- (13,10)
    c.add('RG1', 'res', [[15, 7], [17, 7]], { r: 4.7 });
    c.wire([15, 11], [20, 11]);
    c.wire([13, 8], [12, 8]); c.label('HIN', [12, 8]);
    c.gnd([13, 10]);
    c.sym('E2', 'vcvs', [15, 17], 'r', { gain: 2.4 }); // + (15,15) - (15,19) c+ (13,16) c- (13,18)
    c.add('RG2', 'res', [[15, 15], [17, 15]], { r: 4.7 });
    c.wire([13, 16], [12, 16]); c.label('LIN', [12, 16]);
    c.wire([15, 19], [15, 20]); c.wire([13, 18], [13, 20], [15, 20]); c.gnd([15, 20]);
    horz(c, 'L1', 'ind', 11, 20, 27, { l: 47e-6, dcr: 0.02 });
    vert(c, 'C1', 'cap', 27, 11, 28, { c: 47e-6, esr: 0.01 });
    c.wire([27, 11], [31, 11]);
    vert(c, 'RL', 'res', 31, 11, 28, { r: 6 });
    vert(c, 'VIN', 'vdc', 34, 2, 28, { v: 24 });
    c.wire([20, 2], [34, 2]);
    c.wire([2, 28], [34, 28]);
    c.gnd([24, 28]);
    c.label('SW', [20, 11]).label('VOUT', [31, 11]);
    c.v('SW', [20, 11]).v('HIN', [12, 21]).v('LIN', [12, 23]).v('V out', [31, 11]).i('I L1', 'L1');
  });

  def({ slug: 'softstart-uvlo-sequencing', category: cat, name: 'UVLO and soft-start power sequencing',
    description: 'VIN ramps to 12 V in 10 ms and falls back at 30 ms to 40 ms. UVLO1 enables soft-start SS1 only above 9 V. SS1 ramps the 5 V rail’s reference over 4 ms (op-amp + Q1 follower). UVLO2 watches RAIL1 and releases SS2 when it passes 4.5 V, so the 3.3 V rail starts strictly after the 5 V rail. When VIN falls below 8 V (34 ms) UVLO1 drops EN1, RAIL1 collapses and UVLO2 takes the 3.3 V rail down with it.',
    sim: { dt: 1e-5, speed: 0.01, vRange: 12, simulate: { stop: 0.045, maxStep: 2e-5 } } }, c => {
    vert(c, 'VIN', 'vpwl', 2, 2, 22, { points: [[0, 0], [0.01, 12], [0.03, 12], [0.04, 0], [0.045, 0]] });
    c.wire([2, 2], [35, 2]);
    // rail 1: UVLO1 -> SS1 -> op-amp + NPN follower
    c.wire([5, 2], [5, 6]);
    c.sym('U1', 'uvlo', [9, 6], 'r', { von: 9, voff: 8, vhi: 5 }); // in (5,6) out (13,6) gnd (9,9)
    c.gnd([9, 9]);
    c.wire([13, 6], [15, 6]);
    c.sym('U2', 'softstart', [19, 6], 'r', { vset: 5, tss: 4e-3, vhi: 5 }); // en (15,6) out (23,6) gnd (19,9)
    c.gnd([19, 9]);
    c.sym('U3', 'opamp', [27, 7], 'r', { gain: 1e5, gbw: 1e6, slew: 1e6, rail: 0.1 }, '5pin'); // in+ (24,8) in- (24,6) out (30,7) v+ (27,5) v- (27,9)
    c.wire([23, 6], [23, 8], [24, 8]);
    c.wire([24, 6], [24, 4]); c.label('RAIL1', [24, 4]);
    c.wire([27, 5], [27, 2]);
    c.wire([27, 9], [27, 10]); c.gnd([27, 10]);
    c.sym('Q1', 'npn', [34, 7], 'r', { bf: 100 }); // c (35,5) b (32,7) e (35,9)
    c.wire([30, 7], [32, 7]);
    c.wire([35, 5], [35, 2]);
    c.wire([35, 9], [38, 9]);
    vert(c, 'R1L', 'res', 38, 9, 22, { r: 100 });
    c.label('RAIL1', [38, 9]);
    // rail 2: UVLO2 watches RAIL1 -> SS2 -> follower
    c.wire([5, 14], [4, 14]); c.label('RAIL1', [4, 14]);
    c.sym('U4', 'uvlo', [9, 14], 'r', { von: 4.5, voff: 4, vhi: 5 }); // in (5,14) out (13,14) gnd (9,17)
    c.gnd([9, 17]);
    c.wire([13, 14], [15, 14]);
    c.sym('U5', 'softstart', [19, 14], 'r', { vset: 3.3, tss: 3e-3, vhi: 5 }); // en (15,14) out (23,14) gnd (19,17)
    c.gnd([19, 17]);
    c.sym('U6', 'opamp', [27, 15], 'r', { gain: 1e5, gbw: 1e6, slew: 1e6, rail: 0.1 }, '5pin'); // in+ (24,16) in- (24,14) out (30,15) v+ (27,13) v- (27,17)
    c.wire([23, 14], [23, 16], [24, 16]);
    c.wire([24, 14], [24, 12]); c.label('RAIL2', [24, 12]);
    c.wire([27, 13], [27, 12]); c.label('VIN', [27, 12]);
    c.wire([27, 17], [27, 18]); c.gnd([27, 18]);
    c.sym('Q2', 'npn', [34, 15], 'r', { bf: 100 }); // c (35,13) b (32,15) e (35,17)
    c.wire([30, 15], [32, 15]);
    c.wire([35, 13], [35, 12]); c.label('VIN', [35, 12]);
    c.wire([35, 17], [35, 18]);
    vert(c, 'R2L', 'res', 35, 18, 22, { r: 66 });
    c.label('RAIL2', [35, 18]);
    c.wire([2, 22], [38, 22]);
    c.gnd([14, 22]);
    c.label('VIN', [2, 2]).label('EN1', [13, 6]).label('EN2', [13, 14]);
    c.v('VIN', [2, 2]).v('5 V rail', [38, 9]).v('3.3 V rail', [35, 18]).v('EN1', [13, 6]).v('EN2', [13, 14]);
  });
}
