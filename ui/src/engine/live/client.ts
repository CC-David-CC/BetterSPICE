// UI-thread side of the live engine: starts the Web Worker (live.worker.ts) and falls back to running the same
// LiveCore on the UI thread when a worker cannot start (no Worker support, blocked script, ?worker=0).
// LiveCore (and the JS engine it falls back on) is loaded only for the inline mode: with the worker it lives in the
// worker's bundle, and importing it here put ~80 kB of engine code on the UI thread's startup path.
import type { LiveCore } from './core';
import type { FromCore, ToCore } from './protocol';

export class LiveClient {
  mode: 'worker' | 'inline' = 'inline';
  private worker: Worker | null = null;
  private core: Promise<LiveCore> | null = null;
  private chain: Promise<void> = Promise.resolve();
  private alive = false;

  /** onRestart: the worker failed after start; the client switched to the inline core and the caller must
   *  re-send the engine preference and the document. */
  constructor(private onMsg: (m: FromCore) => void, private onRestart: () => void, preferWorker = true) {
    if (preferWorker && typeof Worker !== 'undefined') {
      try {
        const w = new Worker(new URL('./live.worker.ts', import.meta.url), { type: 'module', name: 'betterspice-live' });
        w.onmessage = (e: MessageEvent<FromCore>) => { this.alive = true; this.onMsg(e.data); };
        w.onerror = (e: ErrorEvent) => {
          console.error('live engine worker failed; running the engine on the UI thread instead:', e.message || e);
          if (this.worker !== w) return;
          w.terminate();
          this.worker = null;
          this.startInline();
          this.onRestart();
        };
        this.worker = w;
        this.mode = 'worker';
        return;
      } catch (e) {
        console.error('live engine worker could not start; running the engine on the UI thread:', e);
      }
    }
    this.startInline();
  }

  /** True once the worker answered at least once (or inline). */
  get ready() { return this.mode === 'inline' || this.alive; }

  private startInline() {
    this.mode = 'inline';
    this.core = import('./core').then(({ LiveCore }) => new LiveCore(m => setTimeout(() => this.onMsg(m), 0)));
  }

  dispose() { this.worker?.terminate(); this.worker = null; this.alive = false; }

  send(m: ToCore, transfer: Transferable[] = []) {
    if (this.worker) { this.worker.postMessage(m, transfer); return; }
    const core = this.core!;
    this.chain = this.chain.then(async () => (await core).handle(m)).catch(err => console.error('live engine:', err));
  }
}
