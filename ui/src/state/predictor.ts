// The Newton predictor (Simulate > Newton predictor, and the Transient tab of Simulation setup): each time step of a
// Simulate transient starts its Newton solve from the last accepted point extrapolated along the last step (ngspice
// MODEINITPRED) instead of from the last accepted point itself. Fewer iterations per step, so faster, but the results
// are no longer bit-identical to the exact run. Off by default (owner's rule: any trade of accuracy for speed is
// opt-in and said on the run). Remembered per viewer (localStorage bs.prefs). `bspice verify` never uses it.
import { signal } from '@preact/signals';
import { rememberPref } from './ui';

export const predictorOn = signal(false);
rememberPref('predictor', predictorOn, v => typeof v === 'boolean');

/** What the predictor did in measurement (agent report .claude/agent-reports/c1-predictor.md, 2026-11-13): 92 circuits
 *  (the 90 timing cases of the speed work and two big boards), each run exact and predicted on the native engine, 7
 *  alternating runs. `speedup`: the median of exact / predicted time, `best`: the largest, `board`: a 578-part board.
 *  `maxDiff` / `typDiff`: the largest and the median per-signal RMS difference to the exact run over the whole run,
 *  relative to the signal's swing. `pointMax`: the largest single-point difference (a switching edge moved by a
 *  fraction of a step). `finalMax`: the largest difference of a final value. Measure again when the engine changes. */
export const PREDICTOR_MEASURED = { speedup: 1.0, best: 1.55, board: 1.14, maxDiff: 0.058, typDiff: 2.3e-8, pointMax: 0.94, finalMax: 0.0079 };
export type PredictorMeasured = typeof PREDICTOR_MEASURED;

const pct = (x: number) => (x < 1e-5 ? 'under 0.001 %' : x >= 0.01 ? `${(x * 100).toFixed(0)} %` : x >= 0.001 ? `${(x * 100).toFixed(1)} %` : `${(x * 100).toPrecision(1)} %`);
const times = (x: number) => `${x.toFixed(2).replace(/0$/, '').replace(/\.0$/, '')}x`;

/** How much faster, in words: "about 1.2x faster", or "not faster on most circuits (up to 1.55x)". */
function speedWords(m: PredictorMeasured): string {
  return m.speedup >= 1.05 ? `about ${times(m.speedup)} faster` : `not faster on most circuits (up to ${times(m.best)})`;
}

/** The one line a run made with the predictor shows. */
export function predictorNote(m: PredictorMeasured = PREDICTOR_MEASURED): string {
  return `Newton predictor on: ${speedWords(m)}, results differ from the exact run by up to ${pct(m.maxDiff)} (typically ${pct(m.typDiff)})`;
}

/** The longer text behind the note (its tooltip, the notes of the run and the setup row). */
export function predictorDetail(m: PredictorMeasured = PREDICTOR_MEASURED): string {
  return `Each time step starts its Newton solve from a point extrapolated from the last two steps instead of from the last solution. Measured on 92 circuits: ${times(m.speedup)} the speed in the median, ${times(m.board)} on a 578-part board, at most ${times(m.best)}. Signals differ from the exact run by up to ${pct(m.maxDiff)} of their swing over the run (typically ${pct(m.typDiff)}), final values by up to ${pct(m.finalMax)}. Near fast switching edges single points can differ by up to ${pct(m.pointMax)} because an edge moves by a fraction of a step, and in switching converters the cycle count can differ. A step whose predicted start fails runs again from the exact start. Turn it off for results identical to the exact run.`;
}
