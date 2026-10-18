// Device table from docs/DEVICES.md: pins (in order), params with defaults, and the canonical
// symbol geometry used by examples (pin offsets in grid units, rotation 0, no mirror).
// Single source for docs/schema/bsc.schema.json and docs/schema/symbols.json (tools/validate-examples/gen-schema.mjs).
//
// Geometry rules:
//  * two-pin parts (`two: true`): the pins may be anywhere on one horizontal or vertical line, at least 2 units apart
//    (examples use 4). The body is the segment between them.
//  * every other part: pin offsets below, relative to the symbol origin, in any of the 8 orientations
//    (rotations by 90 degrees, optionally mirrored). `body` is the drawn outline [x0, y0, x1, y1] in the same frame.

const N = 'number', S = 'string', B = 'bool', A = 'array';

export const DEVICES = {
  // ---------------------------------------------------------------- passive and sources
  res: { pins: ['a', 'b'], two: true, p: { r: [N, 1000] } },
  cap: { pins: ['a', 'b'], two: true, p: { c: [N, 1e-6], ic: [N, null], esr: [N, 0] } },
  ind: { pins: ['a', 'b'], two: true, p: { l: [N, 1e-3], ic: [N, null], dcr: [N, 0] } },
  pot: { pins: ['a', 'b', 'wiper'], geo: { pins: [[0, 0], [0, 4], [2, 2]], body: [-1, 0, 2, 4] }, p: { r: [N, 10000], pos: [N, 0.5] } },
  xfmr: { pins: ['p1', 'p2', 's1', 's2'], geo: { pins: [[0, 0], [0, 4], [4, 0], [4, 4]], body: [0, 0, 4, 4] }, p: { lp: [N, 1e-3], ratio: [N, 1], k: [N, 0.999] } },
  switch: { pins: ['a', 'b'], two: true, p: { closed: [B, 1], ron: [N, 0.01], roff: [N, 1e9] } },
  vswitch: { pins: ['a', 'b', 'c+', 'c-'], geo: { pins: [[0, 0], [0, 4], [-4, 1], [-4, 3]], body: [-4, 0, 1, 4] }, p: { von: [N, 1], voff: [N, 0], ron: [N, 0.01], roff: [N, 1e9] } },
  fuse: { pins: ['a', 'b'], two: true, p: { r: [N, 0.01], itrip: [N, 1] } },
  vdc: { pins: ['+', '-'], two: true, p: { v: [N, 5] } },
  vsin: { pins: ['+', '-'], two: true, p: { amp: [N, 5], freq: [N, 50], offset: [N, 0], phase: [N, 0] } },
  vpulse: { pins: ['+', '-'], two: true, p: { v1: [N, 0], v2: [N, 5], delay: [N, 0], rise: [N, 1e-9], fall: [N, 1e-9], width: [N, 5e-6], period: [N, 1e-5] } },
  vpwl: { pins: ['+', '-'], two: true, p: { points: [A, [[0, 0]]] } },
  idc: { pins: ['+', '-'], two: true, p: { i: [N, 1e-3] } },
  isin: { pins: ['+', '-'], two: true, p: { amp: [N, 1e-3], freq: [N, 50], offset: [N, 0] } },
  vcvs: { pins: ['+', '-', 'c+', 'c-'], geo: { pins: [[0, 0], [0, 4], [-4, 1], [-4, 3]], body: [-4, 0, 1, 4] }, p: { gain: [N, 1] } },
  vccs: { pins: ['+', '-', 'c+', 'c-'], geo: { pins: [[0, 0], [0, 4], [-4, 1], [-4, 3]], body: [-4, 0, 1, 4] }, p: { gm: [N, 1e-3] } },
  gnd: { pins: ['a'], geo: { pins: [[0, 0]], body: [0, 0, 0, 0] }, p: {} },
  battery: { pins: ['+', '-'], two: true, p: { v: [N, 3.7], r: [N, 0.05], capacity_ah: [N, 2] } },

  // ---------------------------------------------------------------- semiconductors
  diode: { pins: ['anode', 'cathode'], two: true, variants: ['rectifier', 'signal', 'schottky', 'zener', 'tvs', 'varactor'],
    p: { is: [N, 1e-14], n: [N, 1], rs: [N, 0], bv: [N, Infinity], ibv: [N, 1e-3], cj0: [N, 0], tt: [N, 0] } },
  led: { pins: ['anode', 'cathode'], two: true, p: { is: [N, 1e-18], n: [N, 1.9], rs: [N, 2], color: [S, 'red'] } },
  npn: { pins: ['c', 'b', 'e'], geo: 'tri', variants: ['darlington'], p: { is: [N, 1e-14], bf: [N, 100], br: [N, 1], vaf: [N, Infinity], rb: [N, 0], cje: [N, 0], cjc: [N, 0] } },
  pnp: { pins: ['c', 'b', 'e'], geo: 'tri', variants: ['darlington'], p: { is: [N, 1e-14], bf: [N, 100], br: [N, 1], vaf: [N, Infinity], rb: [N, 0], cje: [N, 0], cjc: [N, 0] } },
  nmos: { pins: ['d', 'g', 's'], pins4: ['d', 'g', 's', 'b'], geo: 'tri', variants: ['enh', 'dep', '4pin', 'power', 'gan', 'sic'],
    p: { vto: [N, 2], kp: [N, 0.1], lambda: [N, 0.01], bodyDiode: [B, 0], cgs: [N, 0], cgd: [N, 0], rds_on: [N, null] } },
  pmos: { pins: ['d', 'g', 's'], pins4: ['d', 'g', 's', 'b'], geo: 'tri', variants: ['enh', 'dep', '4pin', 'power', 'gan', 'sic'],
    p: { vto: [N, -2], kp: [N, 0.1], lambda: [N, 0.01], bodyDiode: [B, 0], cgs: [N, 0], cgd: [N, 0], rds_on: [N, null] } },
  njf: { pins: ['d', 'g', 's'], geo: 'tri', p: { vto: [N, -2], beta: [N, 1e-3], lambda: [N, 0] } },
  pjf: { pins: ['d', 'g', 's'], geo: 'tri', p: { vto: [N, 2], beta: [N, 1e-3], lambda: [N, 0] } },
  igbt: { pins: ['c', 'g', 'e'], geo: 'tri', p: { vth: [N, 5], kp: [N, 1], vce_sat: [N, 1.5] } },

  // ---------------------------------------------------------------- analog ICs
  opamp: { pins: ['in+', 'in-', 'out', 'v+', 'v-'], variants: ['3pin', '5pin', '8pin', 'sd'], geo: 'opamp',
    p: { gain: [N, 1e5], gbw: [N, 1e6], slew: [N, 1e6], vos: [N, 0], rail: [N, 0], iq: [N, 1e-3], rout: [N, 50] } },
  comparator: { pins: ['in+', 'in-', 'out', 'v+', 'v-'], geo: { pins: [[0, 1], [0, -1], [4, 0], [2, -2], [2, 2]], body: [0, -2, 4, 2] },
    p: { hyst: [N, 0], tpd: [N, 1e-7], opendrain: [B, 0] } },
  vref: { pins: ['out', 'gnd'], two: true, variants: ['shunt'], p: { v: [N, 2.5], rout: [N, 0.1] } },
  timer555: { pins: ['gnd', 'trig', 'out', 'reset', 'ctrl', 'thr', 'dis', 'vcc'],
    geo: { pins: [[4, 8], [0, 6], [8, 4], [6, 0], [6, 8], [0, 4], [0, 2], [2, 0]], body: [0, 0, 8, 8] }, p: {} },

  // ---------------------------------------------------------------- power blocks
  reg: { pins: ['in', 'out', 'gnd'], geo: { pins: [[0, 0], [8, 0], [4, 4]], body: [0, -2, 8, 4] },
    p: { kind: [S, 'ldo'], vset: [N, 5], vdo: [N, 0.3], rout: [N, 0.05], iq: [N, 1e-3], ilim: [N, 1], psrr_db: [N, 60], noise_vrms: [N, 0],
      eff: [N, 0.9], fsw: [N, 5e5], ripple: [N, 0.02], tau: [N, 2e-5], mode: [N, -1] },
    kinds: ['ldo', 'buck', 'boost', 'buckboost', 'chargepump', 'iso', 'ref'] },

  // ---------------------------------------------------------------- digital
  not: { pins: ['in', 'out'], geo: { pins: [[0, 0], [4, 0]], body: [0, -1, 4, 1] }, p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  and: { pins: ['in1', 'in2', 'out'], geo: 'gate2', p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  or: { pins: ['in1', 'in2', 'out'], geo: 'gate2', p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  nand: { pins: ['in1', 'in2', 'out'], geo: 'gate2', p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  nor: { pins: ['in1', 'in2', 'out'], geo: 'gate2', p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  xor: { pins: ['in1', 'in2', 'out'], geo: 'gate2', p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  dff: { pins: ['d', 'clk', 'q', 'qn'], geo: { pins: [[0, 0], [0, 2], [4, 0], [4, 2]], body: [0, -1, 4, 3] }, p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  counter4: { pins: ['clk', 'q0', 'q1', 'q2', 'q3'], geo: { pins: [[0, 0], [4, 0], [4, 2], [4, 4], [4, 6]], body: [0, -1, 4, 7] }, p: { vdd: [N, 5] } },

  // ---------------------------------------------------------------- mixed-signal control
  pwmgen: { pins: ['ctrl', 'out', 'gnd'], geo: { pins: [[0, 0], [8, 0], [4, 4]], body: [0, -2, 8, 4] },
    p: { freq: [N, 1e5], vramp_lo: [N, 0], vramp_hi: [N, 1], vhi: [N, 5], rout: [N, 10], tr: [N, 1e-8] } },
  ctrl: { pins: null, geo: 'ctrl',
    p: { inputs: [N, 2], outputs: [N, 2], fs: [N, 1e5], bits: [N, 12], vref: [N, 3.3], vhi: [N, 3.3], rout: [N, 50], tr: [N, 1e-8], code: [S, ''] } },
};

const GEO = {
  tri: { pins: [[2, -2], [0, 0], [2, 2]], body: [0, -2, 2, 2] },
  tri4: { pins: [[2, -2], [0, 0], [2, 2], [2, 0]], body: [0, -2, 2, 2] },
  gate2: { pins: [[0, -1], [0, 1], [4, 0]], body: [0, -2, 4, 2] },
  opamp3: { pins: [[0, 1], [0, -1], [4, 0]], body: [0, -2, 4, 2] },
  opamp5: { pins: [[0, 1], [0, -1], [4, 0], [2, -2], [2, 2]], body: [0, -2, 4, 2] },
  opamp8: { pins: [[0, 1], [0, -1], [4, 0], [2, -2], [2, 2], [1, 2], [3, 2]], body: [0, -2, 4, 2] },
  opampsd: { pins: [[0, 1], [0, -1], [4, 0], [2, -2], [2, 2], [1, 2]], body: [0, -2, 4, 2] },
  vrefshunt: { pins: [[0, 0], [0, 4], [-2, 2]], body: [-2, 0, 1, 4] },
};

/** Pin names for a part (depends on variant / params). */
export function pinNames(part) {
  const d = DEVICES[part.type];
  if (!d) return null;
  const v = part.variant;
  if ((part.type === 'nmos' || part.type === 'pmos') && v === '4pin') return d.pins4;
  if (part.type === 'opamp') {
    if (v === '3pin') return ['in+', 'in-', 'out'];
    if (v === '8pin') return ['in+', 'in-', 'out', 'v+', 'v-', 'null1', 'null2'];
    if (v === 'sd') return ['in+', 'in-', 'out', 'v+', 'v-', 'en'];
    return d.pins;
  }
  if (part.type === 'vref' && v === 'shunt') return ['cathode', 'anode', 'ref'];
  if (part.type === 'ctrl') {
    const n = ctrlCounts(part);
    const names = [];
    for (let i = 0; i < n.inputs; i++) names.push('ain' + i);
    for (let j = 0; j < n.outputs; j++) names.push('out' + j);
    names.push('gnd');
    return names;
  }
  return d.pins;
}

export function ctrlCounts(part) {
  const p = part.p || {};
  return { inputs: p.inputs ?? 2, outputs: p.outputs ?? 2 };
}

/** Canonical geometry {pins, body} or {two: true}. */
export function geometry(part) {
  const d = DEVICES[part.type];
  if (!d) return null;
  if (part.type === 'vref' && part.variant === 'shunt') return GEO.vrefshunt;
  if (d.two) return { two: true };
  if (d.geo === 'tri') return (part.variant === '4pin') ? GEO.tri4 : GEO.tri;
  if (d.geo === 'gate2') return GEO.gate2;
  if (d.geo === 'opamp') {
    const v = part.variant;
    return v === '3pin' ? GEO.opamp3 : v === '8pin' ? GEO.opamp8 : v === 'sd' ? GEO.opampsd : GEO.opamp5;
  }
  if (d.geo === 'ctrl') {
    const { inputs, outputs } = ctrlCounts(part);
    const k = Math.max(inputs, outputs, 1);
    const pins = [];
    for (let i = 0; i < inputs; i++) pins.push([0, 2 * i]);
    for (let j = 0; j < outputs; j++) pins.push([8, 2 * j]);
    pins.push([4, 2 * k]);
    return { pins, body: [0, -1, 8, 2 * k] };
  }
  return d.geo;
}

/** The 8 orientation transforms: [a, b, c, d] maps (x, y) -> (a x + b y, c x + d y). */
export const ORIENT = [
  [1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0],
  [-1, 0, 0, 1], [0, 1, 1, 0], [1, 0, 0, -1], [0, -1, -1, 0],
];
export const tf = (m, [x, y]) => [m[0] * x + m[1] * y, m[2] * x + m[3] * y];

/** Geometry documented for docs/schema/symbols.json. */
export function symbolTable() {
  const out = {};
  for (const [type, d] of Object.entries(DEVICES)) {
    if (d.two) { out[type] = { pins: d.pins, two: true, minLength: 2, recommendedLength: 4 }; continue; }
    if (type === 'ctrl') {
      out[type] = { pins: 'ain0..ain(N-1), out0..out(M-1), gnd', rule: 'ain i at (0, 2i); out j at (8, 2j); gnd at (4, 2K) with K = max(N, M, 1); body (0, -1)..(8, 2K)' };
      continue;
    }
    const variants = [];
    if (d.geo === 'tri' && d.pins4) variants.push(['4pin', { ...d, pins: d.pins4 }, GEO.tri4]);
    if (type === 'opamp') {
      variants.push(['3pin', null, GEO.opamp3], ['8pin', null, GEO.opamp8], ['sd', null, GEO.opampsd]);
    }
    const g = geometry({ type, p: {} });
    out[type] = { pins: d.pins, offsets: g.pins, body: g.body };
    if (type === 'vref') out[type] = undefined;
    for (const [v, , gg] of variants) out[type + ':' + v] = { pins: pinNames({ type, variant: v }), offsets: gg.pins, body: gg.body };
  }
  out['vref'] = { pins: ['out', 'gnd'], two: true, minLength: 2, recommendedLength: 4 };
  out['vref:shunt'] = { pins: ['cathode', 'anode', 'ref'], offsets: GEO.vrefshunt.pins, body: GEO.vrefshunt.body };
  return out;
}
