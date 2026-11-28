// "All signals" lists every engine signal of a run (V(OUT), I(R1)); the circuit's probes read some of them under their
// own names and colours ("Output ripple", "I R1"). Which engine signal each probe's trace is, and which signals the list
// plots before the user picks any: the probes, in probe order. No engine or UI imports (ui/tests/probe-signals.test.mjs).
import type { Series } from './types';

/** A probe's trace of the run and what it reads: V for a voltage, I for a current, Q for a part's physical quantity
 *  (a readout signal, "@M1[rpm]"). */
export interface ProbedTrace { s: Series; kind: 'V' | 'I' | 'Q' }

/** The same samples: one array, or equal first and last 64 samples (a probe's trace copied from the engine's series). */
function sameSamples(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a === b) return true;
  if (a.length !== b.length || !a.length) return false;
  for (let i = 0; i < Math.min(64, a.length); i++) if (a[i] !== b[i] && !(Number.isNaN(a[i]) && Number.isNaN(b[i]))) return false;
  for (let i = Math.max(0, a.length - 64); i < a.length; i++) if (a[i] !== b[i] && !(Number.isNaN(a[i]) && Number.isNaN(b[i]))) return false;
  return true;
}

/** Engine signal name -> the probe trace that reads it (the same samples, V(OUT) of probe "V OUT"). Each probe trace
 *  and each engine signal is used once; a voltage probe never takes a current with the same samples. */
export function probeSignalMap(all: readonly Series[], probed: readonly ProbedTrace[]): Map<string, Series> {
  const m = new Map<string, Series>(), used = new Set<Series>();
  for (const a of all) {
    const q = a.name.startsWith('@') ? 'Q' : /^([VI])\(/.exec(a.name)?.[1];
    const hit = probed.find(x => x.s.values === a.values) ?? (q ? probed.find(x => x.kind === q && sameSamples(x.s.values, a.values)) : undefined);
    if (hit && !m.has(a.name) && !used.has(hit.s)) { m.set(a.name, hit.s); used.add(hit.s); }
  }
  return m;
}

/** The engine signals the run's plotted traces (`series`: the probes in probe order, then the cross-probed traces) are,
 *  in that order: a trace's engine signal by `sigProbe`, else the signal of the same name. A trace with no signal in
 *  the list is left out. */
export function probeSignalNames(series: readonly { name: string }[], all: readonly { name: string }[], sigProbe: ReadonlyMap<string, { name: string }>): string[] {
  const have = new Set(all.map(s => s.name)), byTrace = new Map<string, string>();
  for (const [eng, s] of sigProbe) if (have.has(eng) && !byTrace.has(s.name)) byTrace.set(s.name, eng);
  const out: string[] = [];
  for (const s of series) {
    const n = byTrace.get(s.name) ?? (have.has(s.name) ? s.name : undefined);
    if (n !== undefined && !out.includes(n)) out.push(n);
  }
  return out;
}

/** How many signals are plotted when the run has no probes. */
const FIRST_N = 6;

/** The names plotted now, in plot order: the user's choice, else the engine signals of the run's probes in probe order
 *  (`probes`: names in `all`, from probeSignalNames), else the first FIRST_N signals. */
export function pickedNames(all: readonly { name: string }[], probes: readonly string[], pick: readonly string[] | null): string[] {
  const have = new Set(all.map(s => s.name));
  if (pick) return pick.filter(n => have.has(n));
  const pr = probes.filter(n => have.has(n));
  return pr.length ? pr : all.slice(0, FIRST_N).map(s => s.name);
}

/** The user's new choice: `names` in their order (the plotted ones first, added ones after them), each once, only
 *  signals of the run. Adding a signal leaves the order (and so the legend) of the plotted ones as it was. */
export function pickList(all: readonly { name: string }[], names: readonly string[]): string[] {
  const have = new Set(all.map(s => s.name));
  return [...new Set(names)].filter(n => have.has(n));
}
