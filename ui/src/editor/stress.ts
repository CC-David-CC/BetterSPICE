// Large-document generator for performance work and the e2e frame-rate check (dev.html?stress=5000).
// Rows of RC ladder cells (R along the top rail, C to the bottom rail), a net label at the start of every row,
// a ground flag at the end of every bottom rail and an op-amp buffer every 8th cell, so culling, level of detail,
// labels and multi-pin symbols are all exercised. The circuit is valid and simulates.
import type { BscDoc, BscPart, BscWire, BscLabel, BscPower } from '../engine/types';
import { normalizeWires } from './docops';

export function stressDoc(n: number): BscDoc {
  const parts: BscPart[] = [];
  const wires: BscWire[] = [];
  const labels: BscLabel[] = [];
  const power: BscPower[] = [];
  const perRow = 16, pitch = 8, rowH = 12;
  parts.push({ id: 'V1', type: 'vsin', pins: [[0, 0], [0, 4]], p: { amp: 10, freq: 50 } }, { id: 'GND1', type: 'gnd', pins: [[0, 4]] });
  wires.push([0, 0, 2, 0], [0, 4, 1, 4]);
  let k = 0, r = 0, u = 0;
  while (k < n) {
    const y = r * rowH;
    if (r) wires.push([2, y - rowH, 2, y], [1, y - rowH + 4, 1, y + 4]);
    wires.push([2, y, 4, y], [1, y + 4, 4, y + 4]);
    labels.push({ name: 'ROW' + (r + 1), at: [3, y] });
    for (let c = 0; c < perRow && k < n; c++) {
      const x = 4 + c * pitch;
      parts.push({ id: 'R' + (++k), type: 'res', pins: [[x, y], [x + 4, y]], p: { r: 100 + k } });
      if (k >= n) { wires.push([x + 4, y, x + pitch, y]); break; }
      parts.push({ id: 'C' + (++k), type: 'cap', pins: [[x + 4, y], [x + 4, y + 4]], p: { c: 1e-6 } });
      wires.push([x + 4, y, x + pitch, y], [x, y + 4, x + pitch, y + 4]);
      if (c % 8 === 7 && k < n) {
        // op-amp follower below the cell: in+ from the top rail node, out tied to in−
        const oy = y + 10;
        parts.push({ id: 'U' + (++u), type: 'opamp', variant: '3pin', pins: [[x + 1, oy + 1], [x + 1, oy - 1], [x + 7, oy]], p: { gain: 1e5, gbw: 1e6 } });
        k++;
        wires.push([x + 1, oy + 1, x, oy + 1], [x, oy + 1, x, y + 6], [x, y + 6, x + 5, y + 6], [x + 5, y + 6, x + 5, y]);
        wires.push([x + 1, oy - 1, x + 1, y + 8], [x + 1, y + 8, x + 7, y + 8], [x + 7, y + 8, x + 7, oy]);
      }
    }
    power.push({ net: 'GND', at: [4 + perRow * pitch, y + 4], style: 'gnd' });
    r++;
  }
  const d: BscDoc = { bsc: 1, name: `stress-${n}`, sim: { dt: 50e-6, speed: 0.01, vRange: 10 }, parts, wires, labels, probes: [], power };
  d.wires = normalizeWires(d);
  return d;
}
