// Pin roles of vendor subcircuits: map a catalog entry's pin names onto a BetterSPICE device's pins (pinmap[k] =
// subcircuit pin index for our pin k, the model-params convention), and lay out a generic IC box (`subckt`,
// p.pinout) for parts no device fits. Used when placing a library model that has no fitted record (model-params),
// so Simulate wires the vendor subcircuit pin for pin instead of guessing an order.

import placement from './placement.json' with { type: 'json' };

/** Our pin order per device type / variant (ui/src/editor/symbols/pins.ts) with the vendor names each pin goes by. The table is
 *  placement.json, which `bspice mcp` (crates/bs-cli/src/placement.rs) reads too, so a part added by an agent is mapped the same way. */
const ROLES: Record<string, [string, RegExp][]> = Object.fromEntries(Object.entries(placement.roles as Record<string, string[][]>).map(([k, v]) => [k, v.map(([n, rx]) => [n, new RegExp(rx, 'i')] as [string, RegExp])]));
for (const [k, from] of Object.entries(placement.same as Record<string, string>)) ROLES[k] = ROLES[from];

/** pinmap for placing subcircuit `pins` as device `type` / `variant`, or null when the names do not give a one-to-one
 *  match (then the part is placed as its own IC box). */
export function rolePinmap(type: string, variant: string | undefined, pins: string[]): number[] | null {
  const roles = ROLES[`${type}|${variant ?? ''}`] ?? ROLES[type];
  if (!roles || roles.length !== pins.length) return null;
  const used = new Set<number>();
  const map: number[] = [];
  for (const [, rx] of roles) {
    const hits = pins.map((p, i) => [p, i] as const).filter(([p, i]) => !used.has(i) && rx.test(p.trim()));
    if (hits.length !== 1) return null;
    used.add(hits[0][1]);
    map.push(hits[0][1]);
  }
  return map;
}

/** `res` "1-8 2-7" as 0-based pin pairs (the same reading as parseRes in editor/symbols/iclayout.ts: this file is loaded by plain node tests, so it imports nothing). */
function resPairs(res: string, n: number): [number, number][] {
  const out: [number, number][] = [];
  for (const t of res.split(/\s+/)) { const m = /^(\d+)-(\d+)$/.exec(t); if (m && +m[1] >= 1 && +m[2] >= 1 && +m[1] <= n && +m[2] <= n && m[1] !== m[2]) out.push([+m[1] - 1, +m[2] - 1]); }
  return out;
}

const OUT_RX = new RegExp(placement.pinout.out, 'i');
const PWR_RX = new RegExp(placement.pinout.pwr, 'i');
const GND_RX = new RegExp(placement.pinout.gnd, 'i');
const NC_RX = new RegExp(placement.pinout.nc, 'i');

/** `name:side ...` for the generic IC box: supplies on top, grounds at the bottom, outputs on the right, the rest on the
 *  left (inputs), no-connect pins left out (side `n`: they keep their place in the pin order, nothing is drawn), then balanced so neither side holds more than half the pins plus one. Pin names keep their order (the
 *  subcircuit's), and characters the pinout format reserves (`:` and whitespace) become `_`. */
export function icPinout(pins: string[], res = ''): string {
  const side = pins.map(p => (NC_RX.test(p.trim()) ? 'n' : GND_RX.test(p) ? 'b' : PWR_RX.test(p) ? 't' : OUT_RX.test(p) ? 'r' : 'l'));
  // too many on top / bottom crowd the box: keep at most 3 there, the rest go left / right
  for (const s of ['t', 'b'] as const) {
    let n = 0;
    side.forEach((x, i) => { if (x === s && ++n > placement.pinout.maxTopBottom) side[i] = s === 't' ? 'l' : 'r'; });
  }
  // a passive network (`res`, "1-8 2-7": the pins a resistor joins): the first pin of a resistor on the left, the other on the right, a
  // pin on no resistor (the package node the capacitors share) at the bottom, so every resistor is a level line across the box
  const pairs = resPairs(res, pins.length);
  if (pairs.length) {
    const set = new Set<number>();
    for (const [a, b] of pairs) {
      if (!set.has(a) && !set.has(b)) { side[a] = 'l'; side[b] = 'r'; }
      else if (set.has(a) && !set.has(b)) side[b] = side[a] === 'l' ? 'r' : 'l';
      else if (set.has(b) && !set.has(a)) side[a] = side[b] === 'l' ? 'r' : 'l';
      set.add(a); set.add(b);
    }
    side.forEach((x, i) => { if (!set.has(i) && x !== 'n') side[i] = 'b'; });
  }
  const lr = side.filter(s => s === 'l' || s === 'r').length;
  const cap = pairs.length ? pins.length : Math.ceil(lr / 2) + 1;
  let l = side.filter(s => s === 'l').length, r = side.filter(s => s === 'r').length;
  for (let i = side.length - 1; i >= 0 && l > cap; i--) if (side[i] === 'l') { side[i] = 'r'; l--; r++; }
  for (let i = 0; i < side.length && r > cap; i++) if (side[i] === 'r') { side[i] = 'l'; r--; l++; }
  const seen = new Map<string, number>();
  return pins.map((p, i) => {
    let n = p.replace(/[:\s]+/g, '_') || String(i + 1);
    const k = (seen.get(n) ?? 0) + 1; seen.set(n, k);
    if (k > 1) n = `${n}_${k}`; // duplicate names (vendor headers) would merge nets
    return `${n}:${side[i]}`;
  }).join(' ');
}
