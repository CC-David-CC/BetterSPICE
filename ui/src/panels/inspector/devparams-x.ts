// The SPICE model parameters of diodes, BJTs, MOSFETs and JFETs that the engine reads (crates/bs-engine/src/devices/semi)
// and exports to ngspice, beyond the first set in devparams.ts: noise (KF, AF), temperature coefficients, sidewall and
// tunnelling terms, quasi-saturation, layout geometry. Each default is what the engine uses when the key is missing, so
// a part that leaves them alone behaves as before. docs/DEVICES.md lists them per part.
import type { ParamDef } from './params';
import type { CurveSpec } from './curve';

type Part = { type: string; variant?: string; p?: Record<string, unknown> };
const P = (key: string, label: string, unit: string, def: number, extra: Partial<ParamDef> = {}): ParamDef => ({ key, label, unit, def, ...extra });
const num = (part: Part, k: string, d: number) => { const v = part.p?.[k]; const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN; return isFinite(x) ? x : d; };
const NOISE = 'Noise';
const TEMPG = 'Temperature';
const kfaf = (what: string): ParamDef[] => [
  P('kf', 'Flicker noise coefficient', '', 0, { group: NOISE, note: `Flicker (1/f) noise of ${what} in the Noise analysis: KF · I^AF / f. 0 means none.` }),
  P('af', 'Flicker noise exponent', '', 1, { group: NOISE }),
];
const dtemp = P('dtemp', 'Temperature offset', '°C', 0, { group: TEMPG, note: 'Added to the circuit temperature for this part (ignored when Device temperature is set).' });

/** diode and LED (ngspice dio) */
export const DIODE_X: ParamDef[] = [
  ...kfaf('the junction'),
  P('ikr', 'Reverse knee current', 'A', Infinity, { note: 'Reverse high-injection knee. Empty or ∞: none.' }),
  P('ikp', 'Sidewall knee current', 'A', Infinity), P('ns', 'Sidewall emission coefficient', '', 1),
  P('php', 'Sidewall junction potential', 'V', 1, { aliases: ['vjsw'] }), P('mjsw', 'Sidewall grading coefficient', '', 0.33), P('fcs', 'Sidewall capacitance coefficient', '', 0.5),
  P('pj', 'Perimeter', 'm', 0, { aliases: ['perim'] }),
  P('jtun', 'Tunnelling saturation current', 'A/m²', 0), P('jtunsw', 'Sidewall tunnelling current', 'A/m', 0),
  P('ntun', 'Tunnelling emission coefficient', '', 30), P('xtitun', 'Tunnelling temperature exponent', '', 3), P('keg', 'Tunnelling band-gap factor', '', 1),
  { key: 'tlev', label: 'Temperature model', def: 0, options: ['0', '1', '2'], group: TEMPG, note: 'SPICE TLEV: 0 and 1 the SPICE3 equations, 2 the band-gap model with GAP1 and GAP2.' },
  { key: 'tlevc', label: 'Capacitance temperature model', def: 0, options: ['0', '1', '2', '3'], group: TEMPG, note: 'SPICE TLEVC.' },
  P('gap1', 'Band-gap coefficient 1', 'eV/K', 7.02e-4, { group: TEMPG }), P('gap2', 'Band-gap coefficient 2', 'K', 1108, { group: TEMPG }),
  P('cta', 'Junction capacitance temperature coefficient', '1/°C', 0, { aliases: ['ctc'], group: TEMPG }), P('ctp', 'Sidewall capacitance temperature coefficient', '1/°C', 0, { group: TEMPG }),
  P('tpb', 'Junction potential temperature coefficient', 'V/°C', 0, { aliases: ['tvj'], group: TEMPG }), P('tphp', 'Sidewall potential temperature coefficient', 'V/°C', 0, { group: TEMPG }),
  P('trs2', 'RS temperature coefficient 2', '1/°C²', 0, { group: TEMPG }), P('tm1', 'Grading temperature coefficient 1', '1/°C', 0, { group: TEMPG }), P('tm2', 'Grading temperature coefficient 2', '1/°C²', 0, { group: TEMPG }),
  P('ttt1', 'Transit time temperature coefficient 1', '1/°C', 0, { group: TEMPG }), P('ttt2', 'Transit time temperature coefficient 2', '1/°C²', 0, { group: TEMPG }),
  dtemp,
];

/** BJT temperature coefficients (bjt.rs TCOEF): key stem -> the parameter it moves */
const BJT_TC: [string, string][] = [['tbf', 'BF'], ['tbr', 'BR'], ['tikf', 'IKF'], ['tikr', 'IKR'], ['tirb', 'IRB'], ['tnc', 'NC'], ['tne', 'NE'], ['tnf', 'NF'], ['tnr', 'NR'], ['trb', 'RB'], ['trc', 'RC'], ['tre', 'RE'],
  ['trm', 'RBM'], ['tvaf', 'VAF'], ['tvar', 'VAR'], ['titf', 'ITF'], ['ttf', 'TF'], ['ttr', 'TR'], ['tmje', 'MJE'], ['tmjc', 'MJC'], ['tmjs', 'MJS'], ['tns', 'NS'], ['tis', 'IS'], ['tise', 'ISE'], ['tisc', 'ISC'], ['tiss', 'ISS']];
const bjtTc = (): ParamDef[] => [
  ...BJT_TC.flatMap(([stem, what]) => [1, 2].map(n => P(stem + n, `${what} temperature coefficient ${n}`, n === 1 ? '1/°C' : '1/°C²', 0, { group: TEMPG }))),
  P('ctc', 'B-C capacitance temperature coefficient', '1/°C', 0, { group: TEMPG }), P('cte', 'B-E capacitance temperature coefficient', '1/°C', 0, { group: TEMPG }), P('cts', 'Substrate capacitance temperature coefficient', '1/°C', 0, { group: TEMPG }),
  P('tvjc', 'B-C potential temperature coefficient', 'V/°C', 0, { group: TEMPG }), P('tvje', 'B-E potential temperature coefficient', 'V/°C', 0, { group: TEMPG }), P('tvjs', 'Substrate potential temperature coefficient', 'V/°C', 0, { group: TEMPG }),
];

/** BJT (Gummel-Poon, ngspice bjt) */
export const BJT_X: ParamDef[] = [
  P('vg', 'Band gap voltage (quasi-saturation)', 'V', 1.206), P('cn', 'Quasi-saturation temperature coefficient of mobility', '', 2.42), P('d', 'Quasi-saturation temperature coefficient of resistance', '', 0.87),
  P('ibe', 'B-E ideal current', 'A', Infinity, { unset: 'from IS and BF', note: 'ngspice IBE: empty uses IS / BF.' }), P('ibc', 'B-C ideal current', 'A', Infinity, { unset: 'from IS and BR', note: 'ngspice IBC: empty uses IS / BR.' }),
  P('areab', 'Base area factor', '', Infinity, { unset: 'same as Area factor' }), P('areac', 'Collector area factor', '', Infinity, { unset: 'same as Area factor' }),
  { key: 'tlev', label: 'Temperature model', def: 0, options: ['0', '1', '3'], group: TEMPG }, { key: 'tlevc', label: 'Capacitance temperature model', def: 0, options: ['0', '1'], group: TEMPG },
  ...bjtTc(),
  P('ptf', 'Excess phase at 1 / (2π TF)', '°', 0, { note: 'Excess phase of the transit-time delay at the frequency 1 / (2π TF).' }),
  P('nkf', 'High-current beta roll-off exponent', '', 0.5, { aliases: ['nk'] }),
  P('subs', 'Substrate connection', '', Infinity, { unset: 'vertical NPN, lateral PNP', note: '1: vertical, the substrate diode is on the collector. -1: lateral, on the base. Empty: vertical for an NPN, lateral for a PNP (ngspice SUBS).' }),
  P('iss', 'Substrate saturation current', 'A', 0, { note: 'Empty: the same as IS (ngspice) when it is not given.' }), P('ns', 'Substrate emission coefficient', '', 1),
  P('rco', 'Epitaxial region resistance', 'Ω', 0, { unset: 'no quasi-saturation', note: 'Quasi-saturation model. Set RCO to turn it on (ngspice VBIC-style: VO, GAMMA, QCO, QUASIMOD).' }),
  P('vo', 'Carrier velocity saturation voltage', 'V', 10), P('gamma', 'Epitaxial doping factor', '', 1e-11), P('qco', 'Epitaxial charge factor', 'C', 0),
  { key: 'quasimod', label: 'Quasi-saturation model', def: 0, options: ['0', '1'] },
  ...kfaf('the base current'),
  dtemp,
];

/** MOSFET levels 1 to 3 (ngspice mos1 to mos3) */
export const MOS_X: ParamDef[] = [
  P('mjsw', 'Sidewall grading coefficient', '', 0.33, { when: (p: Part) => p.variant !== 'vdmos' && num(p, 'vdmos', 0) === 0 }),
  P('rsh', 'Drain and source diffusion sheet resistance', 'Ω/□', 0, { when: notVdmos }),
  P('js', 'Junction saturation current density', 'A/m²', 0, { when: notVdmos }),
  P('tpg', 'Gate type', '', 1, { when: notVdmos, note: '+1 the gate is opposite to the substrate, −1 the same, 0 aluminium.', options: ['1', '-1', '0'] }),
  P('nss', 'Surface state density', '1/cm²', 0, { when: notVdmos }),
  P('xl', 'Length bias', 'm', 0, { when: notVdmos }), P('wd', 'Width reduction (diffusion)', 'm', 0, { when: notVdmos }), P('xw', 'Width bias', 'm', 0, { when: notVdmos }),
  P('delvto', 'Threshold shift', 'V', 0, { aliases: ['delvt0'], when: notVdmos }),
  P('ad', 'Drain diffusion area', 'm²', 0, { when: notVdmos }), P('as', 'Source diffusion area', 'm²', 0, { when: notVdmos }),
  P('pd', 'Drain diffusion perimeter', 'm', 0, { when: notVdmos }), P('ps', 'Source diffusion perimeter', 'm', 0, { when: notVdmos }),
  P('nrd', 'Drain squares', '', 1, { when: notVdmos }), P('nrs', 'Source squares', '', 1, { when: notVdmos }),
  ...kfaf('the channel').map(d => ({ ...d, when: notVdmos })),
  { ...dtemp, when: undefined },
];
function notVdmos(p: Part) { return p.variant !== 'vdmos' && num(p, 'vdmos', 0) === 0; }

/** VDMOS temperature set (ngspice vdmos) */
export const VDMOS_X: ParamDef[] = [
  P('nbv', 'Breakdown emission coefficient', '', 1, { when: isV }),
  P('mu', 'Mobility temperature exponent', '', -1.5, { aliases: ['bex'], when: isV, group: TEMPG }),
  P('tcvth', 'Threshold temperature coefficient', 'V/°C', 0, { aliases: ['vtotc'], when: isV, group: TEMPG }),
  P('texp0', 'Rds(on) temperature exponent', '', Infinity, { when: isV, group: TEMPG, unset: 'from TRD1 and TRD2', note: 'Drain resistance × (T / Tnom)^TEXP0, the usual Rds(on) against temperature of a power MOSFET (about 1.5 for silicon). Empty: the drain resistance follows the quadratic TRD1, TRD2 instead.' }),
  P('texp1', 'Rds(on) temperature exponent 1', '', 0.3, { when: isV, group: TEMPG }),
  P('trd1', 'RD temperature coefficient 1', '1/°C', 0, { when: isV, group: TEMPG }), P('trd2', 'RD temperature coefficient 2', '1/°C²', 0, { when: isV, group: TEMPG }),
  P('trg1', 'RG temperature coefficient 1', '1/°C', 0, { when: isV, group: TEMPG }), P('trg2', 'RG temperature coefficient 2', '1/°C²', 0, { when: isV, group: TEMPG }),
  P('trs1', 'RS temperature coefficient 1', '1/°C', 0, { when: isV, group: TEMPG }), P('trs2', 'RS temperature coefficient 2', '1/°C²', 0, { when: isV, group: TEMPG }),
  P('trb1', 'Body diode RB temperature coefficient 1', '1/°C', 0, { when: isV, group: TEMPG }), P('trb2', 'Body diode RB temperature coefficient 2', '1/°C²', 0, { when: isV, group: TEMPG }),
  P('tksubthres1', 'Subthreshold slope temperature coefficient 1', '1/°C', 0, { when: isV, group: TEMPG }), P('tksubthres2', 'Subthreshold slope temperature coefficient 2', '1/°C²', 0, { when: isV, group: TEMPG }),
  P('tm1', 'Body diode grading coefficient 1', '1/°C', 0, { when: isV, group: TEMPG }), P('tm2', 'Body diode grading coefficient 2', '1/°C²', 0, { when: isV, group: TEMPG }),
  P('ttt1', 'Body diode transit time coefficient 1', '1/°C', 0, { when: isV, group: TEMPG }), P('ttt2', 'Body diode transit time coefficient 2', '1/°C²', 0, { when: isV, group: TEMPG }),
];
function isV(p: Part) { return p.variant === 'vdmos' || num(p, 'vdmos', 0) !== 0; }

/** JFET (ngspice jfet) */
export const JFET_X: ParamDef[] = [
  P('betatce', 'Beta temperature coefficient', '%/°C', 0, { unset: 'from BEX', note: 'Exponential coefficient of beta with temperature. Empty: the BEX exponent is used.' }),
  P('xti', 'IS temperature exponent', '', 3), P('vtotc', 'VTO temperature coefficient (SPICE 2)', 'V/°C', 0, { unset: 'from TCV', note: 'Empty: the Pinch-off coefficient above.' }),
  ...kfaf('the channel'),
  dtemp,
];

/* ------------------------------------------------------------ datasheet figures that set model parameters (devices/semi/datasheet.rs) */
const DS = 'Datasheet';
const IV_CURVE: CurveSpec = {
  title: 'Forward current against voltage',
  hint: 'The Vf-If chart of the datasheet. The IS and N of the model are fitted through the points (a straight line of ln I against V minus I times RS). IS or N set above win.',
  example: '1.7  1m, 1.9  20m, 2.1  60m',
  x: { label: 'Forward voltage', unit: 'V' },
  y: { label: 'Forward current', unit: 'A', log: true },
};
/** LED: Vf at a test current and the IV curve */
export const LED_X: ParamDef[] = [
  P('vf', 'Forward voltage at the test current', 'V', Infinity, { group: DS, unset: 'from the colour', note: 'The datasheet Vf: IS is solved so the LED passes the test current at this voltage (N and RS as set below, else the colour defaults). Ignored when Saturation current is set.' }),
  P('if_test', 'Test current', 'A', 0.02, { group: DS }),
  { key: 'iv', label: IV_CURVE.title, def: '', curve: IV_CURVE, group: DS, note: 'Empty: IS and N as above.' },
];
/** Rds(on) helper of nmos / pmos (levels 1 to 3 and VDMOS) */
export const RDSON_X: ParamDef[] = [
  P('rdson', 'Rds(on)', 'Ω', Infinity, { group: DS, unset: 'from KP', note: 'The datasheet Rds(on) at the gate voltage below: KP is solved so the channel plus Drain and Source resistance gives it at a small drain voltage. Ignored when Transconductance is set.' }),
  P('vgs_rds', 'Gate voltage of Rds(on)', 'V', 10, { group: DS }),
  P('rdson2', 'Rds(on) at the second gate voltage', 'Ω', Infinity, { group: DS, unset: 'not given', note: 'A second datasheet figure (usually at 4.5 V): with Rds(on) above it also solves the threshold, when Threshold is not set.' }),
  P('vgs_rds2', 'Second gate voltage', 'V', 4.5, { group: DS }),
];
/** VDMOS: Rds(on) against temperature and gate charge, fitted to the model's own parameters (devices/semi/datasheet.rs) */
const RDS_T_CURVE: CurveSpec = {
  title: 'Rds(on) against junction temperature',
  hint: 'The datasheet chart of on-resistance over temperature, as ohms or as the normalised factor of the chart: only the ratio to the value at the model temperature is used. TRD1 and TRD2 (the drain resistance coefficients) are fitted to it with the gate voltage of Rds(on). When Rds(on) is set and Drain resistance is not, half of Rds(on) goes into the drain resistance. A part that sets Drain resistance, TRD1, TRD2 or TEXP0 itself keeps them.',
  example: '-50 0.65, 25 1, 100 1.72, 150 2.27',
  x: { label: 'Temperature', unit: '°C' },
  y: { label: 'Rds(on)', unit: '' },
};
const QG_CURVE: CurveSpec = {
  title: 'Gate-source voltage against gate charge',
  hint: 'The datasheet gate-charge chart at the drain-source voltage and current below. CGS, CGDMIN, CGDMAX and A (the gate-drain capacitance curve) are fitted to the slope before the plateau, the plateau charge and the end point, so the plateau needs a flat run of points and a rising run after it. A part that sets any of CGS, CGDMAX or A itself keeps them.',
  example: '0 0, 8n 3, 14n 5.2, 35n 5.4, 71n 10',
  x: { label: 'Gate charge', unit: 'C' },
  y: { label: 'Gate-source voltage', unit: 'V' },
};
export const VDMOS_DS: ParamDef[] = [
  { key: 'rds_t', label: RDS_T_CURVE.title, def: '', curve: RDS_T_CURVE, group: DS, when: isV, note: 'Empty: the temperature parameters below.' },
  { key: 'qg', label: QG_CURVE.title, def: '', curve: QG_CURVE, group: DS, when: isV, note: 'Empty: the capacitance parameters as set.' },
  P('qg_vds', 'Drain-source voltage of the charge chart', 'V', 48, { group: DS, when: isV }),
  P('qg_id', 'Drain current of the charge chart', 'A', 0, { group: DS, when: isV, note: 'With Rds(on) it sets the drain voltage after the plateau.' }),
  P('crss', 'Reverse transfer capacitance', 'F', Infinity, { group: DS, when: isV, unset: 'minimum gate-drain capacitance', note: 'The datasheet Crss at the drain voltage above: the minimum gate-drain capacitance of the model. Empty: that parameter as set.' }),
];
/** generic diode: Vf at a test current, reverse leakage at a reverse voltage */
const notTvsBi = (p: Part) => p.variant !== 'tvs_bi';
export const DIODE_DS: ParamDef[] = [
  P('cjv', 'Capacitance at the test voltage', 'F', Infinity, { group: DS, when: notTvsBi, unset: 'from Junction capacitance', note: 'The datasheet Cj at the reverse voltage below: Junction capacitance is solved so the model gives it there, CJO = Cj × (1 + V / VJ)^M. Ignored when Junction capacitance is set.' }),
  P('vr_cj', 'Reverse voltage of the capacitance', 'V', 0, { group: DS, when: notTvsBi }),
  P('vf', 'Forward voltage at the test current', 'V', Infinity, { group: DS, when: notTvsBi, unset: 'from IS', note: 'The datasheet Vf: IS is solved so the diode passes the test current at this voltage (with N and RS as set). Ignored when Saturation current is set.' }),
  P('if_test', 'Test current', 'A', 0.01, { group: DS, when: notTvsBi }),
  P('ir', 'Reverse leakage', 'A', Infinity, { group: DS, when: notTvsBi, unset: 'from IS', note: 'The datasheet IR: the recombination current ISR is solved so the reverse current is this (flat for a reverse voltage above a few Vt, like the model, NR 30 unless set). Ignored when ISR is set.' }),
];
/** IGBT: on-state slope, tail, co-packed diode */
export const IGBT_X: ParamDef[] = [
  P('cies', 'Input capacitance Cies', 'F', 0, { group: 'Capacitances', note: 'Datasheet value at the Vce it states (usually 25 V), used as a fixed capacitance: Cgs = Cies − Cres. Set, it replaces the Gate-emitter capacitance.' }),
  P('coes', 'Output capacitance Coes', 'F', 0, { group: 'Capacitances', note: 'Collector-emitter capacitance Cce = Coes − Cres (the model has no voltage dependence, so use the figure at the voltage you operate at).' }),
  P('cres', 'Reverse transfer capacitance Cres', 'F', 0, { group: 'Capacitances', note: 'The Miller capacitance: Cgd. Set, it replaces the Gate-collector capacitance.' }),
  P('ic_vce', 'Collector current of V_CE(sat)', 'A', 1, { group: 'On state', note: 'The current V_CE(sat) is given at.' }),
  P('rce', 'On-state resistance', 'Ω', 0, { group: 'On state', note: 'Slope of the on-state curve: this much of V_CE(sat) at that current is a resistor.' }),
  P('tf', 'Tail time', 's', 0, { group: 'Turn-off', note: 'Time constant of the current tail at turn-off. 0 means no tail.' }),
  P('tail_frac', 'Tail current share', '', 0.2, { group: 'Turn-off', min: 0, max: 1, note: 'Share of the current that was flowing that keeps flowing when the channel turns off, decaying with the tail time.' }),
  { key: 'fwd', label: 'Anti-parallel diode', def: 0, options: ['0', '1'], group: 'Co-packed diode' },
  P('fwd_vf', 'Diode forward voltage', 'V', 1.5, { group: 'Co-packed diode', when: (p: Part) => num(p, 'fwd', 0) !== 0 }),
  P('fwd_if', 'Diode test current', 'A', 1, { group: 'Co-packed diode', when: (p: Part) => num(p, 'fwd', 0) !== 0 }),
  P('fwd_rs', 'Diode series resistance', 'Ω', 0.01, { group: 'Co-packed diode', when: (p: Part) => num(p, 'fwd', 0) !== 0 }),
  P('fwd_n', 'Diode emission coefficient', '', 1.2, { group: 'Co-packed diode', when: (p: Part) => num(p, 'fwd', 0) !== 0 }),
  P('fwd_tt', 'Diode transit time', 's', 0, { group: 'Co-packed diode', when: (p: Part) => num(p, 'fwd', 0) !== 0, note: 'Sets the reverse recovery.' }),
];
/** bidirectional TVS (ext prot.rs: bv, rdyn, cj0) */
const isTvsBi = (p: Part) => p.variant === 'tvs_bi';
export const TVS_X: ParamDef[] = [
  P('rdyn', 'Dynamic resistance', 'Ω', 0.5, { when: isTvsBi, group: 'TVS', note: 'Slope of the clamping curve above the breakdown voltage (Vc = Vbr + Ipp x rdyn).' }),
];
