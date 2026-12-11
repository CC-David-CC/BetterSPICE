// Noise and pole-zero analyses: setup defaults, the run (bs-engine through the WASM pool in the browser, the native
// engine in the desktop app, which runs a circuit with vendor models in ngspice), the engine's result in the views'
// shapes, and the noise integrated over a band (the engine's rule: a power law between two points, ngspice Nintegrate).
import { parseEng } from '@/shell/format';
import { defaults } from './fields';
import type { AnalysisResult, NoiseData, Params, PzData, PzRoot } from './types';

const EMPTY = { t: new Float64Array(0), series: [] };

/** A net the output defaults to: a label named OUT / VOUT / OUTPUT (any case), else the first label. */
function outNet(d: { labels?: { name: string }[]; globals?: { name: string }[] }): string {
  const names = [...(d.labels ?? []), ...(d.globals ?? [])].map(l => l.name).filter(n => n && !n.startsWith('~') && !/\[/.test(n));
  return names.find(n => /^v?out(put)?$/i.test(n)) ?? names.find(n => /out/i.test(n)) ?? '';
}

/** Setup defaults of the noise / pole-zero tab: the AC tab's source and output node (or a net named OUT). */
export function noiseDefaults(kind: 'noise' | 'pz' | 'tf', d: { labels?: { name: string }[]; globals?: { name: string }[] }, ac: Params): Params {
  const p = { ...defaults(kind) };
  if (ac.source) p.source = ac.source;
  p.out = (ac.out ?? '').trim() || outNet(d);
  return p;
}

const f64 = (a: unknown) => Float64Array.from((Array.isArray(a) ? a : []).map(v => (typeof v === 'number' ? v : NaN)));

/** bs_engine::noise::NoiseResult (snake_case JSON) -> NoiseData. */
export function noiseFromJson(r: any): NoiseData {
  return {
    f: f64(r.f), output: String(r.output ?? ''), source: String(r.source ?? ''), inputUnit: r.input_unit === 'A' ? 'A' : 'V',
    onoise: f64(r.onoise), inoise: f64(r.inoise), gain: f64(r.gain), onoiseTotal: Number(r.onoise_total), inoiseTotal: Number(r.inoise_total),
    parts: (Array.isArray(r.contribs) ? r.contribs : []).map((c: any) => ({
      name: String(c.part), type: String(c.type ?? ''), density: f64(c.density), total: Number(c.total), totalIn: Number(c.total_in ?? NaN),
      sources: (Array.isArray(c.sources) ? c.sources : []).map((g: any) => ({ name: String(g.name), density: f64(g.density), total: Number(g.total) })),
    })),
    noiseless: Array.isArray(r.noiseless) ? r.noiseless.map(String) : [],
    ...(r.engine ? { engine: String(r.engine) } : {}),
  };
}

const root = (x: any): PzRoot => ({ re: Number(x.re), im: Number(x.im), f: Number(x.f), q: x.q === undefined || x.q === null ? null : Number(x.q) });

/** bs_engine::pz::PzResult -> PzData. */
export function pzFromJson(r: any): PzData {
  return {
    output: String(r.output ?? ''), source: String(r.source ?? ''), transfer: String(r.transfer ?? ''),
    poles: (r.poles ?? []).map(root), zeros: (r.zeros ?? []).map(root),
    gain: typeof r.gain === 'number' ? r.gain : null, dcGain: typeof r.dc_gain === 'number' ? r.dc_gain : null,
    check: typeof r.check === 'number' ? r.check : null, ...(r.engine ? { engine: String(r.engine) } : {}),
  };
}

/** ngspice noisean.c Nintegrate: the integral of a density (per Hz) over [f0, f1], a power law between n0 and n1. */
export function integrateStep(n0: number, n1: number, f0: number, f1: number): number {
  const lo = (v: number) => Math.log(Math.max(v, 1e-38));
  const lf0 = Math.log(f0), lf1 = Math.log(f1), del = lf1 - lf0;
  if (!(del > 0)) return 0;
  let e = (lo(n1) - lo(n0)) / del;
  if (Math.abs(e) < 1e-10) return n1 * (f1 - f0);
  const a = Math.exp(lo(n1) - e * lf1);
  e += 1;
  return Math.abs(e) < 1e-10 ? a * del : (a * (Math.exp(e * lf1) - Math.exp(e * lf0))) / e;
}

/** RMS of a density given in units/√Hz over the band [f1, f2] (clipped to the sweep; the band's ends interpolated as a
 *  power law, so a band between two points is exact for 1/f and white noise). */
export function bandRms(f: ArrayLike<number>, dens: ArrayLike<number>, f1: number, f2: number): number {
  const n = Math.min(f.length, dens.length);
  if (n < 2) return NaN;
  const lo = Math.max(f1, f[0]), hi = Math.min(f2, f[n - 1]);
  if (!(hi > lo)) return 0;
  const at = (x: number) => {
    let i = 1; while (i < n - 1 && f[i] < x) i++;
    const a = dens[i - 1] ** 2, b = dens[i] ** 2;
    const t = Math.log(x / f[i - 1]) / Math.log(f[i] / f[i - 1]);
    return a > 0 && b > 0 ? Math.exp(Math.log(a) + t * (Math.log(b) - Math.log(a))) : a + t * (b - a);
  };
  let sum = 0, px = lo, pv = at(lo);
  for (let i = 0; i < n; i++) {
    if (f[i] <= lo) continue;
    if (f[i] >= hi) break;
    const v = dens[i] ** 2;
    sum += integrateStep(pv, v, px, f[i]);
    px = f[i]; pv = v;
  }
  sum += integrateStep(pv, at(hi), px, hi);
  return Math.sqrt(sum);
}

/** Run a noise or pole-zero analysis. `wasm(call, args)` runs the WASM engine (the analysis pool), `native(kind, args)`
 *  the desktop app's (null in the browser). */
export async function runNoisePz(kind: 'noise' | 'pz' | 'tf', p: Params, d: { parts: { id: string; type: string }[] }, json: string,
  wasm: (call: 'noise' | 'pz' | 'tf', args: unknown[]) => Promise<any>, native: null | ((kind: string, args: Record<string, unknown>) => Promise<any>)): Promise<AnalysisResult> {
  const t0 = performance.now();
  const n = (s: string | undefined, def: number) => { const v = parseEng(s ?? ''); return isFinite(v) ? v : def; };
  const out = (p.out ?? '').trim();
  if (!out) throw new Error(`The ${kind === 'noise' ? 'noise' : kind === 'tf' ? 'transfer function' : 'pole-zero'} analysis needs an output node: name the output net in the setup (F6), for example OUT.`);
  const sources = d.parts.filter(x => /^(vdc|vsin|vpulse|vpwl|vfunc|vsquare|idc|isin|ifunc|battery)$/.test(x.type));
  const want = (p.source ?? '').trim();
  const named = want ? d.parts.find(x => x.id === want) ?? d.parts.find(x => x.id.toLowerCase() === want.toLowerCase()) : sources[0];
  if (!named) throw new Error(want ? `There is no part ${want} in this circuit for the input source. Sources: ${sources.map(x => x.id).join(', ') || 'none'}. Fix it in the setup (F6).` : 'The circuit has no voltage or current source for the input. Add one or name it in the setup (F6).');
  const f1 = n(p.fStart, 1), f2 = n(p.fStop, 1e6), ppd = Math.max(1, Math.round(n(p.ppd, 20)));
  const r = native
    ? await native(kind, kind === 'noise' ? { output: out, source: named.id, fStart: f1, fStop: f2, ptsPerDec: ppd } : { output: out, source: named.id })
    : await wasm(kind, kind === 'noise' ? [json, out, named.id, f1, f2, ppd] : [json, out, named.id]);
  const v = typeof r === 'string' ? JSON.parse(r) : r;
  const ms = performance.now() - t0;
  const warns = (Array.isArray(v?.diags) ? v.diags : []).filter((x: any) => String(x.severity ?? '').toLowerCase() === 'warning').map((x: any) => String(x.message));
  const note = warns.length ? [...new Set(warns)].slice(0, 3).join(' ') : undefined;
  if (kind === 'tf') return { kind, waves: EMPTY, tf: v, elapsedMs: ms, ...(note ? { note } : {}) } as AnalysisResult;
  return kind === 'noise'
    ? { kind, waves: EMPTY, noise: noiseFromJson(v), elapsedMs: ms, ...(v?.engine === 'ngspice' ? { ngspice: true } : {}), ...(note ? { note } : {}) }
    : { kind, waves: EMPTY, pz: pzFromJson(v), elapsedMs: ms, ...(v?.engine === 'ngspice' ? { ngspice: true } : {}), ...(note ? { note } : {}) };
}

/** The noise result as CSV: frequency, output and input noise, gain, each part's output share. */
export function noiseCsv(d: NoiseData): string {
  const head = ['f (Hz)', 'onoise (V/rtHz)', `inoise (${d.inputUnit}/rtHz)`, 'gain', ...d.parts.map(p => `${p.name} (V/rtHz)`)];
  const rows = [head.join(',')];
  for (let i = 0; i < d.f.length; i++) rows.push([d.f[i], d.onoise[i], d.inoise[i], d.gain[i], ...d.parts.map(p => p.density[i])].join(','));
  return rows.join('\n');
}

/** The pole-zero table as CSV. */
export function pzCsv(d: PzData): string {
  const rows = ['kind,re (rad/s),im (rad/s),f (Hz),Q'];
  for (const [k, list] of [['pole', d.poles], ['zero', d.zeros]] as const) for (const r of list) rows.push([k, r.re, r.im, r.f, r.q ?? ''].join(','));
  return rows.join('\n');
}
