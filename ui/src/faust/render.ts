// Offline render of a compiled Faust program with faustwasm's FaustOfflineProcessor, and the safety check the Faust
// panel runs before a program may reach the speakers. Pure (no Vite import, no DOM): the Faust worker and the node
// tests share it.
import { FaustMonoWebAudioDsp, FaustOfflineProcessor, FaustWasmInstantiator, WavEncoder } from '@grame/faustwasm/dist/esm/index.js';

/** What faustwasm needs to run a compiled program (compile.ts FaustCompiled carries it). */
export interface RunnableProgram { module: WebAssembly.Module; json: string; shaKey?: string }

export interface Rendered {
  outputs: Float32Array[];
  /** Largest magnitude of each output, in volts. */
  peak: number[];
  /** The first sample that is not a finite number, if any. */
  nonFinite: { output: number; frame: number } | null;
}

/** Frames per compute call: one Web Audio render quantum. */
export const RENDER_BLOCK = 128;

/** Renders `frames` frames at `sr` with these inputs (one array per program input, shorter ones padded with zeros)
 *  and these control values (path to value), from the program's initial state. */
export async function renderOffline(p: RunnableProgram, sr: number, inputs: Float32Array[], frames: number, controls: Record<string, number> = {}): Promise<Rendered> {
  const json = JSON.parse(p.json) as { inputs: number; compile_options?: string };
  const sampleSize = /-double/.test(json.compile_options ?? '') ? 8 : 4;
  const instance = await FaustWasmInstantiator.createAsyncMonoDSPInstance({ module: p.module, json: p.json, shaKey: p.shaKey ?? '', soundfiles: {} } as never);
  const dsp = new FaustMonoWebAudioDsp(instance, sr, sampleSize, RENDER_BLOCK, {});
  for (const [path, v] of Object.entries(controls)) dsp.setParamValue(path, v);
  const proc = new FaustOfflineProcessor(dsp, RENDER_BLOCK);
  const ins = Array.from({ length: json.inputs }, (_, i) => {
    const a = inputs[i];
    if (a && a.length >= frames) return a;
    const z = new Float32Array(frames);
    if (a) z.set(a);
    return z;
  });
  const outputs = proc.render(ins, frames) as Float32Array[];
  const peak = outputs.map(() => 0);
  let nonFinite: Rendered['nonFinite'] = null;
  outputs.forEach((o, k) => {
    let m = 0;
    for (let n = 0; n < o.length; n++) {
      const v = o[n];
      if (!Number.isFinite(v)) { if (!nonFinite || n < nonFinite.frame) nonFinite = { output: k, frame: n }; break; }
      const a = v < 0 ? -v : v;
      if (a > m) m = a;
    }
    peak[k] = m;
  });
  return { outputs, peak, nonFinite };
}

/** The outputs as a WAV file of 32-bit floats at `sr`, one channel per output, sample value 1.0 = 1 V (faustwasm's
 *  WavEncoder). */
export function encodeWav(outputs: Float32Array[], sr: number): ArrayBuffer {
  return WavEncoder.encode(outputs, { sampleRate: sr, float: true }) as ArrayBuffer;
}

/** An output beyond this many volts is refused before it plays (as `faustprobe --fail-above`): a circuit's signal
 *  is far below it, a program that diverges goes far above. */
export const SAFETY_LIMIT_VOLTS = 1000;
/** Length of the safety render. */
export const SAFETY_SECONDS = 1;

export type SafetyResult = { ok: true; peak: number[] } | { ok: false; reason: string; peak: number[] };

/** The safety check: one second of the program offline on the input it is about to play. Refuses a program that
 *  gives a value that is not a finite number, or that goes beyond SAFETY_LIMIT_VOLTS. */
export async function safetyCheck(p: RunnableProgram, sr: number, inputs: Float32Array[], controls: Record<string, number> = {}, outputNames: string[] = []): Promise<SafetyResult> {
  const frames = Math.round(sr * SAFETY_SECONDS);
  const r = await renderOffline(p, sr, inputs, frames, controls);
  const name = (k: number) => outputNames[k] ?? `Output ${k + 1}`;
  if (r.nonFinite) {
    return { ok: false, peak: r.peak, reason: `${name(r.nonFinite.output)} gives a value that is not a number after ${(r.nonFinite.frame / sr * 1000).toFixed(1)} ms, so it does not play. Lower the input level.` };
  }
  const k = r.peak.findIndex(v => v > SAFETY_LIMIT_VOLTS);
  if (k >= 0) {
    return { ok: false, peak: r.peak, reason: `${name(k)} reaches ${r.peak[k].toPrecision(3)} V, beyond ${SAFETY_LIMIT_VOLTS} V, so it does not play. Lower the input level.` };
  }
  return { ok: true, peak: r.peak };
}
