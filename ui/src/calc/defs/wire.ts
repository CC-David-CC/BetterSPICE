// Wire gauge and fusing: AWG or mm² (solid or stranded), resistance, drop, ampacity tables, fusing current and time (Onderdonk, Preece).
import { register } from '../types';
import type { CalcDef, CalcState, Solved, Output, Visual } from '../types';
import { pickWire, seriesOps } from './trace';

const RHO20 = 1.7241e-8;       // ohm m, annealed copper 100 % IACS (ASTM B258)
const TC = 0.00393;
const T_MELT = 1083;           // C, copper
const CMIL_PER_MM2 = 1973.525; // circular mil in 1 mm²
const FT = 0.3048;

const PFX: [number, string][] = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
function eng(v: number, u: string, d = 3): string {
  if (!isFinite(v)) return '-';
  if (v === 0) return '0 ' + u;
  const a = Math.abs(v);
  const [m, p] = PFX.find(([m]) => a >= m * 0.9995) || PFX[PFX.length - 1];
  return `${+(v / m).toPrecision(d)} ${p}${u}`;
}
const num = (v: number, d = 3) => String(+v.toPrecision(d));

/** AWG diameter in mm (ASTM B258): 0.127 mm · 92^((36 − n) / 39). 0000 is n = −3, 000 is −2, 00 is −1. */
export const awgDiaMm = (n: number) => 0.127 * Math.pow(92, (36 - n) / 39);
export const awgAreaMm2 = (n: number) => Math.PI / 4 * awgDiaMm(n) ** 2;
export const awgOfArea = (a: number) => 36 - 39 * Math.log(Math.sqrt(4 * a / Math.PI) / 0.127) / Math.log(92);

/** Maximum current in A, copper wire: [chassis wiring, power transmission], AWG 0000 (first row) to 40. The usual published
 *  table: chassis wiring is a single wire in free air, power transmission is for bundled wire in a cable or conduit. */
const AMP: [number, number][] = [
  [380, 302], [328, 239], [283, 190], [245, 150], [211, 119], [181, 94], [158, 75], [135, 60], [118, 47], [101, 37],
  [89, 30], [73, 24], [64, 19], [55, 15], [47, 12], [41, 9.3], [35, 7.4], [32, 5.9], [28, 4.7], [22, 3.7],
  [19, 2.9], [16, 2.3], [14, 1.8], [11, 1.5], [9, 1.2], [7, 0.92], [4.7, 0.729], [3.5, 0.577], [2.7, 0.457], [2.2, 0.361],
  [1.7, 0.288], [1.4, 0.226], [1.2, 0.182], [0.86, 0.142], [0.7, 0.113], [0.53, 0.091], [0.43, 0.072], [0.33, 0.057], [0.27, 0.045], [0.21, 0.036],
  [0.17, 0.028], [0.13, 0.0226], [0.11, 0.0175], [0.09, 0.0137],
];
/** AWG n (−3 ... 40, fractions interpolated on the log of the current) -> [chassis, transmission] */
export function ampacity(n: number): [number, number] {
  if (Number.isNaN(n)) return [NaN, NaN]; // a zero or negative size has no AWG
  const x = Math.min(40, Math.max(-3, n)) + 3, i = Math.min(AMP.length - 2, Math.floor(x)), f = x - i;
  const g = (k: 0 | 1) => Math.exp(Math.log(AMP[i][k]) * (1 - f) + Math.log(AMP[i + 1][k]) * f);
  return [g(0), g(1)];
}

/** Onderdonk: I = A √( log10(1 + (Tm − Ta) / (234 + Ta)) / (33 t) ), A in circular mil, t in s (adiabatic heating of copper). */
const onderK = (Ta: number) => Math.log10(1 + (T_MELT - Ta) / (234 + Ta)) / 33;
export function onderdonkI(areaMm2: number, t: number, Ta: number): number { return areaMm2 * CMIL_PER_MM2 * Math.sqrt(onderK(Ta) / t); }
export function onderdonkT(areaMm2: number, I: number, Ta: number): number { return Math.pow(areaMm2 * CMIL_PER_MM2 / I, 2) * onderK(Ta); }
/** Preece: I = 10244 d^1.5 (d in inch), the current at which a copper wire eventually melts. */
export function preeceI(areaMm2: number): number { const d = Math.sqrt(4 * areaMm2 / Math.PI) / 25.4; return 10244 * Math.pow(d, 1.5); }

const sizeIsAwg = (s: CalcState) => s.c.size !== 'mm2';
const stranded = (s: CalcState) => s.c.cond === 'str';

function areaOf(s: CalcState): number {
  if (stranded(s)) return Math.max(1, Math.round(s.v.ns)) * awgAreaMm2(s.v.sawg);
  return sizeIsAwg(s) ? awgAreaMm2(s.v.awg) : s.v.area * 1e6;
}

function solve(s: CalcState): Solved {
  const v = { ...s.v };
  const A = areaOf(s);                                    // mm²
  const lay = stranded(s) ? 1.02 : 1;                     // lay of the strands lengthens each one by about 2 %
  const rho = RHO20 * (1 + TC * (v.T - 20));
  const Rm = rho * lay / (A * 1e-6);                      // ohm per metre
  const R = Rm * v.L, drop = v.I * R, loss = v.I * v.I * R;
  const awgEq = awgOfArea(A);
  const [amC, amT] = ampacity(awgEq);
  const prc = preeceI(A);
  const mode = s.solve === 'If' ? 'If' : 'tf';
  if (mode === 'If') v.If = onderdonkI(A, v.tf, v.Ta); else v.tf = onderdonkT(A, v.If, v.Ta);
  const warnings: string[] = [];
  if (v.I > amC) warnings.push(`${num(v.I, 3)} A is above the chassis wiring limit of ${num(amC, 3)} A for this size.`);
  else if (v.I > amT) warnings.push(`${num(v.I, 3)} A is above the power transmission limit of ${num(amT, 3)} A. Fine for a single wire in free air, too much in a bundle.`);
  if (v.tf < 0.005) warnings.push('Under 5 ms the heating is not adiabatic for thick wire and Onderdonk is optimistic at the short end. Check the fuse maker curves.');
  if (v.tf > 10) warnings.push('Onderdonk assumes no heat leaves the wire, which fails for long times. Beyond about 10 s use Preece, the steady melting current.');
  if (awgEq < -3 || awgEq > 40) warnings.push('The size is outside the AWG 0000 to 40 range of the ampacity table.');
  if (v.T > 105) warnings.push('Above 105 °C most insulation is past its rating.');
  if (v.If < v.I) warnings.push('The fault current is below the operating current.');
  const outputs: Output[] = [
    { label: 'R per length', value: Rm, unit: 'Ω/m', accent: true, digits: 3, text: `${num(Rm * 1000, 4)} Ω/km` },
    { label: 'Total resistance', value: R, unit: 'Ω', digits: 3, text: eng(R, 'Ω') },
    { label: 'Voltage drop', value: drop, unit: 'V', digits: 3, text: eng(drop, 'V') },
    { label: 'Power loss', value: loss, unit: 'W', digits: 3, text: eng(loss, 'W') },
    { label: 'Cross section', value: A, unit: 'mm²', digits: 3, text: `${num(A, 4)} mm²` },
    { label: 'Chassis ampacity', value: amC, unit: 'A', digits: 3, text: eng(amC, 'A') },
    { label: 'Power ampacity', value: amT, unit: 'A', digits: 3, text: eng(amT, 'A') },
    { label: 'Fusing current', value: v.If, unit: 'A', accent: mode === 'If', digits: 3, text: eng(v.If, 'A') },
    { label: 'Fusing time', value: v.tf, unit: 's', accent: mode === 'tf', digits: 3, text: eng(v.tf, 's') },
    { label: 'Melts at (Preece)', value: prc, unit: 'A', digits: 3, text: eng(prc, 'A') },
  ];
  return { v, outputs, warnings, extra: { A, Rm, R, drop, loss, awgEq, amC, amT, prc } };
}

function fuseSeries(A: number, Ta: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let k = 0; k <= 40; k++) { const t = Math.pow(10, 1 - 4 * k / 40); pts.push([t, onderdonkI(A, t, Ta)]); } // 10 s ... 1 ms
  return pts;
}

const def: CalcDef = {
  id: 'wire',
  title: 'Wire gauge and fusing',
  group: 'PCB',
  icon: '<path d="M3 15c6-8 18 8 24 0"/><path d="M3 21c6-8 18 8 24 0"/>',
  blurb: 'Resistance, voltage drop and ampacity of a copper wire by AWG or mm², solid or stranded, and the current and time that fuse it.',
  keywords: ['wire', 'awg', 'gauge', 'mm2', 'resistance', 'ampacity', 'fusing', 'fuse', 'onderdonk', 'preece', 'cable', 'drop', 'stranded'],
  choices: [
    { key: 'size', label: 'Size in', value: 'awg', options: [{ value: 'awg', label: 'AWG' }, { value: 'mm2', label: 'mm²' }], when: s => s.c.cond !== 'str' },
    { key: 'cond', label: 'Conductor', value: 'solid', options: [{ value: 'solid', label: 'Solid' }, { value: 'str', label: 'Stranded' }] },
  ],
  fields: [
    { key: 'awg', label: 'AWG (0000 = −3, 000 = −2, 00 = −1)', unit: '', value: 22, min: -3, max: 40, when: s => !stranded(s) && sizeIsAwg(s) },
    { key: 'area', label: 'Cross section', unit: 'm²', units: [['mm²', 1e-6]], value: 0.5e-6, min: 1e-9, max: 1e-3, when: s => !stranded(s) && !sizeIsAwg(s) },
    { key: 'ns', label: 'Strands', unit: '', value: 7, min: 2, max: 2000, when: s => stranded(s) },
    { key: 'sawg', label: 'AWG of one strand', unit: '', value: 30, min: 10, max: 44, when: s => stranded(s) },
    { key: 'L', label: 'Length', unit: 'm', units: [['m', 1], ['ft', FT], ['cm', 1e-2], ['mm', 1e-3]], value: 1, min: 1e-3, max: 1e5 },
    { key: 'T', label: 'Wire temperature', unit: '°C', value: 20, min: -55, max: 200 },
    { key: 'I', label: 'Operating current', unit: 'A', units: [['A', 1], ['mA', 1e-3]], value: 0.5, min: 0, max: 1000, from: 'signal:I' },
    { key: 'If', label: 'Fault current', unit: 'A', value: 100, solvable: true, min: 0.01, max: 1e5 },
    { key: 'tf', label: 'Time to fuse', unit: 's', units: [['s', 1], ['ms', 1e-3]], value: 0.1, solvable: true, min: 1e-4, max: 100 },
    { key: 'Ta', label: 'Ambient for fusing', unit: '°C', value: 25, min: -55, max: 125 },
  ],
  solve,
  formulas: () => ({
    title: 'Wire formulas',
    items: [
      { lhs: 'd (mm)', num: '0.127 · 92^((36 − AWG) / 39)' },
      { lhs: 'R', num: 'ρ(T) · L', den: 'A' },
      { text: 'ρ(T) = 1.7241e-8 Ω m · (1 + 0.00393 (T − 20))' },
      { lhs: 'I fuse', num: 'A · √( log10(1 + (1083 − Ta) / (234 + Ta)) / (33 t) )' },
      { lhs: 'I melt', num: '10244 · d^1.5 (d in inch)' },
    ],
  }),
  visuals: (s, r): Visual[] => {
    const x = r.extra;
    const n0 = Math.round(x.awgEq);
    const rows: (string | number)[][] = [];
    // n0 can be huge or not finite for a wild input: n++ would then never move (a hang), so only the sizes of the table are walked
    for (let n = Math.max(-3, n0 - 3); n <= Math.min(40, n0 + 3); n++) {
      const a = awgAreaMm2(n), am = ampacity(n);
      rows.push([n < 1 ? ['0', '00', '000', '0000'][-n] : String(n), num(a, 3), num(RHO20 * (1 + TC * (r.v.T - 20)) / (a * 1e-6) * 1e3, 4), num(am[0], 3), num(am[1], 3)]);
    }
    return [
      {
        kind: 'xy', title: 'Fusing current against time (Onderdonk)', xLabel: 'time to fuse (s)', yLabel: 'fusing current (A)', logX: true,
        series: [{ name: `${num(x.A, 3)} mm²`, pts: fuseSeries(x.A, r.v.Ta), color: '#FF6B00' }],
        markers: [{ x: r.v.tf, y: r.v.If, label: `${eng(r.v.If, 'A')} fuses in ${eng(r.v.tf, 's')}` }],
      },
      { kind: 'table', title: 'Neighbouring sizes', head: ['AWG', 'mm²', 'Ω/km', 'Chassis A', 'Power A'], rows, highlight: rows.findIndex(q => q[0] === String(n0)) },
    ];
  },
  actions: [
    {
      id: 'add-wire', label: 'Add the wire as a resistor in series and run', primary: true,
      when: (s, ctx) => !!pickWire(ctx) && !!seriesOps(pickWire(ctx)!, [{ type: 'res', id: 'R_WIRE', p: {} }]),
      ops: (s, r, ctx) => seriesOps(pickWire(ctx)!, [{ type: 'res', id: 'R_WIRE', p: { r: r.extra.R } }]) || [],
      open: { view: 'split', live: true, note: 'The wire is in the circuit as R_WIRE, its drop shows in the live view.' },
    },
  ],
  solveDefault: 'tf',
  related: ['trace', 'via', 'db'],
  source: 'AWG diameters and copper resistance: ASTM B258 (100 % IACS, 1.7241e-8 Ω m, 0.393 % per K). Ampacity: the long-published chassis wiring and power transmission current tables for copper wire by AWG size. Fusing: W. M. Onderdonk (adiabatic, I = A √(log10(1 + (Tm − Ta) / (234 + Ta)) / 33 t), A in circular mil) and Preece (I = K d^1.5, K = 10244 for copper, d in inch). Stranded wire: strand area times count, 2 % longer for the lay.',
};
register(def);
export default def;
