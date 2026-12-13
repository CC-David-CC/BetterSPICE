// Analysis worker: one offline transient per message (the pool in pool.ts runs several at once, one per core), or one
// call of a WASM engine analysis (AC, DC sweep, operating point) so a slow sweep never freezes the UI and Cancel can
// stop it (the pool terminates the worker).
/// <reference lib="webworker" />
import { runTran, type TranJob } from './tranCore';
import { loadWasmModule, toDiags } from '@/engine/wasm';

/** `progressAt`: the call takes a progress function (0..1) at this argument (a function cannot be posted: the worker
 *  passes one that posts the progress back, as for a transient). */
export interface CallJob { call: 'ac' | 'dcSweep' | 'op' | 'tran' | 'netMap' | 'noise' | 'pz' | 'loopgain' | 'tf' | 'sens' | 'faustDrive'; args: unknown[]; progressAt?: number }

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = async (e: MessageEvent<{ id: number; job: TranJob | CallJob }>) => {
  const { id, job } = e.data;
  if ('call' in job) {
    try {
      const m = await loadWasmModule();
      const args = [...job.args];
      if (job.progressAt !== undefined) { while (args.length < job.progressAt) args.push(undefined); args[job.progressAt] = (p: number) => { scope.postMessage({ id, progress: p }); }; }
      const r = m[job.call](...args);
      scope.postMessage({ id, result: typeof r === 'string' ? JSON.parse(r) : r });
    } catch (err) {
      const diags = toDiags(err);
      // (the first error, not a warning listed before it, HX2-6)
      const lead = diags.find(d => /^error$/i.test(String((d as { severity?: string }).severity ?? ''))) ?? diags[0];
      scope.postMessage({ id, error: lead ? `${lead.message}` : String(err), diags });
    }
    return;
  }
  try {
    const r = await runTran(job, p => { scope.postMessage({ id, progress: p }); });
    // a probe can share its array with the "all" series of the same net: transfer each buffer once
    const bufs = new Set<ArrayBufferLike>([r.t.buffer, ...r.series.map(s => s.values.buffer), ...(r.all ?? []).map(s => s.values.buffer), ...(r.allT ? [r.allT.buffer] : [])]);
    scope.postMessage({ id, result: r }, [...bufs] as Transferable[]);
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
