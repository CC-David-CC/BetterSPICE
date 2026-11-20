// The honest numbers of a run's progress line: the percent shown, and the time left. Pure functions (ui/tests/timeLeft.test.mjs).
//
// A bar that says 100 % has to be done: the percent is rounded down and held at 99 until the engine has said it is
// finished (runStep moves the line to the wrap-up step then). The time left covers every phase still to come: the
// simulation left (projected from the recent progress) and the wrap-up (receiving, reading and drawing the result),
// which is measured on the last run of the circuit (scaled by its steps) or, while the result is coming in, from the
// rate the bytes arrive at. Where a phase cannot be timed the figure is "at least"; where nothing is known, no figure.

/** The percent to show for work still going: rounded down, never above 99. */
export function showPct(pct: number): number {
  return Math.max(0, Math.min(99, Math.floor(pct + 1e-9)));
}
/** A share of work still going for a bar (0 to 0.99). */
export function barFrac(frac: number): number {
  return Math.max(0, Math.min(0.99, frac));
}

/** What the last run of a circuit spent wrapping up, and the steps it made (the result's size goes with them). */
export interface WrapMemory { s: number; steps: number }
/** The wrap-up seconds expected now (null when this circuit has no measured run). */
export function wrapGuess(m: WrapMemory | null | undefined, steps: number): number | null {
  if (!m || !(m.s >= 0)) return null;
  return steps > 0 && m.steps > 0 ? m.s * (steps / m.steps) : m.s;
}

export interface LeftIn {
  /** seconds since the run started */ secs: number;
  /** the simulating step is the one going (not preparing, not wrapping up) */ simulating: boolean;
  /** the wrap-up step is the one going */ wrapping: boolean;
  /** projected whole simulation time (s) and whether it is a lower bound; else the estimate made before the run */
  total: number | null; lowerBound: boolean;
  /** seconds into the run when the wrap-up began / when the bytes began to arrive */ wrapAt?: number | null; recvAt?: number | null;
  /** bytes received and in all, while receiving */ done?: number; bytes?: number;
  /** the wrap-up time of the last run of this circuit, scaled (wrapGuess) */ wrapMeasured: number | null;
}
export interface Left { s: number; atLeast: boolean }
/** The time left in seconds, or null when nothing true can be said. */
export function timeLeft(a: LeftIn): Left | null {
  const ok = (s: number, atLeast: boolean): Left | null => (s >= 1 ? { s, atLeast } : null);
  if (a.wrapping) {
    const w = Math.max(0, a.secs - (a.wrapAt ?? a.secs));
    // the bytes still to come at the rate they came at, the reading and drawing after them not yet timed
    if (a.bytes && a.done != null && a.recvAt != null) {
      const r = a.secs - a.recvAt;
      if (r >= 2 && a.done / a.bytes >= 0.05) return ok(((a.bytes - a.done) / a.done) * r, a.wrapMeasured == null);
    }
    if (a.wrapMeasured != null) return ok(a.wrapMeasured - w, false);
    return null;
  }
  if (!a.simulating || a.total == null) return null;
  const sim = a.total - a.secs;
  // past its projected end and still going: there is no honest figure
  if (!(sim > 0)) return null;
  return ok(sim + (a.wrapMeasured ?? 0), a.lowerBound || a.wrapMeasured == null);
}
