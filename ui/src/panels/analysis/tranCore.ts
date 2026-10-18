// Offline transient on the JS engine (pure: runs in the analysis worker pool, or on the UI thread as a fallback).
import { JsEngine } from '@/engine/js/JsEngine';
import { probeValue } from '@/engine/probe';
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

/** Runs a transient on a copy of the document. `tick` is called about every 30 ms with the progress (0..1); when it
 *  returns a promise the run waits for it (the UI-thread fallback yields there). Throws TranError with the engine's message. */
export async function runTran(job: TranJob, tick?: (progress: number) => void | Promise<unknown>): Promise<TranOut> {
  const { stop, maxStep, start, extra, only } = job;
  if (!(maxStep > 0)) throw new TranError('The maximum step must be greater than zero (for example 1u).');
  if (!(stop > 0)) throw new TranError('"Simulate for" must be greater than zero (for example 200m).');
  const d: BscDoc = structuredClone(job.doc);
  d.sim = { ...d.sim, dt: Math.min(d.sim.dt && d.sim.dt > 0 ? d.sim.dt : 20e-6, maxStep) };
  const eng = new JsEngine();
  const ld = eng.load(d);
  const errs = ld.filter(x => x.severity === 'error');
  if (errs.length || !eng.runnable()) throw new TranError(errs[0]?.message ?? 'The circuit cannot be simulated; see Diagnostics.');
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
