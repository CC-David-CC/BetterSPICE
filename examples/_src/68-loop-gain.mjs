import { opampRails, splitSupply } from './_h.mjs';

// The loop-gain analysis on the classic stability problem: an op-amp driving a capacitive load. It opens on Loop gain
// (sim.analysis) with the break at the op-amp's inverting input saved (sim.loopgain).
const OPA = { gain: 1e5, gbw: 1e6, slew: 5e5, rail: 0.1, rout: 50 };

export default function (def) {
  def({ slug: 'opamp-capacitive-load-loop-gain', category: 'Op-amp circuits', name: 'Loop gain of an op-amp driving a capacitive load',
    description: 'A gain-of-2 amplifier whose op-amp (1 MHz gain-bandwidth, 50 Ω output resistance) drives 47 nF. The output resistance and the capacitor add a second pole at 68 kHz, below the 500 kHz where the loop would cross over on its own. The loop-gain analysis, broken at the inverting input of the op-amp, finds the crossover at 178 kHz with a phase margin of 20.9°: a 0.1 V step at the input overshoots by 50 % and rings at the same 178 kHz.',
    ac: ['V1', 10, 1e7],
    sim: { dt: 2e-8, speed: 2e-5, vRange: 0.4, simulate: { stop: 6e-5, maxStep: 2e-8 }, loopgain: { at: 'U1.in-', fStart: 10, fStop: 1e7, ppd: 40 }, analysis: 'loop' } }, c => {
    c.add('V1', 'vpulse', [[2, 8], [2, 12]], { v1: 0, v2: 0.1, delay: 1e-5, rise: 1e-8, fall: 1e-8, width: 2.5e-5, period: 5e-5 });
    c.wire([2, 12], [2, 16]);
    c.wire([2, 8], [20, 8]);
    c.sym('U1', 'opamp', [23, 7], 'r', OPA, '5pin'); // in- (20,6) top, in+ (20,8), out (26,7), v+ (23,5) top
    opampRails(c, 'U1');
    // the feedback divider over the top: RF from the output to FB, RG from FB to ground
    c.wire([20, 6], [20, 2]);
    c.add('RF', 'res', [[22, 2], [26, 2]], { r: 10000 });
    c.wire([20, 2], [22, 2]);
    c.wire([26, 2], [28, 2], [28, 7]);
    c.add('RG', 'res', [[16, 2], [12, 2]], { r: 10000 });
    c.wire([16, 2], [20, 2]);
    c.wire([26, 7], [28, 7], [32, 7]);
    c.add('CL', 'cap', [[32, 7], [32, 11]], { c: 47e-9 });
    c.wire([32, 11], [32, 16]);
    c.wire([2, 16], [32, 16]);
    c.gnd([8, 16]);
    splitSupply(c, 38, 4);
    c.gnd([12, 2]);
    c.label('VOUT', [32, 7]);
    c.label('FB', [20, 2]);
    c.v('V in', [2, 8]).v('V out', [32, 7]);
  });
}
