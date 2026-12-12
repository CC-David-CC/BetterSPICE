// What `bspice mcp` sends the page with a tool result (`_meta["betterspice/view"]`, docs/AGENT_API.md "MCP Apps"), and
// how it becomes the waveform viewer's panes. Pure: tests/mcp-app-view.test.mjs runs it in node.

export const META_KEY = 'betterspice/view';

export interface ViewSeries { name: string; unit: string; y: (number | null)[] }
export interface ViewPlot { analysis: string; xName?: string; xUnit: string; xLog?: boolean; x: number[]; series: ViewSeries[]; more?: number; probed?: number }
export interface ViewValue { name: string; value: number | null; unit: string }
/** A summary row of an import (`tone`: ok or warn). */
export interface ViewRow { k: string; v: string; tone?: string }
/** The run's net voltages on the schematic's points: `at` holds [x, y, index into v]. */
export interface ViewNets { at: [number, number, number][]; v: number[] }
/** A tolerance run's card (a background task or a plain call): its state and, once done, the statistics. */
export interface ViewTolPart { id: string; key: string; share: number; nominal: number | null; tolPct: number | null }
export interface ViewTol {
  mode: 'mc' | 'worst'; name: string; kind: string; unit: string; runs: number | null; failed: number; seed: number; dist: string;
  yieldPct: number | null; pass: number | null; count: number; limitMin: number | null; limitMax: number | null;
  nominal: number | null; mean: number | null; sigma: number | null; min: number | null; max: number | null; minRun: number | null; maxRun: number | null;
  sens: ViewTolPart[];
}
export interface ViewTask {
  /** the MCP task behind the card; null for a plain call */
  id: string | null;
  state: 'working' | 'done' | 'cancelled' | 'failed';
  title: string;
  runs: number | null;
  /** the engine's honest share of the runs done; null while it cannot count */
  fraction: number | null;
  message: string | null;
  /** what the run was called with, for Run again */
  args?: Record<string, unknown>;
  async?: boolean;
  tol?: ViewTol;
}
export interface ViewPayload { v: number; task?: ViewTask | null; tool: string; mode?: string; circuit?: object | null; plot?: ViewPlot | null; values?: ViewValue[] | null; file?: string | null; rows?: ViewRow[] | null; nets?: ViewNets | null; upload?: boolean; plots?: Record<string, ViewPlot> | null }

/** The payload of a tool result: `_meta[META_KEY]`, else `structuredContent` when it has the same shape. */
export function payloadOf(r: { _meta?: Record<string, unknown>; structuredContent?: unknown } | null | undefined): ViewPayload | null {
  if (!r) return null;
  const ok = (p: unknown): p is ViewPayload => !!p && typeof p === 'object' && typeof (p as ViewPayload).v === 'number' && ('circuit' in (p as object) || 'plot' in (p as object) || 'values' in (p as object));
  const m = r._meta?.[META_KEY];
  if (ok(m)) return m;
  if (ok(r.structuredContent)) return r.structuredContent;
  return null;
}

export interface PlotSeries { name: string; unit: string; values: Float64Array }
export interface PlotPane { series: PlotSeries[]; yLabel: string }

/** One pane per unit, in the order the units first appear (V, then A, ...). null is NaN (a gap). */
export function panesOf(p: ViewPlot): { x: Float64Array; panes: PlotPane[] } {
  const n = p.x.length;
  const x = Float64Array.from(p.x, v => (v === null ? NaN : v));
  const byUnit = new Map<string, PlotSeries[]>();
  for (const s of p.series) {
    const values = new Float64Array(n);
    for (let i = 0; i < n; i++) { const v = s.y[i]; values[i] = v === null || v === undefined ? NaN : v; }
    const u = s.unit || '';
    if (!byUnit.has(u)) byUnit.set(u, []);
    byUnit.get(u)!.push({ name: s.name, unit: u, values });
  }
  return { x, panes: [...byUnit.entries()].map(([u, series]) => ({ series, yLabel: u })) };
}

const KIND: Record<string, string> = { tran: 'Transient', ac: 'AC sweep', dc: 'DC sweep', op: 'Operating point', noise: 'Noise' };
export const kindLabel = (a: string) => KIND[a] ?? a;
