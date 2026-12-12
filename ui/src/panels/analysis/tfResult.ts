// The Transfer function tab (.tf): the engine's result (bs_engine::tf::TfResult, the wasm `tf` export and `bspice tf`)
// turned into the three cards and the table of the approved screen. Pure: tested without a page (ui/tests/tf-result.test.mjs).

/** bs_engine::tf::TfResult as JSON. input_impedance is null when the source drives an insulated input (infinite). */
export interface TfJson { output: string; source: string; transfer: string; gain: number; input_impedance: number | null; output_impedance: number; v_out: number }
export interface TfCard { title: string; value: string; unit: string; note: string }
export interface TfRow { what: string; value: string; unit: string; /** what sets it (roles.ts), a dash when not read */ why?: string }
export interface TfData { output: string; source: string; current: boolean; cards: TfCard[]; rows: TfRow[]; /** the gain by hand: "By hand: −RF / RIN = −10." */ hand: string | null }

const PREFIX: [number, string][] = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
/** `digits` significant figures with an SI prefix: [number text, prefix]. `keep`: trailing zeros stay (1.000). The minus
 *  sign is the true minus (−). */
export function siParts(v: number, digits = 4, keep = false): [string, string] {
  if (!isFinite(v)) return ['∞', ''];
  if (v === 0) return ['0', ''];
  const a = Math.abs(v), p = PREFIX.find(([m]) => a >= m * (1 - 0.5 * 10 ** -digits)) ?? PREFIX[PREFIX.length - 1];
  const t = (v / p[0]).toPrecision(digits);
  return [(keep ? t : String(Number(t))).replace('-', '−'), p[1]];
}
/** A table value: 1 000.05 at 100 and above, 4 decimals from 1, 3 significant figures below. */
function tabValue(v: number): string {
  if (!isFinite(v)) return '∞';
  const a = Math.abs(v);
  const t = a >= 100 ? v.toFixed(2) : a >= 1 ? v.toFixed(4) : a === 0 ? '0' : String(Number(v.toPrecision(3)));
  const [i, f] = t.split('.');
  return (i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (f ? '.' + f : '')).replace('-', '−');
}
const fix = (v: number, d: number) => (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toFixed(d).replace('-', '−');

export function tfFromJson(j: TfJson, why?: { gain: string; db: string; rin: string; rout: string; rest: string; hand: string | null }): TfData {
  const current = /\/I\(/i.test(j.transfer);
  const gUnit = current ? 'Ω' : 'V/V';
  const db = !current && j.gain !== 0 ? 20 * Math.log10(Math.abs(j.gain)) : NaN;
  const rin = j.input_impedance === null ? Infinity : j.input_impedance;
  const [gv, gp] = siParts(j.gain, current ? 4 : 5, true), [iv, ip] = siParts(rin, 4, true), [ov, op] = siParts(j.output_impedance, 3, true);
  const gainNote = current ? `${j.output} per ampere of ${j.source}` : `${isFinite(db) ? fix(db, 2) + ' dB' : '−∞ dB'}${j.gain < 0 ? ' · the output is turned over' : ''}`;
  const cards: TfCard[] = [
    { title: current ? 'Transresistance' : 'Gain', value: gv, unit: gp + gUnit, note: gainNote },
    { title: 'Input resistance', value: iv, unit: isFinite(rin) ? ip + 'Ω' : '', note: isFinite(rin) ? `${tabValue(rin)} Ω seen by ${j.source}` : `${j.source} drives an input that draws no current` },
    { title: 'Output resistance', value: ov, unit: op + 'Ω', note: `at ${j.output}` },
  ];
  const rows: TfRow[] = [
    { what: `${current ? 'Transresistance' : 'Gain'}, ${j.output} / ${j.source}`, value: tabValue(j.gain), unit: gUnit, why: why?.gain },
    ...(current ? [] : [{ what: 'Gain in dB', value: isFinite(db) ? fix(db, 2) : '−∞', unit: 'dB', why: why?.db }]),
    { what: `Input resistance at ${j.source}`, value: tabValue(rin), unit: 'Ω', why: why?.rin },
    { what: `Output resistance at ${j.output}`, value: tabValue(j.output_impedance), unit: 'Ω', why: why?.rout },
    { what: `${j.output} at rest`, value: fix(j.v_out, 3), unit: 'V', why: why?.rest },
  ];
  return { output: j.output, source: j.source, current, cards, rows, hand: why?.hand ?? null };
}

/** The table as CSV: quantity, value, unit. */
export function tfCsv(j: TfJson): string {
  const d = tfFromJson(j);
  return ['quantity,value,unit', ...d.rows.map(r => [`"${r.what}"`, r.value.replace('−', '-').replace(/ /g, ''), r.unit].join(','))].join('\n') + '\n';
}
