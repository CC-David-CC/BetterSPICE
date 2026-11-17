// What a calculator button does to the circuit, worked out without the window (the node tests build the same documents):
// the ops at a free spot, ids and names that do not clash with the circuit, the measurements and the analysis setup in
// the same undo step, and what to open afterwards.
import type { Op } from '../editor/docops';
import type { BscDoc } from '../engine/types';
import { placePins, defaultVariant } from '../editor/symbols/catalog';
import type { CalcAction, CalcContext, CalcDef, CalcOpen, CalcState, Solved } from './types';

type Pt = [number, number];
type Box = [number, number, number, number];

/** Where the analysis setups live in a circuit (doc.sim.<key>), as the Analysis view saves them. */
export const SIM_KEY: Record<string, string> = { tran: 'simulate', ac: 'ac', dc: 'dc', op: 'op', step: 'step', fft: 'fft', tol: 'tol', noise: 'noise', pz: 'pz', loop: 'loopgain' };

export const labelOf = (a: CalcAction, s: CalcState, ctx: CalcContext) => (typeof a.label === 'function' ? a.label(s, ctx) : a.label);
export const openOf = (a: CalcAction, s: CalcState, r: Solved, ctx: CalcContext): CalcOpen | undefined => (typeof a.open === 'function' ? a.open(s, r, ctx) : a.open);

/** The grid points an op list puts on the sheet. */
export function opPoints(ops: Op[]): Pt[] {
  const pts: Pt[] = [];
  for (const o of ops as any[]) {
    if (o.op === 'add') {
      const p = o.part;
      if (Array.isArray(p.pins)) pts.push(...p.pins);
      else if (p.at) {
        try { pts.push(...placePins(p.type, p.variant ?? defaultVariant(p.type), p.at, { r: ((p.rot ?? 0) % 4 + 4) % 4, m: !!p.mirror }, p.p) as Pt[]); }
        catch { pts.push(p.at); }
        pts.push(p.at);
      }
    } else if (o.op === 'wire') pts.push(o.a, o.b);
    else if ((o.op === 'label' || o.op === 'power' || o.op === 'global') && o.at) pts.push(o.at);
    else if (o.op === 'place_part' && o.at) pts.push(o.at);
  }
  return pts;
}
const boxOf = (pts: Pt[]): Box | null => {
  if (!pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
};

/** Boxes the circuit already takes (each part, wire, label and sheet, with a margin). */
export function takenBoxes(doc: BscDoc, m = 3): Box[] {
  const out: Box[] = [];
  const add = (pts: Pt[], mm = m) => { const b = boxOf(pts); if (b) out.push([b[0] - mm, b[1] - mm, b[2] + mm, b[3] + mm]); };
  for (const p of doc.parts) add(p.pins as Pt[]);
  for (const w of doc.wires) add([[w[0], w[1]], [w[2], w[3]]], 1);
  for (const l of doc.labels) add([l.at as Pt], 3);
  for (const g of (doc as any).power ?? []) add([g.at], 2);
  for (const sh of doc.sheets ?? []) add([sh.at as Pt, [sh.at[0] + sh.size[0], sh.at[1] + sh.size[1]]], 2);
  for (const g of (doc as any).graphics ?? []) if (Array.isArray(g.at)) add([g.at], 3);
  return out;
}
const hits = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/**
 * A free origin for a circuit whose points, drawn at origin [0, 0], span `ext` (min x, min y, max x, max y): inside
 * `view` (grid units) when there is room, as near its centre as can be, else to the right of everything. inView says which.
 */
export function freeSpot(doc: BscDoc, ext: Box, view: Box | null): { at: Pt; inView: boolean } {
  const taken = takenBoxes(doc);
  // room for the part names and values above and beside the circuit
  const pad: Box = [ext[0] - 3, ext[1] - 4, ext[2] + 4, ext[3] + 3];
  const fits = (ox: number, oy: number) => !taken.some(t => hits([pad[0] + ox, pad[1] + oy, pad[2] + ox, pad[3] + oy], t));
  if (view) {
    const w = pad[2] - pad[0], h = pad[3] - pad[1];
    const cx = (view[0] + view[2]) / 2, cy = (view[1] + view[3]) / 2;
    let best: Pt | null = null, bd = Infinity;
    for (let y = Math.ceil(view[1]); y + h <= view[3]; y += 2) for (let x = Math.ceil(view[0]); x + w <= view[2]; x += 2) {
      const ox = x - pad[0], oy = y - pad[1];
      if (!fits(ox, oy)) continue;
      const d = Math.hypot(x + w / 2 - cx, y + h / 2 - cy);
      if (d < bd) { bd = d; best = [ox, oy]; }
    }
    if (best) return { at: [Math.round(best[0]), Math.round(best[1])], inView: true };
  }
  const all = boxOf(taken.flatMap(b => [[b[0], b[1]], [b[2], b[3]]] as Pt[]));
  if (!all) return { at: view ? [Math.round((view[0] + view[2]) / 2 - (ext[0] + ext[2]) / 2), Math.round((view[1] + view[3]) / 2 - (ext[1] + ext[3]) / 2)] : [0, 0], inView: !!view };
  return { at: [Math.round(all[2] + 4 - pad[0]), Math.round(all[1] - pad[1])], inView: false };
}

const PREFIX = /^(.*?)(\d+)$/;
/** A name not in `taken`: OUT -> OUT2, V1 -> V2, R_LED -> R_LED2. */
export function freeName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  const m = PREFIX.exec(name), stem = m ? m[1] : name;
  for (let k = m ? +m[2] + 1 : 2; ; k++) { const n = stem + k; if (!taken.has(n)) return n; }
}

/** Rename part ids, net label names and probe labels of `ops` that the circuit already has (and keep them apart from
 *  each other). Returns the ops and the renames (old -> new) of ids and of net names. */
export function uniqueNames(doc: BscDoc, ops: Op[]): { ops: Op[]; ids: Map<string, string>; nets: Map<string, string> } {
  const takenIds = new Set(doc.parts.map(p => p.id)), ownIds = new Set<string>();
  for (const o of ops as any[]) if (o.op === 'add' && typeof o.part.id === 'string') ownIds.add(o.part.id);
  const ids = new Map<string, string>();
  for (const id of ownIds) {
    if (!takenIds.has(id)) continue;
    const blocked = new Set([...takenIds, ...ownIds, ...ids.values()]);
    ids.set(id, freeName(id, blocked));
  }
  const takenNets = new Set<string>([...doc.labels.map(l => l.name), ...((doc as any).power ?? []).map((p: any) => p.net), ...((doc as any).globals ?? []).map((g: any) => g.name)]);
  const ownNets = new Set<string>();
  for (const o of ops as any[]) if (o.op === 'label') ownNets.add(o.name);
  const nets = new Map<string, string>();
  for (const n of ownNets) {
    if (!takenNets.has(n)) continue;
    nets.set(n, freeName(n, new Set([...takenNets, ...ownNets, ...nets.values()])));
  }
  const takenProbes = new Set(doc.probes.map(p => p.label));
  const netIn = (s: string) => { for (const [a, b] of nets) if (s === `V ${a}`) return `V ${b}`; return s; };
  const idIn = (s: string) => s.replace(/\b[A-Za-z_][\w]*\b/g, w => ids.get(w) ?? w);
  const out = (ops as any[]).map(o => {
    if (o.op === 'add' && ids.has(o.part.id)) return { ...o, part: { ...o.part, id: ids.get(o.part.id) } };
    if (o.op === 'label' && nets.has(o.name)) return { ...o, name: nets.get(o.name) };
    if (o.op === 'set' && ids.has(o.id)) return { ...o, id: ids.get(o.id) };
    if (o.op === 'probe') {
      const p = { ...o.probe };
      if (p.part && ids.has(p.part)) p.part = ids.get(p.part);
      p.label = idIn(netIn(p.label));
      if (takenProbes.has(p.label)) p.label = freeName(p.label, takenProbes);
      takenProbes.add(p.label);
      return { ...o, probe: p };
    }
    return o;
  }) as Op[];
  return { ops: out, ids, nets };
}

/** A signal name with the renames applied: V(OUT) -> V(OUT2), I(R1) -> I(R5). */
export function renameSignal(sig: string, ids: Map<string, string>, nets: Map<string, string>): string {
  return sig.replace(/\b([VI])\(([^)]*)\)/g, (_m, k: string, inner: string) => `${k}(${inner.split(',').map(x => { const t = x.trim(); return (k === 'V' ? nets.get(t) : ids.get(t)) ?? nets.get(t) ?? ids.get(t) ?? t; }).join(',')})`);
}
const renameText = (t: string, ids: Map<string, string>, nets: Map<string, string>) => t.replace(/\b[A-Za-z_]\w*\b/g, w => ids.get(w) ?? nets.get(w) ?? w);

export interface Prepared {
  ops: Op[];
  open?: CalcOpen;
  /** ids of the parts the edit adds */
  added: string[];
  /** the origin the circuit went to, and whether that is in the view */
  at: Pt; inView: boolean;
  /** the edit places a circuit (not just a parameter change) */
  places: boolean;
}

/** The edit and what follows it for one button press. `view`: the visible sheet, grid units. */
export function prepare(doc: BscDoc, def: CalcDef, action: CalcAction, s: CalcState, r: Solved, ctx: CalcContext, view: Box | null): Prepared {
  void def;
  const probe = action.ops(s, r, { ...ctx, placeAt: [0, 0] });
  const pts = opPoints(probe);
  const places = (probe as any[]).some(o => o.op === 'add' || o.op === 'wire' || o.op === 'place_part');
  let at: Pt = [0, 0], inView = true;
  let raw = probe;
  if (places && pts.length) {
    const spot = freeSpot(doc, boxOf(pts)!, view);
    at = spot.at; inView = spot.inView;
    raw = action.ops(s, r, { ...ctx, placeAt: at });
  }
  const { ops, ids, nets } = uniqueNames(doc, raw);
  // an analysis setup the action stores itself (the sweep a tolerance run repeats) follows the renames too
  for (const o of ops as any[]) {
    if (o.op === 'set' && o.id === '$doc' && typeof o.key === 'string' && o.key.startsWith('sim.') && o.value && typeof o.value === 'object') {
      const v = { ...o.value };
      if (typeof v.source === 'string') v.source = ids.get(v.source) ?? v.source;
      if (typeof v.out === 'string') v.out = renameSignal(v.out, ids, nets);
      o.value = v;
    }
  }
  const o0 = openOf(action, s, r, { ...ctx, placeAt: at });
  let open: CalcOpen | undefined;
  if (o0) {
    open = { ...o0 };
    if (o0.analysis) {
      const a0 = o0.analysis.args, args = { ...(typeof a0 === 'function' ? a0(s, r) : a0) };
      if (typeof args.source === 'string') args.source = ids.get(args.source) ?? args.source;
      if (typeof args.out === 'string') args.out = renameSignal(args.out, ids, nets);
      open.analysis = { kind: o0.analysis.kind, args };
      ops.push({ op: 'set', id: '$doc', key: `sim.${SIM_KEY[o0.analysis.kind]}`, value: { ...((doc.sim as any)?.[SIM_KEY[o0.analysis.kind]] ?? {}), ...args } } as Op);
    }
    if (o0.measurements?.length) {
      const ms = o0.measurements.map(m => { const { args, ...rest } = m; return { ...rest, ...(args ?? {}), signal: renameSignal(m.signal, ids, nets) }; });
      open.measurements = ms as any;
      const names = new Set(ms.map(m => m.name));
      const kept = ((doc as any).measurements ?? []).filter((m: any) => !names.has(m.name));
      ops.push({ op: 'doc', key: 'measurements', value: [...kept, ...ms] } as Op);
    }
    if (o0.note) open.note = renameText(o0.note, ids, nets);
  }
  const added = (ops as any[]).filter(o => o.op === 'add').map(o => o.part.id as string);
  return { ops, open, added, at, inView, places };
}

/** The probe labels an edit adds (after the renames): what the calculator's result is read from. */
export const probeLabels = (ops: Op[]) => (ops as any[]).filter(o => o.op === 'probe').map(o => o.probe.label as string);

/** In a circuit that already has probes, the calculator's probes go to a scope pane of their own (`pane`, the first free
 *  one), so the live scope shows its result alone; the user's probes stay where they are. Returns the ops unchanged when
 *  the circuit has no probes yet. */
export function ownScopePane(doc: BscDoc, ops: Op[], pane: number): Op[] {
  if (!doc.probes.length) return ops;
  return (ops as any[]).map(o => (o.op === 'probe' ? { ...o, probe: { ...o.probe, scope: pane } } : o)) as Op[];
}

/** The traces the Analysis view hides for a calculator's run: every probe of the circuit but the calculator's own, plus
 *  what the user had hidden already (the calculator's own are shown even if hidden before). Nothing is deleted. */
export function hiddenFor(allLabels: string[], ours: string[], hiddenBefore: string[]): string[] {
  const mine = new Set(ours);
  return [...new Set([...hiddenBefore.filter(n => !mine.has(n)), ...allLabels.filter(n => !mine.has(n))])];
}
