import { h2 } from './_ex2.mjs';

// EX2 round 3, batch A: data-acquisition and converter parts, hand-placed.
const sim = (stop, speed, dt = 2e-6, vRange = 5, maxStep = dt * 2.5) => ({ dt, speed, vRange, simulate: { stop, maxStep } });
const D8 = ['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'];

export default function (def) {
  def({ slug: 'sample-and-hold-sar-adc-single-point-ground', category: 'Data converters', name: 'Sample and hold in front of an 8-bit SAR ADC with a single-point analog ground tie',
    description: 'A 500 Hz sine (2.5 V offset, 1.5 V peak) is sampled by a sample-and-hold for 40 µs every 200 µs. An 8-bit SAR ADC converts the held value on a convert pulse that rises 60 µs after the hold starts, so the input cannot move during the conversion. The analog ground AGND joins the digital ground at one net tie, the single-point ground a mixed-signal board uses.',
    tags: ['sh', 'adc', 'net_tie', 'sample and hold', 'single point ground'],
    sim: sim(2e-3, 2e-4, 2e-6) }, c => {
    const H = h2(c);
    c.two('VI', 'vsin', [4, 10], 'd', 4, { amp: 1.5, freq: 500, offset: 2.5 }); H.lab('VIN', 'VI.0'); H.lab('AGND', 'VI.1');
    H.sq('VS', 10, 24, 'SAMPLE', 5000, { duty: 0.2 });
    H.sq('VC', 10, 32, 'CONV', 5000, { duty: 0.1, delay: 100e-6 });
    c.sym('U1', 'sh', [26, 12], 'r', { tacq: 1e-6, droop: 100 });
    H.w('VI.0', [12, 10], [12, 11], 'U1.in');
    H.w([10, 24], [14, 24], [14, 13], 'U1.ctrl');
    H.down('U1.gnd', 2, 'AGND');
    c.sym('U2', 'adc', [46, 12], 'r', { bits: 8, fs: 0, vref: 5, vhi: 5, arch: 'sar' });
    H.w('U1.out', [36, 12], [36, 11], 'U2.ain');
    H.w([10, 32], [40, 32], [40, 13], 'U2.clk');
    H.down('U2.gnd', 2, 'AGND');
    c.sym('U3', 'dac', [66, 12], 'r', { bits: 8, vref: 5, vhi: 5, tsettle: 1e-7 });
    D8.forEach(k => H.w('U2.' + k, 'U3.' + k));
    H.down('U3.gnd', 2, 'AGND'); H.w('U3.out', [72, 12]); c.two('RO', 'res', [72, 12], 'd', 4, { r: 10000 }); H.lab('AGND', 'RO.1');
    c.two('NT1', 'net_tie', [28, 36], 'r', 2, {}, '2'); H.w([24, 36], 'NT1.0'); H.lab('AGND', [24, 36]); H.gnd('NT1.1');
    H.pr('VIN', 'VI.0'); H.tp('HOLD', [34, 12]); H.pr('SAMPLE', [12, 24]); H.pr('CONV', [20, 32]); H.tp('RECON', [72, 12]); H.pr('D7', [55, 5]); H.pr('D0', [55, 19]);
  });

  // Li-ion cell voltage to state of charge: typical open-circuit curve (volts in, 1 V = 100 %)
  const soc = [[3.0, 0], [3.3, 0.02], [3.5, 0.1], [3.6, 0.2], [3.7, 0.4], [3.8, 0.55], [3.9, 0.7], [4.0, 0.82], [4.1, 0.93], [4.2, 1]];
  def({ slug: 'battery-state-of-charge-lut-sample-and-hold', category: 'Data converters', name: 'Battery fuel gauge: a lookup table turns the cell voltage into state of charge',
    description: 'A Li-ion cell feeds a load that pulls its voltage down by 0.15 V for 5 ms out of every 20 ms. A sample-and-hold takes the cell voltage only in the quiet 5 ms before each load pulse, and a lookup table that holds the cell’s open-circuit curve turns the held voltage into a state of charge on a scale of 1 V for 100 %. The cell runs down from 4.15 V to 3.45 V in 70 ms.',
    tags: ['sh', 'lut', 'battery', 'fuel gauge', 'state of charge'],
    sim: sim(0.08, 0.008, 5e-6, 5, 2e-5) }, c => {
    const H = h2(c);
    const v = t => 4.15 - 10 * t, pts = [[0, v(0)]]; // cell: slow fall plus a load dip of 0.15 V from 15 ms to 20 ms of every 20 ms cycle
    for (let k = 0; k < 4; k++) {
      const t1 = k * 0.02 + 0.015, t2 = (k + 1) * 0.02;
      pts.push([t1, v(t1)], [t1 + 1e-5, v(t1) - 0.15], [t2, v(t2) - 0.15], [t2 + 1e-5, v(t2)]);
    }
    pts.pop(); pts.push([0.08, v(0.08)]);
    c.two('VB', 'vpwl', [4, 10], 'd', 4, { points: pts }); H.lab('VBAT', 'VB.0'); H.gnd('VB.1');
    H.sq('VS', 10, 24, 'SAMPLE', 50, { duty: 0.2, delay: 0.01 });
    c.sym('U1', 'sh', [26, 12], 'r', { tacq: 1e-6, droop: 1 });
    H.w('VB.0', [12, 10], [12, 11], 'U1.in');
    H.w([10, 24], [14, 24], [14, 13], 'U1.ctrl');
    H.down('U1.gnd', 2);
    c.sym('U2', 'lut', [46, 12], 'r', { table: soc, interp: 'linear' });
    H.w('U1.out', 'U2.in'); H.down('U2.gnd', 2);
    c.two('RL', 'res', [56, 12], 'd', 4, { r: 10000 }); H.w('U2.out', [56, 12]); H.gnd('RL.1');
    H.pr('VBAT', 'VB.0'); H.pr('SAMPLE', [12, 24]); H.tp('HELD', [34, 12]); H.tp('SOC', [55, 12]);
  });

  def({ slug: 'programmable-gain-amplifier-4052-adc-code-bar', category: 'Data converters', name: 'Programmable gain amplifier with a 4052 multiplexer, read by an ADC with an LED bar code display',
    description: 'A 0.2 V sensor signal goes to a non-inverting op-amp stage with a 10 kΩ ground resistor. The feedback resistor is chosen by the X half of a 4052 analog multiplexer from four values, so two select lines set the gain to 2, 5, 10 or 20. An 8-bit ADC reads the output and its code lights eight LEDs of a bar. The select lines count 0 to 3, one step every 2 ms.',
    tags: ['amux', 'adc', 'led_bar', 'pga', 'multiplexer'],
    sim: sim(8e-3, 8e-4, 1e-6, 5, 2e-6) }, c => {
    const H = h2(c);
    H.rail('V5', 4, 6, 5);
    c.two('VI', 'vdc', [4, 22], 'd', 4, { v: 0.2 }); H.lab('VIN', 'VI.0'); H.gnd('VI.1');
    c.sym('U1', 'opamp', [34, 16], 'r', { rail: 0.05 }, '5pin');
    H.up('U1.v+', 2, 'VCC'); H.down('U1.v-');
    H.w('VI.0', [28, 22], [28, 17], 'U1.in+');
    H.w('U1.in-', [26, 15]);
    c.two('RG', 'res', [26, 15], 'd', 4, { r: 10000 }); H.gnd('RG.1');
    H.w('U1.out', [44, 16]); H.lab('AMP', [40, 16]);
    c.sym('U2', 'amux', [58, 18], 'r', { ron: 100, family: 'cd4000' }, '2x4');
    [[11, 10000], [13, 40000], [15, 90000], [17, 190000]].forEach(([y, r], i) => {
      c.two('RF' + i, 'res', [48, y], 'r', 4, { r }); H.w([44, y], 'RF' + i + '.0'); H.w('RF' + i + '.1', 'U2.x' + i);
    });
    c.wire([44, 11], [44, 17]);
    H.w('U2.x', [64, 14], [64, 3], [26, 3], [26, 15]);
    ['y0', 'y1', 'y2', 'y3', 'y', 'en', 'vss', 'vee'].forEach(k => { const q = c.pin('U2', k); const d = k === 'vss' || k === 'vee' ? [0, 2] : k.startsWith('y') && k !== 'y' ? [-2, 0] : [2, 0]; const e = [q[0] + d[0], q[1] + d[1]]; c.wire(q, e); H.gnd(e); });
    H.up('U2.vdd', 2, 'VCC');
    H.stubs('U2', { s0: 'S0', s1: 'S1' });
    H.sq('VS0', 10, 38, 'S0', 250); H.sq('VS1', 10, 44, 'S1', 125); H.sq('VC', 10, 50, 'CLK', 50000);
    c.sym('U3', 'adc', [26, 42], 'r', { bits: 8, fs: 0, vref: 5, vhi: 5, arch: 'sar' });
    H.stubs('U3', { ain: 'AMP', clk: 'CLK' }); H.down('U3.gnd');
    c.sym('U4', 'led_bar', [60, 42], 'r', { vf: 2, color: 'green' }, '8');
    D8.forEach((k, i) => {
      const y = 35 + 2 * i;
      c.wire(c.pin('U3', k), [31, y]); c.label('D' + i, [31, y]);
      c.wire([44, y], [46, y]); c.label('D' + i, [44, y]);
      c.two('RB' + i, 'res', [46, y], 'r', 4, { r: 330 }); c.wire([50, y], c.pin('U4', 'a' + (i + 1)));
      const q = c.pin('U4', 'k' + (i + 1)); c.wire(q, [q[0] + 2, q[1]]); H.gnd([q[0] + 2, q[1]]);
    });
    H.tp('AMP', [42, 16]); H.pr('S0', [10, 38]); H.pr('S1', [10, 44]); H.pr('D7', [31, 49]); H.pr('D4', [31, 43]); H.pr('D0', [31, 35]);
  });

  def({ slug: 'pll-clock-multiplier-5khz-to-40khz-phase-frequency-detector', category: 'PLL and clocking', name: 'Clock multiplier: a phase-frequency detector locks a VCO to 8 times a 5 kHz reference',
    description: 'The phase-frequency detector compares the 5 kHz reference with the VCO output divided by 8 and pulses UP or DN. An op-amp loop filter with a lead resistor integrates UP minus DN into the control voltage of a VCO that runs at 30 kHz plus 10 kHz per volt. The loop locks with 1.0 V on the control line and the VCO at exactly 40 kHz, eight times the reference, and the detector pulses shrink to nothing.',
    tags: ['pfd', 'pll', 'vco', 'clock multiplier', 'loop filter'],
    sim: { dt: 2.5e-7, speed: 2e-3, vRange: 5, simulate: { stop: 0.06, maxStep: 5e-7 } } }, c => {
    const H = h2(c);
    H.rail('V5', 4, 24, 5, 'V5');
    H.sq('VR', 6, 13, 'REF', 5000);
    c.sym('U1', 'pfd', [14, 12], 'r', { vhi: 5 }); H.w([6, 13], 'U1.fb'); H.down('U1.gnd');
    c.two('R1B', 'res', [22, 11], 'r', 4, { r: 10000 }); H.w('U1.up', 'R1B.0');
    c.two('R1A', 'res', [22, 13], 'r', 4, { r: 10000 }); H.w('U1.dn', 'R1A.0');
    c.sym('U2', 'opamp', [40, 14], 'r', { gain: 2e5, gbw: 1e6, slew: 1e6, rail: 0, rout: 50 }, '5pin');
    H.up('U2.v+', 2, 'V5'); H.down('U2.v-');
    H.w('R1B.1', [28, 11], [28, 13], 'U2.in-'); H.w('R1A.1', [26, 15], 'U2.in+');
    c.wire([28, 13], [28, 6]);
    c.two('R2B', 'res', [28, 6], 'r', 4, { r: 4700 }); c.two('CB', 'cap', [32, 6], 'r', 4, { c: 200e-9 }); c.wire([36, 6], [46, 6], [46, 14]);
    c.two('R2A', 'res', [33, 15], 'd', 4, { r: 4700 }); c.two('CA', 'cap', [33, 19], 'd', 4, { c: 200e-9 }); H.gnd('CA.1');
    c.sym('U3', 'vco', [53, 14], 'r', { f0: 30000, kvco: 10000, vhi: 5 }); H.down('U3.gnd');
    H.w('U2.out', [46, 14], 'U3.ctrl');
    c.sym('U4', 'divider', [67, 14], 'r', { n: 8, vhi: 5 }); H.down('U4.gnd');
    H.w('U3.out', 'U4.in');
    H.w('U4.out', [73, 14], [73, 2], [8, 2], [8, 11], 'U1.ref');
    H.pr('REF', [6, 13]); H.pr('FBDIV', [73, 8]); H.pr('UP', [20, 11]); H.pr('DN', [20, 13]); H.tp('CTRL', [46, 10]); H.pr('VCO', [60, 14]);
  });
}
