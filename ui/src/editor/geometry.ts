// Document geometry for rendering and hit testing: per-part transforms, body boxes, current-dot paths,
// collision-free label placement (id + value never overlap symbols or each other).
import type { BscDoc, BscLabel, BscPart, Pt } from '../engine/types';
import { pkey, regKind } from '../engine/types';
import { engv, partNum, engineValue } from '../engine/format';
import { potText } from '../engine/pot';
import { batteryVoc } from '../engine/sourcewave';
import { dutyText, pulseDuty, sourceDuty } from '../engine/duty';
/** " · 50 %" after a square generator's frequency (V1: the duty next to the period on everything PWM); nothing for the other waves */
const squareDuty = (type: string, variant: string | undefined, p: Record<string, unknown>) => { const d = sourceDuty(type, variant, p); return isFinite(d) ? ' · ' + dutyText(d) : ''; };
import { CATALOG, REG_KINDS, symbolDef, symbolBBox, xform, fitOrient, partSymbol, useDocSymbols, findSymbol, type SymDef, type SymState, type SymbolDoc } from './symbols/index';
import { partLayoutVariant } from './symbols/pins';
import { partOrient, labelId } from './docops';
import { setBodyBox } from './modplace';
import { layoutExtras, type ExtraItem } from './extras';
import { xfmrValueText } from './xfmr';

export const G = 20;
export type Rect = [number, number, number, number];
export type Mat = [number, number, number, number, number, number];

export interface DotPath {
  pin: number;
  /** flat world px polyline */
  pts: number[];
  len: number;
  /** distance range along the path without dots */
  skip: [number, number] | null;
  pos: number;
}

export interface PartGeom {
  idx: number;
  part: BscPart;
  def: SymDef;
  s: SymState;
  m: Mat;
  /** body box, world px */
  box: Rect;
  /** body + pins, world px */
  hit: Rect;
  twoPin: boolean;
  dots: DotPath[];
  value: string;
  /** fallback drawing (pins match no orientation of the symbol) */
  fallback: boolean;
  /** custom symbol (docs/SYMBOL_FORMAT.md) when the part has one */
  sym?: SymbolDoc;
}

export interface LabelBox { owner: string; x: number; y: number; w: number; h: number; id: string; value: string; align: 'left' | 'center' | 'right'; warn?: string }
/** Net label flag: box (world px, for hit tests and collisions), the direction the flag points from its anchor and its length. */
export interface NetLabelBox { id: string; name: string; at: Pt; x: number; y: number; w: number; h: number; dir: 'r' | 'l' | 'u' | 'd'; len: number; valueW: number }

/** Box of a net label flag of length len pointing dir from the anchor (ax, ay), world px. */
export function netLabelRect(ax: number, ay: number, dir: NetLabelBox['dir'], len: number): Rect {
  // the first 6 px are the flag's pointed tip (a triangle from the anchor): the box is the rectangular body after it
  const t = 6;
  if (dir === 'r') return [ax + t, ay - 9, ax + len, ay + 9];
  if (dir === 'l') return [ax - len, ay - 9, ax - t, ay + 9];
  if (dir === 'u') return [ax - 9, ay - len, ax + 9, ay - t];
  return [ax - 9, ay + t, ax + 9, ay + len];
}

/** Per label anchor: how strongly each direction runs into its own wires / the part it touches (0 = free). */
function labelSides(doc: BscDoc): Map<string, Record<NetLabelBox['dir'], number>> {
  const out = new Map<string, Record<NetLabelBox['dir'], number>>();
  for (const l of doc.labels) out.set(pkey(l.at[0], l.at[1]), { r: 0, l: 0, u: 0, d: 0 });
  if (!out.size) return out;
  const hit = (x: number, y: number, dx: number, dy: number) => {
    const o = out.get(pkey(x, y));
    if (!o) return;
    if (dx > 0) o.r++; else if (dx < 0) o.l++; else if (dy < 0) o.u++; else if (dy > 0) o.d++;
  };
  for (const w of doc.wires) {
    hit(w[0], w[1], Math.sign(w[2] - w[0]), Math.sign(w[3] - w[1]));
    hit(w[2], w[3], Math.sign(w[0] - w[2]), Math.sign(w[1] - w[3]));
  }
  for (const p of doc.parts) {
    if (!p.pins.length) continue;
    const cx = p.pins.reduce((a, q) => a + q[0], 0) / p.pins.length, cy = p.pins.reduce((a, q) => a + q[1], 0) / p.pins.length;
    for (const q of p.pins) {
      const dx = cx - q[0], dy = cy - q[1];
      if (Math.abs(dx) >= Math.abs(dy)) hit(q[0], q[1], Math.sign(dx), 0); else hit(q[0], q[1], 0, Math.sign(dy));
    }
  }
  return out;
}

export interface Geometry {
  parts: PartGeom[];
  byId: Map<string, PartGeom>;
  labels: Map<string, LabelBox>;
  netLabels: NetLabelBox[];
  /** power flags, globals, ports, sheets, graphics */
  extras: ExtraItem[];
  bounds: Rect | null;
  /** The warning lines the labels have room for (part id -> text, editor/floatLabel.ts) */
  warn?: Map<string, string>;
}

/** Height of a part label: the id, the value, a warning line. */
const labelH = (value: string, warn?: string) => (value ? LABEL_LINE * 2 : LABEL_LINE) + (warn ? LABEL_LINE : 0);

export type Measure = (text: string, weight: number, size: number) => number;

/* ------------------------------------------------------------ value text */
function kindName(k?: string) { return REG_KINDS.find(r => r.id === k)?.name.replace(' module', '') || (k || 'REG').toUpperCase(); }
/** The parameter a fuse's value label shows, which its double-click edits (editor/menu.ts editPartValue): a thermal
 *  fuse / thermostat its opening temperature, a fuse with a rating its rated current, the plain fuse its trip current. */
export function fuseValueKey(part: Pick<BscPart, 'variant'>): 't_open' | 'irated' | 'itrip' {
  return part.variant === 'thermal' || part.variant === 'thermostat' ? 't_open' : part.variant ? 'irated' : 'itrip';
}

/** A resistor's, capacitor's or inductor's value written as text: the number the engine reads from it, else the text. */
const rkmShown = (v: unknown, kind: string, key: string): number | string | undefined => {
  if (typeof v !== 'string') return typeof v === 'number' ? v : undefined;
  const x = engineValue(v, kind, key);
  return isFinite(x) ? x : v;
};

export function valueText(part: BscPart): string {
  const p = part.p || {};
  const model = p.model ?? (part as any).model;
  if (typeof model === 'string' && model) return model;
  // a POLY controlled source (engine devices/poly.rs) runs its coefficients, not the plain gain: show that, not the unused gain
  if (/^(vcvs|vccs|ccvs|cccs)$/.test(part.type) && String(p.poly ?? '').trim()) {
    const n = /^poly(\d)$/.exec(part.variant ?? '');
    return n ? `POLY(${n[1]})` : 'POLY';
  }
  switch (part.type) {
    // a value written as text ("4k7") is shown as the engine reads it there (RKM on a resistor, capacitor or inductor)
    case 'res': return engv(rkmShown(p.r, 'res', 'r') ?? 1000, 'Ω');
    case 'cap': return engv(rkmShown(p.c, 'cap', 'c') ?? 1e-6, 'F');
    case 'ind': return engv(rkmShown(p.l, 'ind', 'l') ?? 1e-3, 'H');
    case 'wireseg': return engv(p.len ?? 1, 'm') + ' · ' + (p.mm2 !== undefined ? Number(p.mm2) + ' mm²' : p.awg !== undefined ? 'AWG ' + p.awg : engv(p.d ?? 8e-4, 'm'));
    case 'pot': return potText(part);
    case 'xfmr': return '1:' + (p.ratio ?? 1);
    case 'xfmr_wdg': return xfmrValueText(p, engv);
    case 'vdc': return engv(p.v ?? 5, 'V');
    case 'battery': return engv(batteryVoc(part.variant, p).v, 'V');
    case 'vsin': return engv(p.amp ?? 5, 'V') + ' · ' + engv(p.freq ?? 50, 'Hz');
    case 'vpulse': return engv(p.v1 ?? 0, 'V') + '–' + engv(p.v2 ?? 5, 'V') + ' · ' + engv(1 / partNum(p.period, 1e-5), 'Hz') + ' · ' + dutyText(pulseDuty(p).duty);
    case 'vpwl': return 'PWL';
    case 'vsquare': return engv(p.vlo ?? 0, 'V') + '–' + engv(p.vhi ?? 5, 'V') + ' · ' + engv(p.freq ?? 1e3, 'Hz') + ' · ' + dutyText(sourceDuty('vsquare', part.variant, p));
    case 'vfunc': return (p.wave ?? part.variant ?? 'square').toString().replace(/^./, (c: string) => c.toUpperCase()) + ' ' + engv(p.vpp ?? 5, 'V') + 'pp · ' + engv(p.freq ?? 1e3, 'Hz') + squareDuty(part.type, part.variant, p);
    case 'ifunc': return (p.wave ?? part.variant ?? 'square').toString().replace(/^./, (c: string) => c.toUpperCase()) + ' ' + engv(p.ipp ?? 2e-3, 'A') + 'pp · ' + engv(p.freq ?? 1e3, 'Hz') + squareDuty(part.type, part.variant, p);
    case 'idc': return engv(p.i ?? 1e-3, 'A');
    case 'isin': return engv(p.amp ?? 1e-3, 'A') + ' · ' + engv(p.freq ?? 50, 'Hz');
    case 'vcvs': return '×' + (p.gain ?? 1);
    case 'vccs': return engv(p.gm ?? 1e-3, 'S');
    case 'ccvs': return engv(p.rt ?? 1000, 'Ω');
    case 'cccs': return '×' + (p.gain ?? 1);
    case 'switch': return p.closed === 0 || p.closed === false ? 'Open' : 'Closed';
    case 'fuse': return part.variant === 'thermal' ? `${p.t_open ?? 98} °C` : part.variant === 'thermostat' ? `${p.t_open ?? 70} / ${p.t_close ?? (Number(p.t_open ?? 70) - 15)} °C`
      // a fuse with a rating shows it with its speed (IEC marking: FF very fast, F fast, T time-lag); the plain fuse its trip current
      : part.variant ? engv(p.irated ?? 1, 'A') + (({ veryfast: ' FF', fast: ' F', slow: ' T' } as Record<string, string>)[part.variant] ?? '') : engv(p.itrip ?? 1, 'A');
    case 'diode': {
      // breakdown parts show their voltage; others the catalog name of the variant (never a raw id like "tvs_bi")
      const v = part.variant || '';
      if ((v === 'zener' || v.startsWith('tvs')) && isFinite(partNum(p.bv, NaN))) return (v === 'zener' ? 'Vz ' : v === 'tvs_bi' ? 'TVS bi ' : 'TVS ') + engv(partNum(p.bv, NaN), 'V');
      return CATALOG.diode?.variants?.find(x => x.id === v)?.name ?? (v ? v[0].toUpperCase() + v.slice(1).replace(/_/g, ' ') : 'Diode');
    }
    case 'led': { if (part.variant === 'laser') return 'Laser'; const c = String(p.color || 'red'); return c[0].toUpperCase() + c.slice(1); }
    case 'nmos': case 'pmos': return 'Vth ' + engv(p.vto ?? (part.type === 'nmos' ? 2 : -2), 'V');
    case 'reg': return kindName(regKind(part)) + ' ' + engv(p.vset ?? 5, 'V');
    case 'vref': return engv(p.v ?? 2.5, 'V');
    case 'opamp': return 'GBW ' + engv(p.gbw ?? 1e6, 'Hz');
    case 'pwmgen': return engv(p.freq ?? 1e5, 'Hz');
    case 'ctrl': return 'fs ' + engv(p.fs ?? 1e5, 'Hz');
    case 'gnd': return '';
    default: return '';
  }
}

/* ------------------------------------------------------------ transforms */
const apply = (m: Mat, x: number, y: number): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
function rectOf(m: Mat, r: Rect): Rect {
  const c = [apply(m, r[0], r[1]), apply(m, r[2], r[1]), apply(m, r[0], r[3]), apply(m, r[2], r[3])];
  return [Math.min(...c.map(p => p[0])), Math.min(...c.map(p => p[1])), Math.max(...c.map(p => p[0])), Math.max(...c.map(p => p[1]))];
}

const geomCache = new WeakMap<BscPart, { g: PartGeom; sym: unknown }>();
/** partGeom, reused while the part object is unchanged (edits copy only the parts they touch). */
export function partGeomCached(part: BscPart, idx: number): PartGeom {
  const sym = typeof (part as any).symbol === 'string' ? findSymbol((part as any).symbol) : undefined;
  const hit = geomCache.get(part);
  if (hit && hit.sym === sym) { hit.g.idx = idx; return hit.g; }
  const g = partGeom(part, idx);
  geomCache.set(part, { g, sym });
  return g;
}

// the placement of module boxes (modplace.ts) tests against the drawn bodies
setBodyBox(p => { try { const b = partGeom(p, 0).box; return [b[0] / G, b[1] / G, b[2] / G, b[3] / G]; } catch { return null; } }); // (not the cached one: that would take over its index)

export function partGeom(part: BscPart, idx: number): PartGeom {
  const info = CATALOG[part.type];
  const us = partSymbol(part as any);
  const user = us && typeof us !== 'string' ? us : null;
  const def = user ? user.def : symbolDef(part.type);
  const p = { ...(info?.params || {}), ...(part.p || {}) };
  let s: SymState, m: Mat, fallback = false;
  const twoPin = !us && !!info?.twoPin && part.pins.length === 2;
  const userFit = user ? fitOrient(user.local, part.pins) : null;
  if (user && userFit) {
    const ex = xform(userFit.o, [1, 0]), ey = xform(userFit.o, [0, 1]);
    m = [ex[0], ex[1], ey[0], ey[1], userFit.off[0] * G, userFit.off[1] * G];
    s = { type: part.type, variant: part.variant, p, len: 0, pins: user.local.map(q => [q[0] * G, q[1] * G] as Pt) };
  } else if (us) {
    // custom symbol that is undefined, unusable, or whose pins match no orientation of it: dashed fallback box
    fallback = true;
    m = [1, 0, 0, 1, 0, 0];
    s = { type: typeof us === 'string' ? String((part as any).symbol) : part.type, variant: part.variant, p, len: 0, pins: part.pins.map(q => [q[0] * G, q[1] * G] as Pt) };
  } else if (twoPin) {
    const [a, b] = part.pins;
    const ax = a[0] * G, ay = a[1] * G, bx = b[0] * G, by = b[1] * G;
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const c = (bx - ax) / len, sn = (by - ay) / len;
    m = [c, sn, -sn, c, (ax + bx) / 2, (ay + by) / 2];
    s = { type: part.type, variant: part.variant, p, len, pins: [[-len / 2, 0], [len / 2, 0]] };
  } else {
    const fit = partOrient(part);
    if (fit && info) {
      const ex = xform(fit.o, [1, 0]), ey = xform(fit.o, [0, 1]);
      m = [ex[0], ex[1], ey[0], ey[1], fit.off[0] * G, fit.off[1] * G];
      // a part in its older form (a 3-pin isolated DC/DC) draws with its old symbol
      const lv = partLayoutVariant(part);
      const local = info.pins(lv, p).map(q => [q[0] * G, q[1] * G] as Pt);
      s = { type: part.type, variant: lv, p, len: 0, pins: local };
    } else {
      fallback = true;
      m = [1, 0, 0, 1, 0, 0];
      s = { type: part.type, variant: part.variant, p, len: 0, pins: part.pins.map(q => [q[0] * G, q[1] * G] as Pt) };
    }
  }
  if (part.type === 'led') { const r = Number((part as { ifmax?: unknown }).ifmax); if (r > 0 && isFinite(r)) s.rated = r; }
  const useDef = fallback ? symbolDefFallback() : def;
  const box = rectOf(m, symbolBBox(useDef, s));
  const hit: Rect = [box[0], box[1], box[2], box[3]];
  for (const q of part.pins) { hit[0] = Math.min(hit[0], q[0] * G); hit[1] = Math.min(hit[1], q[1] * G); hit[2] = Math.max(hit[2], q[0] * G); hit[3] = Math.max(hit[3], q[1] * G); }
  // dot paths (world px)
  const dots: DotPath[] = [];
  if (twoPin) {
    const sk = useDef.dotSkip ? useDef.dotSkip(s) : null;
    if (sk !== 'all') {
      const a = apply(m, -s.len / 2, 0), b = apply(m, s.len / 2, 0);
      dots.push({ pin: 0, pts: [a[0], a[1], b[0], b[1]], len: s.len, skip: sk ? [sk[0] + s.len / 2, sk[1] + s.len / 2] : null, pos: 0 });
    }
  } else if (useDef.leads && part.type !== 'gnd') {
    for (const l of useDef.leads(s)) {
      if (!l.pts[0]) continue;
      const pts: number[] = [];
      let len = 0;
      l.pts.forEach((q, k) => {
        const w = apply(m, q[0], q[1]);
        if (k) len += Math.hypot(w[0] - pts[pts.length - 2], w[1] - pts[pts.length - 1]);
        pts.push(w[0], w[1]);
      });
      if (len > 1) dots.push({ pin: l.pin, pts, len, skip: null, pos: 0 });
    }
  }
  return { idx, part, def: useDef, s, m, box, hit, twoPin, dots, value: valueText(part), fallback, ...(user && userFit ? { sym: user.sym } : {}) };
}

let fb: SymDef | null = null;
function symbolDefFallback(): SymDef { return fb || (fb = symbolDef('__unknown__')); }

/* ------------------------------------------------------------ spatial hash */
/** Cells a rect may fill before the hash keeps it in its list of big rects. */
const BIG_CELLS = 64;
class Hash {
  cell = 40;
  m = new Map<number, number[]>();
  rects: Rect[] = [];
  /** ids of rects too big to file in cells (a big circle, a long diagonal line): checked one by one on every query */
  big: number[] = [];
  marks = new Int32Array(1024);
  stamp = 0;
  key(i: number, j: number) { return i * 100003 + j; }
  add(r: Rect) {
    const c = this.cell, id = this.rects.length;
    this.rects.push(r);
    if (id >= this.marks.length) { const n = new Int32Array(this.marks.length * 2); n.set(this.marks); this.marks = n; }
    // a rect that would fill thousands of cells (a circle of 900 grid units took half a million per build, and a bigger
    // one never finished) is kept in a short list instead; a query tests each of those directly, the answer is the same
    const i0 = Math.floor(r[0] / c), i1 = Math.floor(r[2] / c), j0 = Math.floor(r[1] / c), j1 = Math.floor(r[3] / c);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > BIG_CELLS) { this.big.push(id); return; }
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = this.key(i, j); let l = this.m.get(k); if (!l) this.m.set(k, l = []); l.push(id);
      }
  }
  /** Total intersection area of r with the stored rects (each rect once). */
  area(r: Rect): number {
    const c = this.cell, st = ++this.stamp, marks = this.marks, rects = this.rects;
    let a = 0;
    for (let i = Math.floor(r[0] / c); i <= Math.floor(r[2] / c); i++)
      for (let j = Math.floor(r[1] / c); j <= Math.floor(r[3] / c); j++) {
        const l = this.m.get(this.key(i, j));
        if (!l) continue;
        for (let q = 0; q < l.length; q++) {
          const id = l[q];
          if (marks[id] === st) continue;
          marks[id] = st;
          const o = rects[id];
          const w = Math.min(o[2], r[2]) - Math.max(o[0], r[0]), h = Math.min(o[3], r[3]) - Math.max(o[1], r[1]);
          if (w > 0 && h > 0) a += w * h;
        }
      }
    for (const id of this.big) {
      const o = rects[id];
      const w = Math.min(o[2], r[2]) - Math.max(o[0], r[0]), h = Math.min(o[3], r[3]) - Math.max(o[1], r[1]);
      if (w > 0 && h > 0) a += w * h;
    }
    return a;
  }
  count(r: Rect, stopAt = Infinity): number {
    const c = this.cell, st = ++this.stamp, marks = this.marks, rects = this.rects;
    let n = 0;
    for (let i = Math.floor(r[0] / c); i <= Math.floor(r[2] / c); i++)
      for (let j = Math.floor(r[1] / c); j <= Math.floor(r[3] / c); j++) {
        const l = this.m.get(this.key(i, j));
        if (!l) continue;
        for (let q = 0; q < l.length; q++) {
          const id = l[q];
          if (marks[id] === st) continue;
          marks[id] = st;
          const o = rects[id];
          if (o[0] < r[2] && o[2] > r[0] && o[1] < r[3] && o[3] > r[1]) { n++; if (n >= stopAt) return n; }
        }
      }
    for (const id of this.big) {
      const o = rects[id];
      if (o[0] < r[2] && o[2] > r[0] && o[1] < r[3] && o[3] > r[1]) { n++; if (n >= stopAt) return n; }
    }
    return n;
  }
}

export const LABEL_LINE = 13;

/** Build geometry and place labels. */
/** Build geometry and place labels. `prev` (the previous geometry of the same sheet) lets unchanged parts keep
 *  their label where it is still free, so an edit on a big sheet re-places only the labels it affects. `warn` gives
 *  parts a warning line under the label (a floating input), placed clear of wires and pins like the rest. */
export function buildGeometry(doc: BscDoc, measure: Measure, prev?: Geometry | null, warn?: Map<string, string>): Geometry {
  useDocSymbols(doc);
  const parts = doc.parts.map((p, i) => partGeomCached(p, i));
  const byId = new Map(parts.map(g => [g.part.id, g]));
  const hard = new Hash(), soft = new Hash();
  /** part bodies and leads with a thin margin (net label flags may sit closer to IC leads than part labels) */
  const bodies = new Hash();
  for (const g of parts) { hard.add([g.box[0] - 2, g.box[1] - 2, g.box[2] + 2, g.box[3] + 2]); bodies.add([g.box[0] - 2, g.box[1] - 2, g.box[2] + 2, g.box[3] + 2]); }
  for (const w of doc.wires) {
    const x0 = Math.min(w[0], w[2]) * G, x1 = Math.max(w[0], w[2]) * G, y0 = Math.min(w[1], w[3]) * G, y1 = Math.max(w[1], w[3]) * G;
    soft.add([x0 - 2, y0 - 2, x1 + 2, y1 + 2]);
  }
  for (const g of parts) {
    for (const q of g.part.pins) soft.add([q[0] * G - 3, q[1] * G - 3, q[0] * G + 3, q[1] * G + 3]);
    if (g.twoPin) {
      const [a, b] = g.part.pins;
      const r: Rect = [Math.min(a[0], b[0]) * G - 3, Math.min(a[1], b[1]) * G - 3, Math.max(a[0], b[0]) * G + 3, Math.max(a[1], b[1]) * G + 3];
      soft.add(r); soft.add(r); // leads weigh double
    } else {
      // IC boxes may print a live readout (duty %) above their leads: keep labels clear of that band too
      const e = CATALOG[g.part.type]?.ic ? 13 : 3;
      for (const d of g.dots) for (let k = 0; k + 3 < d.pts.length; k += 2) bodies.add([Math.min(d.pts[k], d.pts[k + 2]) - 3, Math.min(d.pts[k + 1], d.pts[k + 3]) - 3, Math.max(d.pts[k], d.pts[k + 2]) + 3, Math.max(d.pts[k + 1], d.pts[k + 3]) + 3]);
      for (const d of g.dots) for (let k = 0; k + 3 < d.pts.length; k += 2) hard.add([Math.min(d.pts[k], d.pts[k + 2]) - e, Math.min(d.pts[k + 1], d.pts[k + 3]) - e, Math.max(d.pts[k], d.pts[k + 2]) + e, Math.max(d.pts[k + 1], d.pts[k + 3]) + e]);
    }
  }
  // power flags, globals, ports, sheets and text graphics keep part labels away; graphic lines only discourage them
  const extras = layoutExtras(doc, measure);
  for (const e of extras) {
    const gr = e.kind === 'graphic' ? doc.graphics?.[+e.id.slice(3)] : undefined;
    if (gr?.kind === 'rect') {
      // a drawn rectangle (a dashed group outline) only discourages labels on its border, not over its whole area:
      // filling the hash with the area also cost thousands of cells per frame on big sheets
      const [x0, y0, x1, y1] = e.box;
      for (const r of [[x0, y0, x1, y0 + 4], [x0, y1 - 4, x1, y1], [x0, y0, x0 + 4, y1], [x1 - 4, y0, x1, y1]] as Rect[]) soft.add(r);
      continue;
    }
    (e.hard ? hard : soft).add(e.box); if (e.hard) bodies.add(e.box);
  }
  // net labels first (fixed positions)
  // net labels: the flag points away from its wire (right, left, up or down), on the side free of part bodies,
  // flags and earlier net labels; part labels are placed after them and avoid them
  const away = labelSides(doc);
  const placed = new Hash();
  const netLabels = new Array<NetLabelBox>(doc.labels.length);
  const placeLabel = (l: BscLabel, i: number, keepOnly: boolean) => {
    // a label showing its voltage is longer by a fixed-width box, so it keeps its place while the number changes
    const valueW = l.value ? measure('-000.0 mV', 600, 11) + 10 : 0;
    const len = measure(l.name, 600, 11) + 22 + valueW;
    const ax = l.at[0] * G, ay = l.at[1] * G;
    const pen = away.get(pkey(l.at[0], l.at[1])) || { r: 0, l: 0, u: 0, d: 0 };
    let best: { dir: NetLabelBox['dir']; r: Rect; cost: number } | null = null;
    // a label whose side is fixed stays on it, whatever else moves
    if (keepOnly) {
      const dir = l.dir;
      if (!dir || !(dir in pen)) return;
      best = { dir, r: netLabelRect(ax, ay, dir, len), cost: 0 };
    } else for (const [dir, base] of [['r', 0], ['l', 2], ['u', 6], ['d', 7]] as [NetLabelBox['dir'], number][]) {
      const r = netLabelRect(ax, ay, dir, len);
      const cost = (bodies.count(r) ? 1000 + bodies.area(r) * 4 : 0) + placed.area(r) * 8 + pen[dir] * 60 + soft.count(r) * 25 + (hard.count(r) ? 20 : 0) + base;
      if (!best || cost < best.cost) best = { dir, r, cost };
    }
    const b = best!;
    placed.add(b.r);
    hard.add(b.r);
    netLabels[i] = { id: labelId(l), name: l.name, at: l.at, x: b.r[0], y: b.r[1], w: b.r[2] - b.r[0], h: b.r[3] - b.r[1], dir: b.dir, len, valueW };
  };
  // fixed labels first, so a label choosing its side avoids them and never pushes them around
  doc.labels.forEach((l, i) => placeLabel(l, i, true));
  doc.labels.forEach((l, i) => { if (!netLabels[i]) placeLabel(l, i, false); });
  const labels = new Map<string, LabelBox>();
  // big parts first: they have fewer good spots
  const order = parts.filter(g => g.part.type !== 'gnd').sort((a, b) => (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]) - (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]));
  const prevByGeom = new Map<PartGeom, LabelBox>();
  if (prev) for (const pg of prev.parts) { const lb = prev.labels.get(pg.part.id); if (lb) prevByGeom.set(pg, lb); }
  for (const g of order) {
    const id = g.part.id, value = g.value;
    const old = prevByGeom.get(g), fl = warn?.get(id);
    if (old && old.owner === id && old.warn === fl) {
      const r: Rect = [old.x, old.y, old.x + old.w, old.y + old.h];
      if (!hard.count(r, 1)) { hard.add(r); labels.set(id, old); continue; }
    }
    // power blocks show their live output after the value: reserve room for it
    const live = g.part.type === 'reg' ? ' · out 00.00 V' : '';
    const w = Math.ceil(Math.max(measure(id, 500, 11), value ? measure(value + live, 600, 11) : 0, fl ? measure(fl, 600, 11) : 0)) + 2;
    const h = labelH(value, fl);
    const [x0, y0, x1, y1] = g.box;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const vertical = g.twoPin ? Math.abs(g.part.pins[1][1] - g.part.pins[0][1]) > Math.abs(g.part.pins[1][0] - g.part.pins[0][0]) : (y1 - y0) > (x1 - x0) * 1.15;
    type Side = 'r' | 'l' | 't' | 'b';
    const sides: Side[] = vertical ? ['r', 'l', 't', 'b'] : ['t', 'b', 'r', 'l'];
    let best = null as { r: Rect; align: LabelBox['align']; cost: number } | null;
    // a custom symbol's preferred label place (labels.ref, local grid units) wins when it is free
    const anchor = g.sym?.labels?.ref;
    if (anchor && Array.isArray(anchor.at)) {
      const ax = anchor.at[0] * G, ay = anchor.at[1] * G;
      const wx = g.m[0] * ax + g.m[2] * ay + g.m[4], wy = g.m[1] * ax + g.m[3] * ay + g.m[5];
      const al = anchor.align || 'left';
      const r: Rect = al === 'left' ? [wx, wy, wx + w, wy + h] : al === 'right' ? [wx - w, wy, wx, wy + h] : [wx - w / 2, wy, wx + w / 2, wy + h];
      if (!hard.count(r, 1)) best = { r, align: al, cost: -1 };
    }
    for (let gi = 0; gi < 4 && !(best && best.cost < 100); gi++) {
      const gap = 8 + gi * 10;
      for (let si = 0; si < sides.length; si++) {
        const side = sides[si];
        for (const sh of [0, -10, 10, -20, 20, -30, 30, -45, 45]) {
          let r: Rect, align: LabelBox['align'];
          if (side === 'r') { r = [x1 + gap, cy - h / 2 + sh, x1 + gap + w, cy + h / 2 + sh]; align = 'left'; }
          else if (side === 'l') { r = [x0 - gap - w, cy - h / 2 + sh, x0 - gap, cy + h / 2 + sh]; align = 'right'; }
          else if (side === 't') { r = [cx - w / 2 + sh, y0 - gap - h, cx + w / 2 + sh, y0 - gap]; align = 'center'; }
          else { r = [cx - w / 2 + sh, y1 + gap, cx + w / 2 + sh, y1 + gap + h]; align = 'center'; }
          if (hard.count(r, 1)) continue;
          const cost = si * 3 + Math.abs(sh) * 0.08 + gi * 4 + soft.count(r) * 14;
          if (!best || cost < best.cost) best = { r, align, cost };
        }
      }
    }
    if (!best) { // no free spot nearby: put it above, further out, guaranteed clear by stepping up
      let yy = y0 - 6 - h;
      let r: Rect = [cx - w / 2, yy, cx + w / 2, yy + h];
      for (let k = 0; k < 40 && hard.count(r, 1); k++) { yy -= 10; r = [cx - w / 2, yy, cx + w / 2, yy + h]; }
      best = { r, align: 'center', cost: 999 };
    }
    const b = best as { r: Rect; align: LabelBox['align']; cost: number };
    hard.add(b.r);
    labels.set(id, { owner: id, x: b.r[0], y: b.r[1], w: b.r[2] - b.r[0], h: b.r[3] - b.r[1], id, value, align: b.align, ...(fl ? { warn: fl } : {}) });
  }
  // bounds
  let bounds: Rect | null = null;
  const grow = (r: Rect) => { bounds = bounds ? [Math.min(bounds[0], r[0]), Math.min(bounds[1], r[1]), Math.max(bounds[2], r[2]), Math.max(bounds[3], r[3])] : [...r] as Rect; };
  for (const g of parts) grow(g.hit);
  for (const l of labels.values()) grow([l.x, l.y, l.x + l.w, l.y + l.h]);
  for (const w of doc.wires) grow([Math.min(w[0], w[2]) * G, Math.min(w[1], w[3]) * G, Math.max(w[0], w[2]) * G, Math.max(w[1], w[3]) * G]);
  for (const n of netLabels) grow([n.x, n.y, n.x + n.w, n.y + n.h]);
  for (const e of extras) grow(e.box);
  return { parts, byId, labels, netLabels, extras, bounds, warn };
}

const sameRef = (a: unknown, b: unknown) => a === b || (a == null && b == null);
/**
 * Geometry after an edit that changed only part parameters (a slider drag, a value typed in the inspector): the
 * changed parts get a new PartGeom, their labels keep their place (a wider text grows the box about its anchor; the
 * caller re-places all labels once the edits stop). Returns null when anything else changed (wires, labels, flags,
 * graphics, pins, type, variant, symbol, a body): the caller then rebuilds the whole sheet. A full rebuild of a 341-part board took ~9 ms per edit.
 */
export function patchGeometry(prev: Geometry, prevDoc: BscDoc, doc: BscDoc, measure: Measure, warn?: Map<string, string>): Geometry | null {
  if (prevDoc.parts.length !== doc.parts.length || prev.warn !== warn) return null;
  for (const k of ['wires', 'labels', 'power', 'globals', 'ports', 'graphics', 'sheets', 'buses', 'busEntries', 'symbols'] as const)
    if (!sameRef((prevDoc as any)[k], (doc as any)[k])) return null;
  let parts: PartGeom[] | null = null, labels: Map<string, LabelBox> | null = null, byId: Map<string, PartGeom> | null = null;
  for (let i = 0; i < doc.parts.length; i++) {
    const a = prevDoc.parts[i], b = doc.parts[i];
    if (a === b) continue;
    if (a.id !== b.id || a.type !== b.type || a.variant !== b.variant || a.pins !== b.pins || (a as any).symbol !== (b as any).symbol
      || (a as any).symVariant !== (b as any).symVariant || (a as any).symPins !== (b as any).symPins) return null;
    const og = prev.parts[i];
    if (!og || og.part !== a) return null;
    const g = partGeomCached(b, i);
    if (g.box.some((v, k) => v !== og.box[k]) || g.hit.some((v, k) => v !== og.hit[k])) return null;
    const lb = prev.labels.get(b.id);
    if (lb && g.value !== lb.value) {
      const live = b.type === 'reg' ? ' · out 00.00 V' : '';
      const w = Math.ceil(Math.max(measure(b.id, 500, 11), g.value ? measure(g.value + live, 600, 11) : 0)) + 2;
      if (labelH(g.value, lb.warn) !== lb.h) return null;
      // a wider text grows the box about its anchor; the caller re-places labels properly once the edits stop
      const nw = Math.max(w, lb.w), dx = lb.align === 'center' ? (lb.w - nw) / 2 : lb.align === 'right' ? lb.w - nw : 0;
      (labels ??= new Map(prev.labels)).set(b.id, { ...lb, x: lb.x + dx, w: nw, value: g.value });
    }
    (parts ??= prev.parts.slice())[i] = g;
    (byId ??= new Map(prev.byId)).set(b.id, g);
  }
  if (!parts) return { ...prev };
  return { ...prev, parts, byId: byId!, labels: labels ?? prev.labels };
}

/** Distance from point to segment. */
export function distSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / L;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/* ------------------------------------------------------------ spatial index (culling and hit tests) */
const CELL = 320;
interface GridIndex { cells: Map<number, number[]>; marks: Int32Array; stamp: number }
const ck = (i: number, j: number) => i * 1000003 + j;
function buildIndex(rects: Rect[]): GridIndex {
  const cells = new Map<number, number[]>();
  rects.forEach((r, n) => {
    for (let i = Math.floor(r[0] / CELL); i <= Math.floor(r[2] / CELL); i++)
      for (let j = Math.floor(r[1] / CELL); j <= Math.floor(r[3] / CELL); j++) {
        const k = ck(i, j); let l = cells.get(k); if (!l) cells.set(k, l = []); l.push(n);
      }
  });
  return { cells, marks: new Int32Array(rects.length), stamp: 0 };
}
function queryIndex(ix: GridIndex, r: Rect): number[] {
  const out: number[] = [], st = ++ix.stamp;
  const i0 = Math.floor(r[0] / CELL), i1 = Math.floor(r[2] / CELL), j0 = Math.floor(r[1] / CELL), j1 = Math.floor(r[3] / CELL);
  if ((i1 - i0 + 1) * (j1 - j0 + 1) > ix.cells.size * 2) { for (const l of ix.cells.values()) for (const n of l) if (ix.marks[n] !== st) { ix.marks[n] = st; out.push(n); } }
  else for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const l = ix.cells.get(ck(i, j));
    if (l) for (const n of l) if (ix.marks[n] !== st) { ix.marks[n] = st; out.push(n); }
  }
  return out.sort((a, b) => a - b);
}
const partIx = new WeakMap<Geometry, GridIndex>();
const LINEAR_BELOW = 400;
/** Parts whose hit box touches r (world px), in document order (z-order kept). Grid buckets on big documents. */
export function partsInView(geo: Geometry, r: Rect): PartGeom[] {
  const ov = (h: Rect) => h[2] >= r[0] && h[0] <= r[2] && h[3] >= r[1] && h[1] <= r[3];
  if (geo.parts.length < LINEAR_BELOW) return geo.parts.filter(g => ov(g.hit));
  let ix = partIx.get(geo);
  if (!ix) partIx.set(geo, ix = buildIndex(geo.parts.map(g => g.hit)));
  const out: PartGeom[] = [];
  for (const n of queryIndex(ix, r)) { const g = geo.parts[n]; if (ov(g.hit)) out.push(g); }
  return out;
}
const wireIx = new WeakMap<object, GridIndex>();
/** Wires whose bounding box touches r (world px). */
export function wiresNear(_geo: Geometry, doc: BscDoc, r: Rect): BscDoc['wires'] {
  const ws = doc.wires;
  const ov = (w: BscDoc['wires'][number]) => Math.max(w[0], w[2]) * G >= r[0] && Math.min(w[0], w[2]) * G <= r[2] && Math.max(w[1], w[3]) * G >= r[1] && Math.min(w[1], w[3]) * G <= r[3];
  if (ws.length < LINEAR_BELOW) return ws.filter(ov);
  let ix = wireIx.get(ws);
  if (!ix) wireIx.set(ws, ix = buildIndex(ws.map(w => [Math.min(w[0], w[2]) * G, Math.min(w[1], w[3]) * G, Math.max(w[0], w[2]) * G, Math.max(w[1], w[3]) * G] as Rect)));
  return queryIndex(ix, r).map(n => ws[n]).filter(ov);
}

const obstIx = new WeakMap<Geometry, Hash>();
/** Part bodies, part labels and net labels of a geometry as a spatial hash (diagnostic tags, probe tags, notes). */
export function obstacles(geo: Geometry, bodies: 'box' | 'hit' = 'box'): { hits: (r: Rect) => boolean; area: (r: Rect) => number } {
  const key = bodies === 'box' ? geo : (geo as any).__hitKey || ((geo as any).__hitKey = {});
  let h = obstIx.get(key);
  if (!h) {
    h = new Hash();
    for (const g of geo.parts) h.add(bodies === 'box' ? g.box : g.hit);
    for (const l of geo.labels.values()) h.add([l.x, l.y, l.x + l.w, l.y + l.h]);
    for (const n of geo.netLabels) h.add([n.x, n.y, n.x + n.w, n.y + n.h]);
    for (const e of geo.extras) if (e.hard) h.add(e.box);
    obstIx.set(key, h);
  }
  const hh = h;
  return { hits: r => hh.count(r, 1) > 0, area: r => hh.area(r) };
}
