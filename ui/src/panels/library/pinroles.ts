// Pin roles of vendor subcircuits: map a catalog entry's pin names onto a BetterSPICE device's pins (pinmap[k] =
// subcircuit pin index for our pin k, the model-params convention), and lay out a generic IC box (`subckt`,
// p.pinout) for parts no device fits. Used when placing a library model that has no fitted record (model-params),
// so Simulate wires the vendor subcircuit pin for pin instead of guessing an order.

/** Our pin order per device type / variant (ui/src/editor/symbols/pins.ts) with the vendor names each pin goes by. */
const ROLES: Record<string, [string, RegExp][]> = {
  diode: [['anode', /^(a|an|anode|1|p|\+)$/i], ['cathode', /^(k|c|ca|cathode|kathode|2|n|-)$/i]],
  npn: [['c', /^(c|col|collector|1)$/i], ['b', /^(b|base|2)$/i], ['e', /^(e|emit|emtr|emitter|3)$/i]],
  nmos: [['d', /^(d|drain|1)$/i], ['g', /^(g|gate|2)$/i], ['s', /^(s|source|3)$/i]],
  'nmos|4pin': [['d', /^(d|drain)$/i], ['g', /^(g|gate)$/i], ['s', /^(s|source)$/i], ['b', /^(b|bulk|body|sub)$/i]],
  njf: [['d', /^(d|drain|1)$/i], ['g', /^(g|gate|2)$/i], ['s', /^(s|source|3)$/i]],
  opamp: [
    ['in+', /^(in\+|\+in|inp|in_p|vinp|vin\+|non_?inv\w*|ninv|noninv|plus|vp|ip|\+)$/i],
    ['in−', /^(in-|-in|inn|in_n|inm|vinn|vinm|vin-|inv\w*|minus|vn|im|-)$/i],
    ['out', /^(out|vout|output|vo|o)$/i],
    ['v+', /^(v\+|vcc|vdd|vs\+|\+vs|vpos|vs|vsp|v_pos|pos|supp\+|vplus|\+v|avdd)$/i],
    ['v−', /^(v-|vee|vss|vs-|-vs|vneg|vsn|v_neg|neg|gnd|supp-|vminus|-v|avss)$/i],
  ],
  reg: [['IN', /^(in|vin|input|vi)$/i], ['OUT', /^(out|vout|output|vo)$/i], ['GND', /^(gnd|com|common|0|vss|agnd)$/i]],
  timer555: [['GND', /^(gnd|1)$/i], ['TRIG', /^(trig\w*|tr|2)$/i], ['OUT', /^(out|q|3)$/i], ['RESET', /^(reset|rst|r|4)$/i],
    ['CTRL', /^(ctrl|cont\w*|cv|5)$/i], ['THR', /^(thr\w*|th|6)$/i], ['DIS', /^(dis\w*|7)$/i], ['VCC', /^(vcc|vdd|v\+|8)$/i]],
};
ROLES.led = ROLES.diode; ROLES.pnp = ROLES.npn; ROLES.pmos = ROLES.nmos; ROLES['pmos|4pin'] = ROLES['nmos|4pin']; ROLES.pjf = ROLES.njf;
ROLES['opamp|5pin'] = ROLES.opamp;
ROLES.comparator = ROLES.opamp;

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

const OUT_RX = /^(v?out\w*|o|q\w*|y\d*|sw\w*|pg\w*|flt\w*|fault|ho|lo|gate|drv\w*|c\[?\d*\]?|tx\w*|do\w*|ss\w*)$/i;
const PWR_RX = /^(v\+|vcc\w*|vdd\w*|vs\+?|\+vs|vpos|vp|vbat|vbus|vin|in|avdd|dvdd|vm|vh|boot|bst|vb)$/i;
const GND_RX = /^(gnd\w*|agnd|pgnd|dgnd|vss\w*|vee|v-|-vs|vs-|vneg|com|ep|pad|0|sub)$/i;

/** `name:side ...` for the generic IC box: supplies on top, grounds at the bottom, outputs on the right, the rest on the
 *  left, then balanced so neither side holds more than half the pins plus one. Pin names keep their order (the
 *  subcircuit's), and characters the pinout format reserves (`:` and whitespace) become `_`. */
export function icPinout(pins: string[]): string {
  const side = pins.map(p => (GND_RX.test(p) ? 'b' : PWR_RX.test(p) ? 't' : OUT_RX.test(p) ? 'r' : 'l'));
  // too many on top / bottom crowd the box: keep at most 3 there, the rest go left / right
  for (const s of ['t', 'b'] as const) {
    let n = 0;
    side.forEach((x, i) => { if (x === s && ++n > 3) side[i] = s === 't' ? 'l' : 'r'; });
  }
  const lr = side.filter(s => s === 'l' || s === 'r').length;
  const cap = Math.ceil(lr / 2) + 1;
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
