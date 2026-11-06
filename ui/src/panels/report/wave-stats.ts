// Statistics of one report waveform: pure, so a plain node test can load it.
import { traceStats } from '@/panels/scope/trace-stats';

export interface WaveStats { min: number; max: number; mean: number; rms: number; pp: number; freq: number; rise: number; ripple: number }

/** Mean and RMS are time-weighted (traceStats): the engines take uneven steps, crowded at edges, and a plain mean of the
 *  samples read 6.03 V for a switch node that averages 5.00 V (a report of a buck regulator). */
export function waveStats(t: ArrayLike<number>, v: ArrayLike<number>): WaveStats {
  const n = v.length;
  const ts = traceStats(t, v);
  const { min, max, avg: mean, rms, pp, freq } = ts;
  // 10-90 % rise time of the first rising edge
  const lo = min + 0.1 * (max - min), hi = min + 0.9 * (max - min);
  let i10 = -1, rise = NaN;
  for (let i = 0; i < n; i++) { if (i10 < 0 && v[i] >= lo) i10 = i; if (i10 >= 0 && v[i] >= hi) { rise = t[i] - t[i10]; break; } }
  // ripple: peak-to-peak over the last 20 % of the run (steady state)
  let rmin = Infinity, rmax = -Infinity;
  for (let i = Math.floor(n * 0.8); i < n; i++) { const x = v[i]; if (!isFinite(x)) continue; if (x < rmin) rmin = x; if (x > rmax) rmax = x; }
  return { min, max, mean, rms, pp, freq, rise, ripple: rmax - rmin };
}
