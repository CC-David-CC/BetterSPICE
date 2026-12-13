// The messages between the page (client.ts) and the Faust worker (compiler.worker.ts).
import type { FaustCompiled } from './compile';
import type { Rendered, SafetyResult } from './render';

export interface CompileRequest {
  id: number;
  kind: 'compile';
  /** The name the program compiles under: the root of its control paths. */
  name: string;
  text: string;
  /** libfaust's options; default compile.ts COMPILE_ARGS (`-double`). */
  args?: string;
}

/** The safety check of render.ts: one second of the compiled program offline on the input it is about to play. */
export interface CheckRequest {
  id: number;
  kind: 'check';
  module: WebAssembly.Module;
  json: string;
  sr: number;
  /** One array per program input, in volts. */
  inputs: Float32Array[];
  controls: Record<string, number>;
  outputNames: string[];
}

/** An offline render of a compiled program (render.ts renderOffline), for Render and Save WAV. With `wav`, the reply
 *  carries the outputs as a 32-bit float WAV file at `sr` (1.0 is 1 V) instead of the samples. */
export interface RenderRequest {
  id: number;
  kind: 'render';
  module: WebAssembly.Module;
  json: string;
  sr: number;
  /** One array per program input, in volts. */
  inputs: Float32Array[];
  frames: number;
  controls: Record<string, number>;
  wav?: boolean;
}

export type FaustRequest = CompileRequest | CheckRequest | RenderRequest;

/** What the worker is doing for a compile: loading libfaust (the first time), then compiling. */
export type FaustStage = 'loading' | 'compiling';

export type FaustReply =
  | { id: number; stage: FaustStage }
  | { id: number; result: FaustCompiled }
  | { id: number; checked: SafetyResult }
  /** `render`: the outputs (empty with `wav`), their peaks, and the WAV file unless an output is not a number. */
  | { id: number; rendered: Rendered; wav?: ArrayBuffer }
  /** `compile`: libfaust refused the program (`line` is the line it names); otherwise the compiler did not load or
   *  the render failed. */
  | { id: number; error: string; line: number | null; compile: boolean };
