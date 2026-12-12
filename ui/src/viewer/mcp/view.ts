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
export interface ViewPayload { v: number; tool: string; mode?: string; circuit?: object | null; plot?: ViewPlot | null; values?: ViewValue[] | null; file?: string | null; rows?: ViewRow[] | null; nets?: ViewNets | null; upload?: boolean; plots?: Record<string, ViewPlot> | null }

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
