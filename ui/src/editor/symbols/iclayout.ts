// Generic IC box layout: from a pin table (name + side) compute pin grid points (pin order kept) and a box
// sized so that the pin names and the title fit inside without overflow. Deterministic (no font metrics),
// because pin positions are stored in .bsc files.
import type { Pt } from '../../engine/types';

/** l, r, t, b: the four sides of the box. n: a pin the symbol leaves out (a no-connect pin of the model): it keeps its place in the
 *  pin order and has a grid point inside the box, but no lead and no name. */
export type Side = 'l' | 'r' | 't' | 'b' | 'n';
export interface IcPin {
  name: string; side: Side;
  /** second, smaller label drawn next to the lead: what the program calls this pin (`VOUT_SENSE` on PA0), or the chip pin it is wired to */
  alias?: string;
  /** the name the engine uses for this pin in its readouts (`<key>_duty`); the pin name by default */
  key?: string;
  /** what the program makes of the pin: out, in, analog, dac, pwm or bus (the pin colours and the pin map follow it) */
  role?: string;
}
export interface IcSpec {
  title: string;
  pins: IcPin[];
  /** pin pitch in grid units (default 2) */
  pitch?: number;
  /** minimum box width in grid units (even) */
  minW?: number;
  /** extra glyph drawn by the symbol (e.g. 'code' for ctrl) */
  glyph?: 'code' | 'none';
  /** internal resistors of a passive network between two pins (pin indexes): drawn across the box between pins on opposite sides, and
   *  the right-hand pins take the rows of their left-hand partners so each resistor is a straight line (tracker P23) */
  res?: [number, number][];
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
  labels: { x: number; y: number; align: 'left' | 'right' | 'center'; /** shown text (shortened with … when it cannot fit) */ text: string }[];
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

/** The name, shortened with an ellipsis so it is at most `avail` px wide (textW estimate). */
export function fitText(name: string, avail: number): string {
  if (textW(name, IC_LABEL_SIZE) <= avail) return name;
  const ch = [...name];
  while (ch.length > 1 && textW(ch.join('') + '…', IC_LABEL_SIZE) > avail) ch.pop();
  return ch.join('') + '…';
}

/** `p.res` of a subcircuit box: "1-8 2-7" = a resistor between pin 1 and pin 8, pin 2 and pin 7 (1-based, the order of the pinout). */
export function parseRes(s: unknown, n: number): [number, number][] {
  const out: [number, number][] = [];
  for (const t of String(s ?? '').split(/\s+/)) {
    const m = /^(\d+)-(\d+)$/.exec(t);
    if (m && +m[1] >= 1 && +m[2] >= 1 && +m[1] <= n && +m[2] <= n && m[1] !== m[2]) out.push([+m[1] - 1, +m[2] - 1]);
  }
  return out;
}

const cache = new Map<string, IcLayout>();

/** The right-hand pins in the order that puts each one on the row of its left-hand resistor partner (res pairs of pin indexes).
 *  The list unchanged unless every left pin has its own partner on the right (equal counts). Rust mirror: crates/bs-doc/src/symbols.rs align_rows. */
export function alignRows(l: number[], r: number[], res: [number, number][]): number[] {
  if (!res.length || l.length !== r.length) return r;
  const used = new Set<number>(), out: number[] = [];
  for (const i of l) {
    const hit = res.map(([a, b]) => (a === i ? b : b === i ? a : -1)).find(q => q >= 0 && r.includes(q) && !used.has(q));
    if (hit === undefined) return r;
    used.add(hit); out.push(hit);
  }
  return out;
}

export function icLayout(spec: IcSpec): IcLayout {
  const key = JSON.stringify(spec);
  const hit = cache.get(key);
  if (hit) return hit;
  const pitch = spec.pitch || 2;
  const by: Record<Side, number[]> = { l: [], r: [], t: [], b: [], n: [] };
  spec.pins.forEach((p, i) => by[p.side].push(i));
  if (spec.res?.length) by.r = alignRows(by.l, by.r, spec.res);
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
  place(by.l, (i, o) => { pins[i] = [-xg, o]; ends[i] = [-hx, o * G]; labels[i] = { x: -hx + pad, y: o * G, align: 'left', text: spec.pins[i].name }; });
  place(by.r, (i, o) => { pins[i] = [xg, o]; ends[i] = [hx, o * G]; labels[i] = { x: hx - pad, y: o * G, align: 'right', text: spec.pins[i].name }; });
  // top / bottom names sit between neighbours one pitch apart: when one is wider than that gap, the side's names
  // alternate between two rows (twice the room); a name still too wide is shortened with an ellipsis
  const fitSide = (list: number[], top: boolean) => {
    const room = pitch * G - 4;
    const stagger = list.length > 1 && list.some(i => textW(spec.pins[i].name, IC_LABEL_SIZE) > room);
    place(list, (i, o) => {
      const k = list.indexOf(i), inner = stagger && k % 2 === 1;
      const avail = stagger ? 2 * pitch * G - 6 : (list.length > 1 ? room : 2 * hx - 2 * pad);
      const y = top ? -hy + 9 + (inner ? 11 : 0) : hy - 9 - (inner ? 11 : 0);
      pins[i] = [o, top ? -yg : yg]; ends[i] = [o * G, top ? -hy : hy];
      labels[i] = { x: o * G, y, align: 'center', text: fitText(spec.pins[i].name, avail) };
    });
  };
  fitSide(by.t, true);
  fitSide(by.b, false);
  // left-out pins: a free grid point inside the box each (columns 0, 1, -1, 2, ... top to bottom), nothing drawn. When the box
  // has no free point left the pin hangs below the left column like a pin of its own, so no two pins ever share a point.
  const ymax = Math.floor((hy - 1) / G), cells: Pt[] = [];
  for (let xi = 0; xi < W; xi++) { const x = xi === 0 ? 0 : xi % 2 ? (xi + 1) / 2 : -xi / 2; if (Math.abs(x) * G >= hx) continue; for (let y = -ymax; y <= ymax; y++) cells.push([x, y]); }
  let spill = 0;
  by.n.forEach((i, k) => {
    if (k < cells.length) { pins[i] = cells[k]; ends[i] = [cells[k][0] * G, cells[k][1] * G]; labels[i] = { x: 0, y: 0, align: 'center', text: '' }; return; }
    const y = pitch * (by.l.length + spill++) - Math.round(pitch * (by.l.length - 1) / 2);
    pins[i] = [-xg, y]; ends[i] = [-hx, y * G]; labels[i] = { x: -hx + pad, y: y * G, align: 'left', text: spec.pins[i].name };
  });
  const out: IcLayout = {
    spec, pins, ends, labels,
    box: [-hx, -hy, hx, hy],
    title: { x: shareRow ? (cl - cr) / 2 : 0, y: titleTop ? -hy + 13 : 0, size: IC_TITLE_SIZE },
  };
  cache.set(key, out);
  return out;
}
