// Fields added for 0.7.0: junction self-heating (engine devices/selfheat.rs), tolerance keys for every part with a stated
// accuracy (engine tolerance.rs EXTRA_TOLS) and POLY coefficients of the controlled sources (engine devices/poly.rs).
// Added to the type lists of params.ts without repeating a key a type already has.
import type { ParamDef } from './params';

const P = (key: string, label: string, unit: string, def: number, extra: Partial<ParamDef> = {}): ParamDef => ({ key, label, unit, def, ...extra });

/** Types whose model follows a self-heating junction (engine selfheat::HEATED). */
export const HEATED = ['diode', 'led', 'npn', 'pnp', 'nmos', 'pmos', 'njf', 'pjf', 'igbt', 'reg', 'ldo', 'vref', 'opamp'];

export const THERMAL: ParamDef[] = [
  P('rth_ja', 'Thermal resistance, junction to ambient', 'K/W', Infinity, { group: 'Self-heating', unset: 'no self-heating', min: 0, note: 'Turns on self-heating: junction = ambient + power × this. Empty: device temperature.' }),
  P('rth_jc', 'Thermal resistance, junction to case', 'K/W', Infinity, { group: 'Self-heating', unset: 'none', min: 0, note: 'Used with case-to-ambient when junction-to-ambient is empty.' }),
  P('rth_ca', 'Thermal resistance, case to ambient', 'K/W', Infinity, { group: 'Self-heating', unset: 'none', min: 0, note: 'The heatsink and the interface in series with the junction to case value.' }),
  P('cth', 'Thermal capacitance', 'J/K', 0, { group: 'Self-heating', min: 0, note: 'Junction thermal time constant. 0: no delay. Junction temperature shows in Live values.' }),
  P('tamb', 'Ambient temperature', '°C', 27, { group: 'Self-heating', note: 'Starting and ambient temperature. Empty: the device temperature.' }),
];

const pct = (key: string, label: string, note: string) => P(key, label, '%', 0, { min: 0, max: 100, group: 'Accuracy', note: `${note} Used by the Tolerance analysis. 0 or empty: exact.` });
const abs = (key: string, label: string, unit: string, note: string) => P(key, label, unit, 0, { min: 0, group: 'Accuracy', note: `${note} Tolerance spread, 3 sigma. 0 or empty: exact.` });
const DIST: ParamDef = { key: 'tolDist', label: 'Accuracy distribution', def: 'gauss', options: ['gauss', 'uniform'], group: 'Accuracy', note: 'Gauss: the accuracy is the 3-sigma limit. Uniform: any value inside it is equally likely.' };

const TIMER = () => [pct('kthr_tol', 'Threshold level tolerance', 'The spread of the threshold level (both halves of a dual timer move together).'), pct('ktrig_tol', 'Trigger level tolerance', 'The spread of the trigger level.')];
const VOS = () => [abs('vos_max', 'Offset limit', 'V', 'The datasheet maximum input offset voltage.')];

/** Tolerance keys by type (engine tolerance::EXTRA_TOLS). */
export const TOL_FIELDS: Record<string, ParamDef[]> = {
  reg: [pct('tol', 'Output accuracy', 'The datasheet output-voltage accuracy.')],
  buckic: [pct('tol', 'Reference accuracy', 'The feedback reference accuracy.')],
  boostic: [pct('tol', 'Reference accuracy', 'The feedback reference accuracy.')],
  opamp: VOS(), comparator: VOS(), inamp: VOS(), csa: VOS(),
  led: [abs('vf_tol', 'Forward voltage spread', 'V', 'The part to part spread of the forward voltage (bin range).')],
  diode: [abs('vf_tol', 'Forward voltage spread', 'V', 'The part to part spread of the forward voltage.'), pct('bv_tol', 'Breakdown voltage accuracy', 'The zener or breakdown voltage tolerance.')],
  xtal: [abs('ppm_tol', 'Frequency tolerance', 'ppm', 'The datasheet frequency tolerance.')],
  osc: [abs('ppm_tol', 'Frequency tolerance', 'ppm', 'The datasheet frequency tolerance.')],
  resonator: [pct('tol', 'Frequency tolerance', 'The datasheet frequency tolerance.')],
  xfmr: [pct('ratio_tol', 'Turns ratio tolerance', 'The spread of the turns ratio.')],
  xfmr_multi: [pct('ratio_tol', 'Turns ratio tolerance', 'The spread of the turns ratio.')],
  timer555: TIMER(), timer556: TIMER(),
  ntc: [pct('tol', 'R25 tolerance', 'The datasheet resistance tolerance at 25 °C.'), pct('beta_tol', 'B value tolerance', 'The datasheet B value tolerance.')],
  ptc: [pct('tol', 'R25 tolerance', 'The datasheet resistance tolerance at 25 °C.')],
  rtd: [pct('tol', 'R0 tolerance', 'The resistance tolerance at 0 °C.')],
  asensor: [pct('sens_tol', 'Sensitivity tolerance', 'The spread of the sensitivity.'), abs('offset_tol', 'Offset limit', '', 'The spread of the offset, in the output units of the sensor.')],
  hall: [pct('sens_tol', 'Sensitivity tolerance', 'The spread of the sensitivity.')],
  solar: [pct('tol', 'Short-circuit current tolerance', 'The spread of the short-circuit current.')],
  adc: [abs('ofs_max', 'Offset error limit', 'LSB', 'The datasheet maximum offset error.'), abs('gain_max', 'Gain error limit', '%', 'The datasheet maximum gain error.')],
  dac: [abs('ofs_max', 'Offset error limit', 'LSB', 'The datasheet maximum offset error.'), abs('gain_max', 'Gain error limit', '%', 'The datasheet maximum gain error.')],
};

const POLY_NOTE = 'POLY coefficients p0 p1 p2 …, separated by spaces. Empty: the plain gain above.';
export const POLY: ParamDef = { key: 'poly', label: 'POLY coefficients', def: '', text: true, group: 'POLY', note: POLY_NOTE };

/** Add the 0.7.0 fields to a type table (no key twice). */
export function addP2Params(params: Record<string, ParamDef[]>): void {
  const add = (type: string, defs: ParamDef[]) => {
    const cur = params[type];
    if (!cur) return;
    const have = new Set(cur.map(d => d.key));
    const fresh = defs.filter(d => !have.has(d.key));
    if (fresh.length) params[type] = [...cur, ...fresh];
  };
  // the IC blocks sit at 25 °C without self-heating (their temp default), the semiconductors at 27 °C (engine selfheat::read)
  const IC = ['reg', 'ldo', 'vref', 'opamp'];
  for (const t of HEATED) add(t, IC.includes(t) ? THERMAL.map(d => (d.key === 'tamb' ? { ...d, def: 25 } : d)) : THERMAL);
  for (const [t, defs] of Object.entries(TOL_FIELDS)) add(t, [...defs, DIST]);
  for (const t of ['vcvs', 'vccs', 'ccvs', 'cccs']) add(t, [POLY]);
}
