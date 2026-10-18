// Analysis view state: chosen kind, parameters per kind, last result, cross-probed traces.
import { signal, effect } from '@preact/signals';
import { runAnalysis, analysisDoc } from '@/shell/adapters';
import { showToast, logActivity, viewMode } from '@/state/ui';
import { crossProbe, probeRequest, netHighlight } from '@/state/circuit';
import type { BscProbe, Pt } from '@/engine/types';
import { defaults, KIND_LABEL } from './fields';
import type { AnalysisKind, AnalysisResult, Params } from './types';

export const analysisKind = signal<AnalysisKind>('tran');
export const analysisParams = signal<Record<AnalysisKind, Params>>({
  tran: defaults('tran'), ac: defaults('ac'), dc: defaults('dc'), op: defaults('op'), step: defaults('step'), fft: defaults('fft'),
});
export const analysisResult = signal<AnalysisResult | null>(null);
export const analysisBusy = signal(false);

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
    logActivity('user', `Ran ${KIND_LABEL[kind].toLowerCase()} in ${r.elapsedMs.toFixed(0)} ms`);
  } catch (e) {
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
