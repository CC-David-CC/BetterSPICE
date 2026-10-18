// Analysis view state: chosen kind, parameters per kind, last result, cross-probed traces.
import { signal, effect } from '@preact/signals';
import { runAnalysis, analysisDoc } from '@/shell/adapters';
import { showToast, logActivity, viewMode } from '@/state/ui';
import { crossProbe, probeRequest, netHighlight, onChange, root, activeDoc, docs } from '@/state/circuit';
import type { BscProbe, Pt } from '@/engine/types';
import { defaults, KIND_LABEL, kindInText } from './fields';
import type { AnalysisKind, AnalysisResult, Params } from './types';

export const analysisKind = signal<AnalysisKind>('tran');
export const analysisParams = signal<Record<AnalysisKind, Params>>({
  tran: defaults('tran'), ac: defaults('ac'), dc: defaults('dc'), op: defaults('op'), step: defaults('step'), fft: defaults('fft'),
});
export const analysisResult = signal<AnalysisResult | null>(null);
export const analysisBusy = signal(false);
/** Message of the last failed run (null after a successful one). */
export const analysisError = signal<string | null>(null);

/** Traces added by clicking nets / parts on the canvas while the Analysis view is shown (flat coordinates). */
export const extraProbes = signal<BscProbe[]>([]);
/** Trace name -> what to highlight on the canvas while the trace is hovered (open-sheet naming from the request). */
const traceTargets = new Map<string, { net?: string; at?: Pt; part?: string }>();

export function setParam(kind: AnalysisKind, key: string, value: string) {
  analysisParams.value = { ...analysisParams.value, [kind]: { ...analysisParams.value[kind], [key]: value } };
}

export async function runCurrentAnalysis() {
  const kind = analysisKind.value;
  analysisBusy.value = true;
  try {
    const r = await runAnalysis(kind, analysisParams.value[kind], analysisParams.value.tran, extraProbes.value);
    analysisResult.value = r;
    analysisError.value = null;
    logActivity('user', `Ran ${kindInText(kind)} in ${r.elapsedMs.toFixed(0)} ms`);
  } catch (e) {
    analysisError.value = (e as Error).message;
    showToast(`${KIND_LABEL[kind]} failed: ${(e as Error).message}`);
  } finally {
    analysisBusy.value = false;
  }
}

// cross-probing: canvas clicks request traces while the Analysis view is visible
effect(() => { crossProbe.value = viewMode.value === 'analysis' || viewMode.value === 'split'; });

function seriesNames(): string[] {
  const r = analysisResult.peek();
  if (!r) return [];
  if (r.kind === 'ac') return r.bode.series.map(s => s.name);
  if (r.kind === 'op') return r.op.rows.map(x => x.name);
  return r.waves.series.map(s => s.name);
}

probeRequest.subscribe(req => {
  if (!req) return;
  const target = { net: req.net, at: req.at, part: req.part };
  const names = seriesNames();
  const known = [req.label, req.net ? `V(${req.net})` : '', req.part ? `I(${req.part})` : ''].find(n => n && names.includes(n));
  if (known) { traceTargets.set(known, target); showToast(`${known} is already in the plot`); return; }
  if (extraProbes.peek().some(p => p.label === req.label)) return;
  const { offset } = analysisDoc();
  const probe: BscProbe = req.kind === 'i' ? { label: req.label, kind: 'i', part: req.part } : { label: req.label, kind: 'v', at: req.at ? offset(req.at) : undefined };
  if (probe.kind === 'v' && !probe.at) { showToast(`Cannot place a trace for ${req.label}: no point on the net`); return; }
  traceTargets.set(req.label, target);
  extraProbes.value = [...extraProbes.peek(), probe];
  const k = analysisKind.peek();
  if (k === 'tran' || analysisResult.peek()?.kind === 'tran') { analysisKind.value = 'tran'; runCurrentAnalysis(); }
  else showToast(`${req.label} added; it appears in the next transient run`);
});

/** Hovering a trace highlights its net or part on the canvas. */
export function hoverTrace(name: string | null) {
  if (!name) { netHighlight.value = null; return; }
  const base = name.replace(/^[|∠]|[|]$/g, '');
  const t = traceTargets.get(name) ?? traceTargets.get(base);
  if (t) { netHighlight.value = t; return; }
  const m = /^V\((.+)\)$/.exec(base) ?? /^I\((.+)\)$/.exec(base);
  if (m) netHighlight.value = base.startsWith('I(') ? { part: m[1] } : { net: m[1] };
  else netHighlight.value = null;
}

export function clearExtraTraces() { extraProbes.value = []; traceTargets.clear(); }

/** Per-circuit defaults: doc.sim.simulate (transient) and doc.sim.ac (AC sweep) fill the setup when a circuit opens. */
function applyDocDefaults(d: { sim?: { simulate?: { stop?: number; maxStep?: number }; ac?: { source?: string; fStart?: number; fStop?: number; ppd?: number; out?: string } } }) {
  const p = { ...analysisParams.peek() };
  const s = d.sim?.simulate, a = d.sim?.ac;
  const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? String(v) : typeof v === 'string' && v ? v : undefined);
  p.tran = { ...defaults('tran'), ...(num(s?.stop) ? { stop: num(s?.stop)! } : {}), ...(num(s?.maxStep) ? { maxStep: num(s?.maxStep)! } : {}) };
  p.ac = { ...defaults('ac'), ...(a?.source ? { source: a.source } : {}), ...(num(a?.fStart) ? { fStart: num(a?.fStart)! } : {}), ...(num(a?.fStop) ? { fStop: num(a?.fStop)! } : {}),
    ...(num(a?.ppd) ? { ppd: num(a?.ppd)! } : {}), ...(a?.out ? { out: a.out } : {}) };
  // parameter step / sweeps / FFT name parts and probes of the open circuit, never a fixed example id
  const parts: { id: string; type: string }[] = (d as any).parts ?? [];
  const res = parts.find(x => x.type === 'res');
  p.step = { ...defaults('step'), param: res ? `${res.id}.r` : '' };
  const src = (types: string[]) => parts.find(x => types.includes(x.type))?.id;
  if (!a?.source && !parts.some(x => x.id === p.ac.source)) p.ac.source = src(['vsin', 'vfunc', 'vsquare', 'vdc', 'vpulse', 'isin', 'ifunc', 'idc', 'battery']) ?? '';
  p.dc = { ...defaults('dc') };
  if (!parts.some(x => x.id === p.dc.source)) p.dc.source = src(['vdc', 'battery', 'idc', 'vsin', 'vfunc', 'vsquare', 'vpulse']) ?? '';
  const probes: { label: string }[] = (d as any).probes ?? [];
  p.fft = { ...defaults('fft') };
  if (!probes.some(x => x.label === p.fft.signal)) p.fft.signal = probes[0]?.label ?? '';
  analysisParams.value = p;
}
/** Setup of each open document tab: switching tabs (also a 'load') brings back what was typed there, not the defaults. */
const tabParams = new Map<number, Record<AnalysisKind, Params>>();
let paramsTab = activeDoc.peek();
onChange(e => {
  if (e.kind !== 'load') return;
  const tab = activeDoc.peek();
  if (tab !== paramsTab) tabParams.set(paramsTab, analysisParams.peek());
  const kept = tab !== paramsTab ? tabParams.get(tab) : undefined;
  paramsTab = tab;
  // a closed tab's setup goes with it
  for (const id of [...tabParams.keys()]) if (!docs.peek().some(t => t.id === id)) tabParams.delete(id);
  if (kept) { tabParams.delete(tab); analysisParams.value = kept; } else applyDocDefaults(e.root ?? e.doc);
  analysisResult.value = null; clearExtraTraces();
});
applyDocDefaults(root.peek());
