// The Analysis plot's zoom, remembered while the results are open: the x window and each chart's y range, per analysis
// tab and per way of showing it (the Analysis or Split view, a pop-out; one chart, one per unit, one per trace, currents on
// the volts chart, the user's own charts). Switching tab, view or layout and back shows the plot as it was left.
//  - A key seen for the first time starts at the x window last shown for the same tab (the same axis), its charts fitted.
//  - A new run of the tab keeps each kept window where the new run covers it (cut to the part it covers) and fits the
//    plot when none of the window is left.
//  - Another circuit forgets them all (AnalysisView.tsx).
// No UI imports (ui/tests/view-memory.test.mjs).

export type Range = [number, number];
/** One plot's view: the x window (null = the whole run) and the y range of each chart by its place (null = fitted). */
export interface PlotView { x: Range | null; y: (Range | null)[]; y2: (Range | null)[] }

const views = new Map<string, PlotView>();
/** the key last shown per tab (the part of the key before the first "|") */
const lastKey = new Map<string, string>();
const tabOf = (key: string) => key.split('|')[0];

/** The view kept under `key`; a key never shown takes the x window last shown for its tab, with fitted charts. */
export function viewOf(key: string): PlotView {
  const v = views.get(key);
  if (v) return v;
  const k = lastKey.get(tabOf(key)), from = k ? views.get(k) : undefined;
  return { x: from?.x ?? null, y: [], y2: [] };
}

/** Keep the view shown under `key`. */
export function keepView(key: string, v: PlotView): void {
  views.set(key, { x: v.x, y: [...v.y], y2: [...v.y2] });
  lastKey.set(tabOf(key), key);
}

/** Forget every kept view (another circuit). */
export function clearViews(): void { views.clear(); lastKey.clear(); }

/** A kept x window against the run's span: the part the run covers, null (the whole run) when none of it is left. */
export function clipToSpan(x: Range | null, span: Range): Range | null {
  if (!x) return null;
  const lo = Math.max(span[0], x[0]), hi = Math.min(span[1], x[1]);
  return hi > lo ? (lo === x[0] && hi === x[1] ? x : [lo, hi]) : null;
}
