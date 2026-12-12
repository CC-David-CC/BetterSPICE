// The `simulate` summary an agent reads with a window connected: the same keys as the headless one
// (crates/bs-cli/src/mcp.rs sim_summary_for). Pure: the engine's result JSON in, the summary out.
// ui/tests/sim-summary-shape.test.mjs and crates/bs-cli/tests/sim_summary.rs hold both to one shape file.

type Json = any;

/** Series stats. With a transient's time axis the mean and RMS are time-weighted (trapezoids between samples). */
export function stats(v: number[], t?: number[]) {
  if (!v.length) return null;
  let mn = Infinity, mx = -Infinity, s = 0, q = 0;
  for (const x of v) { mn = Math.min(mn, x); mx = Math.max(mx, x); s += x; q += x * x; }
  let mean = s / v.length, rms = Math.sqrt(q / v.length);
  // the engine's steps are uneven, crowded at edges: the plain mean of the samples reads a 30 % duty square as 4 V
  // instead of 3 V (as the report and Analysis view fixed)
  if (t && t.length === v.length && t.length > 1) {
    let span = 0, ws = 0, wq = 0;
    for (let k = 1; k < v.length; k++) {
      const dt = t[k] - t[k - 1];
      if (dt > 0 && isFinite(v[k]) && isFinite(v[k - 1])) { span += dt; ws += dt * (v[k] + v[k - 1]) / 2; wq += dt * (v[k] * v[k] + v[k - 1] * v[k - 1]) / 2; }
    }
    if (span > 0) { mean = ws / span; rms = Math.sqrt(wq / span); }
  }
  return { min: mn, max: mx, mean, rms, pp: mx - mn, final: v[v.length - 1], points: v.length };
}

/** Each signal's stats (an AC sweep's in dB), an op's node voltages, a table's rows. */
export function measure(r: Json, names?: string[]) {
  const want = names?.map(n => n.toLowerCase());
  const out: Record<string, Json> = {};
  if (Array.isArray(r?.series)) {
    for (const s of r.series) {
      if (want && !want.includes(String(s.name).toLowerCase())) continue;
      // missing points (null) are left out, as the headless summary does
      out[s.name] = stats(present(s.values ?? s.mag_db), r.analysis === 'tran' && s.values ? present(r.t) : undefined);
    }
  } else if (Array.isArray(r?.net_names)) {
    r.net_names.forEach((n: string, i: number) => { out[`V(${n})`] = r.node_v[i]; });
  } else if (Array.isArray(r?.rows)) {
    for (const x of r.rows) if (!want || want.includes(String(x.name).toLowerCase())) out[x.name] = x.value;
  }
  return out;
}

const arr = (x: Json): number[] => (x == null ? [] : Array.isArray(x) ? x : Array.from(x as ArrayLike<number>)).map((v: Json) => (typeof v === 'number' ? v : NaN));
/** The half-power drop in dB (10 log10 2): the -3 dB point. */
export const HALF_POWER_DB = 3.0103;
const present = (x: Json): number[] => arr(x).filter(v => !Number.isNaN(v));
const num = (x: number) => (isFinite(x) ? x : null);

/** The op's currents: every two-pin part's (a voltage source's too), into its first pin, as `I(id)`. */
export function opCurrents(r: Json): Record<string, Json> | null {
  if (r?.currents && typeof r.currents === 'object' && Object.keys(r.currents).length) return { ...r.currents };
  if (!Array.isArray(r?.part_ids) || !Array.isArray(r?.pin_i)) return null;
  const out: Record<string, Json> = {};
  r.part_ids.forEach((id: string, k: number) => { const p = r.pin_i[k]; if (Array.isArray(p) && p.length === 2) out[`I(${id})`] = p[0]; });
  return Object.keys(out).length ? out : null;
}

/** AC: a 0 V signal (every point at the -300 dB floor) becomes "0 V, no AC". Every other signal gets its gain at the
 *  lowest frequency, the -3 dB frequency below that, the phase there, the peak with its frequency, the end phases. */
export function acDetails(r: Json, m: Record<string, Json>) {
  const f = arr(r.f);
  for (const s of r.series ?? []) {
    const name = String(s.name);
    if (!(name in m)) continue;
    const db = arr(s.mag_db), ph = arr(s.phase_deg);
    if (!db.some(v => isFinite(v) && v > -290)) { m[name] = name.startsWith('I(') ? '0 A, no AC' : '0 V, no AC'; continue; }
    const pts: [number, number, number][] = [];
    for (let k = 0; k < Math.min(db.length, f.length); k++) if (isFinite(db[k]) && isFinite(f[k])) pts.push([f[k], db[k], k < ph.length ? ph[k] : NaN]);
    if (!pts.length || !m[name] || typeof m[name] !== 'object') continue;
    const first = pts[0], last = pts[pts.length - 1], low = first[1];
    let peak = first;
    for (const p of pts) if (p[1] > peak[1]) peak = p;
    // the -3 dB point as the bw3db measurement finds it (panels/measure/measure.ts, bs-engine measure.rs f3db_log):
    // the first fall through low - 3.0103 dB between two points in log f and dB, the phase there linear in log f
    let f3: number | null = null, ph3: number | null = null;
    const level = low - HALF_POWER_DB;
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      if (a[1] > level && b[1] <= level) {
        const u = b[1] !== a[1] ? (level - a[1]) / (b[1] - a[1]) : 0;
        const la = Math.log10(Math.max(a[0], 1e-30)), lb = Math.log10(Math.max(b[0], 1e-30)), lc = la + u * (lb - la);
        f3 = Math.pow(10, lc);
        const p = lb > la ? a[2] + (b[2] - a[2]) * (lc - la) / (lb - la) : b[2];
        ph3 = isFinite(p) ? p : null;
        break;
      }
    }
    Object.assign(m[name], { lowDb: num(low), f3dB: f3, phaseAtF3dB: ph3, peakDb: num(peak[1]), fPeak: num(peak[0]), phaseFirst: num(first[2]), phaseLast: num(last[2]) });
  }
}

/** Transient: each signal's `settled` block from `from` (default the last 10 % of the run) to the end. */
export function settledBlocks(r: Json, m: Record<string, Json>, from?: number) {
  const t = arr(r.t);
  const t0 = t.find(x => isFinite(x)), t1 = [...t].reverse().find(x => isFinite(x));
  if (t0 === undefined || t1 === undefined) return;
  const start0 = from !== undefined && isFinite(from) ? from : t1 - 0.1 * (t1 - t0);
  let start = t.findIndex(x => x >= start0);
  if (start < 0) start = t.length;
  for (const s of r.series ?? []) {
    const e = m[s.name];
    if (!e || typeof e !== 'object') continue;
    const v = arr(s.values), ts: number[] = [], vs: number[] = [];
    for (let k = start; k < Math.min(v.length, t.length); k++) if (isFinite(t[k]) && isFinite(v[k])) { ts.push(t[k]); vs.push(v[k]); }
    const b = stats(vs, ts);
    e.settled = b ? { from: start0, mean: b.mean, pp: b.pp, min: b.min, max: b.max } : null;
  }
}

/** bs_engine::diag::eng: "10 ms", "1.5 kV". */
export function engText(v: number, unit: string): string {
  if (!isFinite(v)) return `${v} ${unit}`;
  const a = Math.abs(v);
  if (a === 0) return `0 ${unit}`;
  if (a < 1e-15) return `${v.toExponential(2)} ${unit}`;
  if (a >= 1e15) return `${v.toExponential(3)} ${unit}`;
  for (const [m, p] of [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']] as [number, string][]) {
    if (a >= m * 0.9995) return `${(v / m).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} ${p}${unit}`;
  }
  return `${v} ${unit}`;
}

export interface SummaryOpts {
  /** where a transient's settled block starts */
  settle?: number;
  /** the stop time the call gave */
  stop?: number;
  /** the circuit's own `sim.simulate.stop` */
  ownStop?: number;
  /** the engine's netMap `netPins`: each unlabelled net by its parts' pins */
  netPins?: Record<string, string>;
}

/** True when the run names an unlabelled net (`N@x,y`): only then is the net map worth asking for. */
export function namesUnlabelled(r: Json): boolean {
  return runNets(r).some(n => (n.split('/').pop() ?? '').startsWith('N@'));
}

function runNets(r: Json): string[] {
  if (Array.isArray(r?.net_names)) return r.net_names.map(String);
  if (Array.isArray(r?.series)) return r.series.map((s: Json) => /^V\((.*)\)$/.exec(String(s.name))?.[1]).filter((x: string | undefined): x is string => !!x);
  return [];
}

/** The summary of an op, tran, ac or dc result. */
export function simSummary(r: Json, o: SummaryOpts = {}): Json {
  const out: Json = { analysis: r?.analysis ?? null };
  if (Array.isArray(r?.net_names) && Array.isArray(r?.node_v)) {
    const nv: Record<string, Json> = {};
    r.net_names.forEach((n: string, i: number) => { nv[`V(${n})`] = r.node_v[i]; });
    out.nodeVoltages = nv;
    const c = opCurrents(r);
    if (c) out.currents = c;
  }
  if (Array.isArray(r?.series)) {
    out.signals = r.series.map((s: Json) => s.name);
    out.points = (r.t ?? r.f ?? []).length;
    out.measurements = measure(r);
    if (r.analysis === 'ac') { acDetails(r, out.measurements); out.unit = 'dB, phase in degrees, f in Hz'; }
    if (r.analysis === 'tran') settledBlocks(r, out.measurements, o.settle);
  }
  if (r?.diags) out.diags = r.diags;
  if (r?.analysis === 'tran' && o.stop !== undefined && o.ownStop !== undefined && isFinite(o.stop) && isFinite(o.ownStop) && o.stop < o.ownStop * (1 - 1e-9)) {
    out.note = `The circuit's own stop time is ${engText(o.ownStop, 's')}.`;
  }
  if (o.netPins) {
    const named = new Set(runNets(r));
    const nn: Record<string, string> = {};
    for (const [k, v] of Object.entries(o.netPins)) if (named.has(k)) nn[k] = v;
    if (Object.keys(nn).length) out.netNames = nn;
  }
  return out;
}
