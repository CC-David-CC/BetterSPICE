// Part catalog: names, id prefixes, default parameters and pin layouts (local grid units) for every type
// and variant in docs/DEVICES.md. Pure data, no drawing; used by the state API and the symbol library.
import type { Pt } from '../../engine/types';
import { icLayout, type IcPin, type IcSpec, type Side } from './iclayout';

export interface VariantInfo { id: string; name: string }
export interface TypeInfo {
  type: string;
  name: string;
  prefix: string;
  family: 'passive' | 'source' | 'semi' | 'analog' | 'power' | 'digital';
  /** Default parameters for a newly placed part. */
  params: Record<string, any>;
  variants?: VariantInfo[];
  /** two-pin stretchable part: pins are free, body is centred between them */
  twoPin?: boolean;
  /** default pins (local grid units, pin order per DEVICES.md) for the given variant */
  pins: (variant?: string, params?: Record<string, any>) => Pt[];
  pinNames: (variant?: string, params?: Record<string, any>) => string[];
  /** Hotkey to place (single letter) */
  key?: string;
  /** IC-style box: pin table, drawn by the generic IC symbol generator */
  ic?: (variant?: string, params?: Record<string, any>) => IcSpec;
}

/** Build an IC entry from a pin table: pins / pinNames come from the generic layout. */
function icType(ic: (variant?: string, params?: Record<string, any>) => IcSpec) {
  return {
    ic,
    pins: (v?: string, p?: Record<string, any>) => icLayout(ic(v, p)).pins,
    pinNames: (v?: string, p?: Record<string, any>) => ic(v, p).pins.map(x => x.name),
  };
}
/** "VIN:l GND:b FB:l" -> pin table */
function pt(s: string): IcPin[] { return s.trim().split(/\s+/).map(t => { const [name, side] = t.split(':'); return { name, side: side as Side }; }); }
const intP = (p: Record<string, any> | undefined, k: string, d: number) => Math.max(0, Math.min(16, Math.round(Number(p?.[k] ?? d)) || 0));
const nPins = (n: number, name: string, side: Side) => Array.from({ length: n }, (_, k) => ({ name: name + k, side }));

const H2: Pt[] = [[-2, 0], [2, 0]];      // horizontal two-pin
const V2: Pt[] = [[0, -2], [0, 2]];      // vertical two-pin, pin 1 on top
const two = (names: [string, string], vertical = false) => ({ twoPin: true, pins: () => (vertical ? V2 : H2), pinNames: () => names });
const fixed = (pts: Pt[], names: string[]) => ({ pins: () => pts, pinNames: () => names });

const OPAMP_PINS: Record<string, Pt[]> = {
  '3pin': [[-3, 1], [-3, -1], [3, 0]],
  '5pin': [[-3, 1], [-3, -1], [3, 0], [0, -2], [0, 2]],
  '8pin': [[-3, 1], [-3, -1], [3, 0], [0, -2], [0, 2], [-1, 3], [1, 2]],
  'sd': [[-3, 1], [-3, -1], [3, 0], [0, -2], [0, 2], [1, 2]],
};
const OPAMP_NAMES: Record<string, string[]> = {
  '3pin': ['in+', 'in−', 'out'], '5pin': ['in+', 'in−', 'out', 'v+', 'v−'],
  '8pin': ['in+', 'in−', 'out', 'v+', 'v−', 'null1', 'null2'], 'sd': ['in+', 'in−', 'out', 'v+', 'v−', 'en'],
};
const MOS_VARIANTS: VariantInfo[] = [
  { id: 'enh', name: 'Enhancement' }, { id: 'dep', name: 'Depletion' }, { id: '4pin', name: '4-pin (bulk)' },
  { id: 'power', name: 'Power + body diode' }, { id: 'gan', name: 'GaN' }, { id: 'sic', name: 'SiC' },
];
const DIODE_VARIANTS: VariantInfo[] = [
  { id: 'rectifier', name: 'Rectifier' }, { id: 'signal', name: 'Signal' }, { id: 'schottky', name: 'Schottky' },
  { id: 'zener', name: 'Zener' }, { id: 'tvs', name: 'TVS' }, { id: 'varactor', name: 'Varactor' },
];
export const REG_KINDS: VariantInfo[] = [
  { id: 'ldo', name: 'LDO' }, { id: 'buck', name: 'Buck module' }, { id: 'boost', name: 'Boost module' }, { id: 'buckboost', name: 'Buck-boost' },
  { id: 'chargepump', name: 'Charge pump' }, { id: 'iso', name: 'Isolated DC/DC' }, { id: 'ref', name: 'Reference' },
];
const GATE2 = fixed([[-3, -1], [-3, 1], [3, 0]], ['in1', 'in2', 'out']);

export const CTRL_SAMPLE = `// PI controller: regulate ain0 (output / 6) to 5 V with PWM on out0
fn init(s) { s.integ = 0.0; }
fn step(s, t, ain) {
    let err = 5.0 - ain[0] * 6.0;
    s.integ = clamp(s.integ + 0.002 * err, 0.0, 0.95);
    let duty = clamp(s.integ + 0.05 * err, 0.0, 0.95);
    pwm(0, 200e3, duty);
    dout(1, err > 0.5);
}
`;

const REG_TITLE: Record<string, string> = { ldo: 'LDO', buck: 'BUCK', boost: 'BOOST', buckboost: 'BUCK-BOOST', chargepump: 'Q-PUMP', iso: 'ISO', ref: 'REF' };
const vars = (ids: string) => ids.split(' ').map(id => ({ id, name: id.replace(/_/g, ' ') }));

export const CATALOG: Record<string, TypeInfo> = {
  res: { type: 'res', name: 'Resistor', prefix: 'R', family: 'passive', params: { r: 1000 }, key: 'R', ...two(['a', 'b']) },
  cap: { type: 'cap', name: 'Capacitor', prefix: 'C', family: 'passive', params: { c: 10e-6 }, key: 'C', ...two(['a', 'b']) },
  ind: { type: 'ind', name: 'Inductor', prefix: 'L', family: 'passive', params: { l: 10e-3 }, key: 'L', ...two(['a', 'b']) },
  pot: { type: 'pot', name: 'Potentiometer', prefix: 'RV', family: 'passive', params: { r: 10000, pos: 0.5 }, ...fixed([[-2, 0], [2, 0], [0, -2]], ['a', 'b', 'wiper']) },
  xfmr: { type: 'xfmr', name: 'Transformer', prefix: 'T', family: 'passive', params: { lp: 1e-3, ratio: 1, k: 0.999 }, ...fixed([[-2, -2], [-2, 2], [2, -2], [2, 2]], ['p1', 'p2', 's1', 's2']) },
  switch: { type: 'switch', name: 'Switch', prefix: 'SW', family: 'passive', params: { closed: 1 }, key: 'S', ...two(['a', 'b']) },
  vswitch: { type: 'vswitch', name: 'Voltage-controlled switch', prefix: 'SW', family: 'passive', params: { von: 1, voff: 0 }, ...fixed([[-2, 0], [2, 0], [-1, 2], [1, 2]], ['a', 'b', 'c+', 'c−']) },
  fuse: { type: 'fuse', name: 'Fuse', prefix: 'F', family: 'passive', params: { r: 0.01, itrip: 1 }, ...two(['a', 'b']) },
  vdc: { type: 'vdc', name: 'DC voltage source', prefix: 'V', family: 'source', params: { v: 5 }, key: 'V', ...two(['+', '−'], true) },
  vsin: { type: 'vsin', name: 'Sine voltage source', prefix: 'V', family: 'source', params: { amp: 5, freq: 50 }, key: 'A', ...two(['+', '−'], true) },
  vpulse: { type: 'vpulse', name: 'Pulse voltage source', prefix: 'V', family: 'source', params: { v1: 0, v2: 5, width: 5e-6, period: 1e-5 }, ...two(['+', '−'], true) },
  vpwl: { type: 'vpwl', name: 'PWL voltage source', prefix: 'V', family: 'source', params: { points: [[0, 0], [1e-3, 5]] }, ...two(['+', '−'], true) },
  idc: { type: 'idc', name: 'DC current source', prefix: 'I', family: 'source', params: { i: 1e-3 }, ...two(['+', '−'], true) },
  isin: { type: 'isin', name: 'Sine current source', prefix: 'I', family: 'source', params: { amp: 1e-3, freq: 50, offset: 0 }, ...two(['+', '−'], true) },
  vcvs: { type: 'vcvs', name: 'VCVS (E)', prefix: 'E', family: 'source', params: { gain: 1 }, ...fixed([[0, -2], [0, 2], [-2, -1], [-2, 1]], ['+', '−', 'c+', 'c−']) },
  vccs: { type: 'vccs', name: 'VCCS (G)', prefix: 'G', family: 'source', params: { gm: 1e-3 }, ...fixed([[0, -2], [0, 2], [-2, -1], [-2, 1]], ['+', '−', 'c+', 'c−']) },
  gnd: { type: 'gnd', name: 'Ground', prefix: 'GND', family: 'source', params: {}, key: 'G', ...fixed([[0, 0]], ['a']) },
  battery: { type: 'battery', name: 'Battery', prefix: 'BT', family: 'source', params: { v: 3.7, r: 0.05 }, ...two(['+', '−'], true) },

  diode: { type: 'diode', name: 'Diode', prefix: 'D', family: 'semi', params: { is: 1e-9, n: 1.8, model: '1N4007' }, variants: DIODE_VARIANTS, key: 'D', ...two(['anode', 'cathode']) },
  led: { type: 'led', name: 'LED', prefix: 'LED', family: 'semi', params: { color: 'red' }, key: 'E', ...two(['anode', 'cathode']) },
  npn: { type: 'npn', name: 'NPN transistor', prefix: 'Q', family: 'semi', params: { bf: 100 }, variants: [{ id: 'default', name: 'Standard' }, { id: 'darlington', name: 'Darlington' }], ...fixed([[1, -2], [-2, 0], [1, 2]], ['c', 'b', 'e']) },
  pnp: { type: 'pnp', name: 'PNP transistor', prefix: 'Q', family: 'semi', params: { bf: 100 }, variants: [{ id: 'default', name: 'Standard' }, { id: 'darlington', name: 'Darlington' }], ...fixed([[1, -2], [-2, 0], [1, 2]], ['c', 'b', 'e']) },
  nmos: {
    type: 'nmos', name: 'N-channel MOSFET', prefix: 'M', family: 'semi', params: { vto: 2, kp: 0.1 }, variants: MOS_VARIANTS,
    pins: v => (v === '4pin' ? [[1, -2], [-2, 0], [1, 2], [2, 0]] : [[1, -2], [-2, 0], [1, 2]]), pinNames: v => (v === '4pin' ? ['d', 'g', 's', 'b'] : ['d', 'g', 's']),
  },
  pmos: {
    type: 'pmos', name: 'P-channel MOSFET', prefix: 'M', family: 'semi', params: { vto: -2, kp: 0.1 }, variants: MOS_VARIANTS,
    pins: v => (v === '4pin' ? [[1, -2], [-2, 0], [1, 2], [2, 0]] : [[1, -2], [-2, 0], [1, 2]]), pinNames: v => (v === '4pin' ? ['d', 'g', 's', 'b'] : ['d', 'g', 's']),
  },
  njf: { type: 'njf', name: 'N-channel JFET', prefix: 'J', family: 'semi', params: { vto: -2, beta: 1e-3 }, ...fixed([[1, -2], [-2, 0], [1, 2]], ['d', 'g', 's']) },
  pjf: { type: 'pjf', name: 'P-channel JFET', prefix: 'J', family: 'semi', params: { vto: 2, beta: 1e-3 }, ...fixed([[1, -2], [-2, 0], [1, 2]], ['d', 'g', 's']) },
  igbt: { type: 'igbt', name: 'IGBT', prefix: 'Q', family: 'semi', params: { vth: 5, kp: 1 }, ...fixed([[1, -2], [-2, 0], [1, 2]], ['c', 'g', 'e']) },

  opamp: {
    type: 'opamp', name: 'Op-amp', prefix: 'U', family: 'analog', params: { gain: 1e5, gbw: 1e6 }, key: 'O',
    variants: [{ id: '3pin', name: 'Ideal, 3 pin' }, { id: '5pin', name: 'Supplies, 5 pin' }, { id: '8pin', name: 'Offset null, 8 pin' }, { id: 'sd', name: 'With shutdown' }],
    pins: v => OPAMP_PINS[v || '3pin'] || OPAMP_PINS['3pin'], pinNames: v => OPAMP_NAMES[v || '3pin'] || OPAMP_NAMES['3pin'],
  },
  comparator: { type: 'comparator', name: 'Comparator', prefix: 'U', family: 'analog', params: {}, ...fixed(OPAMP_PINS['5pin'], ['in+', 'in−', 'out', 'v+', 'v−']) },
  vref: {
    type: 'vref', name: 'Voltage reference', prefix: 'U', family: 'analog', params: { v: 2.5 },
    variants: [{ id: 'default', name: 'Series reference' }, { id: 'shunt', name: 'Shunt (TL431)' }],
    pins: v => (v === 'shunt' ? [[0, -2], [0, 2], [-2, 0]] : [[0, -2], [0, 2]]), pinNames: v => (v === 'shunt' ? ['cathode', 'anode', 'ref'] : ['out', 'gnd']),
  },
  timer555: {
    type: 'timer555', name: '555 timer', prefix: 'U', family: 'analog', params: {},
    ...icType(() => ({ title: '555', pins: pt('GND:b TRIG:l OUT:r RESET:t CTRL:b THR:l DIS:l VCC:t') })),
  },
  reg: {
    type: 'reg', name: 'Power block', prefix: 'U', family: 'power', params: { kind: 'ldo', vset: 5, vdo: 0.3, rout: 0.05, iq: 1e-3 }, variants: REG_KINDS, key: 'B',
    ...icType(vv => ({ title: REG_TITLE[vv || 'ldo'] || 'REG', pins: pt('IN:l OUT:r GND:b'), minW: 6 })),
  },

  pwmgen: { type: 'pwmgen', name: 'PWM generator', prefix: 'U', family: 'power', params: { freq: 1e5, vramp_lo: 0, vramp_hi: 1, vhi: 5, rout: 10 }, ...icType(() => ({ title: 'PWM', pins: pt('ctrl:l out:r gnd:b') })) },
  ctrl: {
    type: 'ctrl', name: 'Controller (code)', prefix: 'U', family: 'power',
    params: { inputs: 2, outputs: 2, fs: 1e5, bits: 12, vref: 3.3, vhi: 3.3, rout: 50, code: CTRL_SAMPLE },
    ...icType((_v, p) => ({ title: 'CTRL', glyph: 'code', pins: [...nPins(intP(p, 'inputs', 2), 'ain', 'l'), ...nPins(intP(p, 'outputs', 2), 'out', 'r'), { name: 'gnd', side: 'b' }] })),
  },

  // controller and driver ICs (pin tables, generic IC symbol)
  pwmctl: {
    type: 'pwmctl', name: 'PWM controller', prefix: 'U', family: 'power', params: { vref: 0.8, fsw: 2e5, dmax: 0.9 }, variants: vars('vmode cmode hyst cot pfc_tm llc qr'),
    ...icType((vv, p) => ({ title: (vv || 'vmode').toUpperCase().replace('_', ' '), pins: pt('VIN:l GND:b FB:l COMP:l CS:r GATE:r SS:l EN:l RT:l' + (p?.sync ? ' SW:r BOOT:r HO:r LO:r' : '')) })),
  },
  gatedrv: {
    type: 'gatedrv', name: 'Gate driver', prefix: 'U', family: 'power', params: { tpd: 5e-8 }, variants: vars('low high_boot half_bridge isolated'),
    ...icType(vv => ({ title: 'DRV', pins: pt(vv === 'half_bridge' ? 'HIN:l LIN:l VDD:t GND:b HO:r HS:r LO:r VB:t' : vv === 'high_boot' ? 'IN:l VDD:t GND:b HO:r HS:r VB:t' : 'IN:l VDD:t GND:b OUT:r') })),
  },
  ledctl: { type: 'ledctl', name: 'LED driver controller', prefix: 'U', family: 'power', params: { vcs: 0.2, fsw: 2e5 }, variants: vars('buck_cc boost_cc'), ...icType(() => ({ title: 'LED', pins: pt('VIN:l GND:b CS:r GATE:r DIM:l') })) },
  chgctl: { type: 'chgctl', name: 'Charger controller', prefix: 'U', family: 'power', params: { ichg: 1, vfloat: 4.2 }, variants: vars('cccv float'), ...icType(() => ({ title: 'CHG', pins: pt('VIN:l BAT:r GND:b CS:r GATE:r') })) },
  hbridge: { type: 'hbridge', name: 'H-bridge driver', prefix: 'U', family: 'power', params: { rds_on: 0.1 }, variants: vars('pwm_dir in1_in2'), ...icType(() => ({ title: 'H-BRIDGE', pins: pt('VM:t GND:b IN1:l IN2:l OUT1:r OUT2:r') })) },
  supervisor: { type: 'supervisor', name: 'Supervisor', prefix: 'U', family: 'power', params: {}, variants: vars('uvlo reset window'), ...icType(() => ({ title: 'SUP', pins: pt('VIN:l GND:b OUT:r') })) },
  // mixed-signal building blocks
  adc: {
    type: 'adc', name: 'ADC', prefix: 'U', family: 'digital', params: { bits: 8, fs: 1e6, vref: 3.3 },
    ...icType((_v, p) => ({ title: 'ADC', pins: [...pt('ain:l clk:l'), ...nPins(intP(p, 'bits', 8), 'd', 'r'), { name: 'gnd', side: 'b' }] })),
  },
  dac: {
    type: 'dac', name: 'DAC', prefix: 'U', family: 'digital', params: { bits: 8, vref: 3.3 },
    ...icType((_v, p) => ({ title: 'DAC', pins: [...nPins(intP(p, 'bits', 8), 'd', 'l'), ...pt('out:r gnd:b')] })),
  },
  sh: { type: 'sh', name: 'Sample and hold', prefix: 'U', family: 'digital', params: { tacq: 1e-6 }, ...icType(() => ({ title: 'S/H', pins: pt('in:l ctrl:l out:r gnd:b') })) },
  vco: { type: 'vco', name: 'VCO', prefix: 'U', family: 'digital', params: { f0: 1e5, kvco: 1e4, vhi: 5 }, ...icType(() => ({ title: 'VCO', pins: pt('ctrl:l out:r gnd:b') })) },
  pfd: { type: 'pfd', name: 'Phase-frequency detector', prefix: 'U', family: 'digital', params: {}, ...icType(() => ({ title: 'PFD', pins: pt('ref:l fb:l up:r dn:r gnd:b') })) },
  divider: { type: 'divider', name: 'Frequency divider', prefix: 'U', family: 'digital', params: { n: 2 }, ...icType(() => ({ title: '÷N', pins: pt('in:l out:r gnd:b') })) },
  pid: { type: 'pid', name: 'PID controller', prefix: 'U', family: 'digital', params: { kp: 1, ki: 0, kd: 0, fs: 1e5, out_min: 0, out_max: 1 }, ...icType(() => ({ title: 'PID', pins: pt('in:l sp:l out:r gnd:b') })) },
  filter: { type: 'filter', name: 'Digital filter', prefix: 'U', family: 'digital', params: { kind: 'iir', fs: 1e5 }, ...icType(() => ({ title: 'FILTER', pins: pt('in:l out:r gnd:b') })) },
  fsm: {
    type: 'fsm', name: 'State machine', prefix: 'U', family: 'digital', params: { inputs: 2, outputs: 2 },
    ...icType((_v, p) => ({ title: 'FSM', pins: [...nPins(intP(p, 'inputs', 2), 'in', 'l'), ...nPins(intP(p, 'outputs', 2), 'out', 'r'), { name: 'gnd', side: 'b' }] })),
  },
  lut: { type: 'lut', name: 'Lookup table', prefix: 'U', family: 'digital', params: { table: [[0, 0], [1, 1]] }, ...icType(() => ({ title: 'LUT', pins: pt('in:l out:r gnd:b') })) },
  deadtime: { type: 'deadtime', name: 'Dead-time generator', prefix: 'U', family: 'digital', params: { td: 1e-7 }, ...icType(() => ({ title: 'DT', pins: pt('in:l outA:r outB:r gnd:b') })) },
  softstart: { type: 'softstart', name: 'Soft-start', prefix: 'U', family: 'power', params: { ss_time: 1e-3 }, ...icType(() => ({ title: 'SS', pins: pt('en:l out:r gnd:b') })) },
  uvlo: { type: 'uvlo', name: 'UVLO', prefix: 'U', family: 'power', params: { on: 4.5, off: 4 }, ...icType(() => ({ title: 'UVLO', pins: pt('in:l out:r gnd:b') })) },
  ocp: { type: 'ocp', name: 'Over-current protection', prefix: 'U', family: 'power', params: { limit: 1 }, ...icType(() => ({ title: 'OCP', pins: pt('cs:l out:r gnd:b') })) },

  not: { type: 'not', name: 'NOT gate', prefix: 'U', family: 'digital', params: { vdd: 5 }, ...fixed([[-3, 0], [3, 0]], ['in', 'out']) },
  and: { type: 'and', name: 'AND gate', prefix: 'U', family: 'digital', params: { vdd: 5 }, ...GATE2 },
  or: { type: 'or', name: 'OR gate', prefix: 'U', family: 'digital', params: { vdd: 5 }, ...GATE2 },
  nand: { type: 'nand', name: 'NAND gate', prefix: 'U', family: 'digital', params: { vdd: 5 }, ...GATE2 },
  nor: { type: 'nor', name: 'NOR gate', prefix: 'U', family: 'digital', params: { vdd: 5 }, ...GATE2 },
  xor: { type: 'xor', name: 'XOR gate', prefix: 'U', family: 'digital', params: { vdd: 5 }, ...GATE2 },
  dff: { type: 'dff', name: 'D flip-flop', prefix: 'U', family: 'digital', params: { vdd: 5 }, ...icType(() => ({ title: 'D FF', pins: pt('D:l CLK:l Q:r QN:r') })) },
  counter4: { type: 'counter4', name: '4-bit counter', prefix: 'U', family: 'digital', params: { vdd: 5 }, ...icType(() => ({ title: 'CTR4', pins: pt('CLK:l Q0:r Q1:r Q2:r Q3:r') })) },
};

export function typeInfo(type: string): TypeInfo | undefined { return CATALOG[type]; }

/* ------------------------------------------------------------ orientation */
/** Orientation: r = quarter turns clockwise (screen, y down), m = mirror x before rotating. */
export interface Orient { r: number; m: boolean }

export function xform(o: Orient, p: Pt): Pt {
  let x = o.m ? -p[0] : p[0], y = p[1];
  for (let k = 0; k < (o.r & 3); k++) { const t = x; x = -y; y = t; }
  return [x + 0, y + 0];
}

/** Find orientation + offset so that the local pins map exactly onto the given pins. */
export function fitOrient(local: Pt[], pins: Pt[]): { o: Orient; off: Pt } | null {
  if (local.length !== pins.length || !local.length) return null;
  for (const m of [false, true]) for (let r = 0; r < 4; r++) {
    const o = { r, m };
    const t0 = xform(o, local[0]);
    const off: Pt = [pins[0][0] - t0[0], pins[0][1] - t0[1]];
    let ok = true;
    for (let k = 1; k < local.length && ok; k++) {
      const t = xform(o, local[k]);
      if (t[0] + off[0] !== pins[k][0] || t[1] + off[1] !== pins[k][1]) ok = false;
    }
    if (ok) return { o, off };
  }
  return null;
}

/** Default pins for a new part at grid point `at` with orientation. */
export function placePins(type: string, variant: string | undefined, at: Pt, o: Orient = { r: 0, m: false }, params?: Record<string, any>): Pt[] {
  const info = CATALOG[type];
  const local = info ? info.pins(variant, { ...(info.params || {}), ...(params || {}) }) : H2;
  return local.map(p => { const t = xform(o, p); return [t[0] + at[0], t[1] + at[1]] as Pt; });
}

export function defaultVariant(type: string): string | undefined {
  const v = CATALOG[type]?.variants;
  if (!v) return undefined;
  if (type === 'opamp') return '3pin';
  return v[0].id;
}
