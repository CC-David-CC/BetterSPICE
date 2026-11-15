// Generated heavy boards for LV-HB1 (native = WASM on 100+ parts, the native engine's 'auto' threshold). No example
// has 100 parts, and the owner's own boards are local only (local-tests.txt live_boards), so these always run.
// Every pin sits on its own grid point with a net label; same label = same net, a gnd part is net 0.
import fs from 'node:fs';
import path from 'node:path';
import { TMP, posix } from './lib.mjs';

function build(name, list, sim) {
  const parts = [], labels = [];
  list.forEach(([id, type, p, nets], k) => {
    const pins = nets.map((_, j) => [10 * (k % 100), 10 * Math.floor(k / 100) * 4 + 4 * j]);
    const part = { id, type, pins }; if (p) part.p = p; parts.push(part);
    nets.forEach((n, j) => { if (n === '0') parts.push({ id: `G${k}_${j}`, type: 'gnd', pins: [pins[j]] }); else labels.push({ name: n, at: pins[j] }); });
  });
  return { bsc: 1, name, sim, parts, wires: [], labels, probes: [] };
}

/** Emitter-follower chain: per stage an RC low pass, a clamp diode, a bias resistor, an NPN follower and its load. */
function mixed(stages) {
  const L = [['VCC', 'vdc', { v: 12 }, ['VCC', '0']], ['VIN', 'vsin', { amp: 1, freq: 1000 }, ['N0', '0']]];
  for (let k = 0; k < stages; k++) {
    L.push([`R${k}`, 'res', { r: 1000 }, [`N${k}`, `M${k}`]], [`C${k}`, 'cap', { c: 1e-7 }, [`M${k}`, '0']], [`D${k}`, 'diode', null, [`M${k}`, 'VCC']],
      [`B${k}`, 'res', { r: 100000 }, ['VCC', `M${k}`]], [`Q${k}`, 'npn', null, ['VCC', `M${k}`, `N${k + 1}`]], [`E${k}`, 'res', { r: 10000 }, [`N${k + 1}`, '0']]);
  }
  return L;
}
/** RC ladder of `n` sections driven by a sine. */
function ladder(n) {
  const L = [['VIN', 'vsin', { amp: 1, freq: 1000 }, ['L0', '0']]];
  for (let k = 0; k < n; k++) L.push([`R${k}`, 'res', { r: 100 }, [`L${k}`, `L${k + 1}`]], [`C${k}`, 'cap', { c: 1e-9 }, [`L${k + 1}`, '0']]);
  return L;
}

/** The boards on disk (written once per run folder): { name, file, total }. */
export function stressBoards() {
  const dir = path.join(TMP, 'boards'); fs.mkdirSync(dir, { recursive: true });
  const defs = [
    ['mixed-30-stages', build('mixed-30-stages', mixed(30), { dt: 1e-6, speed: 1e-3 }), 2e-4],
    ['rc-ladder-500', build('rc-ladder-500', ladder(500), { dt: 1e-6, speed: 1e-3 }), 2e-4],
    ['rc-ladder-2500', build('rc-ladder-2500', ladder(2500), { dt: 1e-6, speed: 1e-3 }), 1e-4],
  ];
  return defs.map(([name, doc, total]) => {
    const file = path.join(dir, `${name}.bsc`); const text = JSON.stringify(doc);
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text);
    return { name, file: posix(file), total };
  });
}
