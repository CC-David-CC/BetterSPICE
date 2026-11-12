// The MCU debugger's messages and state (crates/bs-engine/src/devices/ext/mcu_debug.rs, Live::debug). Shared by the live
// core (worker), the WASM adapter and the UI-thread store (mcuDebug.ts); types only, nothing runs here.

/** A debugger command for one MCU part. */
export type DbgCmd =
  | { op: 'bp'; lines: number[] }
  | { op: 'pause' }
  | { op: 'step' }
  | { op: 'cont' }
  | { op: 'state' }
  | { op: 'off' };

export interface DbgPin {
  name: string;
  /** role words: "out", "in, pull-up", "analog 12 bit", "pwm 1 kHz", "U uart TX" ... */
  kind: string;
  volts: number;
  /** Schmitt level the chip reads */
  level: boolean;
  /** written level / duty / volts, the analog reading, or the read level of an input */
  value: number;
  /** ADC code (analog pins) */
  code?: number;
  /** PWM duty in effect and the one waiting for the next period */
  duty?: number;
  next?: number;
  read?: number;
}

export interface DbgBus { name: string; kind: string; rate: number; busy: boolean; queued: number; bytes: number[]; rx: number; ack?: number; id?: number }

export interface DbgThread { name: string; state: string; line: number | null; until: number | null }

export interface DbgState {
  /** breakpoints set, or a pause / step waiting: the engine checks this part after every step */
  armed: boolean;
  halted: boolean;
  line: number | null;
  thread: string | null;
  why: 'breakpoint' | 'step' | 'pause' | null;
  /** time of the stop, else the part's latest time */
  t: number;
  /** the chip is powered and runs its program */
  running: boolean;
  failed: boolean;
  bps: number[];
  /** lines that hold a statement (a breakpoint elsewhere never stops) */
  lines: number[];
  vars: [string, number][];
  pins: DbgPin[];
  vdd: number;
  buses: DbgBus[];
  threads: DbgThread[];
}

/** The core's answer to a debugger command, and its notice when a program halted on its own (no id). */
export interface DbgMsg {
  t: 'debug';
  id?: number;
  part: string;
  state: DbgState | null;
  /** 'none': a step found no next statement within the core's time limit; 'error': the engine refused (see error) */
  note?: 'none' | 'error';
  error?: string;
  /** the core is running the circuit to the next statement (Step across a wait) */
  stepping?: boolean;
  /** this message reports a new stop: the live view paused there */
  halt?: boolean;
}
