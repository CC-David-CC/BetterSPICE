// The Faust worker: compiles Faust programs with libfaust off the UI thread, so a long compile never freezes the page
// and Cancel can stop it (client.ts terminates the worker). One request at a time; the compiled module goes back to
// the page, which can hand it on to an AudioWorklet.
/// <reference lib="webworker" />
import { loadCompiler } from './libfaust';
import { compileProgram, FaustCompileError } from './compile';
import type { FaustRequest, FaustReply } from './protocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: FaustReply) => scope.postMessage(m);
let loaded = false;

scope.onmessage = async (e: MessageEvent<FaustRequest>) => {
  const { id, name, text, args } = e.data;
  try {
    if (!loaded) post({ id, stage: 'loading' });
    const c = await loadCompiler();
    loaded = true;
    post({ id, stage: 'compiling' });
    const r = await compileProgram(c, name, text, args);
    post({ id, result: r });
  } catch (err) {
    post({ id, error: err instanceof Error ? err.message : String(err), line: err instanceof FaustCompileError ? err.line : null, compile: err instanceof FaustCompileError });
  }
};
