// View > Interface size: the fixed steps and the window-size rules (pure, no imports, so a plain node test can load them).
/** The only sizes there are, in percent. */
export const STEPS = [90, 100, 110, 120, 130, 140, 150] as const;
export type Step = typeof STEPS[number];
/** The app's smallest layout in CSS px (tauri.conf minWidth x minHeight). */
export const MIN_W = 1024, MIN_H = 640;

/** Anything that is not one of the steps (a stored 300, 'abc', null) is 100 %. */
export const clampStep = (v: unknown): Step => (STEPS as readonly unknown[]).includes(v) ? v as Step : 100;

/** A step is offered when the window still holds the minimum layout at that size. `w` and `h` are the window's CSS px
 *  at the size now applied (`current`); at `step` they become w*current/step. Steps of 100 % or less always fit. */
export function stepFits(step: number, w: number, h: number, current: number): boolean {
  return step <= 100 || (w * current / step >= MIN_W && h * current / step >= MIN_H);
}

/** The largest step not above `saved` that fits the window now (the saved choice itself is never changed). */
export function effectiveStep(saved: unknown, w: number, h: number, current: number): Step {
  const s = clampStep(saved);
  for (let i = STEPS.indexOf(s); i >= 0; i--) if (stepFits(STEPS[i], w, h, current)) return STEPS[i];
  return 90;
}
