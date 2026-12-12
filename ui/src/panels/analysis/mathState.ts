// Waveform math: the rows of the Math panel. The Analysis plot and the live scope each keep their
// own list (M1, M2 ...), the same panel and the same expressions work in both. The Transient plot's rows are saved with the circuit (the .bsc `math` list).
import { signal, effect, type Signal } from '@preact/signals';
import { root, applyOps } from '@/state/circuit';
import { PALETTE, TEMPLATES, rowName, rowsToDoc, rowsFromDoc, type MathRow } from './mathExpr';

export interface MathStore { live: boolean; rows: Signal<MathRow[]>; open: Signal<boolean> }
export const anMathStore: MathStore = { live: false, rows: signal<MathRow[]>([]), open: signal(false) };
export const liveMathStore: MathStore = { live: true, rows: signal<MathRow[]>([]), open: signal(false) };
/** the row the panel should scroll to and put the caret in (a chip was clicked, a trace menu item was used) */
export const mathFocus = signal<{ live: boolean; id: number } | null>(null);

/** probes the plot and the scope keep out of sight: they are in the run only so the math can read them (I(RF) ...) */
export const mathOnly = signal<string[]>([]);
/** the FFT pane's settings: window and unit */
export const fftOpts = signal<{ window: string; unit: 'dBV' | 'Vrms' }>({ window: 'hann', unit: 'dBV' });

/** the row whose expression is being typed with suggestions open: its error waits */
export const mathTyping = signal<number | string | null>(null);

/** the FFT pane's window list is open */
export const winOpen = signal(false);
export const winPos = signal<{ x: number; y: number; doc: Document }>({ x: 0, y: 0, doc: typeof document === 'undefined' ? (undefined as unknown as Document) : document });

let nextId = 1;
/** a new row (M1, M2 ...); the panel opens on it */
export function addMathRow(s: MathStore, expr: string, colour?: string): MathRow {
  const rows = s.rows.peek(), n = rows.reduce((m, r) => Math.max(m, r.n), 0) + 1;
  const row: MathRow = { id: nextId++, n, expr, colour: colour ?? PALETTE[(n - 1) % PALETTE.length], on: true };
  s.rows.value = [...rows, row];
  s.open.value = true;
  mathFocus.value = { live: s.live, id: row.id };
  return row;
}
export const setMathRow = (s: MathStore, id: number, patch: Partial<MathRow>) => { s.rows.value = s.rows.peek().map(r => (r.id === id ? { ...r, ...patch } : r)); };
export const dropMathRow = (s: MathStore, id: number) => { s.rows.value = s.rows.peek().filter(r => r.id !== id); };
/** the row of a math trace by its plot name (M1) */
export const rowByName = (s: MathStore, name: string) => s.rows.peek().find(r => rowName(r) === name);
/** a trace of the live scope that is a math row (M1): the scope's probe items (FFT, move, rename, colour) do not apply */
export const isLiveMath = (name: string) => !!rowByName(liveMathStore, name);
/** the number on the Math button: the math traces drawn (switched on; the live scope draws no FFT, that is its FFT tab) */
export const mathBadge = (s: MathStore) => s.rows.value.filter(r => r.on && !(s.live && /^\s*fft\(/i.test(r.expr))).length;
/** open the panel on the row of a math trace */
export function openMathRow(s: MathStore, name: string) { const r = rowByName(s, name); if (!r) return; s.open.value = true; mathFocus.value = { live: s.live, id: r.id }; }
/** a template with its first trace swapped for the picked one: V(OUT) in the template becomes `trace` */
export function templateExpr(id: string, trace?: string): string {
  const t = TEMPLATES.find(x => x.id === id)!;
  return trace ? t.expr.replace(/V\(OUT\)/g, trace) : t.expr;
}

// the Transient plot's rows live in the open circuit's `math` list: a circuit opened with one gets its rows, a row
// added, edited or dropped is written back into the document (so Save keeps it; a file without the list loads as before)
// (compared as the rows read them: a file row without a colour is the same row as the one the panel shows)
const same = (a: unknown, b: unknown) => JSON.stringify(rowsToDoc(rowsFromDoc(a ?? []))) === JSON.stringify(b ?? []);
effect(() => {
  const d = root.value;
  if (same(d.math, rowsToDoc(anMathStore.rows.peek()))) return;
  const rows = rowsFromDoc(d.math, nextId);
  nextId += rows.length;
  anMathStore.rows.value = rows;
});
effect(() => {
  const m = rowsToDoc(anMathStore.rows.value), d = root.peek();
  if (same(d.math, m)) return;
  // a row added, edited or dropped is an edit of the circuit like any other: one undo step (typing in a row is one step)
  applyOps({ op: 'doc', key: 'math', value: m.length ? m : undefined }, 'user', { summary: 'Math traces', merge: 'math-rows' });
});
