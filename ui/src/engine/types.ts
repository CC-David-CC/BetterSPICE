// Shared types: the .bsc document (docs/ARCHITECTURE.md), diagnostics, frames and the LiveEngine contract.

export type Pt = [number, number];

export interface BscPart {
  id: string;
  type: string;
  variant?: string;
  /** Terminal grid points in the order given in docs/DEVICES.md. */
  pins: Pt[];
  /** Parameters in SI units. Unknown keys are kept. */
  p?: Record<string, any>;
  [k: string]: unknown;
}

export type BscWire = [number, number, number, number];

export interface BscLabel { name: string; at: Pt; [k: string]: unknown }

export interface BscProbe {
  label: string;
  /** v: node voltage at `at`; vd: V(at) - V(ref); i: current into pin 0 of `part`. */
  kind: 'v' | 'vd' | 'i';
  at?: Pt;
  ref?: Pt;
  part?: string;
  [k: string]: unknown;
}

export interface BscSim {
  dt?: number;
  speed?: number;
  vRange?: number;
  simulate?: { stop?: number; maxStep?: number; [k: string]: unknown };
  [k: string]: unknown;
}

export interface BscDoc {
  bsc: 1;
  name: string;
  category?: string;
  description?: string;
  sim: BscSim;
  parts: BscPart[];
  wires: BscWire[];
  labels: BscLabel[];
  probes: BscProbe[];
  [k: string]: unknown;
}

export type Severity = 'error' | 'warning';

export interface Diag {
  severity: Severity;
  code: string;
  message: string;
  fix: string;
  parts: string[];
  at: Pt[];
  time?: number | null;
  /** Which engine produced it ('js', 'wasm', 'editor'). */
  source?: string;
}

export interface Frame {
  t: number;
  /** Node voltages, index = engine net id. */
  nodeV: ArrayLike<number>;
  /** Per part (doc.parts order), per pin: current INTO the part. */
  pinI: ArrayLike<number>[];
  /** "x,y" grid point -> engine net id. */
  netOfPoint: Map<string, number>;
  /** Optional per-part extra readouts (e.g. regulator target voltage). */
  extra?: Record<string, Record<string, number>>;
}

export interface AdvanceReport {
  steps: number;
  /** Simulated seconds actually advanced. */
  simTime: number;
  wallMs: number;
  /** New diagnostics raised while advancing (E_NEWTON, E_TIMESTEP, ...). */
  diags: Diag[];
  /** True when the engine stopped because of an error and cannot continue until edited. */
  halted?: boolean;
}

export interface LiveEngine {
  readonly name: string;
  /** Parse + netlist + validate + initial state. Returns diagnostics (errors mean it cannot run). */
  load(doc: BscDoc): Diag[];
  /** Advance until simSec simulated or maxMs wall time, whichever first. */
  advance(simSec: number, maxMs: number): AdvanceReport;
  frame(): Frame;
  /** Live parameter change without restart. Returns a Diag on invalid key/value. */
  setParam(id: string, key: string, value: unknown): Diag | null;
  /** Topology edit: rebuild, keep state where nets / parts survive. */
  edit(doc: BscDoc): Diag[];
  /** Current timestep in seconds. */
  dt(): number;
  /** True when the loaded circuit can be advanced. */
  runnable(): boolean;
  dispose?(): void;
}

export const pkey = (x: number, y: number) => x + ',' + y;
export const ptKey = (p: Pt) => p[0] + ',' + p[1];
