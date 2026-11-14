// The datasheet parameters of resistors, capacitors and inductors beyond the plain value (BetterSPICE 0.6.1): what each key
// does is in docs/DEVICES.md (passives), the engine reads them in crates/bs-engine/src/devices/passive_x.rs and exports
// them to ngspice in export.rs. A part that sets none of them is the plain part it always was.
import type { ParamDef } from './params';
import type { CurveSpec } from './curve';

const P = (key: string, label: string, unit: string, def: number, extra: Partial<ParamDef> = {}): ParamDef => ({ key, label, unit, def, ...extra });

const TEMP = 'Temperature';
const tempco = (what: string): ParamDef[] => [
  P('tc1', `${what} temperature coefficient 1`, '1/°C', 0, { group: TEMP, note: `Linear term: ${what.toLowerCase()} × (1 + TC1 ΔT + TC2 ΔT²), ΔT = Temperature − Model temperature (the SPICE TC1). 0 means none.` }),
  P('tc2', `${what} temperature coefficient 2`, '1/°C²', 0, { group: TEMP, note: 'Quadratic term (the SPICE TC2).' }),
  P('temp', 'Part temperature', '°C', 27, { group: TEMP }),
  P('tnom', 'Model temperature', '°C', 27, { group: TEMP, aliases: ['tref'], note: 'The temperature the value is given at. The coefficients act on the difference to the part temperature.' }),
];

export const CBIAS_CURVE: CurveSpec = {
  title: 'Capacitance against DC bias',
  hint: 'The derating curve of a ceramic: small-signal capacitance as a percentage of the nominal value at each DC voltage across the part. The charge follows the curve, the same for either polarity.',
  example: '0  100, 5  80, 10  55',
  x: { label: 'DC bias', unit: 'V' },
  y: { label: 'Capacitance', unit: '%', scale: 100 },
};
export const LISAT_CURVE: CurveSpec = {
  title: 'Inductance against DC current',
  hint: 'The saturation curve: small-signal inductance as a percentage of the nominal value at each DC current. The flux follows the curve, the same for either direction.',
  example: '0  100, 2  90, 3  50',
  x: { label: 'DC current', unit: 'A' },
  y: { label: 'Inductance', unit: '%', scale: 100 },
};

export const RES_EXTRA: ParamDef[] = [
  ...tempco('Resistance'),
  P('vc1', 'Voltage coefficient 1', '1/V', 0, { group: 'Voltage coefficient', note: 'Resistance × (1 + VC1 V + VC2 V²), V the voltage across the resistor (thick-film and high-value resistors lose resistance as the voltage rises). 0 means none.' }),
  P('vc2', 'Voltage coefficient 2', '1/V²', 0, { group: 'Voltage coefficient' }),
  P('esl', 'Series inductance', 'H', 0, { group: 'Parasitics', note: 'Lead and winding inductance in series. 0 means none.' }),
  P('cp', 'Parallel capacitance', 'F', 0, { group: 'Parasitics', note: 'Capacitance across the whole part. 0 means none.' }),
];
const isSupercap = (p: { variant?: string }) => p.variant === 'supercap';
export const CAP_EXTRA: ParamDef[] = [
  P('r2', 'Slow branch resistance', 'Ω', Infinity, { when: isSupercap, group: 'Slow branch', unset: '10 × ESR', note: 'The second, slower RC branch of a supercapacitor (charge redistribution): this resistor in series with the slow branch capacitance, across the part.' }),
  P('c2', 'Slow branch capacitance', 'F', Infinity, { when: isSupercap, group: 'Slow branch', unset: '0.1 × capacitance', note: 'The capacitance of the slow branch, on top of the main capacitance.' }),
  P('esl', 'ESL', 'H', 0, { group: 'Parasitics', note: 'Equivalent series inductance. 0 means none.' }),
  P('rleak', 'Leakage resistance', 'Ω', 0, { group: 'Parasitics', note: 'Insulation resistance across the capacitor (a datasheet gives it as an RC time or a leakage current). 0 means none.' }),
  ...tempco('Capacitance'),
  { key: 'cbias', label: CBIAS_CURVE.title, def: '', curve: CBIAS_CURVE, group: 'DC bias', note: 'Empty: the capacitance does not change with the voltage.' },
];
export const IND_EXTRA: ParamDef[] = [
  P('dcr_tc', 'Winding resistance temperature coefficient', '1/°C', 0, { group: TEMP, note: 'Copper is 0.0039. The winding resistance is multiplied by 1 + coefficient × ΔT, ΔT = Part temperature − Model temperature. 0 means none.' }),
  P('rp', 'Parallel resistance', 'Ω', Infinity, { group: 'Parasitics', note: 'Core and winding loss at the self-resonance. Empty or ∞ means none.' }),
  P('cp', 'Parallel capacitance', 'F', 0, { group: 'Parasitics', note: 'Winding capacitance. Sets the self-resonant frequency 1 / (2π √(L Cp)). 0 means none.' }),
  P('srf', 'Self-resonant frequency', 'Hz', 0, { group: 'Parasitics', note: 'Datasheet SRF: sets the parallel capacitance when Parallel capacitance is not given. 0 means none.' }),
  ...tempco('Inductance'),
  { key: 'lisat', label: LISAT_CURVE.title, def: '', curve: LISAT_CURVE, group: 'Saturation', note: 'Empty: the inductance does not change with the current.' },
];
