// Pure document operations. Every edit (user, hotkey, AI) is one of these ops; applyOp returns a new doc.
import type { BscDoc, BscLabel, BscPart, BscProbe, BscWire, Pt } from '../engine/types';
import { pkey } from '../engine/types';
import { CATALOG, defaultVariant, fitOrient, placePins, xform, type Orient } from './symbols/catalog';
import { engv } from '../engine/format';

export type Op =
  | { op: 'add'; part: Partial<BscPart> & { type: string; at?: Pt; rot?: number; mirror?: boolean } }
  | { op: 'wire'; a: Pt; b: Pt; via?: 'hv' | 'vh' }
  | { op: 'move'; ids: string[]; dx: number; dy: number }
  | { op: 'rotate'; ids: string[]; dir?: 1 | -1 }
  | { op: 'mirror'; ids: string[] }
  | { op: 'set'; id: string; key: string; value: unknown }
  | { op: 'del'; ids: string[] }
  | { op: 'label'; name: string; at: Pt }
  | { op: 'probe'; probe: BscProbe }
  | { op: 'doc'; key: string; value: unknown };

/** Change class, used by the live engine: params only -> setParam, otherwise edit (topology). */
export type ChangeKind = 'params' | 'topology' | 'meta' | 'load';

export interface OpResult { doc: BscDoc; summary: string; partIds: string[]; kind: ChangeKind; added?: string[] }

/* ------------------------------------------------------------ element ids */
export const wireId = (w: BscWire) => `w:${w[0]},${w[1]},${w[2]},${w[3]}`;
export const labelId = (l: BscLabel) => `l:${l.name}@${l.at[0]},${l.at[1]}`;
export const probeId = (p: BscProbe) => `p:${p.label}`;
export const isWireId = (s: string) => s.startsWith('w:');
export const isLabelId = (s: string) => s.startsWith('l:');
export const isProbeId = (s: string) => s.startsWith('p:');
export function parseWireId(s: string): BscWire | null {
  const m = /^w:(-?\d+),(-?\d+),(-?\d+),(-?\d+)$/.exec(s);
  return m ? [+m[1], +m[2], +m[3], +m[4]] : null;
}

/* ------------------------------------------------------------ helpers */
export function emptyDoc(name = 'untitled'): BscDoc {
  return { bsc: 1, name, sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, parts: [], wires: [], labels: [], probes: [] };
}

/** Fill in missing arrays/fields; throws Error with an exact message on a malformed document. */
export function normalizeDoc(raw: any): BscDoc {
  if (!raw || typeof raw !== 'object') throw new Error('The file is not a JSON object.');
  if (raw.bsc !== 1) throw new Error(`Unsupported .bsc version: "bsc" is ${JSON.stringify(raw.bsc)}, expected 1.`);
  const d: BscDoc = { ...raw, name: String(raw.name ?? 'untitled'), sim: { ...(raw.sim || {}) } } as BscDoc;
  d.parts = Array.isArray(raw.parts) ? raw.parts : [];
  d.wires = Array.isArray(raw.wires) ? raw.wires : [];
  d.labels = Array.isArray(raw.labels) ? raw.labels : [];
  d.probes = Array.isArray(raw.probes) ? raw.probes : [];
  const ids = new Set<string>();
  d.parts.forEach((p, i) => {
    if (!p || typeof p.id !== 'string' || !p.id) throw new Error(`parts[${i}] has no "id".`);
    if (typeof p.type !== 'string') throw new Error(`Part ${p.id} has no "type".`);
    if (!Array.isArray(p.pins) || p.pins.some(q => !Array.isArray(q) || q.length !== 2 || !Number.isInteger(q[0]) || !Number.isInteger(q[1])))
      throw new Error(`Part ${p.id} has invalid "pins": expected an array of [x, y] integer grid points.`);
    if (ids.has(p.id)) throw new Error(`Part id ${p.id} is used twice.`);
    ids.add(p.id);
  });
  d.wires.forEach((w, i) => {
    if (!Array.isArray(w) || w.length !== 4 || w.some(v => !Number.isInteger(v))) throw new Error(`wires[${i}] must be [x1, y1, x2, y2] integers.`);
  });
  return d;
}

export function nextId(doc: BscDoc, type: string, taken?: Set<string>): string {
  const pre = CATALOG[type]?.prefix || type.toUpperCase().slice(0, 2);
  let max = 0;
  const re = new RegExp('^' + pre + '(\\d+)$');
  for (const p of doc.parts) { const m = re.exec(p.id); if (m) max = Math.max(max, +m[1]); }
  if (taken) for (const id of taken) { const m = re.exec(id); if (m) max = Math.max(max, +m[1]); }
  return pre + (max + 1);
}

const eqPt = (a: Pt, b: Pt) => a[0] === b[0] && a[1] === b[1];
const onSegInside = (p: Pt, w: BscWire) => {
  const [x1, y1, x2, y2] = w;
  if (x1 === x2 && p[0] === x1) return p[1] > Math.min(y1, y2) && p[1] < Math.max(y1, y2);
  if (y1 === y2 && p[1] === y1) return p[0] > Math.min(x1, x2) && p[0] < Math.max(x1, x2);
  return false;
};

/** Split wires at connection points lying strictly inside them (T-junctions), drop zero-length and duplicate wires. */
export function normalizeWires(doc: BscDoc): BscWire[] {
  const pts = new Map<string, Pt>();
  const addPt = (p: Pt) => pts.set(pkey(p[0], p[1]), p);
  for (const w of doc.wires) { addPt([w[0], w[1]]); addPt([w[2], w[3]]); }
  for (const p of doc.parts) for (const q of p.pins) addPt(q);
  for (const l of doc.labels) addPt(l.at);
  // bucket points by row and column for speed
  const byX = new Map<number, Pt[]>(), byY = new Map<number, Pt[]>();
  for (const p of pts.values()) {
    let a = byX.get(p[0]); if (!a) byX.set(p[0], a = []); a.push(p);
    let b = byY.get(p[1]); if (!b) byY.set(p[1], b = []); b.push(p);
  }
  const out: BscWire[] = [];
  const seen = new Set<string>();
  const push = (w: BscWire) => {
    if (w[0] === w[2] && w[1] === w[3]) return;
    const k1 = `${w[0]},${w[1]},${w[2]},${w[3]}`, k2 = `${w[2]},${w[3]},${w[0]},${w[1]}`;
    if (seen.has(k1) || seen.has(k2)) return;
    seen.add(k1); out.push(w);
  };
  for (const w of doc.wires) {
    const [x1, y1, x2, y2] = w;
    let inner: Pt[] = [];
    if (x1 === x2) inner = (byX.get(x1) || []).filter(p => onSegInside(p, w));
    else if (y1 === y2) inner = (byY.get(y1) || []).filter(p => onSegInside(p, w));
    if (!inner.length) { push(w); continue; }
    const d = (p: Pt) => Math.abs(p[0] - x1) + Math.abs(p[1] - y1);
    inner.sort((a, b) => d(a) - d(b));
    let prev: Pt = [x1, y1];
    for (const p of inner) { push([prev[0], prev[1], p[0], p[1]]); prev = p; }
    push([prev[0], prev[1], x2, y2]);
  }
  return mergeCollinear(out, doc);
}

/** Join two collinear wires that meet end to end at a point nothing else touches (keeps documents tidy after moves). */
function mergeCollinear(wires: BscWire[], doc: BscDoc): BscWire[] {
  const keep = new Set<string>();
  for (const p of doc.parts) for (const q of p.pins) keep.add(pkey(q[0], q[1]));
  for (const l of doc.labels) keep.add(pkey(l.at[0], l.at[1]));
  for (const pr of doc.probes) { if (pr.at) keep.add(pkey(pr.at[0], pr.at[1])); if (pr.ref) keep.add(pkey(pr.ref[0], pr.ref[1])); }
  let ws = wires.slice();
  for (let guard = 0; guard < 10000; guard++) {
    const ends = new Map<string, number[]>();
    ws.forEach((w, i) => {
      for (const k of [pkey(w[0], w[1]), pkey(w[2], w[3])]) { let l = ends.get(k); if (!l) ends.set(k, l = []); l.push(i); }
    });
    let done = true;
    for (const [k, l] of ends) {
      if (l.length !== 2 || keep.has(k)) continue;
      const a = ws[l[0]], b = ws[l[1]];
      const ha = a[1] === a[3], hb = b[1] === b[3], va = a[0] === a[2], vb = b[0] === b[2];
      if (!((ha && hb && a[1] === b[1]) || (va && vb && a[0] === b[0]))) continue;
      const [px, py] = k.split(',').map(Number);
      const oa: Pt = a[0] === px && a[1] === py ? [a[2], a[3]] : [a[0], a[1]];
      const ob: Pt = b[0] === px && b[1] === py ? [b[2], b[3]] : [b[0], b[1]];
      // the far ends must lie on opposite sides (no overlap)
      if ((oa[0] - px) * (ob[0] - px) + (oa[1] - py) * (ob[1] - py) >= 0) continue;
      ws = ws.filter((_, i) => i !== l[0] && i !== l[1]);
      ws.push([oa[0], oa[1], ob[0], ob[1]]);
      done = false;
      break;
    }
    if (done) break;
  }
  return ws;
}

/** Orientation of a multi-pin part (or null when its pins match no orientation of the symbol). */
export function partOrient(p: BscPart): { o: Orient; off: Pt } | null {
  const info = CATALOG[p.type];
  if (!info || info.twoPin) return null;
  return fitOrient(info.pins(p.variant, { ...info.params, ...(p.p || {}) }), p.pins);
}

function fmtParam(type: string, key: string, v: unknown): string {
  if (typeof v !== 'number') return JSON.stringify(v);
  const unit: Record<string, string> = { r: 'Ω', c: 'F', l: 'H', v: 'V', amp: type.startsWith('i') ? 'A' : 'V', freq: 'Hz', i: 'A', vset: 'V', rout: 'Ω', ron: 'Ω', roff: 'Ω', fsw: 'Hz', fs: 'Hz' };
  return engv(v, unit[key] || '');
}

/* ------------------------------------------------------------ selection transform with rubber-band wires */
type PtMap = (p: Pt) => Pt;

function transformSelection(doc: BscDoc, ids: string[], f: PtMap): BscDoc {
  const sel = new Set(ids);
  const moved = new Map<string, Pt>(); // original point key -> new point (for attached wires)
  const parts = doc.parts.map(p => {
    if (!sel.has(p.id)) return p;
    const pins = p.pins.map(q => { const n = f(q); moved.set(pkey(q[0], q[1]), n); return n; });
    return { ...p, pins };
  });
  const selWires = new Set<number>();
  doc.wires.forEach((w, i) => { if (sel.has(wireId(w))) selWires.add(i); });
  const wires: BscWire[] = [];
  doc.wires.forEach((w, i) => {
    if (selWires.has(i)) {
      const a = f([w[0], w[1]]), b = f([w[2], w[3]]);
      moved.set(pkey(w[0], w[1]), a); moved.set(pkey(w[2], w[3]), b);
    }
  });
  const labels = doc.labels.map(l => {
    if (!sel.has(labelId(l))) return l;
    const at = f(l.at); moved.set(pkey(l.at[0], l.at[1]), at);
    return { ...l, at };
  });
  doc.wires.forEach((w, i) => {
    if (selWires.has(i)) { const a = f([w[0], w[1]]), b = f([w[2], w[3]]); wires.push([a[0], a[1], b[0], b[1]]); return; }
    const ma = moved.get(pkey(w[0], w[1])), mb = moved.get(pkey(w[2], w[3]));
    if (!ma && !mb) { wires.push(w); return; }
    const a: Pt = ma || [w[0], w[1]], b: Pt = mb || [w[2], w[3]];
    if (a[0] === b[0] || a[1] === b[1]) { wires.push([a[0], a[1], b[0], b[1]]); return; }
    // keep the fixed end's direction, then bend
    const horiz = w[1] === w[3];
    const fixed = ma ? b : a, mov = ma ? a : b;
    const corner: Pt = horiz ? [mov[0], fixed[1]] : [fixed[0], mov[1]];
    wires.push([fixed[0], fixed[1], corner[0], corner[1]], [corner[0], corner[1], mov[0], mov[1]]);
  });
  // pins of parts / labels that stay put but touched a moved point keep their connection through a new wire
  const stay = new Set<string>();
  for (const p of doc.parts) if (!sel.has(p.id)) for (const q of p.pins) stay.add(pkey(q[0], q[1]));
  for (const l of doc.labels) if (!sel.has(labelId(l))) stay.add(pkey(l.at[0], l.at[1]));
  for (const [k, np] of moved) {
    if (!stay.has(k)) continue;
    const [ox, oy] = k.split(',').map(Number);
    if (ox === np[0] && oy === np[1]) continue;
    if (ox === np[0] || oy === np[1]) wires.push([ox, oy, np[0], np[1]]);
    else wires.push([ox, oy, np[0], oy], [np[0], oy, np[0], np[1]]);
  }
  const probes = doc.probes.map(pr => {
    const out = { ...pr };
    if (pr.at) { const m = moved.get(pkey(pr.at[0], pr.at[1])); if (m) out.at = m; }
    if (pr.ref) { const m = moved.get(pkey(pr.ref[0], pr.ref[1])); if (m) out.ref = m; }
    return out;
  });
  const nd = { ...doc, parts, wires, labels, probes };
  nd.wires = normalizeWires(nd);
  return nd;
}

/** Bounding box (grid) of the selected elements' points. */
export function selectionPoints(doc: BscDoc, ids: string[]): Pt[] {
  const sel = new Set(ids), pts: Pt[] = [];
  for (const p of doc.parts) if (sel.has(p.id)) pts.push(...p.pins);
  for (const w of doc.wires) if (sel.has(wireId(w))) pts.push([w[0], w[1]], [w[2], w[3]]);
  for (const l of doc.labels) if (sel.has(labelId(l))) pts.push(l.at);
  return pts;
}
function center(pts: Pt[]): Pt {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  return [Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2)];
}

/** New pins after a variant or pin-count change: same orientation and centre as before. */
function relayout(p: BscPart, variant: string | undefined, params: Record<string, any>): Pt[] | null {
  const info = CATALOG[p.type];
  if (!info || info.twoPin) return null;
  const fit = fitOrient(info.pins(p.variant, { ...info.params, ...(p.p || {}) }), p.pins);
  const o = fit ? fit.o : { r: 0, m: false };
  const off = fit ? fit.off : center(p.pins);
  return placePins(p.type, variant, off, o, { ...info.params, ...params });
}

/* ------------------------------------------------------------ apply */
export function applyOp(doc: BscDoc, op: Op): OpResult {
  switch (op.op) {
    case 'add': {
      const src = op.part;
      const info = CATALOG[src.type];
      const taken = new Set(doc.parts.map(p => p.id));
      let id = typeof src.id === 'string' && src.id && !taken.has(src.id) ? src.id : nextId(doc, src.type);
      const variant = src.variant ?? defaultVariant(src.type);
      const p = { ...(info ? info.params : {}), ...(src.p || {}) };
      if (src.type === 'reg' && variant) p.kind = variant;
      let pins = src.pins;
      if (!pins) {
        const at = src.at || [0, 0];
        pins = placePins(src.type, variant, at, { r: (src.rot || 0) & 3, m: !!src.mirror }, p);
      }
      const part: BscPart = { id, type: src.type, pins: pins.map(q => [q[0], q[1]] as Pt), p };
      if (variant) part.variant = variant;
      for (const k of Object.keys(src)) if (!['id', 'type', 'variant', 'pins', 'p', 'at', 'rot', 'mirror'].includes(k)) (part as any)[k] = (src as any)[k];
      const nd = { ...doc, parts: [...doc.parts, part] };
      nd.wires = normalizeWires(nd);
      return { doc: nd, summary: `Added ${id}`, partIds: [id], kind: 'topology', added: [id] };
    }
    case 'wire': {
      const a = op.a, b = op.b;
      const segs: BscWire[] = [];
      if (a[0] === b[0] || a[1] === b[1]) segs.push([a[0], a[1], b[0], b[1]]);
      else {
        const c: Pt = op.via === 'vh' ? [a[0], b[1]] : [b[0], a[1]];
        segs.push([a[0], a[1], c[0], c[1]], [c[0], c[1], b[0], b[1]]);
      }
      const nd = { ...doc, wires: [...doc.wires, ...segs] };
      nd.wires = normalizeWires(nd);
      return { doc: nd, summary: `Wired (${a[0]}, ${a[1]}) to (${b[0]}, ${b[1]})`, partIds: [], kind: 'topology' };
    }
    case 'move': {
      if (!op.dx && !op.dy) return { doc, summary: 'Moved nothing', partIds: [], kind: 'meta' };
      const nd = transformSelection(doc, op.ids, q => [q[0] + op.dx, q[1] + op.dy]);
      const ids = op.ids.filter(i => !i.includes(':'));
      return { doc: nd, summary: `Moved ${describeIds(op.ids)}`, partIds: ids, kind: 'topology' };
    }
    case 'rotate': case 'mirror': {
      const pts = selectionPoints(doc, op.ids);
      if (!pts.length) return { doc, summary: 'Nothing to ' + op.op, partIds: [], kind: 'meta' };
      const [cx, cy] = center(pts);
      const dir = op.op === 'rotate' ? (op.dir || 1) : 1;
      const f: PtMap = op.op === 'rotate'
        ? (q => (dir > 0 ? [cx - (q[1] - cy), cy + (q[0] - cx)] : [cx + (q[1] - cy), cy - (q[0] - cx)]))
        : (q => [2 * cx - q[0], q[1]]);
      const nd = transformSelection(doc, op.ids, f);
      return { doc: nd, summary: `${op.op === 'rotate' ? 'Rotated' : 'Mirrored'} ${describeIds(op.ids)}`, partIds: op.ids.filter(i => !i.includes(':')), kind: 'topology' };
    }
    case 'set': {
      if (op.id === '$doc' || op.id === '') return applyOp(doc, { op: 'doc', key: op.key, value: op.value });
      const idx = doc.parts.findIndex(p => p.id === op.id);
      if (idx < 0) throw new Error(`No part named ${op.id}.`);
      const part = doc.parts[idx];
      let np: BscPart;
      let kind: ChangeKind = 'params';
      if (op.key === 'id') {
        const nid = String(op.value);
        if (!nid || doc.parts.some(p => p.id === nid)) throw new Error(`Cannot rename ${part.id} to "${nid}": the id is empty or already used.`);
        np = { ...part, id: nid };
        const parts = doc.parts.map((p, i) => (i === idx ? np : p));
        const probes = doc.probes.map(pr => (pr.part === part.id ? { ...pr, part: nid } : pr));
        return { doc: { ...doc, parts, probes }, summary: `Renamed ${part.id} to ${nid}`, partIds: [nid], kind: 'topology' };
      }
      if (op.key === 'variant') {
        const v = String(op.value);
        const p = { ...(part.p || {}) };
        if (part.type === 'reg') p.kind = v;
        np = { ...part, variant: v, p };
        const pins = relayout(part, v, p);
        if (pins && (pins.length !== part.pins.length || pins.some((q, k) => !eqPt(q, part.pins[k])))) { np.pins = pins; kind = 'topology'; }
        else kind = part.type === 'reg' ? 'params' : 'meta';
      } else if (op.key === 'pins') {
        np = { ...part, pins: (op.value as Pt[]).map(q => [q[0], q[1]] as Pt) };
        kind = 'topology';
      } else {
        const p = { ...(part.p || {}), [op.key]: op.value };
        if (op.value === undefined || op.value === null) delete p[op.key];
        np = { ...part, p };
        if (part.type === 'reg' && op.key === 'kind') np.variant = String(op.value);
        if (part.type === 'ctrl' && (op.key === 'inputs' || op.key === 'outputs')) {
          const pins = relayout(part, part.variant, p);
          if (pins) { np.pins = pins; kind = 'topology'; }
        }
      }
      let nd = { ...doc, parts: doc.parts.map((p, i) => (i === idx ? np : p)) };
      if (np.pins !== part.pins && op.key !== 'pins') {
        // pins moved (variant / pin-count change): wires on the old pin points follow pin by pin (rubber band)
        const map = new Map<string, Pt>();
        part.pins.forEach((q, k) => { if (np.pins[k]) map.set(pkey(q[0], q[1]), np.pins[k]); });
        const moved = transformSelection(doc, [part.id], q => map.get(pkey(q[0], q[1])) || q);
        nd = { ...moved, parts: moved.parts.map(p => (p.id === part.id ? np : p)) };
      }
      if (kind === 'topology') nd.wires = normalizeWires(nd);
      return { doc: nd, summary: `Set ${part.id}.${op.key} = ${fmtParam(part.type, op.key, op.value)}`, partIds: [part.id], kind };
    }
    case 'del': {
      const sel = new Set(op.ids);
      const parts = doc.parts.filter(p => !sel.has(p.id));
      const wires = doc.wires.filter(w => !sel.has(wireId(w)));
      const labels = doc.labels.filter(l => !sel.has(labelId(l)));
      const probes = doc.probes.filter(p => !sel.has(probeId(p)) && !(p.part && sel.has(p.part)));
      const n = doc.parts.length - parts.length + doc.wires.length - wires.length + doc.labels.length - labels.length;
      const kind: ChangeKind = n ? 'topology' : (probes.length !== doc.probes.length ? 'meta' : 'meta');
      return { doc: { ...doc, parts, wires, labels, probes }, summary: `Deleted ${describeIds(op.ids)}`, partIds: op.ids.filter(i => !i.includes(':')), kind };
    }
    case 'label': {
      const nd = { ...doc, labels: [...doc.labels, { name: op.name, at: [op.at[0], op.at[1]] as Pt }] };
      nd.wires = normalizeWires(nd);
      return { doc: nd, summary: `Label ${op.name} at (${op.at[0]}, ${op.at[1]})`, partIds: [], kind: 'topology' };
    }
    case 'probe': {
      let label = op.probe.label || 'probe';
      const used = new Set(doc.probes.map(p => p.label));
      if (used.has(label)) { let k = 2; while (used.has(label + ' ' + k)) k++; label = label + ' ' + k; }
      return { doc: { ...doc, probes: [...doc.probes, { ...op.probe, label }] }, summary: `Probe ${label}`, partIds: op.probe.part ? [op.probe.part] : [], kind: 'meta' };
    }
    case 'doc': {
      const nd: BscDoc = { ...doc };
      if (op.key.startsWith('sim.')) {
        const k = op.key.slice(4);
        nd.sim = { ...doc.sim, [k]: op.value };
        return { doc: nd, summary: `Set ${op.key} = ${JSON.stringify(op.value)}`, partIds: [], kind: k === 'dt' ? 'topology' : 'meta' };
      }
      (nd as any)[op.key] = op.value;
      return { doc: nd, summary: `Set ${op.key}`, partIds: [], kind: 'meta' };
    }
  }
  throw new Error(`Unknown op ${JSON.stringify((op as any).op)}.`);
}

export function describeIds(ids: string[]): string {
  const names = ids.map(i => (isWireId(i) ? 'wire' : isLabelId(i) ? 'label ' + i.slice(2).split('@')[0] : isProbeId(i) ? 'probe ' + i.slice(2) : i));
  const uniq: string[] = [];
  let wires = 0;
  for (const n of names) { if (n === 'wire') wires++; else uniq.push(n); }
  if (wires) uniq.push(wires === 1 ? '1 wire' : wires + ' wires');
  return uniq.length > 5 ? uniq.slice(0, 4).join(', ') + ` and ${uniq.length - 4} more` : uniq.join(', ');
}

/** Ops that recreate the selected elements shifted by (dx, dy) with fresh ids. */
export function cloneOps(doc: BscDoc, src: { parts: BscPart[]; wires: BscWire[]; labels: BscLabel[] }, dx: number, dy: number): { ops: Op[]; ids: string[] } {
  const taken = new Set(doc.parts.map(p => p.id));
  const ops: Op[] = [], ids: string[] = [];
  for (const p of src.parts) {
    const id = nextId(doc, p.type, taken);
    taken.add(id); ids.push(id);
    ops.push({ op: 'add', part: { ...JSON.parse(JSON.stringify(p)), id, pins: p.pins.map(q => [q[0] + dx, q[1] + dy] as Pt) } });
  }
  for (const w of src.wires) { ops.push({ op: 'wire', a: [w[0] + dx, w[1] + dy], b: [w[2] + dx, w[3] + dy] }); ids.push(wireId([w[0] + dx, w[1] + dy, w[2] + dx, w[3] + dy])); }
  for (const l of src.labels) { ops.push({ op: 'label', name: l.name, at: [l.at[0] + dx, l.at[1] + dy] }); ids.push(`l:${l.name}@${l.at[0] + dx},${l.at[1] + dy}`); }
  return { ops, ids };
}

export { xform };
