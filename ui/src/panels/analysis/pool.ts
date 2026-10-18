// Worker pool for offline analyses: a parameter step runs its transients side by side, one per core (the live
// engine worker and the UI thread keep theirs). Single transients / FFT runs also leave the UI thread. Falls back to
// running on the UI thread (yielding every 30 ms) when workers are unavailable or fail to start.
import { runTran, TranError, type TranJob, type TranOut } from './tranCore';

const IDLE_MS = 30_000;
let workers: Worker[] = [];
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let broken = typeof Worker === 'undefined';
let seq = 0;

/** Cores the pool may use: all but two (UI thread + live engine), at least one. */
export function poolSize(): number {
  const hc = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Math.max(1, Math.min(16, hc - 2));
}

function spawn(): Worker | null {
  try { return new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module', name: 'betterspice-analysis' }); }
  catch (e) { console.error('analysis worker could not start; running analyses on the UI thread:', e); broken = true; return null; }
}

function runOn(w: Worker, job: TranJob, progress: (p: number) => void): Promise<TranOut> {
  const id = ++seq;
  return new Promise((res, rej) => {
    const onMsg = (e: MessageEvent<any>) => {
      const m = e.data;
      if (m.id !== id) return;
      if (typeof m.progress === 'number') { progress(m.progress); return; }
      w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr);
      if (m.error !== undefined) rej(new TranError(m.error)); else res(m.result);
    };
    const onErr = (e: ErrorEvent) => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); rej(Object.assign(new Error(e.message || 'analysis worker failed'), { workerFailed: true })); };
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    w.postMessage({ id, job });
  });
}

/** Run transients in parallel; results in job order. progress(0..1) is the mean over all jobs. */
export async function runTrans(jobs: TranJob[], progress: (p: number) => void = () => {}): Promise<TranOut[]> {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  const prog = jobs.map(() => 0);
  const report = () => progress(prog.reduce((a, b) => a + b, 0) / Math.max(1, jobs.length));
  const inline = async (k: number) => {
    const yieldUi = () => new Promise(r => setTimeout(r, 0));
    return runTran(jobs[k], p => { prog[k] = p; report(); return yieldUi(); });
  };
  if (broken) { const out: TranOut[] = []; for (let k = 0; k < jobs.length; k++) out.push(await inline(k)); return out; }
  const n = Math.min(jobs.length, poolSize());
  while (workers.length < n) { const w = spawn(); if (!w) break; workers.push(w); }
  if (!workers.length) return runTrans(jobs, progress);
  const out: TranOut[] = new Array(jobs.length);
  let next = 0;
  const lane = async (w: Worker) => {
    while (next < jobs.length) {
      const k = next++;
      try { out[k] = await runOn(w, jobs[k], p => { prog[k] = p; report(); }); }
      catch (e) {
        if ((e as any)?.workerFailed) { broken = true; out[k] = await inline(k); }
        else throw e;
      }
      prog[k] = 1; report();
    }
  };
  try { await Promise.all(workers.slice(0, n).map(lane)); }
  finally {
    if (broken) { workers.forEach(w => w.terminate()); workers = []; }
    idleTimer = setTimeout(() => { workers.forEach(w => w.terminate()); workers = []; idleTimer = null; }, IDLE_MS);
  }
  return out;
}
