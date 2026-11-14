// How a dragged slider value reaches the live engine: the spans of the ramp (engine rampParam), pure so a test can load it.
/** A dragged value is reached linearly over the run time since the drag's previous one, as a turned pot, instead of
 *  jumping at one engine time (one jump per screen frame was a staircase on the scope). The first value of a drag
 *  ramps over one 60 Hz frame of run time; no ramp is longer than RAMP_MAX_S of wall time (times the timebase). */
export const RAMP_FIRST_S = 1 / 60, RAMP_MAX_S = 0.25;
/** The ramp spans (run seconds) for a dragged value sent at wall time `nowMs` when the drag's previous value went out at
 *  `lastMs` (0 = none): [first, max]. The engine ramps over its own run-time gap since the previous value while that is
 *  within `max`. A value that arrives late (a busy frame, a stalled worker) and falls outside it gets `first`, the wall
 *  gap since the previous one, so the parameter keeps moving across the gap at the drag's pace instead of one frame of
 *  ramp followed by a flat stretch. A first value or one after a pause longer than RAMP_MAX_S starts afresh. */
export function dragRampSpans(spd: number, nowMs: number, lastMs: number): [number, number] {
  const gap = lastMs > 0 ? (nowMs - lastMs) / 1000 : 0;
  const first = gap > 0 && gap <= RAMP_MAX_S ? Math.max(RAMP_FIRST_S, gap) : RAMP_FIRST_S;
  return [spd * first, spd * RAMP_MAX_S];
}
