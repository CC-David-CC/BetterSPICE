// How big an ngspice transient is heading to be (desktop app). ngspice adds a point at every switching edge, so its points
// are not known before the run: the mains flyback example made 4.95 million where its stop time over its maximum step gives
// 90,000. While the run goes, bs_ngspice projects the whole run from the points so far (simulate_progress `memory`, from
// 3 % of the run on), and the run stops with E_MEMORY when that heads over the memory limit. This module turns the
// projection into the run notice's warning, and words the pre-run count honestly: a lower bound until a run of the
// circuit has measured how many points it really makes. No imports, so node --test runs it (ui/tests/run-memory.test.mjs).
import type { SimMemory } from '../../agent/desktop';

/** Where an ngspice transient is heading, when that is big. */
export interface MemoryWarning {
  /** points so far, and signals saved (the time axis not counted) */ points: number; signals: number;
  /** points of the whole run at this rate */ projected: number;
  /** bytes of the whole result, and of memory while it comes in */ bytes: number; need: number;
  /** the memory limit the run stops at (null: none known) and where it comes from */ limit: number | null; from: string;
  /** the setup's own count, stop / max step, and how many times that the run is heading for */ setupSteps: number; times: number;
  /** the projection is over the limit: the run is stopping */ over: boolean;
}

/** The warning for a run heading for a big result, or null. Big: the whole result over `budget` values (the size the
 *  pre-run notice asks about, ALL_BUDGET) or its memory need over half the limit. `factor`: bytes of memory per byte of
 *  result when the progress does not give the need (MEM_FACTOR). */
export function memoryWarning(m: SimMemory | null | undefined, setupSteps: number, budget: number, factor: number): MemoryWarning | null {
  const projected = m?.projected_points;
  if (!m || projected === undefined || !(projected > 0) || !isFinite(projected)) return null;
  const bytes = m.projected_bytes ?? projected * (m.signals + 1) * 8;
  const need = m.projected_need ?? bytes * factor;
  const limit = m.limit ?? null;
  if (!(projected * m.signals > budget || (limit !== null && need > limit / 2))) return null;
  return { points: m.points, signals: m.signals, projected, bytes, need, limit, from: m.limit_from ?? '', setupSteps, times: setupSteps > 0 ? projected / setupSteps : NaN, over: limit !== null && need > limit };
}

/** 2.7 GB, 240 MB, 12 kB */
export const fmtBytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);
/** 4.9 million, 90,000 */
export const fmtCount = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : Math.round(n).toLocaleString('en-US'));

/** The warning's two lines, in words. */
export function memoryWarningText(w: MemoryWarning): { head: string; detail: string } {
  const times = isFinite(w.times) && w.times >= 1.5 ? `, ${Math.round(w.times)} times the ${fmtCount(w.setupSteps)} steps its stop time over its maximum step gives` : '';
  const head = `This run is heading for about ${fmtCount(w.projected)} points of ${w.signals} signals${times}.`;
  const limit = w.limit === null ? '' : w.over
    ? ` That is over the limit of ${fmtBytes(w.limit)} (${w.from}), so the run stops now and keeps nothing.`
    : ` The limit is ${fmtBytes(w.limit)} (${w.from}). If the run heads over it, it stops and keeps nothing.`;
  return { head, detail: `That is about ${fmtBytes(w.bytes)} of results and ${fmtBytes(w.need)} of memory while they come in.${limit} ngspice adds a point at every switching edge, so the setup alone cannot tell.` };
}

/** The pre-run count of an ngspice transient: stop / max step, times the points per step this circuit's last run made
 *  (`ratio`, measured) when there is one. Without one the count is a lower bound: a switching circuit makes far more. */
export function preRunPoints(steps: number, ngspice: boolean, ratio?: number): { steps: number; lowerBound: boolean; ratio?: number } {
  if (!ngspice) return { steps, lowerBound: false };
  if (ratio !== undefined && ratio > 0 && isFinite(ratio)) return { steps: steps * Math.max(1, ratio), lowerBound: false, ratio };
  return { steps, lowerBound: true };
}
