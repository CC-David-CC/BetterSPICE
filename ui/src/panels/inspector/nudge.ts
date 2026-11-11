// Keyboard nudging of an Inspector value (Up / Down in a field): one step, Shift ten steps, Ctrl a tenth of a step.
// A step is the field's own linear `step` when it has one, else one in the second significant digit of the decade the
// value moves into (4.7k -> 4.8k, 1.0 -> 0.99). The result stays inside the field's limits. Pure (unit tests: nudge).
import type { ParamLimit } from './params';

export interface NudgeKeys { shift?: boolean; ctrl?: boolean }
export interface NudgeOpts { step?: number; limit?: ParamLimit }

const tidy = (x: number) => Number(x.toPrecision(10));

/** Multiplier of the step for the keys held: Shift x10, Ctrl x0.1, both together cancel out. */
export function nudgeFactor(keys: NudgeKeys = {}): number {
  return (keys.shift ? 10 : 1) * (keys.ctrl ? 0.1 : 1);
}

/** The step one key press moves `v` by, going `dir`. */
export function nudgeStep(v: number, dir: 1 | -1, keys: NudgeKeys = {}, opts: NudgeOpts = {}): number {
  const f = nudgeFactor(keys);
  if (opts.step) {
    const s = opts.step * f;
    // a whole-number field never steps by a fraction
    return opts.limit?.int ? Math.max(1, Math.round(s)) : s;
  }
  if (!isFinite(v) || v === 0) return 0.1 * f;
  // the decade of the value we move towards: going down from 1.0 steps by 0.01 (to 0.99), going up by 0.1 (to 1.1)
  const a = Math.abs(v), towardZero = Math.sign(v) !== dir;
  return Math.pow(10, Math.floor(Math.log10(towardZero ? a * (1 - 1e-9) : a)) - 1) * f;
}

/** The value after one press of Up (dir 1) or Down (-1): the step that way, ending on a multiple of the plain step (of
 *  the fine one with Ctrl), so 81.9 % goes up to 82 % and down to 81 %, with Shift up to 91 %. Kept inside the limits:
 *  past a `ge` / `le` limit it stops on the limit, a value that would reach a `gt` limit stays where it is. NaN stays NaN. */
export function nudge(v: number, dir: 1 | -1, keys: NudgeKeys = {}, opts: NudgeOpts = {}): number {
  if (!isFinite(v)) return v;
  const s = nudgeStep(v, dir, keys, opts);
  const g = Math.min(s, nudgeStep(v, dir, {}, opts));
  const q = (v + dir * (s - g)) / g;
  let nv = tidy((dir > 0 ? Math.floor(q + 1e-9) + 1 : Math.ceil(q - 1e-9) - 1) * g);
  const l = opts.limit;
  if (!l) return nv;
  if (l.ge !== undefined && nv < l.ge) nv = l.ge;
  if (l.le !== undefined && nv > l.le) nv = l.le;
  if (l.gt !== undefined && !(nv > l.gt)) return v;
  if (l.int) nv = Math.round(nv);
  return nv;
}
