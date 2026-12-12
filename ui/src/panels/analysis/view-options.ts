// Display options of the Analysis view's plot (the right-click menu, as the live scope's): which traces show, how they
// are grouped into panes, the y scale and the statistics. Pure functions, no app state (view-state.ts keeps the state),
// so they run under plain node for the tests (ui/tests/analysis-view.test.mjs).
import type { Series } from './types';
import { dbMinMax } from './fit';
import { traceStats, windowIdx, type TraceStats } from '../scope/trace-stats';
import { limitedRange, needsAuto, type Limits } from '../scope/scale-limits';

export type AnScale = 'auto' | 'max' | 'fixed' | 'manual';
type Range = [number, number];

/** Per-trace choices of one analysis kind, keyed by the series' own name (the legend shows the renamed one). */
export interface TraceOv { hidden: string[]; removed: string[]; rename: Record<string, string>; colour: Record<string, string>;
  /** the transient plot's own arrangement of panes (panes.ts): how many, 0 = the automatic layout, and each trace's pane */
  panes: number; pane: Record<string, number> }
export const EMPTY_OV: TraceOv = { hidden: [], removed: [], rename: {}, colour: {}, panes: 0, pane: {} };

export interface LayoutOpts { split: boolean; stacked: boolean; overlay: boolean }
/** A pane before it is drawn: `key` / `key2` name its y ranges for the scale modes ("u:V", "s:<trace>", "*"). */
export interface PanePlan { series: Series[]; key: string; series2?: Series[]; key2?: string; /** a pane the user made that holds nothing yet (it says how to fill it) */ empty?: boolean }

/** The series that are plotted: hidden and removed ones dropped, chosen colours applied. */
export function applyTraceOv(series: Series[], ov: TraceOv): Series[] {
  return series.filter(s => !ov.hidden.includes(s.name) && !ov.removed.includes(s.name)).map(s => (ov.colour[s.name] ? { ...s, color: ov.colour[s.name] } : s));
}

/** Whether the currents can go on the voltage chart's right axis: exactly voltages and currents are plotted. */
export function canOverlay(series: Series[]): boolean {
  const u = new Set(series.map(s => s.unit));
  return u.size === 2 && u.has('V') && u.has('A');
}

/** Panes of a plot: one per trace (stacked), voltages with currents on a right axis (overlay), one per unit (split) or
 *  everything in one pane. */
export function planPanes(series: Series[], o: LayoutOpts): PanePlan[] {
  if (!series.length) return [];
  if (o.stacked) return series.map(s => ({ series: [s], key: 's:' + s.name }));
  if (o.overlay && canOverlay(series)) return [{ series: series.filter(s => s.unit === 'V'), key: 'u:V', series2: series.filter(s => s.unit === 'A'), key2: 'u:A' }];
  if (o.split) {
    const map = new Map<string, PanePlan>();
    for (const s of series) { const k = s.own ? 'o:' + s.name : s.unit; const p = map.get(k) ?? { series: [], key: s.own ? k : 'u:' + s.unit }; p.series.push(s); map.set(k, p); }
    return [...map.values()];
  }
  return [{ series, key: '*' }];
}

const minMaxLoop = (v: ArrayLike<number>, i0: number, i1: number): Range => {
  let lo = Infinity, hi = -Infinity;
  for (let k = i0; k < i1; k++) { const y = v[k]; if (y < lo) lo = y; if (y > hi) hi = y; }
  return [lo, hi];
};

/** The y range the plot's own auto fit gives to `list` over samples [i0, i1) (8 % padding, a flat line widened);
 *  null when there is nothing finite. */
export function autoRangeOf(list: Series[], i0: number, i1: number, minMax: (v: ArrayLike<number>, i0: number, i1: number) => Range = minMaxLoop): Range | null {
  let lo = Infinity, hi = -Infinity;
  for (const s of list) { const [a, b] = s.unit === 'dB' ? dbMinMax(s.values, i0, i1) : minMax(s.values, i0, i1); if (a < lo) lo = a; if (b > hi) hi = b; }
  if (!isFinite(lo) || !isFinite(hi)) return null;
  if (hi - lo < 1e-12) { const m = Math.abs(hi) >= 1e-13 ? Math.abs(hi) * 0.1 : 1; return [lo - m, hi + m]; }
  const pad = (hi - lo) * 0.08;
  return [lo - pad, hi + pad];
}

/** y ranges for a scale mode. auto: left to the plot (fits the zoomed window). max: the whole run's extent, so zooming in
 *  on time keeps the scale (the finished-run form of the scope's "grow only"). fixed: the range at the moment it was
 *  chosen, kept in `held` (cleared when another mode is picked or the zoom is reset). */
export function scaleRanges(plans: PanePlan[], x: ArrayLike<number>, mode: AnScale, win: Range | null, held: Map<string, Range>, prefix: string,
  minMax?: (v: ArrayLike<number>, i0: number, i1: number) => Range, limits: Limits = {}): { yRange?: Range; y2Range?: Range }[] {
  const pick = (key: string, list: Series[]): Range | undefined => {
    if (mode === 'auto' || !list.length) return undefined;
    if (mode === 'manual') {
      const lim = limits[list[0].unit ?? ''];
      return limitedRange(needsAuto(lim) ? autoRangeOf(list, ...windowIdx(x, win), minMax) : null, lim);
    }
    const hk = prefix + key;
    if (mode === 'fixed' && held.has(hk)) return held.get(hk);
    const [i0, i1] = mode === 'max' ? [0, x.length] : windowIdx(x, win);
    const r = autoRangeOf(list, i0, i1, minMax) ?? undefined;
    if (r && mode === 'fixed') held.set(hk, r);
    return r;
  };
  return plans.map(p => ({ yRange: pick(p.key, p.series), ...(p.series2 ? { y2Range: pick(p.key2 ?? p.key + '2', p.series2) } : {}) }));
}

export type StatCol = 'max' | 'min' | 'avg' | 'rms' | 'pp' | 'freq' | 'duty';
/** Columns that mean something for the x axis: all of them against time; a spectrum, a Bode plot or a sweep keeps
 *  maximum, minimum and peak-to-peak (an RMS or duty of dB over frequency would mislead). */
export function statCols(xUnit: string, xLog: boolean): StatCol[] {
  return xUnit === 's' && !xLog ? ['max', 'min', 'avg', 'rms', 'pp', 'freq', 'duty'] : ['max', 'min', 'pp'];
}

/** Statistics of every plotted series over the visible window (null = the whole run). */
export function statRows(x: ArrayLike<number>, series: Series[], win: Range | null): { name: string; unit: string; color?: string; stats: TraceStats }[] {
  const [i0, i1] = windowIdx(x, win);
  return series.map(s => ({ name: s.name, unit: s.unit, color: s.color, stats: traceStats(x, s.values, i0, i1) }));
}
