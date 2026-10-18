// Analysis view state: chosen kind, parameters per kind, last result.
import { signal } from '@preact/signals';
import { runAnalysis } from '@/shell/adapters';
import { showToast, logActivity } from '@/state/ui';
import { defaults, KIND_LABEL } from './fields';
import type { AnalysisKind, AnalysisResult, Params } from './types';

export const analysisKind = signal<AnalysisKind>('tran');
export const analysisParams = signal<Record<AnalysisKind, Params>>({
  tran: defaults('tran'), ac: defaults('ac'), dc: defaults('dc'), op: defaults('op'), step: defaults('step'), fft: defaults('fft'),
});
export const analysisResult = signal<AnalysisResult | null>(null);
export const analysisBusy = signal(false);

export function setParam(kind: AnalysisKind, key: string, value: string) {
  analysisParams.value = { ...analysisParams.value, [kind]: { ...analysisParams.value[kind], [key]: value } };
}

export async function runCurrentAnalysis() {
  const kind = analysisKind.value;
  analysisBusy.value = true;
  try {
    const r = await runAnalysis(kind, analysisParams.value[kind], analysisParams.value.tran);
    analysisResult.value = r;
    logActivity('user', `Ran ${KIND_LABEL[kind].toLowerCase()} in ${r.elapsedMs.toFixed(0)} ms`);
  } catch (e) {
    showToast(`${KIND_LABEL[kind]} failed: ${(e as Error).message}`);
  } finally {
    analysisBusy.value = false;
  }
}
