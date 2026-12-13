// The messages between the page (client.ts) and the Faust worker (compiler.worker.ts).
import type { FaustCompiled } from './compile';

export interface FaustRequest {
  id: number;
  /** The name the program compiles under: the root of its control paths. */
  name: string;
  text: string;
  /** libfaust's options; default compile.ts COMPILE_ARGS (`-double`). */
  args?: string;
}

/** What the worker is doing for a request: loading libfaust (the first time), then compiling. */
export type FaustStage = 'loading' | 'compiling';

export type FaustReply =
  | { id: number; stage: FaustStage }
  | { id: number; result: FaustCompiled }
  /** `compile`: libfaust refused the program (`line` is the line it names); otherwise the compiler did not load. */
  | { id: number; error: string; line: number | null; compile: boolean };
