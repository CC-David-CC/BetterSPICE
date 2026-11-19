// Offline flyback, 230 V AC to 12 V and 24 V, with an MCU on the output side closing the loop (agent AC1, 0.9.0).
// The circuit was drawn once in the editor (every part placed through the real editor, so the pins match the symbols) and is
// kept as 90-offline-flyback-mcu-12v-24v.src.json: the parts, wires, labels, probes and Setup, without the texts. This file
// hands it to build-subset, which adds the texts from examples/_notes/discrete-switching-regulators.json.
// Start state: the caps carry `ic` (the settled values), the sine starts at its crest and the MCU code has SETTLED = 1,
// so the live view and Simulate open on 12 V and 24 V instead of waiting 14 ms of sim time (many minutes of live time).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '90-offline-flyback-mcu-12v-24v.src.json'), 'utf8'));

export default function (def) {
  def({
    slug: 'offline-flyback-mcu-12v-24v',
    category: 'Discrete switching regulators',
    tags: ['offline', 'mcu', 'hiccup', 'inrush', 'isolation'],
    name: 'Offline flyback, 230 V AC to 12 V and 24 V, MCU closes the loop through an optocoupler',
    description: 'A mains flyback built from discrete parts: fuse, NTC, 1N4007 bridge and 100 µF bulk, a 650 V MOSFET with an RCD clamp and an 88 : 15 : 11 + 11 turn transformer with a bias winding. A microcontroller on the output side reads both rails and the load current, runs a soft start, a PI loop with a duty clamp, an over-voltage latch and an overload hiccup, and sends its 65 kHz PWM across the barrier through an optocoupler and a two-transistor gate driver. It opens settled: V 12 11.86 V and V 24 24.27 V at 24 W, 80 % efficient.',
    sim: src.sim,
  }, c => {
    c.build = () => {
      const doc = JSON.parse(JSON.stringify(src));
      doc.category = c.meta.category; doc.name = c.meta.name; doc.description = c.meta.description; doc.sim = c.meta.sim;
      return doc;
    };
  });
}
