// The Transfer function tab (.tf): the engine's result (bs_engine::tf::TfResult, the wasm `tf` export and `bspice tf`)
// turned into the three cards and the table of the approved screen. Pure: tested without a page (ui/tests/tf-result.test.mjs).

/** bs_engine::tf::TfResult as JSON. input_impedance is null when the source drives an insulated input (infinite). */
export interface TfJson { output: string; source: string; transfer: string; gain: number; input_impedance: number | null; output_impedance: number; v_out: number }
export interface TfCard { title: string; value: string; unit: string; note: string }
export interface TfRow { what: string; value: string; unit: string }
export interface TfData { output: string; source: string; current: boolean; cards: TfCard[]; rows: TfRow[] }

const PREFIX: [number, string][] = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
/** 4 significant figures with an SI prefix: [number text, prefix]. The minus sign is the true minus (−). */
export function siParts(v: number): [string, string] {
  if (!isFinite(v)) return ['∞', ''];
  if (v === 0) return ['0', ''];
  const a = Math.abs(v), p = PREFIX.find(([m]) => a >= m * 0.99995) ?? PREFIX[PREFIX.length - 1];
  const n = Number((v / p[0]).toPrecision(4));
  return [String(n).replace('-', '−'), p[1]];
}
const fix = (v: number, d: number) => (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toFixed(d).replace('-', '−');

export function tfFromJson(j: TfJson): TfData {
  const current = /\/I\(/i.test(j.transfer);
  const gUnit = current ? 'Ω' : 'V/V';
  const db = !current && j.gain !== 0 ? 20 * Math.log10(Math.abs(j.gain)) : NaN;
  const rin = j.input_impedance === null ? Infinity : j.input_impedance;
  const [gv, gp] = siParts(j.gain), [iv, ip] = siParts(rin), [ov, op] = siParts(j.output_impedance);
  const gainNote = current ? `${j.output} per ampere of ${j.source}` : `${isFinite(db) ? fix(db, 2) + ' dB' : '−∞ dB'}${j.gain < 0 ? ' · the output is turned over' : ''}`;
  const cards: TfCard[] = [
    { title: current ? 'Transresistance' : 'Gain', value: gv, unit: gp + gUnit, note: gainNote },
    { title: 'Input resistance', value: iv, unit: isFinite(rin) ? ip + 'Ω' : '', note: isFinite(rin) ? `seen by ${j.source}` : `${j.source} drives an input that draws no current` },
    { title: 'Output resistance', value: ov, unit: op + 'Ω', note: `at ${j.output}` },
  ];
  const rows: TfRow[] = [
    { what: `${current ? 'Transresistance' : 'Gain'}, ${j.transfer}`, value: String(Number(j.gain.toPrecision(6))).replace('-', '−'), unit: gUnit },
    ...(current ? [] : [{ what: 'Gain in dB', value: isFinite(db) ? fix(db, 2) : '−∞', unit: 'dB' }]),
    { what: `Input resistance at ${j.source}`, value: isFinite(rin) ? String(Number(rin.toPrecision(6))) : '∞', unit: 'Ω' },
    { what: `Output resistance at ${j.output}`, value: String(Number(j.output_impedance.toPrecision(6))), unit: 'Ω' },
    { what: `${j.output} at rest`, value: fix(j.v_out, 3), unit: 'V' },
  ];
  return { output: j.output, source: j.source, current, cards, rows };
}

/** The table as CSV: quantity, value, unit. */
export function tfCsv(j: TfJson): string {
  const d = tfFromJson(j);
  return ['quantity,value,unit', ...d.rows.map(r => [`"${r.what}"`, r.value.replace('−', '-'), r.unit].join(','))].join('\n') + '\n';
}
