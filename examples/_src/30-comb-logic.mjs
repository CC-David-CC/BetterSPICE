import { withLay, clocked } from './_lay.mjs';
import { sweep } from './_blocks.mjs';

// Combinational logic. Gate pins (rotation 'r'): 2-input in1 (-3,-1) in2 (-3,1) out (3,0); inv in (-3,0) out (3,0).
// Truth-table sweeps use square waves at f, f/2, f/4 ... so one pass through all input combinations takes 2^n / f.
const F = 1000;

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Combinational logic';
  const SW = (n, cycles) => clocked(F / 2 ** (n - 1) * 1, { cycles, perSec: 1 });

  def({ slug: 'all-gates-truth-table', category: cat, name: 'All basic gates side by side',
    description: 'Two square waves (A at 1 kHz, B at 500 Hz) step through all four input combinations. AND, OR, NAND, NOR, XOR and XNOR each show their truth table on an LED: open the logic analyzer to compare the traces.',
    sim: { dt: 5e-6, speed: 1e-3, vRange: 5, simulate: { stop: 4e-3, maxStep: 1e-5 } } }, L => {
    sweep(L, ['A', 'B'], F, 3, 4, 6);
    const kinds = ['and2', 'or2', 'nand2', 'nor2', 'xor2', 'xnor2'];
    kinds.forEach((k, i) => {
      const x = i < 3 ? 22 : 52, y = 12 + (i % 3) * 7;
      L.gate('U' + (i + 1), k, [x, y], ['A', 'B', 'Y' + (i + 1)]);
      L.ledh('D' + (i + 1), x + 6, y, 'Y' + (i + 1), ['red', 'green', 'yellow', 'blue', 'orange', 'white'][i]);
      L.probe(k.slice(0, -1).toUpperCase(), 'Y' + (i + 1));
    });
    L.probe('A', 'A').probe('B', 'B');
  });

  def({ slug: 'half-adder', category: cat, name: 'Half adder',
    description: 'An XOR gate gives the sum bit and an AND gate the carry: 1 + 1 = 10 in binary. A and B count through 00, 01, 10, 11 while the LEDs show SUM and CARRY.',
    sim: { dt: 5e-6, speed: 1e-3, vRange: 5, simulate: { stop: 4e-3, maxStep: 1e-5 } } }, L => {
    sweep(L, ['A', 'B'], F, 3, 4, 6);
    L.gate('U1', 'xor2', [22, 12], ['A', 'B', 'SUM']);
    L.gate('U2', 'and2', [22, 20], ['A', 'B', 'CARRY']);
    L.ledh('D1', 28, 12, 'SUM', 'green');
    L.ledh('D2', 28, 20, 'CARRY', 'red');
    L.probe('A', 'A').probe('B', 'B').probe('SUM', 'SUM').probe('CARRY', 'CARRY');
  });
}
