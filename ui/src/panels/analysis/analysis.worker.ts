// Analysis worker: one offline transient per message (the pool in pool.ts runs several at once, one per core).
/// <reference lib="webworker" />
import { runTran, type TranJob } from './tranCore';

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = async (e: MessageEvent<{ id: number; job: TranJob }>) => {
  const { id, job } = e.data;
  try {
    const r = await runTran(job, p => { scope.postMessage({ id, progress: p }); });
    scope.postMessage({ id, result: r }, [r.t.buffer, ...r.series.map(s => s.values.buffer)]);
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
