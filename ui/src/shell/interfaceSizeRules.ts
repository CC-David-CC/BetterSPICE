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

/* ---- the web app's interface size: CSS `zoom` on <html> (the desktop app zooms its webview, which needs none of this).
 * Under CSS zoom Z the window keeps its screen size (innerWidth, media queries, vw / vh) while the layout is Z times
 * narrower in CSS px, so the page's own window-relative CSS is rewritten to mean what it means at 100 %. */

const NUM = /(-?\d*\.?\d+)(px|em|rem)\b/g;
const round = (n: number) => Math.round(n * 1e4) / 1e4;

/** A media query for a page drawn at CSS zoom `z`: widths and heights in px / em are measured on the screen, the layout
 *  is `z` times smaller, so `(max-width: 1600px)` becomes `(max-width: 2400px)` at 1.5 and switches at the same layout
 *  width as at 100 %. Other features (orientation, prefers-*, device-width) are left as they are. */
export function scaleMediaText(text: string, z: number): string {
  if (z === 1) return text;
  return text.replace(/\(([^()]*)\)/g, (m, inner: string) =>
    /\b(width|height)\b/.test(inner) && !/device-/.test(inner) ? '(' + inner.replace(NUM, (_s, n: string, u: string) => round(+n * z) + u) + ')' : m);
}

const VP = /(^|[^\w.-])(-?\d*\.?\d+)(vw|vh|vmin|vmax|dvw|dvh|svw|svh|lvw|lvh|vi|vb)\b/g;
/** True when a CSS value has a window-relative unit (vw, vh, dvh, vmin...). */
export const hasViewportUnit = (value: string) => { VP.lastIndex = 0; const r = VP.test(value); VP.lastIndex = 0; return r; };
/** A CSS value for a page drawn at CSS zoom `z`: `100vw` is the screen width in CSS px, which the zoom then makes `z` times
 *  wider than the window, so it becomes `66.6667vw` at 1.5. */
export function scaleViewportUnits(value: string, z: number): string {
  if (z === 1) return value;
  return value.replace(VP, (_s, pre: string, n: string, u: string) => pre + round(+n / z) + u);
}
