// The datasheet parameters of resistors, capacitors and inductors beyond the plain value (BetterSPICE 0.6.1): what each key
// does is in docs/DEVICES.md (passives), the engine reads them in crates/bs-engine/src/devices/passive_x.rs and exports
// them to ngspice in export.rs. A part that sets none of them is the plain part it always was.
import type { ParamDef } from './params';
import type { CurveSpec } from './curve';

const P = (key: string, label: string, unit: string, def: number, extra: Partial<ParamDef> = {}): ParamDef => ({ key, label, unit, def, ...extra });

const TEMP = 'Temperature';
const tempco = (what: string): ParamDef[] => [
  P('tc1', `${what} temperature coefficient 1`, '1/°C', 0, { group: TEMP, note: 'Linear temperature coefficient TC1. 0: none.' }),
  P('tc2', `${what} temperature coefficient 2`, '1/°C²', 0, { group: TEMP, note: 'Quadratic term (the SPICE TC2).' }),
  P('temp', 'Part temperature', '°C', 27, { group: TEMP }),
  P('tnom', 'Model temperature', '°C', 27, { group: TEMP, aliases: ['tref'], note: 'Temperature the value is given at.' }),
];

export const CBIAS_CURVE: CurveSpec = {
  title: 'Capacitance against DC bias',
  hint: 'Ceramic derating curve: capacitance in % of nominal at each DC voltage.',
  example: '0  100, 5  80, 10  55',
  x: { label: 'DC bias', unit: 'V' },
  y: { label: 'Capacitance', unit: '%', scale: 100 },
};
export const LISAT_CURVE: CurveSpec = {
  title: 'Inductance against DC current',
  hint: 'Saturation curve: inductance in % of nominal at each DC current.',
  example: '0  100, 2  90, 3  50',
  x: { label: 'DC current', unit: 'A' },
  y: { label: 'Inductance', unit: '%', scale: 100 },
};

export const RES_EXTRA: ParamDef[] = [
  ...tempco('Resistance'),
  P('vc1', 'Voltage coefficient 1', '1/V', 0, { group: 'Voltage coefficient', note: 'Voltage coefficient, for thick-film and high-value resistors. 0: none.' }),
  P('vc2', 'Voltage coefficient 2', '1/V²', 0, { group: 'Voltage coefficient' }),
  P('esl', 'Series inductance', 'H', 0, { group: 'Parasitics', note: 'Lead and winding inductance in series. 0 means none.' }),
  P('cp', 'Parallel capacitance', 'F', 0, { group: 'Parasitics', note: 'Capacitance across the whole part. 0 means none.' }),
];
const isSupercap = (p: { variant?: string }) => p.variant === 'supercap';
export const CAP_EXTRA: ParamDef[] = [
  P('r2', 'Slow branch resistance', 'Ω', Infinity, { when: isSupercap, group: 'Slow branch', unset: '10 × ESR', note: 'Supercapacitor slow branch: this resistor in series with the slow capacitance.' }),
  P('c2', 'Slow branch capacitance', 'F', Infinity, { when: isSupercap, group: 'Slow branch', unset: '0.1 × capacitance', note: 'The capacitance of the slow branch, on top of the main capacitance.' }),
  P('esl', 'ESL', 'H', 0, { group: 'Parasitics', note: 'Equivalent series inductance. 0 means none.' }),
  P('rleak', 'Leakage resistance', 'Ω', 0, { group: 'Parasitics', note: 'Insulation resistance across the capacitor. 0: none.' }),
  ...tempco('Capacitance'),
  { key: 'cbias', label: CBIAS_CURVE.title, def: '', curve: CBIAS_CURVE, group: 'DC bias', note: 'Empty: the capacitance does not change with the voltage.' },
];
export const IND_EXTRA: ParamDef[] = [
  P('dcr_tc', 'Winding resistance temperature coefficient', '1/°C', 0, { group: TEMP, note: 'Winding resistance temperature coefficient. Copper: 0.0039. 0: none.' }),
  P('rp', 'Parallel resistance', 'Ω', Infinity, { group: 'Parasitics', note: 'Core and winding loss at the self-resonance. Empty or ∞ means none.' }),
  P('cp', 'Parallel capacitance', 'F', 0, { group: 'Parasitics', note: 'Winding capacitance, sets the self-resonant frequency. 0: none.' }),
  P('srf', 'Self-resonant frequency', 'Hz', 0, { group: 'Parasitics', note: 'Datasheet SRF: sets the parallel capacitance if not given. 0: none.' }),
  ...tempco('Inductance'),
  { key: 'lisat', label: LISAT_CURVE.title, def: '', curve: LISAT_CURVE, group: 'Saturation', note: 'Empty: the inductance does not change with the current.' },
];
