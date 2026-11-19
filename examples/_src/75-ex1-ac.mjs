import { withLay } from './_lay.mjs';

// 0.9.0 examples run, agent EX1: mains phase control and JFET current sources.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));

export default function (def0) {
  const def = withLay(def0);

  def({ slug: 'triac-diac-lamp-dimmer', category: 'Power management', name: 'Triac and diac lamp dimmer with an RC phase network',
    description: 'A 100 W, 230 V lamp is dimmed by a triac that fires part-way through every half cycle. The 100 kΩ resistor and 100 nF capacitor delay the voltage that reaches the diac: when it passes about 32 V the diac breaks over, pulses the triac gate and the triac conducts for the rest of the half cycle. A larger resistor fires later and dims the lamp.',
    tags: ['triac', 'diac', 'lamp', 'dimmer', 'mains'],
    sim: sim(0.06, 6e-3, 2e-5, 340) }, L => {
    L.vsn('VM', 3, 4, 'LIVE', { amp: 325, freq: 50 });
    L.two('LP', 'lamp', [14, 8], 'd', 6, { v_rated: 230, p_rated: 100 }, 'lamp', ['LIVE', 'LA']);
    L.two('R1', 'res', [24, 8], 'd', 5, { r: 100000 }, undefined, ['LA', 'PH']);
    L.two('C1', 'cap', [24, 16], 'd', 4, { c: 100e-9 }, undefined, ['PH', 'GND']);
    L.two('D1', 'diac', [32, 16], 'r', 5, { vbo: 32 }, 'diac', ['PH', 'GATE']);
    L.sym('Q1', 'triac', [44, 18], 'r', {}, undefined, ['GND', 'LA', 'GATE']);
    probes(L, 'LIVE', 'LA', 'PH', 'GATE');
    L.probeI('I lamp', 'LP');
  });

  def({ slug: 'pjf-idss-current-source-led', category: 'Basics', name: 'P-channel JFET as a constant-current source for an LED',
    description: 'A P-channel JFET with its gate tied to its source conducts its saturation current, Idss, whatever the voltage across it. With the model values used here, 4 mA, the JFET behaves as a two-terminal current source: the LED current stays at 4 mA while the 12 V supply is swept from 6 V to 12 V, where a plain resistor would change by half.',
    tags: ['pjf', 'jfet', 'current source'],
    sim: sim(10e-3, 1e-3, 2e-5, 12) }, L => {
    L.vpl('V1', 3, 4, 'VIN', [[0, 6], [10e-3, 12]]);
    L.sym('J1', 'pjf', [20, 14], 'mx', { vto: 2, beta: 1e-3 }, undefined, ['LK', 'VIN', 'VIN']);
    L.two('D1', 'led', [30, 8], 'd', 4, { color: 'red' }, undefined, ['LK', 'LB']);
    L.two('R1', 'res', [30, 14], 'd', 4, { r: 470 }, undefined, ['LB', 'GND']);
    probes(L, 'VIN', 'LK');
    L.probeI('I led', 'D1');
  });
}
