import { vert, horz } from './_h.mjs';
import { BSS138, OPA } from './_models.mjs';

const CLK = (f, v = 5) => ({ v1: 0, v2: v, width: 0.5 / f, period: 1 / f, rise: 1e-7, fall: 1e-7 });

export default function (def) {
  const cat = 'Digital and mixed';

  def({ slug: 'binary-counter-leds', category: cat, name: '4-bit binary counter with LEDs',
    description: 'A 4 Hz clock drives the 4-bit counter. Each output lights an LED through 330 Ω. Q0 toggles on every clock, Q1 on every second, and so on: the LEDs count 0 to 15 in binary every 4 seconds.',
    sim: { dt: 1e-4, speed: 1, vRange: 5, simulate: { stop: 4, maxStep: 1e-3 } } }, c => {
    c.sym('U1', 'counter4', [12, 10], 'r', { vdd: 5 }); // clk (9,10), q0..q3 at x=15
    const q = [0, 1, 2, 3].map(k => c.pin('U1', 'q' + k));
    c.wire([9, 10], [6, 10]);
    vert(c, 'V1', 'vpulse', 4, 10, 20, CLK(4));
    c.wire([4, 10], [6, 10]);
    const xs = [30, 26, 22, 18];
    q.forEach((p, k) => {
      horz(c, 'R' + k, 'res', p[1], p[0], xs[k] - 0, { r: 330 }, { len: 3 });
      vert(c, 'D' + k, 'led', xs[k], p[1], 20, { color: ['red', 'yellow', 'green', 'blue'][k] });
    });
    c.wire([4, 20], [30, 20]);
    c.gnd([12, 20]);
    c.label('CLK', [6, 10]);
    c.v('CLK', [6, 10]).v('Q0', q[0]).v('Q1', q[1]).v('Q2', q[2]).v('Q3', q[3]);
  });

  def({ slug: 'comparator-pwm', category: cat, name: 'PWM from a comparator and a triangle wave',
    description: 'The comparator outputs high whenever the slow 50 Hz control signal is above the 5 kHz triangle, so the duty cycle follows the control voltage. R1-C1 average the PWM back into a copy of the 50 Hz sine: the principle of every class-D amplifier.',
    sim: { dt: 2e-7, speed: 5e-3, vRange: 5, simulate: { stop: 0.04, maxStep: 5e-7 } } }, c => {
    c.sym('U1', 'comparator', [13, 9], 'r', { hyst: 0.01, tpd: 1e-7 }); // in- (10,8) top, in+ (10,10), out (16,9), v+ (13,7) top, v- (13,11)
    vert(c, 'VT', 'vpulse', 4, 8, 18, { v1: 0.3, v2: 4.7, rise: 1e-4, fall: 1e-4, width: 0, period: 2e-4 });
    c.wire([4, 8], [10, 8]);
    vert(c, 'VC', 'vsin', 8, 12, 18, { amp: 1.8, freq: 50, offset: 2.5 });
    c.wire([8, 12], [8, 10], [10, 10]);
    c.wire([13, 7], [13, 5]); c.label('V5', [13, 5]);
    c.wire([13, 11], [13, 12]); c.gnd([13, 12]);
    c.wire([16, 9], [18, 9]);
    horz(c, 'R1', 'res', 9, 18, 24, { r: 33000 });
    vert(c, 'C1', 'cap', 24, 9, 18, { c: 47e-9 });
    vert(c, 'VDD', 'vdc', 30, 9, 18, { v: 5 });
    c.label('V5', [30, 9]);
    c.wire([4, 18], [30, 18]);
    c.gnd([20, 18]);
    c.label('PWM', [18, 9]).label('AVG', [24, 9]);
    c.v('Control', [8, 12]).v('Triangle', [4, 8]).v('PWM', [18, 9]).v('Filtered', [24, 9]);
  });

  def({ slug: 'r2r-dac-staircase', category: cat, name: 'R-2R ladder DAC driven by a counter',
    description: 'The counter outputs (0 or 5 V) drive a 10 k / 20 k R-2R ladder. Each bit contributes half the weight of the one above, so the buffered output steps up in 16 equal steps of 5/16 V and then wraps: a 4-bit staircase.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 5, simulate: { stop: 0.04, maxStep: 2e-6 } } }, c => {
    c.sym('U1', 'counter4', [12, 10], 'mx', { vdd: 5 }); // q3 on top (15,7) ... q0 at the bottom (15,13)
    vert(c, 'V1', 'vpulse', 4, 10, 20, CLK(1000));
    c.wire([4, 10], [9, 10]);
    for (let k = 3; k >= 0; k--) {
      const p = c.pin('U1', 'q' + k);
      horz(c, 'R2_' + k, 'res', p[1], p[0], 24, { r: 20000 }, { len: 4 });
    }
    // series R between ladder nodes (x = 24, y = 7 .. 13)
    c.add('R_32', 'res', [[24, 7], [24, 9]], { r: 10000 });
    c.add('R_21', 'res', [[24, 9], [24, 11]], { r: 10000 });
    c.add('R_10', 'res', [[24, 11], [24, 13]], { r: 10000 });
    c.add('RT', 'res', [[24, 13], [24, 17]], { r: 20000 });
    c.wire([24, 17], [24, 20]);
    c.sym('U2', 'opamp', [31, 6], 'mx', OPA, '3pin'); // in+ (28,5) in- (28,7) out (34,6)
    c.wire([24, 7], [24, 5], [28, 5]);
    c.wire([28, 7], [28, 9], [35, 9], [35, 6]);
    c.wire([34, 6], [35, 6], [37, 6]);
    c.wire([4, 20], [24, 20]);
    c.gnd([14, 20]);
    c.label('VDAC', [37, 6]);
    c.v('V DAC', [37, 6]).v('MSB (Q3)', c.pin('U1', 'q3')).v('LSB (Q0)', c.pin('U1', 'q0'));
  });

  def({ slug: 'dff-frequency-divider', category: cat, name: 'D flip-flop ripple divider (÷2, ÷4)',
    description: 'Each D flip-flop has its inverted output fed back to D (the NQ1 / NQ2 labels close the loops), so it toggles on every rising clock edge and halves the frequency. Two in series turn a 10 kHz clock into 5 kHz and 2.5 kHz.',
    sim: { dt: 1e-7, speed: 5e-4, vRange: 5, simulate: { stop: 2e-3, maxStep: 2e-7 } } }, c => {
    c.sym('U1', 'dff', [12, 8], 'r', { vdd: 5, tpd: 1e-8 }); // d (9,7) clk (9,9) q (15,7) qn (15,9)
    c.sym('U2', 'dff', [24, 8], 'r', { vdd: 5, tpd: 1e-8 }); // d (21,7) clk (21,9) q (27,7) qn (27,9)
    vert(c, 'V1', 'vpulse', 4, 9, 16, CLK(10000));
    c.wire([4, 9], [9, 9]);
    c.wire([15, 9], [17, 9]); c.label('NQ1', [17, 9]); c.wire([9, 7], [7, 7]); c.label('NQ1', [7, 7]);
    c.wire([15, 7], [19, 7], [19, 9], [21, 9]);
    c.wire([27, 9], [29, 9]); c.label('NQ2', [29, 9]); c.wire([21, 7], [20, 7]); c.label('NQ2', [20, 7]);
    c.wire([27, 7], [31, 7]);
    c.wire([4, 16], [6, 16]); c.gnd([6, 16]);
    c.label('DIV2', [15, 7]).label('DIV4', [31, 7]);
    c.v('CLK', [4, 9]).v('÷2', [15, 7]).v('÷4', [31, 7]);
  });

  def({ slug: 'nand-sr-latch', category: cat, name: 'SR latch from two NAND gates',
    description: 'Two cross-coupled NAND gates remember one bit (the Q and QN labels close the loop). A short low pulse on S̄ sets Q high, a short low pulse on R̄ resets it. Between the pulses the latch holds its state with both inputs high. R̄ is low at t = 0 only (VR starts low and steps up after 1 µs), which resets the latch so that Q and QN start at 0 V and 5 V instead of both sitting at 2.5 V until the first pulse. Then S̄ pulses at 10 and 60 ms and R̄ at 48 and 98 ms.',
    sim: { dt: 1e-6, speed: 2e-2, vRange: 5, simulate: { stop: 0.1, maxStep: 2e-6 } } }, c => {
    c.sym('U1', 'nand', [12, 6], 'r', { vdd: 5, tpd: 1e-6 });  // in1 (9,5) in2 (9,7) out (15,6)
    c.sym('U2', 'nand', [12, 14], 'mx', { vdd: 5, tpd: 1e-6 }); // in1 (9,15) in2 (9,13) out (15,14)
    c.wire([15, 6], [19, 6]); c.label('Q', [19, 6]);
    c.wire([15, 14], [19, 14]); c.label('QN', [19, 14]);
    c.wire([9, 7], [7, 7]); c.label('QN', [7, 7]);
    c.wire([9, 13], [7, 13]); c.label('Q', [7, 13]);
    c.add('VS', 'vpulse', [[3, 5], [3, 9]], { v1: 5, v2: 0, delay: 0.01, width: 2e-3, period: 0.05, rise: 1e-6, fall: 1e-6 });
    c.wire([3, 5], [9, 5]);
    c.add('VR', 'vpulse', [[3, 15], [3, 19]], { v1: 0, v2: 5, delay: 0, width: 0.048, period: 0.05, rise: 1e-6, fall: 1e-6 }); // low only at t = 0 (a reset that defines the start) and for 2 ms at 48, 98 ms
    c.wire([3, 15], [9, 15]);
    c.wire([3, 9], [3, 11], [5, 11]); c.gnd([5, 11]);
    c.wire([3, 19], [3, 21], [5, 21]); c.gnd([5, 21]);
    c.label('SN', [3, 5]).label('RN', [3, 15]);
    c.v('S̄', [3, 5]).v('R̄', [3, 15]).v('Q', [19, 6]).v('QN', [19, 14]);
  });

  def({ slug: 'xor-edge-detector', category: cat, name: 'XOR edge detector (frequency doubler)',
    description: 'R1-C1 delay a copy of the 1 kHz square wave by about 0.7·R·C ≈ 7 µs. The XOR outputs high only while the original and the delayed copy differ, i.e. for a short pulse after every rising and falling edge: twice the input frequency.',
    sim: { dt: 1e-7, speed: 5e-4, vRange: 5, simulate: { stop: 4e-3, maxStep: 2e-7 } } }, c => {
    c.sym('U1', 'xor', [18, 8], 'r', { vdd: 5, tpd: 1e-8 }); // in1 (15,7) in2 (15,9) out (21,8)
    vert(c, 'V1', 'vpulse', 4, 7, 16, CLK(1000));
    c.wire([4, 7], [15, 7]);
    c.wire([6, 7], [6, 11]);
    horz(c, 'R1', 'res', 11, 6, 12, { r: 10000 });
    vert(c, 'C1', 'cap', 12, 11, 16, { c: 1e-9 }, { len: 3 });
    c.wire([12, 11], [13, 11], [13, 9], [15, 9]);
    c.wire([21, 8], [24, 8]);
    c.wire([4, 16], [12, 16]);
    c.gnd([8, 16]);
    c.label('IN', [4, 7]).label('DELAYED', [12, 11]).label('EDGES', [24, 8]);
    c.v('In', [4, 7]).v('Delayed', [12, 11]).v('Edges', [24, 8]);
  });

  def({ slug: 'switch-debounce', category: cat, name: 'Switch debouncing: RC filter + Schmitt trigger',
    description: 'V1 imitates a bouncing switch contact: it chatters between 0 and 5 V for 2 ms before it settles. R1-C1 smooth the chatter and the comparator with hysteresis (U1, thresholds about 1.7 V and 3.3 V) turns the slow edge into one clean transition.',
    sim: { dt: 2e-7, speed: 2e-3, vRange: 5, simulate: { stop: 0.02, maxStep: 1e-6 } } }, c => {
    const bounce = [[0, 0], [2e-3, 0], [2.05e-3, 5], [2.3e-3, 0], [2.5e-3, 5], [2.9e-3, 0], [3.1e-3, 5], [3.4e-3, 0], [3.5e-3, 5], [3.8e-3, 1], [3.9e-3, 5],
      [12e-3, 5], [12.05e-3, 0], [12.3e-3, 5], [12.6e-3, 0], [12.8e-3, 4], [13.1e-3, 0], [13.3e-3, 5], [13.5e-3, 0], [20e-3, 0]];
    vert(c, 'V1', 'vpwl', 4, 6, 16, { points: bounce });
    c.wire([4, 6], [6, 6]);
    horz(c, 'R1', 'res', 6, 6, 12, { r: 10000 });
    vert(c, 'C1', 'cap', 12, 6, 16, { c: 100e-9 });
    c.sym('U1', 'comparator', [19, 7], 'r', { hyst: 1.6, tpd: 1e-6 }); // in- (16,6) top, in+ (16,8), out (22,7), v+ (19,5) top, v- (19,9)
    c.wire([12, 6], [14, 6], [14, 8], [16, 8]);
    // the 2.5 V threshold from above, into the - input
    c.add('VTH', 'vdc', [[16, 2], [12, 2]], { v: 2.5 });
    c.wire([16, 2], [16, 6]);
    c.wire([12, 2], [10, 2]); c.gnd([10, 2]);
    c.wire([19, 5], [19, 3]); c.label('V5', [19, 3]);
    c.wire([19, 9], [19, 10]); c.gnd([19, 10]);
    c.wire([22, 7], [25, 7]);
    vert(c, 'VDD', 'vdc', 28, 7, 16, { v: 5 });
    c.label('V5', [28, 7]);
    c.wire([4, 16], [28, 16]);
    c.gnd([8, 16]);
    c.label('CLEAN', [25, 7]);
    c.v('Contact', [4, 6]).v('RC', [12, 6]).v('Clean', [25, 7]);
  });
}
