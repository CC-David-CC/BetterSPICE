// The Faust worker: compiles Faust programs with libfaust off the UI thread, so a long compile never freezes the page
// and Cancel can stop it (client.ts terminates the worker), and runs the safety render of a compiled program before
// it plays (render.ts), and the offline renders of the Render and Save WAV buttons. One request at a time; the
// compiled module goes back to the page, which hands it on to an AudioWorklet.
/// <reference lib="webworker" />
import { loadCompiler } from './libfaust';
import { compileProgram, FaustCompileError } from './compile';
import { encodeWav, renderOffline, safetyCheck } from './render';
import type { FaustRequest, FaustReply } from './protocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: FaustReply, transfer: Transferable[] = []) => scope.postMessage(m, transfer);
let loaded = false;

scope.onmessage = async (e: MessageEvent<FaustRequest>) => {
  const req = e.data;
  const { id } = req;
  try {
    if (req.kind === 'render') {
      const r = await renderOffline({ module: req.module, json: req.json }, req.sr, req.inputs, req.frames, req.controls);
      if (!req.wav) { post({ id, rendered: r }, r.outputs.map(o => o.buffer)); return; }
      const wav = r.nonFinite ? undefined : encodeWav(r.outputs, req.sr);
      post({ id, rendered: { ...r, outputs: [] }, ...(wav ? { wav } : {}) }, wav ? [wav] : []);
      return;
    }
    if (req.kind === 'check') {
      post({ id, checked: await safetyCheck({ module: req.module, json: req.json }, req.sr, req.inputs, req.controls, req.outputNames) });
      return;
    }
    if (!loaded) post({ id, stage: 'loading' });
    const c = await loadCompiler();
    loaded = true;
    post({ id, stage: 'compiling' });
    post({ id, result: await compileProgram(c, req.name, req.text, req.args) });
  } catch (err) {
    post({ id, error: err instanceof Error ? err.message : String(err), line: err instanceof FaustCompileError ? err.line : null, compile: err instanceof FaustCompileError });
  }
};
