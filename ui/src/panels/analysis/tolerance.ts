// Tolerance analysis, the pure part: result shapes, statistics, yield, sensitivity, histogram, CSV. The plan of runs comes from
// the engine (WASM tolPlan, crates/bs-engine/src/tolerance.rs), so a seed means the same runs here and in the CLI.
// `summarize` is the twin of tolerance::summarize in the engine and is tested against the same analytic numbers.
import type { MeasureDef, MeasureResult } from '@/panels/measure/measure';
import { KINDS as MEASURE_KINDS } from '@/panels/measure/measure';

export type TolBase = 'tran' | 'ac' | 'dc' | 'op';
export type TolMode = 'mc' | 'worst';

/** A toleranced part value (WASM tolParts): `tol` a fraction. */
export interface TolPart { id: string; key: string; nominal: number; tol: number; dist: 'gauss' | 'uniform'; explicit: boolean; abs?: boolean; fresh?: boolean }

export interface TolRun {
  /** the part values of this run, in `TolResult.parts` order */
  values: number[];
  measures: MeasureResult[];
  error?: string;
}

export interface MeasureStats {
  name: string; unit: string;
  nominal: number | null;
  count: number; mean: number; sigma: number; min: number; max: number;
  minRun: number | null; maxRun: number | null;
  limitMin?: number; limitMax?: number;
  pass: number | null; yieldPct: number | null;
}

export interface Sens { id: string; key: string; corr: number | null; effect: number | null; share: number }

/** All runs of a signal on one common x grid (a cloud of curves): index 0 of `runs` is the first run, `nominal` apart. */
export interface TolCurve { name: string; unit: string; nominal: Float32Array; runs: Float32Array[] }

export interface TolResult {
  base: TolBase; mode: TolMode;
  n: number; seed: number;
  parts: TolPart[];
  defs: MeasureDef[];
  /** the measurements are the circuit's saved ones (false: the automatic ones) */
  saved: boolean;
  x: Float64Array | null; xUnit: string; xLog: boolean;
  curves: TolCurve[];
  nominal: MeasureResult[];
  runs: TolRun[];
  stats: MeasureStats[];
  /** `sens[m][p]`: how part p moves measurement m */
  sens: Sens[][];
  yieldPct: number | null;
  failed: number;
  /** worst case with more parts than this runs corners ordered by sensitivity, not every corner */
  corners: 'all' | 'ordered' | null;
}

/** Up to this many toleranced parts a worst case runs every corner (engine WC_FULL_MAX). */
export const WC_FULL_MAX = 8;
export const MAX_RUNS = 20000;
/** Most analyses in flight at once (memory). */
export const MAX_JOBS = 6;

const TIME_KINDS = new Set(MEASURE_KINDS.filter(k => k.data === 'time').map(k => k.kind));
const AC_KINDS = new Set(MEASURE_KINDS.filter(k => k.data === 'ac').map(k => k.kind));

/** The saved measurements that fit this kind of run (time measurements for a transient, DC sweep or operating point, AC ones
 *  for an AC sweep). */
export function applicable(defs: MeasureDef[], base: TolBase): MeasureDef[] {
  const ok = base === 'ac' ? AC_KINDS : TIME_KINDS;
  return defs.filter(m => ok.has(m.kind));
}

/** Measurements to analyse when the circuit has none: the final value of the first signals (transient, DC, operating point),
 *  the -3 dB frequency and the mid-band gain of the first one (AC). */
export function autoMeasures(base: TolBase, names: string[], fMid?: number): MeasureDef[] {
  const first = names.slice(0, 3);
  if (base === 'ac') {
    const s = names[0];
    if (!s) return [];
    return [{ name: `${s} -3 dB frequency`, kind: 'bw3db', signal: s }, ...(fMid ? [{ name: `${s} gain at ${fMid.toPrecision(3)} Hz`, kind: 'gain', signal: s, at: fMid }] : [])];
  }
  return first.map(s => ({ name: base === 'op' ? s : `${s} final`, kind: 'final', signal: s }));
}

const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;

/** Statistics, yield and sensitivities of finished runs (the twin of tolerance::summarize). `oat`: a worst case with ordered
 *  corners, whose first `2 * parts` runs are the one-at-a-time runs. */
export function summarize(parts: TolPart[], mode: TolMode, defs: MeasureDef[], nominal: MeasureResult[], runs: TolRun[], oat = false): Pick<TolResult, 'stats' | 'sens' | 'yieldPct' | 'failed'> {
  const stats: MeasureStats[] = [], sens: Sens[][] = [];
  defs.forEach((d, mi) => {
    const vals: [number, number][] = [];
    runs.forEach((r, k) => { const v = r.measures[mi]?.value; if (v !== null && v !== undefined && isFinite(v)) vals.push([k, v]); });
    const n = vals.length, mu = n ? mean(vals.map(v => v[1])) : NaN;
    const sigma = n > 1 ? Math.sqrt(vals.reduce((s, v) => s + (v[1] - mu) ** 2, 0) / (n - 1)) : 0;
    let mn: [number, number] | null = null, mx: [number, number] | null = null;
    for (const v of vals) { if (!mn || v[1] < mn[1]) mn = v; if (!mx || v[1] > mx[1]) mx = v; }
    const limited = d.min !== undefined || d.max !== undefined;
    const pass = limited ? runs.filter(r => r.measures[mi]?.pass === true).length : null;
    stats.push({
      name: d.name, unit: nominal[mi]?.unit ?? '', nominal: nominal[mi]?.value ?? null, count: n, mean: mu, sigma,
      min: mn ? mn[1] : NaN, max: mx ? mx[1] : NaN, minRun: mn ? mn[0] : null, maxRun: mx ? mx[0] : null,
      ...(d.min !== undefined ? { limitMin: d.min } : {}), ...(d.max !== undefined ? { limitMax: d.max } : {}),
      pass, yieldPct: pass === null ? null : 100 * pass / Math.max(1, runs.length),
    });
    sens.push(sensitivity(parts, mode, oat, runs, mi));
  });
  const anyLimit = defs.some(d => d.min !== undefined || d.max !== undefined);
  const ok = runs.filter(r => !r.error && r.measures.every(m => m.pass !== false)).length;
  return { stats, sens, yieldPct: anyLimit ? 100 * ok / Math.max(1, runs.length) : null, failed: runs.filter(r => r.error).length };
}

function sensitivity(parts: TolPart[], mode: TolMode, oat: boolean, runs: TolRun[], mi: number): Sens[] {
  const val = (k: number) => { const v = runs[k]?.measures[mi]?.value; return v === null || v === undefined || !isFinite(v) ? null : v; };
  const out: Sens[] = [];
  if (mode === 'mc') {
    const rows = runs.map((_, k) => k).filter(k => val(k) !== null);
    const n = rows.length, my = n ? mean(rows.map(k => val(k)!)) : 0;
    parts.forEach((p, i) => {
      const xs = rows.map(k => runs[k].values[i]), mx = n ? mean(xs) : 0;
      let sxy = 0, sxx = 0, syy = 0;
      rows.forEach((k, j) => { sxy += (xs[j] - mx) * (val(k)! - my); sxx += (xs[j] - mx) ** 2; syy += (val(k)! - my) ** 2; });
      out.push({ id: p.id, key: p.key, corr: sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null, effect: null, share: 0 });
    });
    const tot = out.reduce((s, o) => s + (o.corr ?? 0) ** 2, 0);
    for (const o of out) o.share = tot > 0 ? 100 * (o.corr ?? 0) ** 2 / tot : 0;
  } else {
    parts.forEach((p, i) => {
      let effect: number | null = null;
      if (oat) { const h = val(2 * i + 1), l = val(2 * i); effect = h !== null && l !== null ? h - l : null; }
      else {
        let sh = 0, nh = 0, sl = 0, nl = 0;
        runs.forEach((r, k) => { const v = val(k); if (v === null) return; if (r.values[i] > p.nominal) { sh += v; nh++; } else { sl += v; nl++; } });
        effect = nh > 0 && nl > 0 ? sh / nh - sl / nl : null;
      }
      out.push({ id: p.id, key: p.key, corr: null, effect, share: 0 });
    });
    const tot = out.reduce((s, o) => s + Math.abs(o.effect ?? 0), 0);
    for (const o of out) o.share = tot > 0 ? 100 * Math.abs(o.effect ?? 0) / tot : 0;
  }
  return out;
}

export interface Histogram { lo: number; hi: number; counts: number[]; width: number }

/** Equal-width histogram of the finite values; a single value (or none) gets a unit-width range around it. */
export function histogram(values: number[], bins = 20): Histogram {
  const v = values.filter(x => isFinite(x));
  if (!v.length) return { lo: 0, hi: 1, counts: new Array(bins).fill(0), width: 1 / bins };
  let lo = Math.min(...v), hi = Math.max(...v);
  if (!(hi > lo)) { const pad = Math.abs(lo) * 0.01 || 1; lo -= pad; hi += pad; }
  const width = (hi - lo) / bins, counts = new Array(bins).fill(0);
  for (const x of v) counts[Math.min(bins - 1, Math.floor((x - lo) / width))]++;
  return { lo, hi, counts, width };
}

/** Rice-style bin count for n values: between 8 and 40. */
export const binsFor = (n: number) => Math.max(8, Math.min(40, Math.round(2 * Math.cbrt(Math.max(1, n)))));

/** Yield (percent of runs inside [min, max]) of one measurement for limits typed after the run; null when no limit is given. */
export function yieldOf(res: TolResult, mi: number, min: number | undefined, max: number | undefined): number | null {
  if (min === undefined && max === undefined) return null;
  const ok = res.runs.filter(r => { const v = r.measures[mi]?.value; return v !== null && v !== undefined && isFinite(v) && (min === undefined || v >= min) && (max === undefined || v <= max); }).length;
  return 100 * ok / Math.max(1, res.runs.length);
}

/** Overall yield (a run passes when it ran and every measurement passes) with the limits of measurement `mi` replaced
 *  by limits typed after the run; null when no measurement has a limit. Keeps the summary, the table and the
 *  histogram in agreement while the user tries other limits. */
export function overallWith(res: TolResult, mi: number, min: number | undefined, max: number | undefined): number | null {
  const typed = min !== undefined || max !== undefined;
  const other = res.defs.some((d, k) => k !== mi && (d.min !== undefined || d.max !== undefined));
  if (!typed && !other) return null;
  const inside = (v: number | null | undefined) => v !== null && v !== undefined && isFinite(v) && (min === undefined || v >= min) && (max === undefined || v <= max);
  const ok = res.runs.filter(r => !r.error && r.measures.every((m, k) => k === mi ? (!typed || inside(m.value)) : m.pass !== false)).length;
  return 100 * ok / Math.max(1, res.runs.length);
}

/** The runs as CSV: one row per run (nominal first), the part values then every measurement. */
export function toleranceCsv(res: TolResult): string {
  const q = (s: string) => /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  const head = ['run', ...res.parts.map(p => `${p.id}.${p.key}`), ...res.defs.map(d => `${d.name}${res.stats[res.defs.indexOf(d)]?.unit ? ` (${res.stats[res.defs.indexOf(d)].unit})` : ''}`), 'status'];
  const row = (label: string, values: number[], ms: MeasureResult[], err?: string) => [label, ...values, ...ms.map(m => m.value ?? ''), err ? `error: ${err}` : ms.some(m => m.pass === false) ? 'FAIL' : ms.some(m => m.pass === true) ? 'PASS' : ''].map(x => q(String(x))).join(',');
  return [head.map(q).join(','), row('nominal', res.parts.map(p => p.nominal), res.nominal), ...res.runs.map((r, k) => row(String(k + 1), r.values, r.measures, r.error))].join('\n');
}

/** Resample y(x) onto the grid `to` by linear interpolation (the ends hold); both ascending. */
export function resampleF32(x: ArrayLike<number>, y: ArrayLike<number>, to: ArrayLike<number>): Float32Array {
  const out = new Float32Array(to.length);
  const n = Math.min(x.length, y.length);
  let j = 0;
  for (let i = 0; i < to.length; i++) {
    const t = to[i];
    if (!n) { out[i] = NaN; continue; }
    if (t <= x[0]) { out[i] = y[0]; continue; }
    if (t >= x[n - 1]) { out[i] = y[n - 1]; continue; }
    while (j < n - 2 && x[j + 1] < t) j++;
    const f = (t - x[j]) / ((x[j + 1] - x[j]) || 1);
    out[i] = y[j] + (y[j + 1] - y[j]) * f;
  }
  return out;
}

/** About `m` points evenly spread over the sample indices of `x` (the cloud keeps every edge a coarse grid would lose by
 *  taking the nominal run's own sample times). */
export function gridOf(x: ArrayLike<number>, m: number, log = false): Float64Array {
  const n = x.length;
  if (n <= m) return Float64Array.from(x as ArrayLike<number>);
  const out = new Float64Array(m);
  if (log && x[0] > 0) { const a = Math.log(x[0]), b = Math.log(x[n - 1]); for (let i = 0; i < m; i++) out[i] = Math.exp(a + (b - a) * i / (m - 1)); }
  else for (let i = 0; i < m; i++) out[i] = x[0] + (x[n - 1] - x[0]) * i / (m - 1);
  return out;
}

/** Part values as a label: "R1 = 1.01 kΩ". */
export const partLabel = (p: TolPart) => `${p.id}.${p.key}`;

/** The default tolerance in percent of a part type in this analysis, null when it is exact unless set (engine default_tol_pct). */
export function defaultTolPct(type: string): number | null {
  return type === 'res' ? 1 : type === 'cap' ? 10 : type === 'ind' ? 20 : null;
}
/** The parameter a tolerance applies to (engine tol_key). */
export function tolKey(type: string): string | null {
  switch (type) { case 'res': return 'r'; case 'cap': return 'c'; case 'ind': return 'l'; case 'vdc': case 'battery': return 'v'; case 'idc': return 'i'; default: return null; }
}

const fin = (x: number) => (isFinite(x) ? x : null);

/** The result as the agent API returns it (the same keys as the headless `tolerance` tool, docs/AGENT_API.md). */
export function reportJson(res: TolResult) {
  const sensitivity: Record<string, unknown> = {};
  res.stats.forEach((s, mi) => { sensitivity[s.name] = [...res.sens[mi]].sort((a, b) => b.share - a.share); });
  return {
    tolMode: res.mode, seed: res.seed, runs: res.runs.length, failedRuns: res.failed, yieldPct: res.yieldPct,
    parts: res.parts.map(p => ({ id: p.id, key: p.key, nominal: p.nominal, tolPct: p.abs ? (p.nominal !== 0 ? p.tol / Math.abs(p.nominal) * 100 : null) : p.tol * 100, ...(p.abs ? { tolAbs: p.tol, abs: true } : {}), dist: p.dist, explicit: p.explicit })),
    measurements: res.stats.map(s => ({
      name: s.name, unit: s.unit, nominal: s.nominal, count: s.count, mean: fin(s.mean), sigma: fin(s.sigma), min: fin(s.min), max: fin(s.max), minRun: s.minRun, maxRun: s.maxRun,
      limitMin: s.limitMin ?? null, limitMax: s.limitMax ?? null, pass: s.pass, yieldPct: s.yieldPct,
    })),
    sensitivity, nominal: res.nominal,
  };
}
