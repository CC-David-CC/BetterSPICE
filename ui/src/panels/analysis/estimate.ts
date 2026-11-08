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

/** Total time projected from the share of the run done after `elapsedS` seconds (null until there is something to go on). */
export function projectFromProgress(elapsedS: number, fraction: number): number | null {
  if (!(elapsedS >= 2) || !(fraction > 0.01) || fraction > 1) return null;
  return elapsedS / fraction;
}

export interface Offer {
  method: 'gear';
  maxStep: number;
  seconds: number;
  /** the drawbacks, shown before the choice, one plain sentence each */
  drawbacks: string[];
}

/** The faster choice for a trapezoidal run: Gear with a maximum step four times larger. Null when the run is already on
 *  Gear or backward Euler (nothing faster to offer that keeps the method). */
export function fasterOffer(method: string, maxStep: number, seconds: number): Offer | null {
  if (method !== 'trap') return null;
  return {
    method: 'gear',
    maxStep: maxStep * 4,
    seconds: seconds / 4,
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
