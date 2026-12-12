// TPS54202-equivalent synchronous buck, 12 V -> 5 V / 2 A, with the feedback set by a potentiometer you can turn while it runs.
// The power stage and control loop are built from live-engine parts so the live view runs it in real time:
//   500 kHz PWM (comparator vs. 0-1 V sawtooth), error amplifier against the 0.596 V reference (soft-started over 2 ms),
//   high-side / low-side switches with the TPS54202's on-resistance (148 mOhm / 78 mOhm), 10 uH, 2 x 22 uF ceramic.
//   node examples/_src/tps54202-buck-adjustable.mjs   -> examples/switching-converters/tps54202-buck-adjustable.bsc
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const parts = [], wires = [], labels = [], probes = [], graphics = [];
let g = 0;
const P = (id, type, pins, p = {}, variant) => parts.push({ id, type, ...(variant ? { variant } : {}), pins, p: { ref: id, ...p } });
const W = (...pts) => { for (let i = 1; i < pts.length; i++) wires.push([...pts[i - 1], ...pts[i]]); };
const L = (name, at) => labels.push({ name, at });
const GND = at => P(`GND${++g}`, 'gnd', [at]);
const T = (at, text, size = 0.5, color = '#a783e3', bold = false) => graphics.push({ kind: 'text', at, text, size, color, bold });
const BOX = (at, to, color = '#8b949e') => graphics.push({ kind: 'rect', at, to, color, dash: true, width: 0.1 });

// ---- supplies and references (left)
P('V_IN', 'vdc', [[-14, 4], [-14, 8]], { v: 12, value: '12 V input' }); L('VIN', [-14, 4]); GND([-14, 8]);
P('V_REF', 'vpwl', [[-14, 14], [-14, 18]], { points: [[0, 0], [2e-3, 0.596], [1, 0.596]], value: '0.596 V ref, 2 ms soft start' }); L('VREF', [-14, 14]); GND([-14, 18]);
P('V_RAMP', 'vpulse', [[-14, 24], [-14, 28]], { v1: 0.05, v2: 1.05, delay: 0, rise: 1.98e-6, fall: 1e-8, width: 0, period: 2e-6, value: '500 kHz ramp 0.05-1.05 V' }); L('RAMP', [-14, 24]); GND([-14, 28]);
P('V_5', 'vdc', [[-8, 14], [-8, 18]], { v: 5, value: '5 V (internal)' }); L('+5V', [-8, 14]); GND([-8, 18]);
P('V_HALF', 'vdc', [[-8, 24], [-8, 28]], { v: 2.5, value: '2.5 V (gate logic)' }); L('VHALF', [-8, 24]); GND([-8, 28]);
BOX([-18, 0], [-4, 32]);
T([-18, -1], 'TPS54202 internals (supplies, reference, oscillator)', 0.45, '#8b949e', true);

// ---- power stage
P('S_HS', 'vswitch', [[10, 2], [10, 6], [8, 3], [8, 5]], { von: 2.5, voff: 2.0, ron: 0.148, roff: 1e9, value: 'high-side FET 148 mΩ' });
L('VIN', [10, 2]); L('PWM', [8, 3]); GND([8, 5]);
W([10, 6], [10, 8]);
P('S_LS', 'vswitch', [[10, 8], [10, 12], [8, 9], [8, 11]], { von: 1, voff: 0, ron: 0.078, roff: 1e9, value: 'low-side FET 78 mΩ' });
GND([10, 12]); L('VHALF', [8, 9]);
W([10, 6], [12, 6]);
L('SW', [12, 6]);
P('L1', 'ind', [[12, 6], [16, 6]], { l: 10e-6, dcr: 0.025, value: '10µH' });
W([16, 6], [20, 6], [24, 6], [28, 6]);
P('C_OUT', 'cap', [[20, 6], [20, 10]], { c: 44e-6, esr: 0.004, value: '2×22µF X5R' }); GND([20, 10]);
P('R_LOAD', 'res', [[24, 6], [24, 10]], { r: 2.5, value: '2.5Ω (2 A)' }); GND([24, 10]);
L('VOUT', [20, 6]);
// feedback divider: R_TOP fixed, bottom = R_MIN + P_ADJ (rheostat)  ->  Vout = 0.596 V x (1 + R_TOP / R_bottom)
P('R_TOP', 'res', [[28, 6], [28, 10]], { r: 100e3, value: '100k' });
L('FB', [28, 10]);
P('R_MIN', 'res', [[28, 10], [28, 14]], { r: 8.2e3, value: '8.2k' });
P('P_ADJ', 'pot', [[28, 14], [28, 18], [30, 16]], { r: 50e3, pos: 0.1, value: '50k VOUT ADJ' });
W([30, 16], [30, 18], [28, 18]);
GND([28, 18]);
BOX([5, 0], [34, 21]);
T([5, -1], 'Power stage, output filter and feedback divider (the parts you would place)', 0.45, '#8b949e', true);

// ---- control loop
// error amplifier: integrator against VREF (33 nF from COMP to FB); crossover ~600 Hz, well below the LC resonance (7.6 kHz)
P('U_EA', 'opamp', [[39, 25], [39, 23], [45, 24], [42, 22], [42, 26]], { gain: 1e5, gbw: 1e7, slew: 1e7, vos: 0, rail: 0, rout: 50, value: 'error amp' }, '5pin');
L('VREF', [39, 25]); L('FB', [39, 23]); L('+5V', [42, 22]); GND([42, 26]);
W([45, 24], [47, 24]); L('COMP', [47, 24]);
W([45, 24], [45, 20]);
P('C_COMP', 'cap', [[45, 20], [41, 20]], { c: 33e-9, value: '33nF' });
W([41, 20], [38, 20], [38, 23], [39, 23]);
// PWM comparator: switch on while COMP is above the ramp  ->  duty = COMP / 1 V
P('U_PWM', 'comparator', [[52, 25], [52, 23], [58, 24], [55, 22], [55, 26]], { hyst: 0, tpd: 2e-8, value: 'PWM comparator' });
L('RAMP', [52, 23]); L('+5V', [55, 22]); GND([55, 26]); L('PWM', [58, 24]);
// drawn, not labelled: COMP to the comparator's + input, and the gate drive to both switches
W([47, 24], [52, 24], [52, 25]);
W([8, 3], [7, 3], [7, 11], [8, 11]);
BOX([35, 17], [61, 29]);
T([35, 16], 'TPS54202 control loop (inside the chip)', 0.45, '#8b949e', true);

probes.push({ label: 'V out', kind: 'v', at: [20, 6], scope: 0 });
probes.push({ label: 'I L1', kind: 'i', part: 'L1', scope: 1 });
probes.push({ label: 'V SW', kind: 'v', at: [12, 6], scope: 2 });
probes.push({ label: 'V COMP', kind: 'v', at: [47, 24], scope: 2 });

T([-18, -7], 'TPS54202 buck: 12 V to 5 V, 2 A, 500 kHz. Turn P_ADJ while it runs and watch Vout, the ripple and the inductor current\nfollow.', 0.75, '#a783e3', true);
T([-18, -5], 'Select P_ADJ, drag its position slider in the inspector. Vout = 0.596 V × (1 + R_TOP / (R_MIN + R_P_ADJ)). Range about 1.6 V to 7.9 V. Also try R_LOAD, L1, C_OUT and its ESR.', 0.5);
T([36, 1], [
  'What the scopes show',
  '• Scope 1, V out: the DC level set by the divider, and the',
  '  ripple: ΔIL / (8 · fsw · C) + ΔIL · ESR, about 3 mV p-p here.',
  '• Scope 2, I L1: the triangle ripple ΔIL = Vout (1 − D) / (L · fsw),',
  '  about 0.58 A p-p at 5 V around the 2 A load.',
  '• Scope 3, V SW and V COMP: the switch node and the error amplifier',
  '  output (duty = V COMP / 1 V).',
  '',
  'Equivalent model, not the TI vendor model: the live view needs',
  'parts it can solve in real time. Same specs as the datasheet:',
  'Vref 0.596 V, 500 kHz, 148 / 78 mΩ switches. The loop is voltage',
  'mode (the real chip is current mode), so transients differ.',
].join('\n'), 0.45);

const doc = {
  bsc: 1, name: 'TPS54202 buck with adjustable feedback', category: 'Switching converters',
  description: 'TPS54202-equivalent synchronous buck (12 V to 5 V, 2 A, 500 kHz, Vref 0.596 V, 148/78 mΩ switches, 10 µH, 2×22 µF). The feedback bottom resistor is a 50k pot: turn it while the circuit runs and watch Vout, the output ripple and the inductor current change.',
  sim: { dt: 2e-8, speed: 0.0001, vRange: 12, simulate: { stop: 6e-3, maxStep: 2e-8 } },
  parts, wires, labels, probes, graphics,
};
// the index entry (tools/validate-examples/build-examples.mjs keeps the committed file, which may have been redrawn since)
export const example = { category: doc.category, slug: 'tps54202-buck-adjustable', name: doc.name, description: doc.description, file: 'switching-converters/tps54202-buck-adjustable.bsc' };
// the file is written only when this generator is run itself (node examples/_src/tps54202-buck-adjustable.mjs), never on
// import: tools/validate-examples/behave.mjs imports every examples/_src module for its checks
const isMain = !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const out = path.resolve(here, '..', 'switching-converters', 'tps54202-buck-adjustable.bsc');
  fs.writeFileSync(out, JSON.stringify(doc, null, 1));
  console.log('wrote', out, parts.length, 'parts');
}
