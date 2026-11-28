// Messages between the UI thread (state/sim.ts, through LiveClient) and the live engine core (LiveCore), which
// runs in a Web Worker (live.worker.ts) or, when workers are unavailable, on the UI thread behind the same protocol.
import type { BscDoc, Diag } from '../types';
import type { DbgCmd, DbgMsg } from '../mcuDebugTypes';

/** What the core samples after every advance chunk, one row each: [t, V(point 0..), I(pin 0 of part 0..)]. */
export interface SamplerSpec {
  /** sampler version (rows carry it; the UI drops rows of an older layout) */
  sv: number;
  /** grid points, flat x0, y0, x1, y1, ... */
  pts: number[];
  /** current probes: doc part index | pin << 24 (the current into that pin; pin 0 for most probes) */
  parts: number[];
  /** quantity probes: a doc part index and one of its readout keys ("rpm"); their columns come after the parts' */
  ro?: { part: number; key: string }[];
  /** nets on the logic analyzer: an index into `pts` and a threshold in volts each. The engine thresholds them on
   *  every step and sends their edges (FrameMsg.ldig); without that API the UI thresholds the rows instead. */
  logic?: { pt: number; thr: number }[];
}

/** Engines of background document tabs the core keeps running state for (QL-04); more tabs restart from t = 0. */
export const PARK_MAX = 4;

export type ToCore =
  | { t: 'prefer'; id: number; engine: 'js' | 'wasm' }
  /** desktop app: the native live engine (native.ts) at `base`; 'auto' runs heavy circuits on it (core.ts useNative),
   *  'on' every circuit, 'off' none (null base: not available); `slice` false: one call per engine call (to compare);
   *  `loop` false: the page runs the loop (one call per slice) instead of the native engine's own thread (to compare);
   *  `par` true: the native engine may load its devices on several threads (one thread by default, live_native.rs) */
  | { t: 'native'; base: string | null; mode: 'auto' | 'on' | 'off'; slice?: boolean; loop?: boolean; par?: boolean }
  | { t: 'load'; id: number; v: number; doc: BscDoc; sampler: SamplerSpec }
  | { t: 'edit'; id: number; v: number; doc: BscDoc; sampler: SamplerSpec }
  /** `ramp` [first, max] (run seconds): the values of a slider dragged while running, each reached linearly over the run
   *  time since the drag's previous value (`first` for the first of a drag, never more than `max`) instead of at once
   *  (LiveEngine.rampParam; the core ramps only while it runs, as the page does when it sends one) */
  | { t: 'params'; id: number; ops: { id: string; key: string; value: unknown }[]; ramp?: [number, number] }
  | { t: 'press'; id: number; part: string; key: string; value: unknown }
  /** Console input for a part (USB-UART bridge); answered with a 'press' reply */
  | { t: 'text'; id: number; part: string; text: string }
  | { t: 'step'; id: number; n: number }
  | { t: 'run'; on: boolean }
  | { t: 'speed'; speed: number; quality?: LiveQuality }
  | { t: 'sampleDt'; dt: number; snapDt: number }
  /** the stored frame nearest to run time `time` (answered by a 'snap' message) */
  | { t: 'snapAt'; req: number; time: number }
  | { t: 'sampler'; sampler: SamplerSpec }
  /** the stored frames after run time `from`, at most about `max` (answered by a 'snaps' message) */
  | { t: 'snapRange'; req: number; from: number; max: number }
  /** the Energy view is on: keep every step-sized frame of the last moments for 'snapRange' (and the UI has set the spacing) */
  | { t: 'energyOn'; on: boolean }
  /** another document tab comes forward: keep this engine as it is, under the tab's key */
  | { t: 'park'; key: number }
  /** back to a tab: continue its parked engine where it stopped (a plain load when it is no longer parked) */
  | { t: 'resume'; id: number; v: number; key: number; doc: BscDoc; sampler: SamplerSpec }
  /** a closed tab: free its parked engine */
  | { t: 'drop'; key: number }
  /** the MCU debugger: a command for one MCU (answered by a 'debug' message; engine/mcuDebugCore.ts) */
  | { t: 'debug'; id: number; part: string; cmd: DbgCmd }
  /** the UI published the last frame: the core may post the next one; buffers come back for reuse */
  | { t: 'ack'; bufs: ArrayBuffer[] };

/** Engine facts that change only on load / edit. */
export interface CoreInfo {
  v: number;
  engine: 'js' | 'wasm';
  /** the WASM engine's calls run natively in the desktop app (native.ts) */
  native?: boolean;
  runnable: boolean;
  dt: number;
  /** pins of doc part i are pinI[pinOff[i] .. pinOff[i + 1]) */
  pinOff: Int32Array;
  netOfPoint: [string, number][];
  nNodes: number;
  /** engine digital channels (null: the engine has no digital API, the UI thresholds pin voltages) */
  channels: { name: string; width: number; part: string }[] | null;
}

/** A stored frame for the paused playhead (null data: nothing stored). */
export interface SnapMsg { t: 'snap'; v: number; req: number; time: number; nodeV: Float64Array | null; pinI: Float64Array | null }

/** Stored frames for the Energy view: n records of `rec` numbers, each [t, nv node voltages, pin currents]. */
export interface SnapsMsg { t: 'snaps'; v: number; req: number; n: number; rec: number; nv: number; data: Float64Array | null }

export interface FrameMsg {
  t: 'frame';
  /** doc version the data belongs to */
  v: number;
  /** id of the command this frame answers (step, edit while paused, ...) */
  reply?: number;
  /** publish now (answers a command or the core is paused), not at the next animation frame */
  force: boolean;
  time: number;
  dt: number;
  iters: number;
  nodeV: Float64Array;
  pinI: Float64Array;
  /** readouts per part id (null: none) */
  extra: Record<string, Record<string, number>> | null;
  sv: number;
  stride: number;
  nRows: number;
  rows: Float64Array;
  /** digital edges since the last frame (engine digital API) */
  dig: { t: number[]; ch: number[]; value: number[] } | null;
  /** edges of the logic-analyzer nets since the last frame, [t, index into SamplerSpec.logic, level] triples (level 1,
   *  0 or NaN); null when the engine does not watch them (the UI then thresholds the sample rows) */
  ldig: Float64Array | null;
  logs: { t: number; part: string; text: string }[];
  diags: Diag[];
  halted: boolean;
  /** accepted steps, wall ms spent advancing and simulated seconds since the last frame */
  steps: number;
  wallMs: number;
  simAdv: number;
  /** the engine could not keep up with the requested speed since the last frame */
  lag: boolean;
  /** live max step when it differs from the circuit's dt: below it for a fine timebase, above it while the engine
   *  needs a longer step to keep the timebase (core.ts applyDt, tuneDt); else 0 */
  maxDt: number;
  /** the circuit's own live max step (core.ts circuitDt), 0 before a circuit is loaded */
  baseDt: number;
  /** Live quality Fast: the sine sources held at their average in the live view (too fast for the timebase), and the
   *  frequency above which they are; empty and 0 in Exact and Balanced */
  simplified: { id: string; freq: number }[];
  simplifyAbove: number;
}

/** Live view quality: exact runs the circuit as drawn at whatever speed it can; balanced raises the live step to keep
 *  the timebase; fast also holds sine sources too fast for the timebase at their average (engine/live/core.ts). */
export type LiveQuality = 'exact' | 'balanced' | 'fast';

/** Commands the core reports the engine time of before running them ('at' messages): the live tolerance band repeats
 *  each one at the same simulated instant in its corner engines (state/band.ts). */
export const TAPPED: ReadonlySet<ToCore['t']> = new Set(['load', 'edit', 'params', 'press', 'text', 'speed', 'resume', 'debug']);

export type FromCore =
  | { t: 'at'; kind: ToCore['t']; time: number }
  | FrameMsg
  | SnapMsg
  | SnapsMsg
  | DbgMsg
  | { t: 'prefer'; id: number; ok: boolean; error?: string }
  | { t: 'loaded'; id: number; info: CoreInfo; diags: Diag[]; engineDiags: Diag[]; ms: number; /** a parked engine continued */ resumed?: boolean }
  | { t: 'edited'; id: number; info: CoreInfo; diags: Diag[]; stepDiags: Diag[]; ms: number }
  | { t: 'params'; id: number; bad: Diag | null; runnable: boolean }
  | { t: 'press'; id: number; diag: Diag | null };
