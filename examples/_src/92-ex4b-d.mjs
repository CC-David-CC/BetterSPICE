import { hand, sim, TL072, D1N4148, swPwl } from './_ex4b.mjs';

// 0.9.0 examples run, agent EX4b, batch D: control systems, hand-placed.
export default function (def) {
  // PI against PID on the same third-order RC plant, setpoint steps from 0 V to 1.5 V
  def({ slug: 'pid-vs-pi-third-order-plant-setpoint-step-tuning', category: 'Control systems', name: 'PID against PI on the same sluggish plant: derivative action trades a little overshoot for speed',
    description: 'Two identical plants, each three RC sections of 10 kΩ and 4.7 µF in a ladder like a heated body with a slow sensor, are controlled by a PI controller and by a PID controller from the PID block. A setpoint step from 0 to 1.5 V at 50 ms is followed in 0.2 s by the PI loop and in 0.1 s by the PID loop, which has a higher proportional gain and uses the derivative term to hold the overshoot to 8.5 percent.',
    tags: ['pid', 'pi', 'tuning', 'step response', 'third order'],
    sim: sim(1.0, 1e-4, 3, { simulate: { stop: 1.0, maxStep: 2.5e-4, uic: true } }) }, c => {
    const H = hand(c);
    c.two('VSP', 'vpwl', [4, 22], 'd', 4, { points: [[0, 0], [0.05, 0], [0.0501, 1.5], [1.0, 1.5]] }); H.gnd('VSP.1');
    const loop = (tag, y, g) => {
      c.sym('U' + tag, 'pid', [14, y], 'r', { kp: g.kp, ki: g.ki, kd: g.kd, fs: 2000, out_min: 0, out_max: 10 }); H.gnd('U' + tag + '.gnd');
      c.two('R1' + tag, 'res', [20, y], 'r', 4, { r: 10e3 }); H.w('U' + tag + '.out', 'R1' + tag + '.0');
      c.two('R2' + tag, 'res', [24, y], 'r', 4, { r: 10e3 }); c.two('R3' + tag, 'res', [28, y], 'r', 4, { r: 10e3 });
      [24, 28, 32].forEach((x, i) => { c.two('C' + (i + 1) + tag, 'cap', [x, y], 'd', 4, { c: 4.7e-6 }); H.gnd('C' + (i + 1) + tag + '.1'); });
      H.w('R1' + tag + '.1', 'R2' + tag + '.0'); H.w('R2' + tag + '.1', 'R3' + tag + '.0'); H.w('R3' + tag + '.1', [34, y]);
      H.w([34, y], [34, y - 6], [8, y - 6], [8, y - 1], 'U' + tag + '.in');
      H.tp('OUT ' + tag, [34, y]); H.tp('CMD ' + tag, [18, y]);
    };
    loop('A', 14, { kp: 2, ki: 10, kd: 0 });
    loop('B', 36, { kp: 6, ki: 20, kd: 0.1 });
    H.w('VSP.0', [4, 15], 'UA.sp'); H.w([4, 22], [2, 22], [2, 37], 'UB.sp'); H.tp('SP', [4, 22]);
  });

  // type II compensator: integrator with a zero and a high frequency pole, the error amplifier of a current-mode converter
  def({ slug: 'type-ii-compensator-error-amplifier-zero-and-pole', category: 'Control systems', name: 'Type II compensator: an integrator with one zero and one pole, the error amplifier of a current-mode converter',
    description: 'An op-amp with a 10 kΩ input resistor and a feedback network of 47 kΩ in series with 3.3 nF, in parallel with 220 pF. It integrates at low frequency, flattens to a gain of 4.7 between the zero at 1.0 kHz and the pole at 16 kHz, and then rolls off. The phase boost between the two corners is what keeps a converter loop stable.',
    tags: ['compensator', 'type ii', 'error amplifier', 'integrator', 'power supply'],
    sim: sim(0.002, 2e-6, 5), ac: ['V1', 10, 1e6] }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 12], 'd', 4, { amp: 0.05, freq: 5000, offset: 2.5 }); H.gnd('V1.1');
    c.two('RI', 'res', [8, 12], 'r', 4, { r: 10e3 }); H.w('V1.0', 'RI.0');
    c.sym('U1', 'opamp', [17, 13], 'r', { gain: 1e5, gbw: 1e7, slew: 1e7, rail: 0.5, iq: 1e-3, rout: 50 }, '3pin');
    H.w('RI.1', 'U1.in-');
    c.two('VR', 'vdc', [14, 16], 'd', 4, { v: 2.5 }); H.gnd('VR.1'); H.w('U1.in+', 'VR.0');
    c.two('RF', 'res', [16, 8], 'r', 4, { r: 47e3 }); c.two('CZ', 'cap', [20, 8], 'r', 4, { c: 3.3e-9 });
    c.two('CP', 'cap', [18, 5], 'r', 4, { c: 220e-12 });
    H.w('U1.in-', [14, 8], 'RF.0'); H.w([16, 8], [16, 5], 'CP.0'); H.w('CZ.1', [26, 8]); H.w('CP.1', [26, 5], [26, 13], 'U1.out');
    H.tp('IN', [4, 12]); H.tp('OUT', [26, 13]);
  });

  // voltage-mode buck loop: averaged power stage plus a type III compensator, loop gain analysis and a load step
  def({ slug: 'type-iii-compensator-voltage-mode-buck-loop-gain-phase-margin', category: 'Control systems', name: 'Type III compensator for a voltage-mode buck: two zeros cancel the LC resonance and give 62 degrees of phase margin',
    description: 'An averaged model of a 12 V to 3.3 V buck, a gain of 6 followed by a 22 µH and 100 µF output filter that resonates at 3.4 kHz, is closed with a type III compensator that has two zeros near 3.3 kHz and two poles near 80 kHz and 100 kHz. The loop gain crosses 0 dB at about 21 kHz with 62 degrees of phase margin, and a 1 A to 2 A load step dips the output by 58 mV and is recovered within about 0.1 ms.',
    tags: ['compensator', 'type iii', 'loop gain', 'phase margin', 'buck', 'voltage mode'],
    sim: sim(0.002, 2e-6, 5, { loopgain: { at: 'wire:27,10', fStart: 100, fStop: 1e6, ppd: 40 } }) }, c => {
    const H = hand(c);
    // power stage
    c.sym('E1', 'vcvs', [8, 12], 'r', { gain: 6 }); H.gnd('E1.-'); H.w('E1.c-', [4, 13]); H.gnd([4, 13]);
    c.two('L1', 'ind', [10, 10], 'r', 4, { l: 22e-6, dcr: 0.01 }); H.w('E1.+', 'L1.0');
    c.two('CO', 'cap', [18, 10], 'd', 4, { c: 100e-6, esr: 0.02 }); H.gnd('CO.1'); H.w('L1.1', 'CO.0');
    c.two('RL', 'res', [22, 10], 'd', 4, { r: 3.3 }); H.gnd('RL.1'); H.w([18, 10], 'RL.0');
    c.two('RX', 'res', [25, 10], 'd', 4, { r: 3.3 }); H.w([22, 10], [25, 10]);
    swPwl(H, c, 'S1', 25, 16, [[0, 0], [1e-3, 0], [1.0001e-3, 5], [2e-3, 5]]); H.w('RX.1', 'S1.a'); H.gnd('S1.b');
    // feedback divider, reference and compensator
    H.w([22, 10], [29, 10]);
    c.two('R1', 'res', [29, 12], 'r', 4, { r: 10e3 }); H.w([29, 10], [29, 12]);
    c.two('R3', 'res', [29, 8], 'r', 4, { r: 442 }); H.w([29, 10], [29, 8]);
    c.two('C3', 'cap', [33, 8], 'r', 4, { c: 4.7e-9 });
    c.sym('U1', 'opamp', [40, 13], 'r', { gain: 1e5, gbw: 1e7, slew: 1e7, rail: 0.5, iq: 1e-3, rout: 50 }, '3pin');
    H.w('R1.1', 'U1.in-'); H.w('C3.1', [37, 8], [37, 12]);
    c.two('RB', 'res', [35, 12], 'd', 4, { r: 4320 }); H.gnd('RB.1');
    c.two('VR', 'vdc', [37, 16], 'd', 4, { v: 1 }); H.gnd('VR.1'); H.w('U1.in+', 'VR.0');
    c.two('R2', 'res', [39, 4], 'r', 4, { r: 10e3 }); c.two('C1', 'cap', [43, 4], 'r', 4, { c: 4.7e-9 }); c.two('C2', 'cap', [41, 1], 'r', 4, { c: 150e-12 });
    H.w([37, 8], [37, 4], 'R2.0'); H.w([37, 4], [37, 1], 'C2.0'); H.w('C1.1', [49, 4]); H.w('C2.1', [49, 1], [49, 13], 'U1.out');
    H.w('U1.out', [49, 13], [49, 22], [2, 22], [2, 11], 'E1.c+');
    H.tp('OUT', [18, 10]); H.tp('VC', [49, 22]); H.tp('FB', [37, 12]);
  });
}
