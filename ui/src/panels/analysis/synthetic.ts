// Synthetic analysis results used until the real engine (AG1 via AG2 / AG4) is wired in shell/adapters.ts.
import { parseEng } from '@/shell/format';
import type { AnalysisKind, AnalysisResult, Params, Waves } from './types';

const num = (s: string | undefined, d: number) => { const v = parseEng(s ?? ''); return isFinite(v) ? v : d; };

/** Rectifier + LDO capture with enough points to exercise decimation. */
export function synthTran(stop: number, maxStep: number, rl = 220): Waves {
  const n = Math.max(1000, Math.min(2_000_000, Math.round(stop / Math.max(maxStep, 1e-9))));
  const t = new Float64Array(n), vin = new Float32Array(n), vrect = new Float32Array(n), vout = new Float32Array(n), ic = new Float32Array(n);
  const w = 2 * Math.PI * 50, C = 470e-6, dtt = stop / (n - 1);
  let vc = 0;
  for (let k = 0; k < n; k++) {
    const tt = k * dtt; t[k] = tt;
    const vs = 12 * Math.sin(w * tt);
    const peak = Math.abs(vs) - 1.4;
    const iload = vc / rl + Math.min(vc, 5) * 0.01;
    let i = -iload;
    if (peak > vc) i += (peak - vc) / 0.5;
    vc = Math.max(0, vc + (i / C) * dtt);
    vin[k] = vs; vrect[k] = vc; vout[k] = Math.min(5, Math.max(0, vc - 0.3)); ic[k] = i;
  }
  return { t, xUnit: 's', series: [
    { name: 'V in', unit: 'V', values: vin }, { name: 'V rect', unit: 'V', values: vrect },
    { name: 'V LDO', unit: 'V', values: vout }, { name: 'I C1', unit: 'A', values: ic },
  ] };
}

/** The spectrum's unit for a trace in `unit`: decibels of its own quantity (a current's spectrum is not in dBV). */
export const fftUnit = (unit: string | undefined) => (unit === 'A' ? 'dBA' : 'dBV');

export function fftMag(x: ArrayLike<number>, dt: number, windowName: string, points: number): Waves {
  let n = 1; while (n < points) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  const m = x.length;
  let wsum = 0;
  for (let k = 0; k < n; k++) {
    const src = (k / (n - 1)) * (m - 1), i0 = Math.floor(src), fr = src - i0;
    const v = x[i0] * (1 - fr) + (x[Math.min(m - 1, i0 + 1)] ?? 0) * fr;
    const a = (2 * Math.PI * k) / (n - 1);
    const wv = windowName === 'hann' ? 0.5 - 0.5 * Math.cos(a) : windowName === 'blackman' ? 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a) : 1;
    re[k] = v * wv;
    wsum += wv;
  }
  // iterative radix-2
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j], ui = im[i + j];
        const vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci, vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ur + vr; im[i + j] = ui + vi; re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  const half = n / 2, sdt = (dt * (m - 1)) / (n - 1);
  const f = new Float64Array(half - 1), mag = new Float32Array(half - 1);
  for (let k = 1; k < half; k++) {
    f[k - 1] = k / (n * sdt);
    // amplitude: divided by the window's sum (its coherent gain times n), so a 1 V sine reads 0 dBV with every window
    mag[k - 1] = 20 * Math.log10(Math.max(1e-12, (2 * Math.hypot(re[k], im[k])) / (wsum || n)));
  }
  return { t: f, xUnit: 'Hz', xLog: true, series: [{ name: 'Magnitude', unit: 'dBV', values: mag }] };
}

/** Most points the spectrum of a transient transforms. */
export const FFT_CAP = 1 << 20;

/** Spectrum of a waveform sampled at times `t` (any spacing: the engines' transients take adaptive steps, from below a
 *  nanosecond at an edge to the maximum step elsewhere): resampled onto a uniform grid in time first, so a 1 kHz sine
 *  peaks at 1 kHz however unevenly it was sampled. `points` is a minimum: the grid has at least one point per sample
 *  (up to FFT_CAP), since a coarser grid folds what lies between its Nyquist frequency and the data's down as false
 *  peaks (a 400 kHz tone sampled every 1 us read 255 kHz on 65,536 points over 100 ms). Past FFT_CAP each point is the
 *  average of the waveform over its interval. */
export function fftOf(t: ArrayLike<number>, v: ArrayLike<number>, windowName: string, points: number): Waves {
  const m = t.length, t0 = Number(t[0]), t1 = Number(t[m - 1]);
  let n = 1; while (n < Math.min(FFT_CAP, Math.max(points, m))) n <<= 1;
  const dt = (t1 - t0) / (n - 1);
  const u = new Float64Array(n);
  const val = (k: number) => { const x = Number(v[k]); return isFinite(x) ? x : 0; };
  if (m > n) {
    // box average of the piecewise-linear waveform over [tk - dt/2, tk + dt/2], from its running integral
    const area = new Float64Array(m);
    for (let k = 1; k < m; k++) area[k] = area[k - 1] + (Number(t[k]) - Number(t[k - 1])) * (val(k) + val(k - 1)) / 2;
    let j = 0;
    const integral = (x: number) => {
      while (j < m - 2 && Number(t[j + 1]) < x) j++;
      const a = Number(t[j]), b = Number(t[j + 1]), f = b > a ? Math.max(0, Math.min(1, (x - a) / (b - a))) : 0;
      const vx = val(j) + (val(j + 1) - val(j)) * f;
      return area[j] + (x - a) * (val(j) + vx) / 2;
    };
    let lo = integral(t0);
    for (let k = 0; k < n; k++) {
      const a = Math.max(t0, t0 + (k - 0.5) * dt), b = Math.min(t1, t0 + (k + 0.5) * dt);
      const hi = integral(b);
      u[k] = b > a ? (hi - lo) / (b - a) : val(j);
      lo = hi;
    }
    return fftMag(u, dt, windowName, n);
  }
  let j = 0;
  for (let k = 0; k < n; k++) {
    const tk = t0 + k * dt;
    while (j < m - 2 && t[j + 1] < tk) j++;
    const a = Number(t[j]), b = Number(t[j + 1] ?? a);
    const f = b > a ? Math.max(0, Math.min(1, (tk - a) / (b - a))) : 0;
    const va = v[j], vb = v[Math.min(m - 1, j + 1)];
    u[k] = (isFinite(va) ? va : 0) * (1 - f) + (isFinite(vb) ? vb : 0) * f;
  }
  return fftMag(u, dt, windowName, n);
}

export function synthesize(kind: AnalysisKind, p: Params): AnalysisResult {
  const t0 = performance.now();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const done = (r: any): AnalysisResult => ({ ...r, elapsedMs: performance.now() - t0 });
  switch (kind) {
    case 'tran': return done({ kind, waves: synthTran(num(p.stop, 0.2), num(p.maxStep, 1e-6)) });
    case 'dc': {
      const a = num(p.start, 0), b = num(p.stop, 12), st = Math.max(num(p.step, 0.01), (b - a) / 1e6);
      const n = Math.max(2, Math.floor((b - a) / st) + 1);
      const t = new Float64Array(n), vo = new Float32Array(n), id = new Float32Array(n);
      for (let k = 0; k < n; k++) { const v = a + k * st; t[k] = v; vo[k] = Math.min(5, Math.max(0, v - 1.7)); id[k] = Math.max(0, v - 1.4) / 220; }
      return done({ kind, waves: { t, xUnit: 'V', series: [{ name: 'V LDO', unit: 'V', values: vo }, { name: 'I in', unit: 'A', values: id }] } });
    }
    case 'ac': {
      const f0 = num(p.fStart, 1), f1 = num(p.fStop, 1e6), ppd = Math.max(5, num(p.ppd, 50));
      const n = Math.max(2, Math.round(Math.log10(f1 / f0) * ppd) + 1);
      const f = new Float64Array(n), mag = new Float64Array(n), ph = new Float64Array(n);
      const fc = 1.6e3, q = 0.9;
      for (let k = 0; k < n; k++) {
        const fr = f0 * Math.pow(10, k / ppd); f[k] = fr;
        const x = fr / fc, re = 1 - x * x, im = x / q;
        mag[k] = -10 * Math.log10(re * re + im * im); ph[k] = (-Math.atan2(im, re) * 180) / Math.PI;
      }
      return done({ kind, bode: { f, series: [{ name: p.out || 'V(out)', magDb: mag, phaseDeg: ph }] } });
    }
    case 'op':
      return done({ kind, op: { rows: [
        { name: 'V(rect)', value: 9.62, unit: 'V' }, { name: 'V(ldo)', value: 5.0, unit: 'V' }, { name: 'V(led_a)', value: 3.17, unit: 'V' },
        { name: 'I(RL)', value: 0.0437, unit: 'A' }, { name: 'I(R3)', value: 0.05, unit: 'A' }, { name: 'I(LED1)', value: 0.0144, unit: 'A' },
        { name: 'P(U1)', value: 0.297, unit: 'W' },
      ] } });
    case 'step': {
      const vals = (p.values || '100, 220, 470').split(',').map(s => parseEng(s)).filter(isFinite).slice(0, 12);
      const base = synthTran(0.1, 2e-6);
      const series = vals.map(rl => ({ name: `${p.param || 'RL.r'} = ${rl}`, unit: 'V', values: synthTran(0.1, 2e-6, rl).series[1].values }));
      return done({ kind, waves: { t: base.t, xUnit: 's', series } });
    }
    case 'fft': {
      const w = synthTran(0.4, 2e-6);
      const s = w.series.find(x => x.name === p.signal) ?? w.series[0];
      const from = num(p.from, 0.1), dt = (w.t[1] as number) - (w.t[0] as number), i0 = Math.min(w.t.length - 2, Math.floor(from / dt));
      const vals = Array.isArray(s.values) ? s.values.slice(i0) : s.values.subarray(i0);
      return done({ kind, waves: fftMag(vals, dt, p.window || 'hann', num(p.points, 65536)) });
    }
    // (a tolerance analysis has no preview: it needs the engine)
    case 'tol': case 'fail': case 'derate': return done({ kind: 'op', op: { rows: [] } });
    // (nor noise and pole-zero: an empty table)
    case 'noise': case 'pz': case 'loop': case 'thd': case 'tf': case 'sens': return done({ kind: 'op', op: { rows: [] } });
  }
}
