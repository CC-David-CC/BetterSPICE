// Analysis worker: one offline transient per message (the pool in pool.ts runs several at once, one per core), or one
// call of a WASM engine analysis (AC, DC sweep, operating point) so a slow sweep never freezes the UI and Cancel can
// stop it (the pool terminates the worker).
/// <reference lib="webworker" />
import { runTran, type TranJob } from './tranCore';
import { loadWasmModule, toDiags } from '@/engine/wasm';

export interface CallJob { call: 'ac' | 'dcSweep' | 'op' | 'tran' | 'netMap' | 'noise' | 'pz' | 'loopgain'; args: unknown[] }

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = async (e: MessageEvent<{ id: number; job: TranJob | CallJob }>) => {
  const { id, job } = e.data;
  if ('call' in job) {
    try {
      const m = await loadWasmModule();
      const r = m[job.call](...job.args);
      scope.postMessage({ id, result: typeof r === 'string' ? JSON.parse(r) : r });
    } catch (err) {
      const diags = toDiags(err);
      scope.postMessage({ id, error: diags[0] ? `${diags[0].message}` : String(err), diags });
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
