// Generic IC box layout: from a pin table (name + side) compute pin grid points (pin order kept) and a box
// sized so that the pin names and the title fit inside without overflow. Deterministic (no font metrics),
// because pin positions are stored in .bsc files.
import type { Pt } from '../../engine/types';

export type Side = 'l' | 'r' | 't' | 'b';
export interface IcPin { name: string; side: Side }
export interface IcSpec {
  title: string;
  pins: IcPin[];
  /** pin pitch in grid units (default 2) */
  pitch?: number;
  /** minimum box width in grid units (even) */
  minW?: number;
  /** extra glyph drawn by the symbol (e.g. 'code' for ctrl) */
  glyph?: 'code' | 'none';
}
export interface IcLayout {
  spec: IcSpec;
  /** pin grid points (local), in pin order */
  pins: Pt[];
  /** where each pin's lead meets the box (local px) */
  ends: Pt[];
  /** box in local px */
  box: [number, number, number, number];
  /** label anchor per pin (local px) and alignment */
  labels: { x: number; y: number; align: 'left' | 'right' | 'center' }[];
  title: { x: number; y: number; size: number };
}

const G = 20;
export const IC_LABEL_SIZE = 10;
export const IC_TITLE_SIZE = 12;
/** px per character used for box sizing: pin names (10 px font) and title (12 px bold) */
export const LABEL_CH = 6.5;
export const TITLE_CH = 8;
/** Conservative text width estimate for Barlow (px). */
export function textW(s: string, size: number, bold = false): number {
  let w = 0;
  for (const ch of s) w += /[A-Z0-9]/.test(ch) ? 0.62 : /[mwMW]/.test(ch) ? 0.8 : /[il1.,:]/.test(ch) ? 0.3 : 0.52;
  return w * size * (bold ? 1.08 : 1);
}

const cache = new Map<string, IcLayout>();

export function icLayout(spec: IcSpec): IcLayout {
  const key = JSON.stringify(spec);
  const hit = cache.get(key);
  if (hit) return hit;
  const pitch = spec.pitch || 2;
  const by: Record<Side, number[]> = { l: [], r: [], t: [], b: [] };
  spec.pins.forEach((p, i) => by[p.side].push(i));
  const rows = Math.max(by.l.length, by.r.length, 1);
  const cols = Math.max(by.t.length, by.b.length);
  // widths from character counts only (deterministic, documented in docs/SYMBOLS.md)
  const lw = (side: Side) => Math.max(0, ...by[side].map(i => LABEL_CH * [...spec.pins[i].name].length));
  const titleW = TITLE_CH * [...spec.title].length;
  const pad = 6, gap = 10;
  // pins at offset 0 exist on a side when it has an odd pin count; the title then shares that row
  const cl = by.l.length % 2 === 1 ? lw('l') : 0, cr = by.r.length % 2 === 1 ? lw('r') : 0;
  const centerTaken = cl > 0 || cr > 0;
  // with no top pins a conflicting title gets its own row at the top of the box instead
  const titleTop = centerTaken && !by.t.length && rows > 1;
  const shareRow = centerTaken && !titleTop;
  const need = Math.max(
    pad + lw('l') + gap + lw('r') + pad,
    shareRow ? pad + cl + gap + titleW + gap + cr + pad : titleW + 2 * pad,
  );
  const topW = cols ? Math.max(...[...by.t, ...by.b].map(i => LABEL_CH * [...spec.pins[i].name].length + 6)) : 0;
  let W = Math.max(spec.minW || 4, Math.ceil(need / (2 * G)) * 2, cols ? (cols - 1) * pitch + 2 : 0, cols ? Math.ceil((topW * cols) / (2 * G)) * 2 : 0);
  if (W % 2) W++;
  const hx = (W / 2) * G;
  let hy = (pitch * (rows - 1) / 2 + 1) * G;
  if (by.t.length) hy += 12;
  if (by.b.length) hy += 12;
  if (titleTop) hy += 16;
  if (!centerTaken && rows > 1 && rows % 2 === 0) hy = Math.max(hy, (pitch * (rows - 1) / 2) * G + 22);
  hy = Math.ceil(hy / 2) * 2;
  const pins: Pt[] = new Array(spec.pins.length);
  const ends: Pt[] = new Array(spec.pins.length);
  const labels: IcLayout['labels'] = new Array(spec.pins.length);
  const place = (list: number[], f: (k: number, off: number) => void) => {
    const n = list.length;
    list.forEach((i, k) => f(i, Math.round(pitch * k - (pitch * (n - 1)) / 2)));
  };
  const xg = W / 2 + 1;
  const yg = Math.ceil(hy / G) + 1;
  place(by.l, (i, o) => { pins[i] = [-xg, o]; ends[i] = [-hx, o * G]; labels[i] = { x: -hx + pad, y: o * G, align: 'left' }; });
  place(by.r, (i, o) => { pins[i] = [xg, o]; ends[i] = [hx, o * G]; labels[i] = { x: hx - pad, y: o * G, align: 'right' }; });
  place(by.t, (i, o) => { pins[i] = [o, -yg]; ends[i] = [o * G, -hy]; labels[i] = { x: o * G, y: -hy + 9, align: 'center' }; });
  place(by.b, (i, o) => { pins[i] = [o, yg]; ends[i] = [o * G, hy]; labels[i] = { x: o * G, y: hy - 9, align: 'center' }; });
  const out: IcLayout = {
    spec, pins, ends, labels,
    box: [-hx, -hy, hx, hy],
    title: { x: shareRow ? (cl - cr) / 2 : 0, y: titleTop ? -hy + 13 : 0, size: IC_TITLE_SIZE },
  };
  cache.set(key, out);
  return out;
}
