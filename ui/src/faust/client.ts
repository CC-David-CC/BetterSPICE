// The page side of the Faust worker (compiler.worker.ts): compileFaust sends a program and resolves with the compiled
// module, checkFaust runs the safety render of a compiled program, renderFaust an offline render (Render, Save WAV),
// cancelFaust stops what is in flight by terminating the worker. The worker starts on the first call and
// stops after a minute without work, which frees libfaust's memory.
import type { FaustCompiled } from './compile';
import type { Rendered, SafetyResult } from './render';
import type { CheckRequest, FaustReply, FaustRequest, FaustStage, RenderRequest } from './protocol';

const IDLE_MS = 60_000;

/** A compile that did not give a program. `compile`: libfaust refused it (a bug of the export, or of a hand-written
 *  program), with the line it names; otherwise the compiler could not load or the compile was cancelled. */
export class FaustError extends Error {
  readonly compile: boolean;
  readonly line: number | null;
  readonly cancelled: boolean;
  constructor(message: string, compile: boolean, line: number | null = null, cancelled = false) {
    super(message); this.name = 'FaustError'; this.compile = compile; this.line = line; this.cancelled = cancelled;
  }
}

let worker: Worker | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;
let seq = 0;
const pending = new Map<number, { res: (r: any) => void; rej: (e: FaustError) => void; stage?: (s: FaustStage) => void }>();

function stop() {
  worker?.terminate(); worker = null;
  if (idle) { clearTimeout(idle); idle = null; }
}

function start(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./compiler.worker.ts', import.meta.url), { type: 'module', name: 'betterspice-faust' });
  w.onmessage = (e: MessageEvent<FaustReply>) => {
    const m = e.data;
    const p = pending.get(m.id);
    if (!p) return;
    if ('stage' in m) { p.stage?.(m.stage); return; }
    pending.delete(m.id);
    if ('result' in m) p.res(m.result);
    else if ('checked' in m) p.res(m.checked);
    else if ('rendered' in m) p.res({ rendered: m.rendered, wav: m.wav });
    else p.rej(new FaustError(m.error, m.compile, m.line));
    if (!pending.size) armIdle();
  };
  w.onerror = (e: ErrorEvent) => {
    e.preventDefault();
    const err = new FaustError(`The Faust worker stopped: ${e.message || 'it could not start'}.`, false);
    for (const p of pending.values()) p.rej(err);
    pending.clear();
    stop();
  };
  worker = w;
  return w;
}

function armIdle() {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => { if (!pending.size) stop(); }, IDLE_MS);
}

function send<T>(make: (id: number) => FaustRequest, stage?: (s: FaustStage) => void): Promise<T> {
  if (idle) { clearTimeout(idle); idle = null; }
  return new Promise((res, rej) => {
    let w: Worker;
    try { w = start(); }
    catch (e) { rej(new FaustError(`The Faust worker could not start: ${(e as Error).message}`, false)); return; }
    const id = ++seq;
    pending.set(id, { res, rej, stage });
    w.postMessage(make(id));
  });
}

/** Compiles `text` under `name` with libfaust in the worker (`-double` unless `args` says otherwise). `onStage` hears
 *  'loading' (the first time: libfaust downloads) and 'compiling'. */
export function compileFaust(text: string, name = 'dsp', opts: { args?: string; onStage?: (s: FaustStage) => void } = {}): Promise<FaustCompiled> {
  return send(id => ({ id, kind: 'compile', name, text, ...(opts.args !== undefined ? { args: opts.args } : {}) }), opts.onStage);
}

/** The safety render (render.ts safetyCheck) of a compiled program in the worker: one second on these inputs. */
export function checkFaust(p: FaustCompiled, sr: number, inputs: Float32Array[], controls: Record<string, number>, outputNames: string[]): Promise<SafetyResult> {
  return send(id => ({ id, kind: 'check', module: p.module, json: p.json, sr, inputs, controls, outputNames } satisfies CheckRequest));
}

/** An offline render of a compiled program in the worker: `frames` frames on these inputs (volts), from its initial
 *  state. With `wav`, the outputs come back as a 32-bit float WAV file instead (none if an output is not a number). */
export function renderFaust(p: FaustCompiled, sr: number, inputs: Float32Array[], frames: number, controls: Record<string, number>, wav = false): Promise<{ rendered: Rendered; wav?: ArrayBuffer }> {
  return send(id => ({ id, kind: 'render', module: p.module, json: p.json, sr, inputs, frames, controls, wav } satisfies RenderRequest));
}

/** Stops every compile in flight; they reject with a cancelled FaustError. False when nothing was running. */
export function cancelFaust(): boolean {
  if (!pending.size) return false;
  const err = new FaustError('Faust compile cancelled.', false, null, true);
  for (const p of pending.values()) p.rej(err);
  pending.clear();
  stop();
  return true;
}
