// Device table from docs/DEVICES.md: parameters with types and defaults (source for docs/schema/bsc.schema.json,
// tools/validate-examples/gen-schema.mjs).
//
// Geometry comes from the editor's pin table (ui/src/editor/symbols/pins.ts, documented in docs/SYMBOLS.md) via
// editor-pins.mjs: two-pin parts may have any orthogonal length >= 2; every other part must match the table's offsets
// in one of the 8 orientations.

import { PINS, pinOffsets, editorPinNames, icBox, bodyExtents } from './editor-pins.mjs';

const BODIES = bodyExtents();

const N = 'number', S = 'string', B = 'bool', A = 'array';

export const DEVICES = {
  // ---------------------------------------------------------------- passive and sources
  res: { pins: ['a', 'b'], two: true, p: { r: [N, 1000] } },
  cap: { pins: ['a', 'b'], two: true, p: { c: [N, 1e-6], ic: [N, null], esr: [N, 0] } },
  ind: { pins: ['a', 'b'], two: true, p: { l: [N, 1e-3], ic: [N, null], dcr: [N, 0] } },
  pot: { pins: ['a', 'b', 'wiper'], p: { r: [N, 10000], pos: [N, 0.5] } },
  xfmr: { pins: ['p1', 'p2', 's1', 's2'], p: { lp: [N, 1e-3], ratio: [N, 1], k: [N, 0.999] } },
  switch: { pins: ['a', 'b'], two: true, p: { closed: [B, 1], ron: [N, 0.01], roff: [N, 1e9] } },
  vswitch: { pins: ['a', 'b', 'c+', 'c-'], p: { von: [N, 1], voff: [N, 0], ron: [N, 0.01], roff: [N, 1e9] } },
  fuse: { pins: ['a', 'b'], two: true, p: { r: [N, 0.01], itrip: [N, 1] } },
  vdc: { pins: ['+', '-'], two: true, p: { v: [N, 5] } },
  vsin: { pins: ['+', '-'], two: true, p: { amp: [N, 5], freq: [N, 50], offset: [N, 0], phase: [N, 0] } },
  vpulse: { pins: ['+', '-'], two: true, p: { v1: [N, 0], v2: [N, 5], delay: [N, 0], rise: [N, 1e-9], fall: [N, 1e-9], width: [N, 5e-6], period: [N, 1e-5] } },
  vpwl: { pins: ['+', '-'], two: true, p: { points: [A, [[0, 0]]] } },
  idc: { pins: ['+', '-'], two: true, p: { i: [N, 1e-3] } },
  isin: { pins: ['+', '-'], two: true, p: { amp: [N, 1e-3], freq: [N, 50], offset: [N, 0] } },
  vcvs: { pins: ['+', '-', 'c+', 'c-'], p: { gain: [N, 1] } },
  vccs: { pins: ['+', '-', 'c+', 'c-'], p: { gm: [N, 1e-3] } },
  gnd: { pins: ['a'], p: {} },
  battery: { pins: ['+', '-'], two: true, p: { v: [N, 3.7], r: [N, 0.05], capacity_ah: [N, 2] } },

  // ---------------------------------------------------------------- semiconductors
  diode: { pins: ['anode', 'cathode'], two: true, variants: ['rectifier', 'signal', 'schottky', 'zener', 'tvs', 'varactor'],
    p: { is: [N, 1e-14], n: [N, 1], rs: [N, 0], bv: [N, Infinity], ibv: [N, 1e-3], cj0: [N, 0], tt: [N, 0] } },
  led: { pins: ['anode', 'cathode'], two: true, p: { is: [N, 1e-18], n: [N, 1.9], rs: [N, 2], color: [S, 'red'] } },
  npn: { pins: ['c', 'b', 'e'], variants: ['darlington'], p: { is: [N, 1e-14], bf: [N, 100], br: [N, 1], vaf: [N, Infinity], rb: [N, 0], cje: [N, 0], cjc: [N, 0] } },
  pnp: { pins: ['c', 'b', 'e'], variants: ['darlington'], p: { is: [N, 1e-14], bf: [N, 100], br: [N, 1], vaf: [N, Infinity], rb: [N, 0], cje: [N, 0], cjc: [N, 0] } },
  nmos: { pins: ['d', 'g', 's'], pins4: ['d', 'g', 's', 'b'], variants: ['enh', 'dep', '4pin', 'power', 'gan', 'sic'],
    p: { vto: [N, 2], kp: [N, 0.1], lambda: [N, 0.01], bodyDiode: [B, 0], cgs: [N, 0], cgd: [N, 0], rds_on: [N, null] } },
  pmos: { pins: ['d', 'g', 's'], pins4: ['d', 'g', 's', 'b'], variants: ['enh', 'dep', '4pin', 'power', 'gan', 'sic'],
    p: { vto: [N, -2], kp: [N, 0.1], lambda: [N, 0.01], bodyDiode: [B, 0], cgs: [N, 0], cgd: [N, 0], rds_on: [N, null] } },
  njf: { pins: ['d', 'g', 's'], p: { vto: [N, -2], beta: [N, 1e-3], lambda: [N, 0] } },
  pjf: { pins: ['d', 'g', 's'], p: { vto: [N, 2], beta: [N, 1e-3], lambda: [N, 0] } },
  igbt: { pins: ['c', 'g', 'e'], p: { vth: [N, 5], kp: [N, 1], vce_sat: [N, 1.5] } },

  // ---------------------------------------------------------------- analog ICs
  opamp: { pins: ['in+', 'in-', 'out', 'v+', 'v-'], variants: ['3pin', '5pin', '8pin', 'sd'],
    p: { gain: [N, 1e5], gbw: [N, 1e6], slew: [N, 1e6], vos: [N, 0], rail: [N, 0], iq: [N, 1e-3], rout: [N, 50] } },
  comparator: { pins: ['in+', 'in-', 'out', 'v+', 'v-'],
    p: { hyst: [N, 0], tpd: [N, 1e-7], opendrain: [B, 0] } },
  vref: { pins: ['out', 'gnd'], variants: ['shunt'], p: { v: [N, 2.5], rout: [N, 0.1] } },
  timer555: { pins: ['gnd', 'trig', 'out', 'reset', 'ctrl', 'thr', 'dis', 'vcc'], p: {} },

  // ---------------------------------------------------------------- power blocks
  reg: { pins: ['in', 'out', 'gnd'],
    p: { kind: [S, 'ldo'], vset: [N, 5], vdo: [N, 0.3], rout: [N, 0.05], iq: [N, 1e-3], ilim: [N, 1], psrr_db: [N, 60], noise_vrms: [N, 0],
      eff: [N, 0.9], fsw: [N, 5e5], ripple: [N, 0.02], tau: [N, 2e-5], mode: [N, -1] },
    kinds: ['ldo', 'buck', 'boost', 'buckboost', 'chargepump', 'iso', 'ref'] },

  // ---------------------------------------------------------------- digital
  not: { pins: ['in', 'out'], p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  and: { pins: ['in1', 'in2', 'out'], p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  or: { pins: ['in1', 'in2', 'out'], p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  nand: { pins: ['in1', 'in2', 'out'], p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  nor: { pins: ['in1', 'in2', 'out'], p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  xor: { pins: ['in1', 'in2', 'out'], p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  dff: { pins: ['d', 'clk', 'q', 'qn'], p: { vdd: [N, 5], tpd: [N, 1e-8] } },
  counter4: { pins: ['clk', 'q0', 'q1', 'q2', 'q3'], p: { vdd: [N, 5] } },

  // ---------------------------------------------------------------- mixed-signal control
  pwmgen: { pins: ['ctrl', 'out', 'gnd'],
    p: { freq: [N, 1e5], vramp_lo: [N, 0], vramp_hi: [N, 1], vhi: [N, 5], rout: [N, 10], tr: [N, 1e-8] } },
  ctrl: { pins: null,
    p: { inputs: [N, 2], outputs: [N, 2], fs: [N, 1e5], bits: [N, 12], vref: [N, 3.3], vhi: [N, 3.3], rout: [N, 50], tr: [N, 1e-8], code: [S, ''] } },
};


/** Pin names for a part (depends on variant / params), from the editor pin table, ASCII-normalised and lower case. */
export function pinNames(part) {
  if (!DEVICES[part.type] || !PINS[part.type]) return null;
  return editorPinNames(part.type, part.variant, part.p || {}).map(n => n.replace(/−/g, '-').toLowerCase());
}

export function ctrlCounts(part) {
  const p = part.p || {};
  return { inputs: p.inputs ?? 2, outputs: p.outputs ?? 2 };
}

/** Canonical geometry {pins, body} (editor pin table, body extents from docs/SYMBOLS.md) or {two: true}. */
export function geometry(part) {
  const d = PINS[part.type];
  if (!d || !DEVICES[part.type]) return null;
  if (d.kind === 'two') return { two: true };
  const pins = pinOffsets(part.type, part.variant, part.p || {});
  const body = d.kind === 'ic' ? icBox(part.type, part.variant, part.p || {})
    : (BODIES[part.type + ':' + part.variant] || BODIES[part.type] || [-1, -1, 1, 1]);
  return { pins, body };
}

/** The 8 orientation transforms: [a, b, c, d] maps (x, y) -> (a x + b y, c x + d y). */
export const ORIENT = [
  [1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0],
  [-1, 0, 0, 1], [0, 1, 1, 0], [1, 0, 0, -1], [0, -1, -1, 0],
];
export const tf = (m, [x, y]) => [m[0] * x + m[1] * y, m[2] * x + m[3] * y];
