// The Sensitivity tab (.sens): the engine's result (bs_engine::sens::SensResult, `bspice sens`) as the ranked table of
// the approved screen: largest effect first, the change per unit of each parameter, what 1 % of it does, % per %
// and a size bar. Pure: tested without a page (ui/tests/sens-result.test.mjs).
import { siParts } from './tfResult';

export interface SensRowJson { name: string; part: string; kind: string; param: string; value: number; unit: string; sensitivity: number; normalized_relative: number }
export interface SensJson { output: string; output_unit: string; output_value: number; rows: SensRowJson[] }
export interface SensRow { rank: number; part: string; param: string; value: string; perUnit: string; perPct: string; pctPerPct: string; size: number }

/** The engine's unit names in the app's symbols ('ohm' -> 'Ω', '1' -> no unit). */
export const unitSym = (u: string) => (u === 'ohm' ? 'Ω' : u === '1' ? '' : u);
const si = (v: number, unit: string) => { const [n, p] = siParts(v); return `${n} ${p}${unit}`.trim(); };

export function sensRows(j: SensJson): SensRow[] {
  const ou = unitSym(j.output_unit || 'V');
  const sorted = [...j.rows].sort((a, b) => Math.abs(b.normalized_relative) - Math.abs(a.normalized_relative) || a.name.localeCompare(b.name));
  const top = Math.max(1e-300, ...sorted.map(r => Math.abs(r.normalized_relative)));
  return sorted.map((r, i) => {
    const pu = unitSym(r.unit);
    const pct = j.output_value !== 0 ? r.normalized_relative / j.output_value : NaN;
    return {
      rank: i + 1, part: r.part, param: r.param,
      value: si(r.value, pu),
      perUnit: `${si(r.sensitivity, ou)}${pu ? '/' + pu : ''}`,
      perPct: si(r.normalized_relative / 100, ou),
      pctPerPct: isFinite(pct) ? Number(pct.toPrecision(3)).toString().replace('-', '−') : '–',
      size: Math.abs(r.normalized_relative) / top,
    };
  });
}
