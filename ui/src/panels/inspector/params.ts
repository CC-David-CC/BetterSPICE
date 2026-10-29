// Inspector parameter definitions per part type (keys, defaults and units from docs/DEVICES.md).
export interface ParamDef {
  key: string; label: string; unit?: string; def: number | string; main?: boolean; min?: number; max?: number; options?: string[]; note?: string; text?: boolean;
  /** optional presentation hints (inspector/paramHints.ts fills them for the common types when absent): the heading in
   *  All parameters, a linear Up / Down step, standard values to pick from, and the values that are refused */
  group?: string; step?: number; presets?: number[] | 'E6' | 'E12' | 'E24'; limit?: ParamLimit;
}
export interface ParamLimit { gt?: number; ge?: number; le?: number; int?: boolean }

const P = (key: string, label: string, unit: string, def: number, extra: Partial<ParamDef> = {}): ParamDef => ({ key, label, unit, def, ...extra });

export const TYPE_NAME: Record<string, string> = {
  res: 'Resistor', cap: 'Capacitor', ind: 'Inductor', pot: 'Potentiometer', xfmr: 'Transformer', switch: 'Switch', vswitch: 'Voltage-controlled switch',
  fuse: 'Fuse', vdc: 'DC voltage source', vsin: 'Sine source', vpulse: 'Pulse source', vpwl: 'PWL source', idc: 'DC current source', isin: 'Sine current source',
  vcvs: 'VCVS (E)', vccs: 'VCCS (G)', gnd: 'Ground', battery: 'Battery', diode: 'Diode', led: 'LED', npn: 'NPN transistor', pnp: 'PNP transistor',
  nmos: 'N-channel MOSFET', pmos: 'P-channel MOSFET', njf: 'N-channel JFET', pjf: 'P-channel JFET', igbt: 'IGBT', opamp: 'Op-amp', comparator: 'Comparator',
  vref: 'Voltage reference', timer555: '555 timer', reg: 'Power block', not: 'Inverter', and: 'AND gate', or: 'OR gate', nand: 'NAND gate', nor: 'NOR gate',
  wireseg: 'Wire', vsquare: 'Square wave source', vfunc: 'Function generator', ifunc: 'Function generator (current)', xor: 'XOR gate', dff: 'D flip-flop', counter4: '4-bit counter', ctrl: 'Programmable controller', pwmgen: 'PWM generator', probe: 'Probe', label: 'Net label', subckt: 'Subcircuit / IC',
};

export const TYPE_SYM: Record<string, string> = {
  res: 'res', cap: 'cap', ind: 'ind', pot: 'pot', xfmr: 'xfmr', switch: 'sw', vswitch: 'vsw', fuse: 'fuse', vdc: 'vdc', vsin: 'vac', vpulse: 'vpulse', vpwl: 'vpwl',
  idc: 'idc', isin: 'idc', vfunc: 'vac', wireseg: 'fuse', vsquare: 'vsq', ifunc: 'ifn', vcvs: 'vcvs', vccs: 'vccs', gnd: 'gnd', battery: 'battery', diode: 'diode', led: 'led', npn: 'npn', pnp: 'pnp', nmos: 'nmos', pmos: 'pmos',
  njf: 'njf', pjf: 'pjf', igbt: 'igbt', opamp: 'op5', comparator: 'comp', vref: 'vref', timer555: 'timer', reg: 'blk_ldo', not: 'not', and: 'and', or: 'or', nand: 'nand',
  nor: 'nor', xor: 'xor', dff: 'dff', counter4: 'counter', ctrl: 'ctrl', pwmgen: 'pwmgen', probe: 'probeV', label: 'label',
};

const logic = [P('vdd', 'Supply', 'V', 5, { main: true, min: 1, max: 15 }), P('tpd', 'Propagation delay', 's', 1e-8)];

export const PARAMS: Record<string, ParamDef[]> = {
  res: [P('r', 'Resistance', 'Ω', 1000, { main: true, min: 0.1, max: 1e7 })],
  // ic: the value at t = 0 (set on any capacitor or inductor, the circuit starts from these instead of the operating point)
  cap: [P('c', 'Capacitance', 'F', 1e-6, { main: true, min: 1e-12, max: 1 }), P('esr', 'ESR', 'Ω', 0), P('ic', 'Initial voltage', 'V', 0)],
  ind: [P('l', 'Inductance', 'H', 1e-3, { main: true, min: 1e-9, max: 10 }), P('dcr', 'Winding resistance', 'Ω', 0), P('ic', 'Initial current', 'A', 0)],
  pot: [P('r', 'Total resistance', 'Ω', 10000, { min: 10, max: 1e7 }), P('pos', 'Wiper position', '', 0.5, { main: true, min: 0, max: 1 })],
  xfmr: [P('lp', 'Primary inductance', 'H', 1e-3), P('ratio', 'Turns ratio', '', 1, { main: true, min: 0.01, max: 100 }), P('k', 'Coupling', '', 0.999)],
  switch: [P('closed', 'Closed', '', 1, { options: ['0', '1'], note: 'Click the switch on the canvas to toggle it.' }), P('ron', 'On resistance', 'Ω', 0.01), P('roff', 'Off resistance', 'Ω', 1e9)],
  vswitch: [P('von', 'On above', 'V', 1), P('voff', 'Off below', 'V', 0), P('ron', 'On resistance', 'Ω', 0.01), P('roff', 'Off resistance', 'Ω', 1e9)],
  fuse: [P('r', 'Resistance', 'Ω', 0.01), P('itrip', 'Trip current', 'A', 1, { main: true, min: 0.01, max: 100 })],
  vdc: [P('v', 'Voltage', 'V', 5, { main: true, min: -50, max: 50 })],
  vsin: [P('amp', 'Amplitude', 'V', 5, { main: true, min: 0, max: 400 }), P('freq', 'Frequency', 'Hz', 50, { min: 0.1, max: 1e7 }), P('offset', 'Offset', 'V', 0), P('phase', 'Phase', '°', 0)],
  vpulse: [P('v1', 'Low', 'V', 0), P('v2', 'High', 'V', 5, { main: true, min: -50, max: 50 }), P('delay', 'Delay', 's', 0), P('rise', 'Rise', 's', 1e-9), P('fall', 'Fall', 's', 1e-9), P('width', 'Width', 's', 5e-6), P('period', 'Period', 's', 1e-5)],
  idc: [P('i', 'Current', 'A', 1e-3, { main: true, min: -10, max: 10 })],
  isin: [P('amp', 'Amplitude', 'A', 1e-3, { main: true }), P('freq', 'Frequency', 'Hz', 50), P('offset', 'Offset', 'A', 0)],
  vcvs: [P('gain', 'Gain', 'V/V', 1, { main: true, min: -1e3, max: 1e3 })],
  vccs: [P('gm', 'Transconductance', 'S', 1e-3, { main: true })],
  // with a chemistry (variant) the voltage follows soc x cells on the chemistry curve; `v` set pins it (ext/board.rs Battery)
  battery: [P('v', 'Fixed voltage', 'V', 3.7, { main: true, min: 0.5, max: 60, note: 'Leave empty on a battery with a chemistry: its voltage then follows the state of charge.' }), P('soc', 'State of charge', '', 0.8, { min: 0, max: 1 }), P('cells', 'Cells in series', '', 1, { min: 1, max: 24 }),
    P('capacity_ah', 'Capacity', 'Ah', 2), P('r', 'Internal resistance', 'Ω', 0.05), P('r1', 'Polarisation resistance', 'Ω', 0.02), P('c1', 'Polarisation capacitance', 'F', 2000)],
  diode: [P('is', 'Saturation current', 'A', 1e-14), P('n', 'Emission coefficient', '', 1), P('rs', 'Series resistance', 'Ω', 0), P('bv', 'Breakdown voltage', 'V', Infinity), P('cj0', 'Junction capacitance', 'F', 0), P('ibv', 'Current at breakdown', 'A', 1e-3)],
  led: [P('is', 'Saturation current', 'A', 1e-18), P('n', 'Emission coefficient', '', 1.9), P('rs', 'Series resistance', 'Ω', 2), { key: 'color', label: 'Colour', def: 'red', options: ['red', 'green', 'blue', 'yellow', 'white'] }],
  npn: [P('bf', 'Forward beta', '', 100, { main: true, min: 10, max: 1000 }), P('is', 'Saturation current', 'A', 1e-14), P('vaf', 'Early voltage', 'V', Infinity), P('cje', 'B-E capacitance', 'F', 0), P('cjc', 'B-C capacitance', 'F', 0)],
  nmos: [P('vto', 'Threshold', 'V', 2, { main: true, min: -10, max: 10 }), P('kp', 'Transconductance', 'A/V²', 0.1), P('lambda', 'Channel-length modulation', '1/V', 0.01), P('cgs', 'Cgs', 'F', 0), P('cgd', 'Cgd', 'F', 0)],
  njf: [P('vto', 'Pinch-off', 'V', -2, { main: true, min: -10, max: 10 }), P('beta', 'Beta', 'A/V²', 1e-3), P('lambda', 'Lambda', '1/V', 0)],
  igbt: [P('vth', 'Threshold', 'V', 5, { main: true, min: 1, max: 10 }), P('kp', 'Transconductance', 'A/V²', 1), P('vce_sat', 'V_CE(sat)', 'V', 1.5)],
  opamp: [P('gain', 'Open-loop gain', 'V/V', 1e5), P('gbw', 'Gain-bandwidth', 'Hz', 1e6, { main: true, min: 1e3, max: 1e9 }), P('slew', 'Slew rate', 'V/s', 1e6), P('vos', 'Offset', 'V', 0), P('rail', 'Rail headroom', 'V', 0), P('iq', 'Supply current', 'A', 1e-3), P('rout', 'Output resistance', 'Ω', 50)],
  comparator: [P('hyst', 'Hysteresis', 'V', 0, { main: true, min: 0, max: 1 }), P('tpd', 'Propagation delay', 's', 1e-7), P('opendrain', 'Open drain', '', 0, { options: ['0', '1'] })],
  vref: [P('v', 'Voltage', 'V', 2.5, { main: true, min: 0.5, max: 10 }), P('rout', 'Output resistance', 'Ω', 0.1)],
  timer555: [],
  reg: [{ key: 'kind', label: 'Kind', def: 'ldo', options: ['ldo', 'buck', 'boost', 'buckboost', 'chargepump', 'iso', 'ref'] },
    P('vset', 'Output voltage', 'V', 5, { main: true, min: 0.5, max: 48 }), P('vdo', 'Dropout', 'V', 0.3), P('rout', 'Output resistance', 'Ω', 0.05), P('iq', 'Quiescent current', 'A', 1e-3),
    P('ilim', 'Current limit', 'A', 1), P('psrr_db', 'PSRR', 'dB', 60), P('eff', 'Efficiency', '', 0.9), P('fsw', 'Switching frequency', 'Hz', 5e5), P('ripple', 'Ripple', '', 0.02), P('tau', 'Response time', 's', 2e-5)],
  not: logic, and: logic, or: logic, nand: logic, nor: logic, xor: logic, dff: logic, counter4: [P('vdd', 'Supply', 'V', 5, { main: true, min: 1, max: 15 })],
  pwmgen: [P('freq', 'Frequency', 'Hz', 1e5, { main: true, min: 10, max: 1e7 }), P('vramp_lo', 'Ramp low', 'V', 0), P('vramp_hi', 'Ramp high', 'V', 1), P('vhi', 'Output high', 'V', 5), P('rout', 'Output resistance', 'Ω', 10), P('tr', 'Edge time', 's', 1e-8)],
  ctrl: [P('fs', 'Update rate', 'Hz', 1e5, { main: true, min: 10, max: 1e7 }), P('bits', 'ADC bits', '', 12, { min: 1, max: 24 }), P('vref', 'ADC reference', 'V', 3.3),
    P('inputs', 'Analog inputs', '', 2, { min: 0, max: 16 }), P('outputs', 'Outputs', '', 2, { min: 0, max: 16 }), P('vhi', 'Output high', 'V', 3.3), P('rout', 'Output resistance', 'Ω', 50), P('tr', 'Edge time', 's', 1e-8)],
};
// a ground's name makes it the main ground (empty, GND, 0) or an isolated ground domain (rule 3a of SYMBOLS.md)
PARAMS.gnd = [
  { key: 'net', label: 'Ground name', def: '', text: true, note: 'Empty = main ground (0 V). Any other name (ISO1, PGND2) is an isolated ground: symbols with the same name are one net, tied to the main ground only through the domain’s isolation resistance and capacitance (one setting for every symbol of the domain).' },
  P('r_iso', 'Isolation resistance', 'Ω', 1e9),
  P('c_iso', 'Isolation capacitance', 'F', 1e-11),
];
PARAMS.pnp = PARAMS.npn.map(p => p.key === 'vaf' ? p : p);
PARAMS.pmos = PARAMS.nmos.map(p => (p.key === 'vto' ? { ...p, def: -2 } : p));
PARAMS.pjf = PARAMS.njf.map(p => (p.key === 'vto' ? { ...p, def: 2 } : p));

/** Basic tier: the 2-4 most important fields per type (and variant), shown in the inspector. */
const BASIC: Record<string, string[]> = {
  res: ['r'], cap: ['c', 'esr'], ind: ['l', 'dcr'], pot: ['r', 'pos'], xfmr: ['ratio', 'lp'], switch: ['closed', 'ron'], vswitch: ['von', 'voff', 'ron'],
  fuse: ['itrip'], vdc: ['v'], vsin: ['amp', 'freq', 'offset'], vpulse: ['v1', 'v2', 'period', 'width'], idc: ['i'], battery: ['v', 'r', 'capacity_ah'],
  diode: ['n', 'bv', 'rs', 'cj0'], 'diode:zener': ['bv', 'rs', 'ibv'], 'diode:schottky': ['is', 'n', 'bv'], led: ['color', 'rs'],
  npn: ['bf', 'vaf'], pnp: ['bf', 'vaf'], nmos: ['vto', 'kp', 'lambda'], pmos: ['vto', 'kp', 'lambda'], njf: ['vto', 'beta'], pjf: ['vto', 'beta'],
  igbt: ['vth', 'vce_sat'], opamp: ['gbw', 'slew', 'rail', 'vos'], comparator: ['hyst', 'tpd'], vref: ['v'], reg: ['kind', 'vset', 'vdo', 'ilim'],
  gnd: ['net', 'r_iso', 'c_iso'], pwmgen: ['freq', 'vhi'], ctrl: ['fs', 'bits', 'vref'], not: ['vdd'], and: ['vdd'], or: ['vdd'], nand: ['vdd'], nor: ['vdd'], xor: ['vdd'], dff: ['vdd'],
};
export function basicDefs(type: string, variant: string | undefined, all: ParamDef[]): ParamDef[] {
  const keys = BASIC[`${type}:${variant}`] ?? BASIC[type];
  if (!keys) return all.slice(0, 4);
  return keys.map(k => all.find(d => d.key === k)).filter((d): d is ParamDef => !!d);
}
