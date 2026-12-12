// The Sensitivity tab (.sens): the engine's result (bs_engine::sens::SensResult, `bspice sens`) as the ranked table of
// the approved screen: largest effect first, the change per unit of each parameter, what 1 % of it does, % per %
// and a size bar; the worst case and a one-line reading beside it. Pure: tested without a page (ui/tests/sens-result.test.mjs).
import { siParts } from './tfResult';

export interface SensRowJson { name: string; part: string; kind: string; param: string; value: number; unit: string; sensitivity: number; normalized_relative: number }
export interface SensJson { output: string; output_unit: string; output_value: number; rows: SensRowJson[] }
export interface SensRow { rank: number; part: string; param: string; value: string; perUnit: string; perPct: string; pctPerPct: string; size: number; rises: boolean }

/** The engine's unit names in the app's symbols ('ohm' -> 'Ω', '1' -> no unit). */
export const unitSym = (u: string) => (u === 'ohm' ? 'Ω' : u === '1' ? '' : u);
const si = (v: number, unit: string, digits = 4) => { const [n, p] = siParts(v, digits); return `${n} ${p}${unit}`.trim(); };
const signed = (v: number, unit: string) => (v > 0 ? '+' : '') + si(v, unit, 3);
const sorted = (j: SensJson) => [...j.rows].sort((a, b) => Math.abs(b.normalized_relative) - Math.abs(a.normalized_relative) || a.name.localeCompare(b.name));

export function sensRows(j: SensJson): SensRow[] {
  const ou = unitSym(j.output_unit || 'V');
  const rows = sorted(j);
  const top = Math.max(1e-300, ...rows.map(r => Math.abs(r.normalized_relative)));
  return rows.map((r, i) => {
    const pu = unitSym(r.unit);
    const pct = j.output_value !== 0 ? r.normalized_relative / j.output_value : NaN;
    return {
      rank: i + 1, part: r.part, param: r.param,
      value: si(r.value, pu),
      perUnit: `${si(r.sensitivity, ou, 3)}${pu ? ' per ' + pu : ''}`,
      perPct: signed(r.normalized_relative / 100, ou),
      pctPerPct: isFinite(pct) ? pct.toFixed(2).replace('-', '−') : '–',
      size: Math.abs(r.normalized_relative) / top,
      rises: r.normalized_relative >= 0,
    };
  });
}

/** The parameter each part's tolerance applies to, and the tolerance a part has when it sets none (bs_engine::tolerance). */
const TOL_KEY: Record<string, string> = { res: 'r', cap: 'c', ind: 'l', vdc: 'v', battery: 'v', vref: 'v', ldo: 'vset', idc: 'i' };
const DEFAULT_TOL: Record<string, number> = { res: 1, cap: 10, ind: 20 };
const pctOf = (v: unknown): number | null => {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v === 'string') { const n = parseFloat(v.replace('%', '').trim()); return isFinite(n) ? n : null; }
  return null;
};

export interface SensPart { id: string; type: string; p?: Record<string, unknown> }

/** The engine's row filter for the Parts choice: every part, the resistors' r, the capacitors' c, or the parts named. */
export function sensFilter(p: { scope?: string; param?: string }, parts: SensPart[]): string[] {
  const of = (type: string, key: string) => parts.filter(x => x.type === type).map(x => `${x.id}.${key}`);
  if (p.scope === 'r' || p.scope === 'c') {
    const f = p.scope === 'r' ? of('res', 'r') : of('cap', 'c');
    if (!f.length) throw new Error(p.scope === 'r' ? 'No resistors in this circuit.' : 'No capacitors in this circuit.');
    return f;
  }
  return p.scope === 'pick' || !p.scope ? (p.param ?? '').split(',').map(x => x.trim()).filter(Boolean) : [];
}

/** The worst case: every row moved by its tolerance in the direction that adds up. `wtol` '1' or '5': every part off by that %;
 *  'parts': each part at its own tolerance (a resistor 1 %, a capacitor 10 %, an inductor 20 % when it sets none). */
export function worstCase(j: SensJson, wtol: string, parts: SensPart[]): { value: number; pct: number | null } {
  let sum = 0;
  for (const r of j.rows) {
    let t = 0;
    if (wtol !== 'parts' && isFinite(Number(wtol))) t = Number(wtol) / 100;
    else if (TOL_KEY[r.kind] === r.param) {
      const part = parts.find(x => x.id === r.part);
      t = (pctOf(part?.p?.tol) ?? DEFAULT_TOL[r.kind] ?? 0) / 100;
    }
    sum += Math.abs(r.normalized_relative) * t;
  }
  return { value: sum, pct: j.output_value !== 0 ? 100 * sum / Math.abs(j.output_value) : null };
}

/** "±2.02 mV" */
export const worstText = (j: SensJson, v: number) => '±' + si(v, unitSym(j.output_unit || 'V'));

const SOURCE = /^(vdc|vsin|vpulse|vpwl|vfunc|vsquare|idc|isin|ifunc|battery)$/;
const names = (x: string[]) => { const l = [...x].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); return l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`; };

/** What the table says, in one or two lines: the parts that matter most (sources left out), then the next group. */
export function sensSay(j: SensJson): string[] {
  if (j.output_value === 0) return [];
  const rows = sorted(j).filter(r => !SOURCE.test(r.kind) && r.normalized_relative !== 0);
  if (!rows.length) return [];
  const mag = (r: SensRowJson) => Math.abs(r.normalized_relative);
  const group = (from: number) => { const g = [rows[from]]; for (let i = from + 1; i < rows.length && mag(rows[i]) >= mag(rows[from]) * 0.98; i++) g.push(rows[i]); return g; };
  const first = group(0);
  const pct = (mag(first[0]) / Math.abs(j.output_value)).toFixed(2);
  const out = [`${names(first.map(r => r.part))} ${first.length > 1 ? 'matter' : 'matters'} most: 1 % moves ${j.output} by ${pct} %.`];
  // the next group that is clearly smaller: parts within 10 % of the first say nothing new
  const at = rows.findIndex(r => mag(r) < 0.9 * mag(first[0]));
  if (at >= 0) {
    const next = group(at), ratio = mag(next[0]) / mag(first[0]);
    out.push(`${names(next.map(r => r.part))} ${next.length > 1 ? 'matter' : 'matters'} ${Math.abs(ratio - 0.5) < 0.03 ? 'half' : `${ratio.toFixed(2)} times`} as much.`);
  }
  return out;
}

/** The table as CSV: part, parameter, value, unit, change per unit, change for 1 %, % per %. */
export function sensCsv(j: SensJson): string {
  const lines = [`part,parameter,value,unit,${j.output} per unit,${j.output} for 1 %,% per %`];
  for (const r of sorted(j)) {
    const pct = j.output_value !== 0 ? r.normalized_relative / j.output_value : NaN;
    lines.push([r.part, r.param, r.value, unitSym(r.unit), r.sensitivity, r.normalized_relative / 100, isFinite(pct) ? pct : ''].join(','));
  }
  return lines.join('\n') + '\n';
}
