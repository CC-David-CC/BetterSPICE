// Operating point on the schematic: after an operating point run (F9) the DC voltage of every net and the current
// through every two-pin part, written beside them in small muted text (toggle in the operating point result and in
// View > Operating point on the schematic, remembered). The values are the run's own rows (the table's numbers), and
// they go away as soon as the circuit changes: an edit makes new parts / wires / labels arrays, and the run is then
// another circuit's. Placement: opPlace.ts.
import { signal, computed, effect } from '@preact/signals';
import { rememberPref } from '../state/ui';
import * as C from '../state/circuit';
import type { BscDoc, Pt } from '../engine/types';
import type { Topology } from '../engine/topology';
import { eng } from '../engine/format';
import { flatName, flatOffsets, pathPrefix, hasSheets } from './flatten';
import type { Geometry } from './geometry';
import { partCands, wireCands, type OpItem, type Rect } from './opPlace';

/** View > Operating point on the schematic (off until the user turns it on). */
export const opOnSchematic = signal(false);
rememberPref('opOnSchematic', opOnSchematic, v => typeof v === 'boolean');

type OpEntry = { result: { kind: string; op?: { rows: { name: string; value: number; unit: string }[] } }; run: { parts?: unknown; wires?: unknown } | null };
/** the Analysis view's last operating point result and its run (fed from panels/analysis/state by startOpWatch) */
const opSource = signal<OpEntry | null>(null);
/** the circuit's labels and sheets when each operating point result came in (parts and wires are in its run info) */
const seenWith = new WeakMap<object, { labels: unknown; sheets: unknown }>();
let watching = false;
/** Follow the Analysis view's operating point results (called by the live editor once it exists; a dynamic import, so the
 *  editor does not pull the analysis state into its own module graph). */
export function startOpWatch() {
  if (watching) return;
  watching = true;
  void import('../panels/analysis/state').then(m => effect(() => {
    const e = (m.analysisResults.value.op ?? null) as OpEntry | null;
    if (e && !seenWith.has(e.result)) { const r = C.root.peek(); seenWith.set(e.result, { labels: r.labels, sheets: r.sheets }); }
    opSource.value = e;
  }));
}

export interface OpValues { rows: Map<string, number>; floor: Record<string, number> }
/** The operating point of the circuit as it is now (null: none, or the circuit changed since it ran). */
export const opNow = computed<OpValues | null>(() => {
  const e = opSource.value, r = C.root.value;
  if (!e || e.result.kind !== 'op' || !e.result.op?.rows.length) return null;
  const run = e.run, seen = seenWith.get(e.result);
  if (!run || run.parts !== r.parts || run.wires !== r.wires || (seen && (seen.labels !== r.labels || seen.sheets !== r.sheets))) return null;
  return opValues(e.result.op!.rows);
});

/** Row name -> value, and the display floor per unit: 1e-9 of the largest value of that unit in the run (solver residue
 *  reads 0, as in the operating point table). */
export function opValues(rows: { name: string; value: number; unit: string }[]): OpValues {
  const m = new Map<string, number>(), top: Record<string, number> = {};
  for (const x of rows) {
    if (!m.has(x.name)) m.set(x.name, x.value);
    const a = Math.abs(x.value);
    if (isFinite(a) && a > (top[x.unit] ?? 0)) top[x.unit] = a;
  }
  const floor: Record<string, number> = {};
  for (const u in top) floor[u] = top[u] * 1e-9;
  return { rows: m, floor };
}
const shown = (v: number, unit: string, o: OpValues) => (Math.abs(v) < (o.floor[unit] ?? 0) ? 0 : v);

/** One value on the schematic: what it is, its text, its value (as the table shows it) and where it may go. */
export interface OpLabel extends OpItem {
  kind: 'v' | 'i';
  /** net name (v) or part id (i) */
  name: string;
  /** the result row it shows ("V(OUT)", "V(N@12,4)", "I(R1)") */
  row: string;
  value: number;
  text: string;
  /** current: unit vector of the conventional current through the part (pin 1 to pin 2 when positive) */
  dir?: [number, number];
}

const G = 20;

/**
 * The values for the sheet on screen (`doc`, its topology and geometry; `path` = the sheet's instance path, '' at the
 * top). Net voltages first (every net but ground), then two-pin part currents (none for a part that carries no DC
 * current, a capacitor). `measure(text)` = width of the text in world px at the label font; `h` = the label height.
 */
export function opLabels(o: OpValues, doc: BscDoc, topo: Topology, geo: Geometry, path: string, root: BscDoc, measure: (t: string) => number, h: number): OpLabel[] {
  const out: OpLabel[] = [];
  const flat = hasSheets(root);
  const off: Pt = flat ? flatOffsets(root).get(path) ?? [0, 0] : [0, 0];
  const inst = path.slice(0, -1);
  // points of each net (pins, wire ends, labels)
  const pts: Pt[][] = Array.from({ length: topo.nNets }, () => []);
  for (const [k, n] of topo.netOf) { const i = k.indexOf(','); pts[n]?.push([+k.slice(0, i), +k.slice(i + 1)]); }
  /** the row of net n: its label's name, else the netlister's name of one of its points (flattened coordinates) */
  const rowOfNet = (n: number): string | undefined => {
    const nm = topo.netNames.get(n);
    if (nm) for (const c of flat ? [path + flatName(nm), '/' + flatName(nm), inst + ':' + flatName(nm), flatName(nm), nm] : [nm]) if (o.rows.has(`V(${c})`)) return `V(${c})`;
    for (const p of pts[n]) {
      const a = `V(N@${p[0] + off[0]},${p[1] + off[1]})`, b = `V(${path}N@${p[0]},${p[1]})`;
      if (o.rows.has(a)) return a;
      if (flat && o.rows.has(b)) return b;
    }
    return undefined;
  };
  // wires of each net, longest first
  const wiresOf: number[][] = Array.from({ length: topo.nNets }, () => []);
  doc.wires.forEach((_, i) => { const n = topo.wireNet[i]; if (n !== undefined && n >= 0) wiresOf[n]?.push(i); });
  const len = (i: number) => { const w = doc.wires[i]; return Math.abs(w[2] - w[0]) + Math.abs(w[3] - w[1]); };
  for (let n = 0; n < topo.nNets; n++) {
    if (n === 0 && topo.hasGround) continue;
    const row = rowOfNet(n), v = row === undefined ? undefined : o.rows.get(row);
    if (row === undefined || v === undefined || !isFinite(v)) continue;
    const value = shown(v, 'V', o), text = eng(value, 'V', 4), w = Math.ceil(measure(text)) + 4;
    const cands: [number, number][] = [];
    // beside its net label flags first (the name and the value read together), then along its wires, then at its pins
    for (const nl of geo.netLabels) {
      if (topo.netOf.get(nl.at[0] + ',' + nl.at[1]) !== n) continue;
      const cy = nl.at[1] * G, cx = nl.at[0] * G;
      if (nl.dir === 'r') cands.push([nl.x + nl.w + 4, cy - h / 2]);
      else if (nl.dir === 'l') cands.push([nl.x - 4 - w, cy - h / 2]);
      else if (nl.dir === 'u') cands.push([cx + 11, nl.y]);
      else cands.push([cx + 11, nl.y + nl.h - h]);
      cands.push([nl.x, nl.y - 3 - h], [nl.x, nl.y + nl.h + 3]);
    }
    for (const i of wiresOf[n].sort((a, b) => len(b) - len(a)).slice(0, 8)) {
      const wr = doc.wires[i];
      if (wr[0] !== wr[2] && wr[1] !== wr[3]) continue;
      cands.push(...wireCands(wr[0] * G, wr[1] * G, wr[2] * G, wr[3] * G, w, h));
    }
    for (const p of pts[n].slice(0, 6)) { const x = p[0] * G, y = p[1] * G; cands.push([x + 5, y - 4 - h], [x - 5 - w, y - 4 - h], [x + 5, y + 4], [x - 5 - w, y + 4]); }
    const nm = topo.netNames.get(n);
    out.push({ kind: 'v', id: 'v:' + n, name: nm ?? `N${n}`, row, value, text, w, h, cands });
  }
  for (const g of geo.parts) {
    const p = g.part;
    if (p.pins.length !== 2 || p.type === 'gnd') continue;
    const row = `I(${path}${p.id})`, i = o.rows.get(row);
    if (i === undefined || !isFinite(i)) continue;
    const value = shown(i, 'A', o);
    if (value === 0) continue;
    const [a, b] = p.pins, dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    const s = value > 0 ? 1 : -1;
    const text = eng(Math.abs(value), 'A', 4), w = Math.ceil(measure(text)) + 4 + ARROW;
    const vertical = Math.abs(dy) >= Math.abs(dx);
    out.push({ kind: 'i', id: 'i:' + p.id, name: p.id, row, value, text, w, h, cands: partCands(g.box as Rect, vertical, w, h, 4, g.hit as Rect), dir: [s * dx / l, s * dy / l] });
  }
  return out;
}
/** room for the current's direction arrow before its text, world px */
export const ARROW = 9;

/** The sheet path prefix of the sheet on screen. */
export const sheetPrefix = () => pathPrefix(C.sheetPath.peek());
