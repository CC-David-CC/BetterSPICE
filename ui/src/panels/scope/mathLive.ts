// Waveform math in the live scope: the same rows as the Analysis plot, worked out from the scope's own
// samples (x in seconds, newest 0) with every frame. A math trace lives in the pane of the first trace it uses.
import { evalRows, type RowResult, type Sig } from '@/panels/analysis/mathExpr';
import { effect } from '@preact/signals';
import { addScope, scopesShown } from './scopes';
import { liveMathStore } from '@/panels/analysis/mathState';

interface ScopeLike { x: ArrayLike<number>; series: { name: string; unit: string; values: ArrayLike<number>; scope?: number }[] }
let lastSc: unknown = null, lastRows: unknown = null, lastRes: RowResult[] = [];
/** the rows worked out for this frame (one evaluation shared by the panes and the panel) */
export function liveResults(sc: ScopeLike): RowResult[] {
  const rows = liveMathStore.rows.value;
  if (lastSc === sc && lastRows === rows) return lastRes;
  lastSc = sc; lastRows = rows;
  lastRes = sc.x.length > 1 ? evalRows(rows, { t: sc.x, sigs: sc.series as Sig[] }) : [];
  return lastRes;
}
const isFft = (e: string) => /^\s*fft\(/i.test(e);
const drawn = () => liveMathStore.rows.peek().filter(x => !isFft(x.expr));
/** the pane a math trace is drawn in: one of its own, after the panes of the probes (as the Analysis plot gives each its own pane) */
export const homePane = (r: RowResult, _sc: ScopeLike) => 1 + drawn().findIndex(x => x.id === r.row.id);
// enough scope panes for every math trace
effect(() => { const n = liveMathStore.rows.value.filter(x => !isFft(x.expr)).length; while (scopesShown.peek() < 1 + n) addScope(); });
