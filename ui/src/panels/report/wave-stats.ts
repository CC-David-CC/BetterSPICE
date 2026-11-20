// Statistics of one report waveform: pure, so a plain node test can load it.
import { traceStats } from '@/panels/scope/trace-stats';

export interface WaveStats { min: number; max: number; mean: number; rms: number; pp: number; freq: number; rise: number; ripple: number }

/** Mean and RMS are time-weighted (traceStats): the engines take uneven steps, crowded at edges, and a plain mean of the
 *  samples read 6.03 V for a switch node that averages 5.00 V (a report of a buck regulator). */
export function waveStats(t: ArrayLike<number>, v: ArrayLike<number>): WaveStats {
  const n = v.length;
  const ts = traceStats(t, v);
  const { min, max, avg: mean, rms, pp, freq } = ts;
  // 10-90 % rise time of the first rising edge: the two crossings are interpolated between samples (a step of 10 us on a
  // 1 us edge read 883 ns for an 800 ns rise when the sample times were taken as they are)
  const lo = min + 0.1 * (max - min), hi = min + 0.9 * (max - min);
  const crossAt = (i: number, lvl: number) => { const a = v[i - 1], b = v[i]; return b > a ? t[i - 1] + (t[i] - t[i - 1]) * (lvl - a) / (b - a) : t[i]; };
  let tLo = NaN, rise = NaN;
  for (let i = 1; i < n; i++) {
    if (isNaN(tLo)) { if (v[i - 1] < lo && v[i] >= lo) tLo = crossAt(i, lo); else continue; }
    if (v[i] >= hi) { rise = (v[i - 1] < hi ? crossAt(i, hi) : t[i]) - tLo; break; }
    if (v[i] < lo) tLo = NaN;
  }
  // ripple: peak-to-peak over the last 20 % of the run's TIME (steady state). The samples are crowded at edges, so the last
  // fifth of the sample count is not the last fifth of the run
  let rmin = Infinity, rmax = -Infinity;
  const t0 = n ? Number(t[0]) : 0, tw = n ? t0 + 0.8 * (Number(t[n - 1]) - t0) : 0;
  for (let i = 0; i < n; i++) { if (Number(t[i]) < tw) continue; const x = v[i]; if (!isFinite(x)) continue; if (x < rmin) rmin = x; if (x > rmax) rmax = x; }
  return { min, max, mean, rms, pp, freq, rise, ripple: rmax - rmin };
}
