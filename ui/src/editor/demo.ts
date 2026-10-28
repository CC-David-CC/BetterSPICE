// Default document: bridge rectifier + LDO (bridgeLdoCircuit from the design mockup, converted to .bsc).
import type { BscDoc } from '../engine/types';

export function bridgeLdoDoc(): BscDoc {
  const D = { is: 1e-9, n: 1.8, model: '1N4007' };
  return {
    bsc: 1,
    name: 'Rectifier and LDO',
    category: 'Power supplies',
    description: 'Bridge rectifier, 470 µF reservoir and a 5 V LDO driving a load and an LED. Watch the ripple disappear after the LDO.',
    sim: { dt: 20e-6, speed: 0.01, vRange: 13 },
    parts: [
      { id: 'V1', type: 'vsin', pins: [[8, 10], [20, 10]], p: { amp: 12, freq: 50 } },
      { id: 'D1', type: 'diode', variant: 'rectifier', pins: [[8, 10], [8, 4]], p: { ...D } },
      { id: 'D3', type: 'diode', variant: 'rectifier', pins: [[8, 16], [8, 10]], p: { ...D } },
      { id: 'D2', type: 'diode', variant: 'rectifier', pins: [[20, 10], [20, 4]], p: { ...D } },
      { id: 'D4', type: 'diode', variant: 'rectifier', pins: [[20, 16], [20, 10]], p: { ...D } },
      { id: 'C1', type: 'cap', pins: [[26, 4], [26, 16]], p: { c: 470e-6 } },
      { id: 'SW1', type: 'switch', pins: [[29, 4], [32, 4]], p: { closed: 1 } },
      { id: 'RL', type: 'res', pins: [[36, 4], [36, 16]], p: { r: 220 } },
      { id: 'GND1', type: 'gnd', pins: [[31, 16]] },
      { id: 'U1', type: 'reg', variant: 'ldo', pins: [[40, 4], [48, 4], [44, 7]], p: { kind: 'ldo', vset: 5, vdo: 0.3, rout: 0.05, iq: 1e-3 } },
      { id: 'C2', type: 'cap', pins: [[52, 4], [52, 16]], p: { c: 10e-6 } },
      { id: 'R3', type: 'res', pins: [[57, 4], [57, 16]], p: { r: 100 } },
      { id: 'LED1', type: 'led', pins: [[61, 4], [61, 9]], p: { color: 'red' } },
      { id: 'R2', type: 'res', pins: [[61, 9], [61, 16]], p: { r: 220 } },
    ],
    wires: [
      [8, 4, 20, 4], [20, 4, 26, 4], [26, 4, 29, 4], [32, 4, 36, 4],
      [8, 16, 20, 16], [20, 16, 26, 16], [26, 16, 31, 16], [31, 16, 36, 16],
      [36, 4, 40, 4], [48, 4, 52, 4], [52, 4, 57, 4], [57, 4, 61, 4],
      [36, 16, 44, 16], [44, 7, 44, 16], [44, 16, 52, 16], [52, 16, 57, 16], [57, 16, 61, 16],
    ],
    labels: [],
    probes: [
      { label: 'V in', kind: 'vd', at: [8, 10], ref: [20, 10] },
      { label: 'V rect', kind: 'v', at: [36, 4] },
      { label: 'V LDO', kind: 'v', at: [52, 4] },
    ],
  };
}
