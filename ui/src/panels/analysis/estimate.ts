// How long a transient will take, and the faster choice to offer when it is long. Pure functions (no state, no DOM) so a
// test can check them (ui/tests/estimate.test.mjs).
//
// The estimate is a lower bound: the number of steps is the stop time over the maximum step, because the solver never
// takes a step longer than that (it takes shorter ones near edges). The cost of a step is measured when the live view has
// run (microseconds per step), else guessed from the part count. Early in the run the projection from the progress made
// replaces it.

/** A run longer than this (seconds) gets the notice. */
export const LONG_RUN_S = 30;

export interface Estimate { steps: number; seconds: number; /** where the cost of a step came from */ basis: 'measured' | 'part count' }

/** Estimated run time of a transient: at least `stop / maxStep` steps, `usPerStep` microseconds each (0 or less: unknown). */
export function estimateRun(stop: number, maxStep: number, parts: number, usPerStep: number): Estimate | null {
  if (!(stop > 0) || !(maxStep > 0) || !isFinite(stop) || !isFinite(maxStep)) return null;
  const steps = stop / maxStep;
  const measured = usPerStep > 0 && isFinite(usPerStep);
  // about 3 us for a small circuit and 0.6 us more per part, the order the WASM engine measures
  const us = measured ? usPerStep : 3 + 0.6 * Math.max(1, parts);
  return { steps, seconds: (steps * us) / 1e6, basis: measured ? 'measured' : 'part count' };
}

/** Total time projected from the share of the run done after `elapsedS` seconds (null until there is something to go on).
 *  The average speed of the whole run so far: right for a run whose speed holds, far too short for one that slows down
 *  (a switching circuit's start-up is fast). A run in flight uses [projectRest] on its recent progress instead. */
export function projectFromProgress(elapsedS: number, fraction: number): number | null {
  if (!(elapsedS >= 2) || !(fraction > 0.01) || fraction > 1) return null;
  return elapsedS / fraction;
}

/** One poll of a run in flight: `t` seconds since it started, `f` the share done (0 to 1), `q` the quantity to project
 *  (the elapsed seconds themselves for the run time, the points made so far for an ngspice run's size). */
export interface ProgressSample { t: number; f: number; q: number }
/** The whole run's `q`, projected from its recent progress. `lowerBound`: the recent part costs clearly more per share
 *  of the run than the part before it (the run is slowing down, or making more points as it goes), so the end can cost
 *  more again and the figure is said as "at least". */
export interface Projection { total: number; lowerBound: boolean }
/** The recent progress: the last quarter of the run so far, at least this many seconds. */
export const RECENT_S = 3;
/** Recent cost per share of the run over this many times the cost before it: still rising. */
export const RISING = 1.5;

/** The latest sample at or before time `t` (index), -1 when there is none. */
function before(s: ProgressSample[], t: number): number {
  for (let i = s.length - 1; i >= 0; i--) if (s[i].t <= t) return i;
  return -1;
}

/** The whole run's `q` from the cost per share of the run over the recent window ([RECENT_S], or the last quarter of the
 *  run so far when that is longer): `q` now plus the share left at that cost. A run that started fast (the mains flyback
 *  example: 15 % in its first 2 s, then 0.1 % a second) is projected at the speed it runs at now, not at the average
 *  that its start-up flattered, and the projection moves as the run goes. Null until 2 s and 1 % have passed.
 *  The flyback in the app (870 s): at least 3 min at 6 s, at least 11 min at 10 s, then 10 to 15 min (the average said
 *  35 s at 6 s and 4 min at 60 s). Its points: at least 3.6 million at 20 s, 4.1 million at 60 s, 4.8 million at 120 s
 *  (4.95 million made, the average said 0.65, 1.4 and 2.3 million). */
export function projectRest(s: ProgressSample[]): Projection | null {
  const n = s.length;
  if (!n) return null;
  const z = s[n - 1];
  if (!(z.t >= 2) || !(z.f > 0.01) || z.f > 1) return null;
  if (z.f >= 1) return { total: z.q, lowerBound: false };
  const w = Math.max(RECENT_S, z.t / 4);
  const i = before(s, z.t - w);
  // younger than the window (or no progress over it): from the first poll on, and too early to know whether it holds
  if (i < 0 || !(z.f > s[i].f)) {
    const lo = i < 0 && z.f > s[0].f && z.t - s[0].t >= 1 ? s[0] : null;
    const per = lo ? (z.q - lo.q) / (z.f - lo.f) : i >= 0 ? NaN : z.q / z.f;
    // stalled for a whole window: what it took so far is the least it takes
    if (!isFinite(per)) return { total: z.q, lowerBound: true };
    return { total: z.q + (1 - z.f) * per, lowerBound: true };
  }
  const a = s[i];
  const per = (z.q - a.q) / (z.f - a.f);
  // the window before: from the sample a window earlier, else from the start of the run
  const j = before(s, a.t - w);
  const b = j >= 0 ? s[j] : { f: 0, q: 0 };
  const perBefore = a.f > b.f ? (a.q - b.q) / (a.f - b.f) : NaN;
  const rising = !(perBefore > 0) || per > RISING * perBefore;
  return { total: z.q + (1 - z.f) * per, lowerBound: rising };
}

export interface Offer {
  method: 'gear';
  maxStep: number;
  /** what it saves, in words: no time is promised, the steps a switching circuit takes at its edges stay */
  saves: string;
  /** the drawbacks, shown before the choice, one plain sentence each */
  drawbacks: string[];
}

/** The faster choice for a trapezoidal run: Gear with a maximum step four times larger. Null when the run is already on
 *  Gear or backward Euler (nothing faster to offer that keeps the method). It cuts the steps the maximum step sets to a
 *  quarter at most: a switching circuit takes most of its steps at its edges, and those stay, so it gives no time (the
 *  mains flyback example: 90,000 steps from its setup, 4.95 million made). */
export function fasterOffer(method: string, maxStep: number): Offer | null {
  if (method !== 'trap') return null;
  return {
    method: 'gear',
    maxStep: maxStep * 4,
    saves: 'It takes up to 4 times fewer steps where the maximum step sets them. A switching circuit takes most of its steps at its edges, and those stay, so it can save much less.',
    drawbacks: [
      'Gear is less accurate than the trapezoidal rule and damps real ringing.',
      'A maximum step four times larger can miss a pulse or a ripple shorter than the new step.',
    ],
  };
}

/** "45 s", "2 min", "1.5 h". */
export function fmtDuration(s: number): string {
  if (!isFinite(s)) return 'a long time';
  if (s < 90) return `${Math.max(1, Math.round(s))} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}
