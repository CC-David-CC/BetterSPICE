// The Threads setting (Simulate > Threads): how many cores simulations may use. Auto (the default) leaves one core for
// the UI: a parameter step runs its values side by side in the analysis worker pool (each worker its own WASM engine;
// the live engine keeps its own worker, so the pool gets cores - 2), and the desktop app's native engines get
// cores - 1 (bs-engine jobs, ngspice's OpenMP device evaluation). A single transient always runs on one thread: its
// time steps depend on each other. Remembered per viewer (localStorage bs.prefs).
import { signal, effect } from '@preact/signals';
import { rememberPref } from './ui';
import { isDesktop } from '../agent/desktop';

export type ThreadSetting = 'auto' | number;

/** Logical cores the browser reports (4 when it does not say). */
export const cores = (): number => (typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4);

/** What Auto means for the native engines: every core but one. */
export const autoThreads = (): number => Math.max(1, cores() - 1);

export const threadSetting = signal<ThreadSetting>('auto');
// (a count from a bigger machine goes back to Auto: the status bar said "32 of 24 cores" and no menu entry was ticked)
rememberPref('threads', threadSetting, v => v === 'auto' || (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= cores()));

/** Threads a native run may use: the setting, Auto = cores - 1 (at least 1). */
export function nativeThreads(): number {
  const s = threadSetting.value;
  return s === 'auto' ? autoThreads() : Math.max(1, s);
}

/** Workers the analysis pool may run at once: the setting, Auto = cores - 2 (the UI thread and the live engine keep
 *  theirs), at least 1, at most 16 (each worker holds its own engine and copy of the circuit). */
export function poolThreads(): number {
  const s = threadSetting.value;
  return Math.min(16, s === 'auto' ? Math.max(1, cores() - 2) : Math.max(1, s));
}

/** Menu choices: Auto, then 1, 2, 4, 8 ... and the core count itself. */
export function threadChoices(): number[] {
  const n = cores(), out: number[] = [];
  for (let k = 1; k < n; k *= 2) out.push(k);
  out.push(n);
  return out;
}

/** Threads the last finished run used ("Simulated on 7 threads" in the status bar); null before the first run. */
export const lastRunThreads = signal<number | null>(null);
export const threadsLabel = (n: number) => `Simulated on ${n} thread${n === 1 ? '' : 's'}`;

// the desktop app's native engines follow the setting (src-tauri set_threads); a build without the command ignores it
if (isDesktop()) effect(() => {
  const s = threadSetting.value;
  import('@tauri-apps/api/core').then(({ invoke }) => invoke('set_threads', { threads: s === 'auto' ? null : s })).catch(() => { /* older desktop build */ });
});
