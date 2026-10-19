// Offline transient (pure: runs in the analysis worker pool, or on the UI thread as a fallback). The Rust engine's
// transient (bs-engine analysis::tran through the WASM pkg, the same code the CLI and the desktop app run) is used
// when the pkg is there; the JS live engine only when it is missing, and then a part it has no model for is an error.
import { JsEngine } from '@/engine/js/JsEngine';
import { probeValue } from '@/engine/probe';
import { wasmAvailable, loadWasmModule, toDiags } from '@/engine/wasm';
import type { BscDoc, BscProbe } from '@/engine/types';

export interface TranJob { doc: BscDoc; stop: number; maxStep: number; start: number; extra: BscProbe[]; only: boolean }
export interface TranOut { t: Float64Array; series: { name: string; unit: string; values: Float64Array }[] }

export class TranError extends Error {}

export function probesOf(d: BscDoc): BscProbe[] {
  if (d.probes.length) return d.probes;
  // no probes: every labelled net, else the first pins of up to six parts
  const out: BscProbe[] = d.labels.map(l => ({ label: `V(${l.name})`, kind: 'v' as const, at: l.at }));
  if (!out.length) for (const p of d.parts.slice(0, 6)) if (p.type !== 'gnd' && p.pins[0]) out.push({ label: `V ${p.id}`, kind: 'v', at: p.pins[0] });
  return out;
}

/** The WASM pkg when it has the analysis exports (tranPick, netMap), else null (missing, failed to load, or older). */
async function wasmAnalysis(): Promise<any | null> {
  if (!wasmAvailable()) return null;
  try { const m = await loadWasmModule(); return typeof m.tranPick === 'function' && typeof m.netMap === 'function' ? m : null; }
  catch { return null; }
}

/** Transient on the Rust engine: one netMap (probe point -> net name) and one tranPick for the probed series. */
function rustTran(m: any, job: TranJob): TranOut {
  const { stop, maxStep, start, extra, only } = job;
  const d = job.doc;
  const json = JSON.stringify(d);
  const fail = (e: unknown): never => { const ds = toDiags(e); const x = ds.find(q => q.severity === 'error') ?? ds[0]; throw new TranError(x ? `${x.message}${x.fix ? ' ' + x.fix : ''}` : String(e)); };
  let map: { netOfPoint: Record<string, number>; netNames: string[] };
  try { map = m.netMap(json); } catch (e) { fail(e); }
  const probes = only ? extra : [...probesOf(d), ...extra.filter(x => !d.probes.some(p => p.label === x.label))];
  // a probe reads one or two series: V(net) by its point, I(part) / I(part.pin 0) by its part
  const names: string[] = [];
  const idx = (name: string) => { let k = names.indexOf(name); if (k < 0) { k = names.length; names.push(name); } return k; };
  const vAt = (at?: [number, number]): number | 'gnd' | null => {
    if (!at) return null;
    const n = map!.netOfPoint[at[0] + ',' + at[1]];
    if (n === undefined) return null;
    return n === 0 ? 'gnd' : idx(`V(${map!.netNames[n]})`);
  };
  const plan = probes.map(p => {
    if (p.kind === 'i') {
      const part = d.parts.find(q => q.id === p.part);
      return { a: part ? idx(part.pins.length === 2 ? `I(${part.id})` : `I(${part.id}.`) : null, b: null as number | 'gnd' | null };
    }
    return { a: vAt(p.at), b: p.kind === 'vd' ? vAt(p.ref) : null };
  });
  // "I(id." (multi-pin part) picks the first series with that prefix: the current into pin 0
  let r: { t: Float64Array; series: (Float64Array | null)[] };
  try { r = m.tranPick(json, stop, maxStep, names); } catch (e) { fail(e); }
  const t0 = start > 0 ? r!.t.findIndex(x => x + 1e-15 >= start) : 0;
  const from = t0 < 0 ? r!.t.length : t0;
  const t = r!.t.slice(from);
  const col = (k: number | 'gnd' | null, n: number): Float64Array | null => k === 'gnd' ? new Float64Array(n) : k === null ? null : r!.series[k]?.slice(from) ?? null;
  return {
    t,
    series: probes.map((p, j) => {
      const a = col(plan[j].a, t.length);
      let values: Float64Array;
      if (!a) values = new Float64Array(t.length).fill(NaN);
      else if (p.kind === 'vd') { const b = col(plan[j].b, t.length); values = b ? a.map((v, i) => v - b[i]) : new Float64Array(t.length).fill(NaN); }
      else values = a;
      return { name: p.label, unit: p.kind === 'i' ? 'A' : 'V', values };
    }),
  };
}

/** Runs a transient on a copy of the document. `tick` is called about every 30 ms with the progress (0..1); when it
 *  returns a promise the run waits for it (the UI-thread fallback yields there). Throws TranError with the engine's message. */
export async function runTran(job: TranJob, tick?: (progress: number) => void | Promise<unknown>): Promise<TranOut> {
  const { stop, maxStep, start, extra, only } = job;
  if (!(maxStep > 0)) throw new TranError('The maximum step must be greater than zero (for example 1u).');
  if (!(stop > 0)) throw new TranError('"Simulate for" must be greater than zero (for example 200m).');
  const m = await wasmAnalysis();
  if (m) return rustTran(m, job);
  const d: BscDoc = structuredClone(job.doc);
  d.sim = { ...d.sim, dt: Math.min(d.sim.dt && d.sim.dt > 0 ? d.sim.dt : 20e-6, maxStep) };
  const eng = new JsEngine();
  const ld = eng.load(d);
  const errs = ld.filter(x => x.severity === 'error');
  if (errs.length || !eng.runnable()) throw new TranError(errs[0]?.message ?? 'The circuit cannot be simulated; see Diagnostics.');
  // a part the JS engine has no model for is left open: the waveforms would be silently wrong
  const open = ld.find(x => x.code === 'E_MODEL' && /has no model/.test(x.message));
  if (open) throw new TranError(`${open.message.replace(/; (it is|they are) left open\.?$/, '')}, so this transient would be wrong. The WASM engine is not loaded (ui/src/engine/wasm/pkg missing or out of date); rebuild it with scripts/build-wasm.ps1.`);
  const probes = only ? extra : [...probesOf(d), ...extra.filter(x => !d.probes.some(p => p.label === x.label))];
  const steps = Math.ceil((stop - start) / eng.dt()) + 2;
  // the sample buffers hold at most 4 M points; running on past that would only burn time with nothing recorded
  if (steps > 4_000_000) throw new TranError(`This run needs ${steps.toLocaleString('en-US')} steps of ${eng.dt().toPrecision(3)} s (the limit is 4,000,000). Shorten "Simulate for" or raise the maximum step.`);
  const n = Math.min(4_000_000, steps);
  const t = new Float64Array(n);
  const vals = probes.map(() => new Float64Array(n));
  let k = 0;
  const rec = () => { const f = eng.frame(); if (f.t + 1e-15 < start || k >= n) return; t[k] = f.t; probes.forEach((p, j) => { vals[j][k] = probeValue(p, f, d); }); k++; };
  rec();
  let last = performance.now();
  while (eng.frame().t < stop - eng.dt() * 0.5) {
    const rep = eng.advance(eng.dt(), 50);
    const bad = rep.diags.find(x => x.severity === 'error');
    if (bad) throw new TranError(bad.message);
    if (rep.halted) throw new TranError('The engine halted; see Diagnostics.');
    rec();
    if (tick && performance.now() - last > 30) { const w = tick(eng.frame().t / stop); if (w) await w; last = performance.now(); }
  }
  return { t: t.slice(0, k), series: probes.map((p, j) => ({ name: p.label, unit: p.kind === 'i' ? 'A' : 'V', values: vals[j].slice(0, k) })) };
}
