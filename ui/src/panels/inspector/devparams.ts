// Parameter fields of the core devices (semiconductors, analog ICs, power blocks, logic, mixed-signal blocks, fuses):
// every key the engine reads (crates/bs-engine/src/devices/**), with the default the engine uses when the key is
// missing. A field's `when` limits it to the variants / kinds whose model reads it; `aliases` are the other names the
// engine accepts for it, after the key in the engine's order of precedence (the diode's `cjo` before the documented
// `cj0`), and `paramDefs(part)` edits the first of them the part has.
import type { ParamDef } from './params';

type Part = { type: string; variant?: string; p?: Record<string, unknown> };
const P = (key: string, label: string, unit: string, def: number, extra: Partial<ParamDef> = {}): ParamDef => ({ key, label, unit, def, ...extra });
const YES_NO = ['0', '1'];
const num = (part: Part, k: string, d: number) => { const v = part.p?.[k]; const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN; return isFinite(x) ? x : d; };
const variantIs = (...v: string[]) => (part: Part) => v.includes(part.variant ?? '');
const variantNot = (...v: string[]) => (part: Part) => !v.includes(part.variant ?? '');

/* ------------------------------------------------------------ diode, LED (ngspice dio, devices/semi/diode.rs) */
const DIODE_TAIL: ParamDef[] = [
  P('ikf', 'High-injection knee current', 'A', Infinity), P('isr', 'Recombination current', 'A', 0), P('nr', 'Recombination emission coefficient', '', 2),
  P('nbv', 'Breakdown emission coefficient', '', 1, { aliases: ['nz'] }), P('vj', 'Junction potential', 'V', 1, { aliases: ['pb'] }), P('m', 'Grading coefficient', '', 0.5, { aliases: ['mj'] }),
  P('fc', 'Forward-bias capacitance coefficient', '', 0.5), P('eg', 'Band gap', 'eV', 1.11), P('xti', 'IS temperature exponent', '', 3),
  P('trs', 'RS temperature coefficient', '1/°C', 0, { aliases: ['trs1'] }), P('tcv', 'BV temperature coefficient', '1/°C', 0, { aliases: ['tbv1'] }),
  P('jsw', 'Sidewall saturation current', 'A', 0, { aliases: ['isw'] }), P('cjp', 'Sidewall capacitance', 'F', 0, { aliases: ['cjsw'] }),
  P('area', 'Area factor', '', 1), P('mult', 'Parallel devices', '', 1), P('tnom', 'Model temperature', '°C', 27, { aliases: ['tref'] }), P('temp', 'Device temperature', '°C', 27),
];
const DIODE: ParamDef[] = [
  P('is', 'Saturation current', 'A', 1e-14, { aliases: ['js'] }), P('n', 'Emission coefficient', '', 1), P('rs', 'Series resistance', 'Ω', 0),
  P('bv', 'Breakdown voltage', 'V', Infinity, { aliases: ['vb', 'vrb'], note: 'Empty or ∞: no breakdown.' }), P('ibv', 'Current at breakdown', 'A', 1e-3, { aliases: ['ib'] }),
  P('cjo', 'Junction capacitance', 'F', 0, { aliases: ['cj0', 'cj'] }), P('tt', 'Transit time', 's', 0),
  ...DIODE_TAIL,
];
/** engine defaults of an LED by colour (devices/semi/diode.rs DiodeModel::from_part): is, n, rs */
function ledDefaults(color: unknown): [number, number, number] {
  switch (String(color ?? 'red').toLowerCase()) {
    case 'orange': case 'yellow': case 'amber': return [1e-19, 1.9, 2];
    case 'green': return [1e-20, 2.0, 2];
    case 'blue': case 'white': case 'uv': case 'violet': case 'pink': return [1e-22, 2.6, 2];
    case 'ir': case 'infrared': return [1e-16, 1.6, 1];
    default: return [1e-18, 1.9, 2];
  }
}
const LED: ParamDef[] = [
  { key: 'color', label: 'Colour', def: 'red', options: ['red', 'orange', 'yellow', 'green', 'blue', 'white', 'uv', 'ir'], note: 'Sets the glow and, when they are not set, the forward-voltage parameters (red ≈ 1.9 V, green ≈ 2.1 V, blue / white ≈ 3 V at 20 mA).' },
  P('is', 'Saturation current', 'A', 1e-18, { aliases: ['js'] }), P('n', 'Emission coefficient', '', 1.9), P('rs', 'Series resistance', 'Ω', 2),
  P('cjo', 'Junction capacitance', 'F', 0, { aliases: ['cj0', 'cj'] }), P('tt', 'Transit time', 's', 0),
  P('bv', 'Breakdown voltage', 'V', Infinity, { aliases: ['vb', 'vrb'] }), P('ibv', 'Current at breakdown', 'A', 1e-3, { aliases: ['ib'] }),
  ...DIODE_TAIL,
];

/* ------------------------------------------------------------ BJT (Gummel-Poon, devices/semi/bjt.rs) */
const BJT: ParamDef[] = [
  P('r1', 'Base resistor R1', 'Ω', 10e3, { when: variantIs('prebias') }), P('r2', 'Base-emitter resistor R2', 'Ω', 10e3, { when: variantIs('prebias'), note: '0: none.' }),
  P('bf', 'Forward beta', '', 100, { main: true, min: 10, max: 1000 }), P('is', 'Saturation current', 'A', 1e-14),
  P('vaf', 'Early voltage', 'V', Infinity, { aliases: ['va'], note: 'Empty, 0 or ∞: no Early effect.' }), P('br', 'Reverse beta', '', 1), P('nf', 'Forward emission coefficient', '', 1), P('nr', 'Reverse emission coefficient', '', 1),
  P('ikf', 'Forward knee current', 'A', Infinity, { aliases: ['ik'] }), P('ikr', 'Reverse knee current', 'A', Infinity), P('var', 'Reverse Early voltage', 'V', Infinity, { aliases: ['vb'] }),
  P('ise', 'B-E leakage current', 'A', 0, { aliases: ['c2'] }), P('ne', 'B-E leakage emission coefficient', '', 1.5), P('isc', 'B-C leakage current', 'A', 0, { aliases: ['c4'] }), P('nc', 'B-C leakage emission coefficient', '', 2),
  P('rb', 'Base resistance', 'Ω', 0), P('rbm', 'Minimum base resistance', 'Ω', 0, { note: 'Empty: equal to RB.' }), P('irb', 'Current where RB falls halfway', 'A', 0), P('re', 'Emitter resistance', 'Ω', 0), P('rc', 'Collector resistance', 'Ω', 0),
  P('cje', 'B-E capacitance', 'F', 0), P('vje', 'B-E junction potential', 'V', 0.75, { aliases: ['pe'] }), P('mje', 'B-E grading coefficient', '', 0.33, { aliases: ['me'] }),
  P('cjc', 'B-C capacitance', 'F', 0), P('vjc', 'B-C junction potential', 'V', 0.75, { aliases: ['pc'] }), P('mjc', 'B-C grading coefficient', '', 0.33, { aliases: ['mc'] }), P('xcjc', 'B-C capacitance to internal base', '', 1),
  P('cjs', 'Substrate capacitance', 'F', 0, { aliases: ['csub', 'ccs'] }), P('vjs', 'Substrate junction potential', 'V', 0.75, { aliases: ['ps'] }), P('mjs', 'Substrate grading coefficient', '', 0, { aliases: ['ms'] }),
  P('tf', 'Forward transit time', 's', 0), P('xtf', 'TF bias coefficient', '', 0), P('vtf', 'TF VBC dependence voltage', 'V', Infinity), P('itf', 'TF high-current parameter', 'A', 0), P('tr', 'Reverse transit time', 's', 0),
  P('fc', 'Forward-bias capacitance coefficient', '', 0.5), P('xtb', 'Beta temperature exponent', '', 0), P('eg', 'Band gap', 'eV', 1.11), P('xti', 'IS temperature exponent', '', 3),
  P('area', 'Area factor', '', 1), P('mult', 'Parallel devices', '', 1), P('tnom', 'Model temperature', '°C', 27, { aliases: ['tref'] }), P('temp', 'Device temperature', '°C', 27),
];

/* ------------------------------------------------------------ MOSFET levels 1-3 and VDMOS (devices/semi/mos.rs, vdmos.rs) */
const isVdmos = (part: Part) => part.variant === 'vdmos' || num(part, 'vdmos', 0) !== 0;
const level = (part: Part) => Math.round(num(part, 'level', 1));
const L1 = (part: Part) => !isVdmos(part);
const L23 = (part: Part) => !isVdmos(part) && level(part) >= 2;
const L2 = (part: Part) => !isVdmos(part) && level(part) === 2;
const L3 = (part: Part) => !isVdmos(part) && level(part) === 3;
const MOS: ParamDef[] = [
  { key: 'vdmos', label: 'VDMOS power model', def: 0, options: YES_NO, when: isVdmos, note: 'The ngspice VDMOS model of a vendor power-MOSFET card.' },
  P('vto', 'Threshold', 'V', 2, { main: true, min: -10, max: 10, aliases: ['vt0', 'vth0'] }), P('kp', 'Transconductance', 'A/V²', 0.1), P('lambda', 'Channel-length modulation', '1/V', 0.01),
  { key: 'level', label: 'Model level', def: 1, options: ['1', '2', '3'], when: L1 },
  P('cgs', 'Gate-source capacitance', 'F', 0), P('cgd', 'Gate-drain capacitance', 'F', 0, { when: L1 }),
  { key: 'bodyDiode', label: 'Body diode', def: 0, options: YES_NO, when: L1 },
  P('rd', 'Drain resistance', 'Ω', 0), P('rs', 'Source resistance', 'Ω', 0),
  P('l', 'Channel length', 'm', 1e-4, { when: L1 }), P('w', 'Channel width', 'm', 1e-4, { when: L1 }),
  P('gamma', 'Body effect', '√V', 0, { when: L1 }), P('phi', 'Surface potential', 'V', 0.6), P('tox', 'Oxide thickness', 'm', 0, { when: L1, note: 'Empty or 0: not given (KP and VTO are used as set).' }),
  P('uo', 'Surface mobility', 'cm²/Vs', 600, { aliases: ['u0'], when: L1 }), P('nsub', 'Substrate doping', '1/cm³', 0, { when: L1 }), P('ld', 'Lateral diffusion', 'm', 0, { when: L1 }),
  P('cgso', 'G-S overlap capacitance', 'F/m', 0, { when: L1 }), P('cgdo', 'G-D overlap capacitance', 'F/m', 0, { when: L1 }), P('cgbo', 'G-B overlap capacitance', 'F/m', 0, { when: L1 }),
  P('cbd', 'B-D junction capacitance', 'F', 0, { when: L1 }), P('cbs', 'B-S junction capacitance', 'F', 0, { when: L1 }), P('pb', 'Junction potential', 'V', 0.8, { when: L1 }),
  P('cj', 'Bottom junction capacitance', 'F/m²', 0, { when: L1 }), P('mj', 'Bottom grading coefficient', '', 0.5, { when: L1 }), P('cjsw', 'Sidewall junction capacitance', 'F/m', 0, { when: L1 }),
  P('delta', 'Width effect on threshold', '', 0, { when: L23 }), P('vmax', 'Carrier saturation velocity', 'm/s', 0, { when: L23 }), P('xj', 'Junction depth', 'm', 0, { when: L23 }), P('nfs', 'Fast surface states', '1/cm²', 0, { when: L23 }),
  P('ucrit', 'Critical field for mobility', 'V/cm', 1e4, { when: L2 }), P('uexp', 'Mobility exponent', '', 0, { when: L2 }), P('neff', 'Channel charge coefficient', '', 1, { when: L2 }),
  P('theta', 'Mobility modulation', '1/V', 0, { when: (p: Part) => isVdmos(p) || L3(p) }), P('eta', 'Static feedback', '', 0, { when: L3 }), P('kappa', 'Saturation field factor', '', 0.2, { when: L3 }),
  // VDMOS (ngspice vdmos): gate charge, body diode, subthreshold
  P('rg', 'Gate resistance', 'Ω', 0, { when: isVdmos }), P('rds', 'Drain-source shunt resistance', 'Ω', Infinity, { when: isVdmos }),
  P('rq', 'Quasi-saturation resistance', 'Ω', 0, { when: isVdmos }), P('vq', 'Quasi-saturation voltage', 'V', 0, { when: isVdmos }),
  P('mtriode', 'Triode-region factor', '', 1, { when: isVdmos }), P('ksubthres', 'Subthreshold slope', 'V', 0.1, { when: isVdmos }), P('subshift', 'Subthreshold shift', 'V', 0, { when: isVdmos }),
  P('cgdmin', 'Minimum gate-drain capacitance', 'F', 2e-11, { when: isVdmos }), P('cgdmax', 'Maximum gate-drain capacitance', 'F', 2e-9, { when: isVdmos }), P('a', 'Gate-drain capacitance curve', '', 1, { when: isVdmos }),
  P('is', 'Junction saturation current', 'A', 1e-14, { when: L1 }), P('is', 'Body diode saturation current', 'A', 1e-14, { when: isVdmos }), P('n', 'Body diode emission coefficient', '', 1, { when: isVdmos }), P('rb', 'Body diode resistance', 'Ω', 0, { when: isVdmos }),
  P('cjo', 'Body diode capacitance', 'F', 5e-10, { aliases: ['cj0'], when: isVdmos }), P('vj', 'Body diode junction potential', 'V', 0.8, { when: isVdmos }), P('m', 'Body diode grading coefficient', '', 0.5, { aliases: ['mj'], when: isVdmos }),
  P('tt', 'Body diode transit time', 's', 0, { when: isVdmos }), P('bv', 'Breakdown voltage', 'V', Infinity, { when: isVdmos }), P('ibv', 'Current at breakdown', 'A', 1e-10, { when: isVdmos }),
  P('fc', 'Forward-bias capacitance coefficient', '', 0.5), P('mult', 'Parallel devices', '', 1, { aliases: ['m'], when: L1 }), P('mult', 'Parallel devices', '', 1, { when: isVdmos }),
  P('tnom', 'Model temperature', '°C', 27, { aliases: ['tref'] }), P('temp', 'Device temperature', '°C', 27),
];

/* ------------------------------------------------------------ JFET (devices/semi/jfet.rs), IGBT */
const JFET: ParamDef[] = [
  P('vto', 'Pinch-off', 'V', -2, { main: true, min: -10, max: 10, aliases: ['vt0'] }), P('beta', 'Transconductance (beta)', 'A/V²', 1e-3), P('lambda', 'Channel-length modulation', '1/V', 0),
  P('b', 'Doping tail', '', 1), P('rd', 'Drain resistance', 'Ω', 0), P('rs', 'Source resistance', 'Ω', 0), P('cgs', 'Gate-source capacitance', 'F', 0), P('cgd', 'Gate-drain capacitance', 'F', 0),
  P('pb', 'Gate junction potential', 'V', 1), P('is', 'Gate saturation current', 'A', 1e-14), P('n', 'Gate emission coefficient', '', 1), P('fc', 'Forward-bias capacitance coefficient', '', 0.5),
  P('tcv', 'VTO temperature coefficient', 'V/°C', 0), P('bex', 'Beta temperature exponent', '', 0), P('eg', 'Band gap', 'eV', 1.11),
  P('area', 'Area factor', '', 1), P('mult', 'Parallel devices', '', 1), P('tnom', 'Model temperature', '°C', 27, { aliases: ['tref'] }), P('temp', 'Device temperature', '°C', 27),
];
const IGBT: ParamDef[] = [
  P('vth', 'Threshold', 'V', 5, { main: true, min: 1, max: 10 }), P('kp', 'Transconductance', 'A/V²', 1), P('vce_sat', 'V_CE(sat)', 'V', 1.5),
  P('cgs', 'Gate-emitter capacitance', 'F', 0), P('cgd', 'Gate-collector capacitance', 'F', 0),
];

/* ------------------------------------------------------------ analog ICs and power blocks (devices/ics.rs) */
const OPAMP: ParamDef[] = [
  P('gain', 'Open-loop gain', 'V/V', 1e5), P('gbw', 'Gain-bandwidth', 'Hz', 1e6, { main: true, min: 1e3, max: 1e9 }), P('slew', 'Slew rate', 'V/s', 1e6), P('vos', 'Offset', 'V', 0),
  P('rail', 'Rail headroom', 'V', 0, { note: 'How far the output stays from each supply; 0 for rail-to-rail. The 3-pin op-amp runs on internal ±15 V rails.' }),
  P('iq', 'Supply current', 'A', 1e-3, { when: variantNot('3pin') }), P('rout', 'Output resistance', 'Ω', 50),
];
// as the engine reads it (devices/ics.rs): only the `kind` key, whatever the symbol's variant
const regKind = (part: Part) => String(part.p?.kind ?? 'ldo');
const kindIn = (...k: string[]) => (part: Part) => k.includes(regKind(part));
const SWITCHER = ['buck', 'boost', 'buckboost', 'iso'];
const REG: ParamDef[] = [
  { key: 'kind', label: 'Kind', def: 'ldo', options: ['ldo', 'buck', 'boost', 'buckboost', 'chargepump', 'iso', 'ref'] },
  P('vset', 'Output voltage', 'V', 5, { main: true, min: 0.5, max: 48, when: (p: Part) => !kindIn('chargepump', 'inverter', 'doubler')(p) }),
  P('mult', 'Output / input', '', -1, { when: kindIn('chargepump', 'inverter', 'doubler'), note: '−1: inverter (out = −in), 2: doubler.' }),
  P('vdo', 'Dropout', 'V', 0.3, { when: kindIn('ldo') }), P('psrr_db', 'PSRR', 'dB', 60, { when: kindIn('ldo') }),
  P('eff', 'Efficiency', '', 0.9, { when: (p: Part) => !kindIn('ldo', 'ref')(p) }), P('fsw', 'Switching frequency', 'Hz', 5e5, { when: kindIn(...SWITCHER) }),
  P('ripple', 'Output ripple (peak)', 'V', 0.02, { when: kindIn(...SWITCHER) }),
  P('rout', 'Output resistance', 'Ω', 0.05), P('ilim', 'Current limit', 'A', 1), P('iq', 'Quiescent current', 'A', 1e-3),
  P('tau', 'Response time', 's', 2e-5), P('uvlo', 'Turn-on input voltage', 'V', 1),
];

/* ------------------------------------------------------------ logic (devices/logic.rs) */
const LOGIC: ParamDef[] = [P('vdd', 'Supply', 'V', 5, { main: true, min: 1, max: 15 }), P('tpd', 'Propagation delay', 's', 1e-8), P('rout', 'Output resistance', 'Ω', 50)];

/* ------------------------------------------------------------ mixed-signal blocks (devices/blocks.rs) */
// the shared digital I/O: output high level, input threshold and hysteresis, output resistance and edge time
const io = (rout = 50, tr = true): ParamDef[] => [
  P('vhi', 'Output high', 'V', 5), P('vth', 'Input threshold', 'V', 2.5, { note: 'Empty: half of Output high.' }), P('hyst', 'Input hysteresis', 'V', 0.1),
  P('rout', 'Output resistance', 'Ω', rout), ...(tr ? [P('tr', 'Edge time', 's', 1e-8)] : []),
];
const ADC: ParamDef[] = [
  P('bits', 'Bits', '', 8, { main: true, min: 1, max: 24, step: 1 }), P('fs', 'Sample rate', 'Hz', 1e5, { note: '0: convert on the rising edges of the clk pin.' }), P('vref', 'Reference (full scale)', 'V', 5),
  { key: 'arch', label: 'Architecture', def: 'sar', options: ['sar', 'sigma_delta'] }, P('tconv', 'Conversion time', 's', 5e-6), P('osr', 'Oversampling ratio', '', 64, { when: (p: Part) => p.p?.arch === 'sigma_delta' || p.p?.arch === 'sd' }),
  ...io(),
];
const DAC: ParamDef[] = [P('bits', 'Bits', '', 8, { main: true, min: 1, max: 24, step: 1 }), P('vref', 'Reference (full scale)', 'V', 5), P('tsettle', 'Settling time', 's', 1e-6), P('rout', 'Output resistance', 'Ω', 1),
  P('vhi', 'Logic high (inputs)', 'V', 5), P('vth', 'Input threshold', 'V', 2.5, { note: 'Empty: half of Logic high.' }), P('hyst', 'Input hysteresis', 'V', 0.1)];
const SH: ParamDef[] = [P('tacq', 'Acquisition time', 's', 1e-6, { main: true }), P('droop', 'Droop rate', 'V/s', 0), P('rout', 'Output resistance', 'Ω', 1),
  P('vhi', 'Logic high (ctrl)', 'V', 5), P('vth', 'Ctrl threshold', 'V', 2.5, { note: 'Empty: half of Logic high.' }), P('hyst', 'Ctrl hysteresis', 'V', 0.1)];
const VCO: ParamDef[] = [P('f0', 'Frequency at 0 V', 'Hz', 1e3, { main: true }), P('kvco', 'Gain', 'Hz/V', 1e3), P('fmin', 'Minimum frequency', 'Hz', 1), P('fmax', 'Maximum frequency', 'Hz', Infinity),
  P('duty', 'Duty cycle', '', 0.5, { min: 0.01, max: 0.99 }), P('vhi', 'Output high', 'V', 5), P('rout', 'Output resistance', 'Ω', 50), P('tr', 'Edge time', 's', 1e-8)];
const PID: ParamDef[] = [P('kp', 'Proportional gain', '', 1, { main: true }), P('ki', 'Integral gain', '1/s', 0), P('kd', 'Derivative gain', 's', 0), P('fs', 'Sample rate', 'Hz', 1e4),
  P('out_min', 'Output minimum', 'V', 0), P('out_max', 'Output maximum', 'V', 5), P('rout', 'Output resistance', 'Ω', 1), P('tr', 'Output edge time', 's', 1e-7)];
const FILTER: ParamDef[] = [{ key: 'kind', label: 'Kind', def: 'fir', options: ['fir', 'iir', 'biquad'], note: 'Coefficients: `coeffs` (FIR taps, IIR {b, a}, biquad [b0, b1, b2, a1, a2]).' },
  P('fs', 'Sample rate', 'Hz', 1e4, { main: true }), P('rout', 'Output resistance', 'Ω', 1), P('tr', 'Output edge time', 's', 1e-7)];
const LUT: ParamDef[] = [{ key: 'interp', label: 'Interpolation', def: 'linear', options: ['linear', 'cubic', 'step'] }, P('rout', 'Output resistance', 'Ω', 1)];

/* ------------------------------------------------------------ fuse (devices/ext/thermal.rs Fuse) */
const fuseLegacy = (p: Part) => !p.variant;
const fuseBlows = variantIs('veryfast', 'fast', 'slow', 'breaker');
const fuseHot = variantIs('thermal', 'thermostat');
const FUSE: ParamDef[] = [
  P('irated', 'Rated current', 'A', 1, { main: true, min: 0.05, max: 100, when: (p: Part) => !fuseLegacy(p) && !fuseHot(p) }),
  P('itrip', 'Trip current', 'A', 1, { min: 0.01, max: 100, when: (p: Part) => !fuseHot(p), note: 'Very fast / fast / slow / breaker: the least current that ever blows it (minimum fusing current; default 1.6 × rated very fast, 1.9 × fast and slow, 1.3 × breaker). A plain fuse opens at once above it.' }),
  P('i2t', 'Melting I²t', 'A²s', 0.7, { when: fuseBlows }), P('imag', 'Instant trip current', 'A', 10, { when: variantIs('breaker') }),
  P('r', 'Cold resistance', 'Ω', 0.1), P('r_hot', 'Hot / cold resistance', '', 4, { when: (p: Part) => !fuseLegacy(p) }), P('vrated', 'Rated voltage', 'V', 250, { when: (p: Part) => !fuseLegacy(p) }),
  P('t_open', 'Opening temperature', '°C', 98, { when: fuseHot }), P('t_close', 'Closing temperature', '°C', 83, { when: variantIs('thermostat') }), P('t_amb', 'Ambient temperature', '°C', 25, { when: fuseHot }),
  P('rth', 'Thermal resistance', '°C/W', 50, { when: variantIs('thermostat') }), P('tau_th', 'Thermal time constant', 's', 10, { when: variantIs('thermostat') }),
  P('k_body', 'Body share of the heat path', '', 0, { when: fuseBlows, min: 0, max: 0.95, note: 'Time-lag fuses: the slow body (end caps, glass) the element warms. 0 = one thermal node. Default 0.3 slow, 0 otherwise.' }),
  P('tau_body', 'Body time constant', 's', 200, { when: fuseBlows }), P('ibreak', 'Breaking capacity', 'A', Infinity, { when: fuseBlows, unset: 'no check', note: 'Datasheet interrupting rating (35 A for a glass 5x20 at 250 VAC). Warns when the fault current at the blow is higher. Empty: no check.' }),
  P('t_arc', 'Arcing time', 's', 0, { when: fuseBlows, note: 'Time the current takes to fall once the element melts (clearing I²t = melting + arcing). 0: 1 µs.' }),
  P('roff', 'Open resistance', 'Ω', 1e9), { key: 'blown', label: 'Starts blown', def: 0, options: YES_NO },
];

export const DEV_PARAMS: Record<string, ParamDef[]> = {
  diode: DIODE, led: LED, npn: BJT, pnp: BJT, nmos: MOS, pmos: MOS, njf: JFET, pjf: JFET, igbt: IGBT,
  opamp: OPAMP, reg: REG, fuse: FUSE,
  not: LOGIC, and: LOGIC, or: LOGIC, nand: LOGIC, nor: LOGIC, xor: LOGIC, dff: LOGIC, counter4: LOGIC, jkff: LOGIC, tff: LOGIC, dlatch: LOGIC, srlatch: LOGIC,
  adc: ADC, dac: DAC, sh: SH, vco: VCO, pid: PID, filter: FILTER, lut: LUT,
  pfd: io(), divider: [P('n', 'Divide by', '', 2, { main: true, min: 1, max: 1024, step: 1 }), ...io()], deadtime: [P('td', 'Dead time', 's', 1e-7, { main: true }), ...io()],
  softstart: [P('vset', 'Final voltage', 'V', 1, { main: true }), P('tss', 'Ramp time', 's', 1e-3), P('tdis', 'Discharge time', 's', 1e-5), ...io()],
  uvlo: [P('von', 'Turn-on voltage', 'V', 4.5, { main: true }), P('voff', 'Turn-off voltage', 'V', 4), P('tpd', 'Delay', 's', 1e-7), ...io()],
  ocp: [P('vth', 'Trip voltage', 'V', 0.1, { main: true }), P('tdelay', 'Trip delay', 's', 1e-6), { key: 'latch', label: 'Latch off', def: 1, options: YES_NO }, P('tretry', 'Retry time', 's', 1e-3, { note: 'Used when Latch off is No.' }),
    { key: 'invert', label: 'Active-low output', def: 0, options: YES_NO }, P('vhi', 'Output high', 'V', 5), P('rout', 'Output resistance', 'Ω', 50), P('tr', 'Edge time', 's', 1e-8)],
};

/** The default the engine uses for `key` of this part when the part does not set it (it can depend on the variant and
 *  on other parameters: an LED's colour, a fuse's rating, an ADC's output level). */
export function engineDefault(part: Part, d: ParamDef): number | string {
  const t = part.type, k = d.key;
  if (t === 'led' && (k === 'is' || k === 'n' || k === 'rs')) { const [is, n, rs] = ledDefaults(part.p?.color); return k === 'is' ? is : k === 'n' ? n : rs; }
  if (t === 'nmos' || t === 'pmos') {
    const pm = t === 'pmos';
    if (isVdmos(part)) {
      if (k === 'vto') return pm ? -3 : 3;
      if (k === 'kp') return pm ? 10 : 20;
      if (k === 'lambda') return 0;
      if (k === 'cgs') return 1.4e-9;
      if (k === 'vdmos') return 1;
    }
    if (k === 'vto') return part.variant === 'dep' ? (pm ? 2 : -2) : pm ? -2 : 2;
    if (k === 'bodyDiode') return ['power', 'gan', 'sic'].includes(part.variant ?? '') ? 1 : 0;
    if (k === 'mjsw') return level(part) === 1 ? 0.5 : 0.33;
  }
  if ((t === 'njf' || t === 'pjf') && k === 'vto') return t === 'pjf' ? 2 : -2;
  if (t === 'pot' && k === 'r_end') return Number((0.005 * num(part, 'r', 1e4)).toPrecision(4));
  if (t === 'reg' && k === 'mult') return part.p?.kind === 'doubler' ? 2 : -1;
  if (t === 'fuse' && part.variant) {
    const ir = num(part, 'irated', 1);
    if (k === 'r') return Number((0.1 / Math.pow(ir, 1.3)).toPrecision(4));
    // per family, as thermal.rs fuse_family
    const fam = part.variant === 'veryfast' ? [1.6, 0.15, 0, 0] : part.variant === 'fast' ? [1.9, 0.7, 0, 0] : part.variant === 'slow' ? [1.9, 6.5, 0.3, 200] : part.variant === 'breaker' ? [1.3, 20, 0, 0] : [1.5, 20, 0, 0];
    if (k === 'itrip') return fam[0] * ir;
    if (k === 'i2t') return fam[1] * ir * ir;
    if (k === 'k_body') return fam[2];
    if (k === 'tau_body') return fam[3];
    if (k === 'imag') return 10 * ir;
    if (k === 't_open') return part.variant === 'thermostat' ? 70 : 98;
    if (k === 't_close') return num(part, 't_open', part.variant === 'thermostat' ? 70 : 98) - 15;
  } else if (t === 'fuse' && k === 'r') return 0.01;
  // blocks: digital I/O levels follow vhi; ADC conversion time follows the sample rate; VCO limits follow f0
  const vhi = num(part, 'vhi', 5);
  if (['adc', 'dac', 'sh', 'pfd', 'divider', 'deadtime', 'softstart', 'uvlo'].includes(t)) {
    if (k === 'vth') return vhi / 2;
    if (k === 'hyst') return Number((0.02 * Math.abs(vhi)).toPrecision(4));
    if (k === 'vref' && (t === 'adc' || t === 'dac')) return vhi;
  }
  if (t === 'adc' && k === 'tconv') { const fs = num(part, 'fs', 1e5); return fs > 0 ? 0.5 / fs : 0; }
  if (t === 'vco' && k === 'fmin') return Number((1e-3 * Math.max(Math.abs(num(part, 'f0', 1e3)), 1)).toPrecision(4));
  if (t === 'uvlo' && k === 'voff') return num(part, 'von', 4.5) - 0.5;
  if ((t === 'pid' || t === 'filter') && k === 'tr') return Math.min(0.01 / Math.max(num(part, 'fs', 1e4), 1e-9), 1e-7);
  return d.def;
}
