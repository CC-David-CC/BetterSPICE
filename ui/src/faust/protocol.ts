// The messages between the page (client.ts) and the Faust worker (compiler.worker.ts).
import type { FaustCompiled } from './compile';
import type { SafetyResult } from './render';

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

export type FaustRequest = CompileRequest | CheckRequest;

/** What the worker is doing for a compile: loading libfaust (the first time), then compiling. */
export type FaustStage = 'loading' | 'compiling';

export type FaustReply =
  | { id: number; stage: FaustStage }
  | { id: number; result: FaustCompiled }
  | { id: number; checked: SafetyResult }
  /** `compile`: libfaust refused the program (`line` is the line it names); otherwise the compiler did not load or
   *  the render failed. */
  | { id: number; error: string; line: number | null; compile: boolean };
