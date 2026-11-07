// Where a module box may stand: a count of the things it would sit on (parts, wires, names, other boxes), used to choose
// the place of a new box and to decide whether a box can grow where it is. Pure geometry on grid points; no connectivity.
import type { BscDoc, BscPart, BscSheet, BscWire, Pt } from '../engine/types';
import { pkey, sheetPinAt } from '../engine/types';

/** Cells the name of a box takes above its top left corner (12 px bold text, 20 px per cell). */
export const nameCells = (name: string) => Math.max(1, Math.ceil((name.length * 7.4 + 2) / 20));

type Box = [number, number, number, number];
const overlapArea = (a: Box, b: Box) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) > 0 && Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])) > 0;

/** The rectangle a box occupies, with the line of its name above it. */
export function sheetRect(sh: BscSheet): Box { return [sh.at[0], sh.at[1] - 1, sh.at[0] + Math.max(sh.size[0], nameCells(sh.name)), sh.at[1] + sh.size[1]]; }

/** The drawn body of a part in grid units, set by geometry.ts once it is loaded (the editor always has it); until then the
 *  span of the pins stands in. */
let bodyOf: ((p: BscPart) => Box | null) | null = null;
const bodyCache = new WeakMap<BscPart, Box | null>();
export function setBodyBox(fn: (p: BscPart) => Box | null) { bodyOf = fn; }

/** The box a part is tested with (its drawn body, else the span of its pins): exported for the tests and the QA scripts. */
export function bodyBoxOf(p: BscPart): Box | null { return partBox(p); }

/** Body box of a part for overlap tests: the span of its pins, widened by one cell across a part whose pins lie in a line
 *  (a resistor's body is as wide as its symbol, not a line). */
function partBox(p: BscPart): Box | null {
  const pins = p.pins;
  if (!pins.length) return null;
  let drawn = bodyCache.get(p);
  if (drawn === undefined && bodyOf) { drawn = bodyOf(p); if (drawn) bodyCache.set(p, drawn); }
  if (drawn) return drawn;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of pins) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
  if (x0 === x1) { x0 -= 1; x1 += 1; }
  if (y0 === y1) { y0 -= 1; y1 += 1; }
  return [x0, y0, x1, y1];
}

/**
 * How many things the box `sid` of `d` sits on or runs along, 0 when it stands clear:
 *  - another part whose body overlaps the box, or any pin, name, flag, port or note on the box (frame included) that is
 *    not one of its own pins, or on the line of its name above it,
 *  - another box overlapping it,
 *  - a wire that enters the box, runs along its frame or ends on it anywhere but at one of its own pins (a wire may meet
 *    the box only at a pin, and leaves it straight), or that crosses the line of the name.
 * `d` may hold wires that end on the pins of the box (the wiring of the box itself): those obey the same rule.
 */
export function boxIssues(d: BscDoc, sid: string, list?: string[]): number {
  const sh = (d.sheets || []).find(s => s.id === sid);
  if (!sh) return 0;
  const x0 = sh.at[0], y0 = sh.at[1], x1 = x0 + sh.size[0], y1 = y0 + sh.size[1];
  const strip: Box = [x0, y0 - 1, x0 + nameCells(sh.name), y0];
  const own = new Set((sh.pins || []).map(sp => { const q = sheetPinAt(sh, sp); return pkey(q[0], q[1]); }));
  let n = 0;
  const note = (what: string) => { n++; list?.push(what); };
  const onFrame = (q: Pt) => q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1;
  const inStrip = (q: Pt) => q[0] >= strip[0] && q[0] <= strip[2] && q[1] > strip[1] && q[1] < strip[3];
  const point = (q: Pt, what: string) => { if (!own.has(pkey(q[0], q[1])) && (onFrame(q) || inStrip(q))) note(what); };
  const body: Box = [x0, y0, x1, y1];
  for (const p of d.parts) {
    for (const q of p.pins) point(q, `pin of ${p.id}`);
    const b = partBox(p);
    if (b && overlapArea(b, body)) note(`part ${p.id}`);
    if (b && overlapArea(b, strip)) note(`part ${p.id} on the name`);
  }
  for (const l of d.labels) {
    point(l.at, `label ${l.name}`);
    // a flag with a side of its own (set by hand, or fixed where it was drawn) must not point into the box or its name
    if (l.dir && !own.has(pkey(l.at[0], l.at[1])) && (flagHits(l, l.dir, [x0, y0, x1, y1]) || flagHits(l, l.dir, [strip[0], strip[1], strip[2], strip[3]]))) note(`label ${l.name} points at it`);
  }
  for (const o of d.power || []) point(o.at, `flag ${o.net}`);
  for (const o of d.globals || []) point(o.at, `global ${o.name}`);
  for (const o of d.ports || []) point(o.at, `port ${o.name}`);
  for (const g of d.graphics || []) point(g.at, 'note');
  for (const b of d.buses || []) if (segIssue(b)) note('bus');
  for (const e of d.busEntries || []) point(e.at, 'bus entry');
  for (const o of d.sheets || []) {
    if (o.id === sid) continue;
    if (overlapArea(sheetRect(o), [x0, y0 - 1, Math.max(x1, strip[2]), y1])) note(`box ${o.id}`);
  }
  function segIssue(w: BscWire): boolean {
    const ax = Math.min(w[0], w[2]), bx = Math.max(w[0], w[2]), ay = Math.min(w[1], w[3]), by = Math.max(w[1], w[3]);
    if (ax !== bx && ay !== by) return !(bx < x0 || ax > x1 || by < y0 || ay > y1); // a diagonal drawing line: any contact
    // across the line of the name
    if (bx >= strip[0] && ax <= strip[2] && by > strip[1] && ay < strip[3]) return true;
    // contact with the closed frame: only a single point, and only a pin of its own
    const ix0 = Math.max(ax, x0), ix1 = Math.min(bx, x1), iy0 = Math.max(ay, y0), iy1 = Math.min(by, y1);
    if (ix0 > ix1 || iy0 > iy1) return false;
    if (ix0 === ix1 && iy0 === iy1) return !own.has(pkey(ix0, iy0));
    return true;
  }
  for (const w of d.wires) if (segIssue(w)) note(`wire ${w.join(',')}`);
  return n;
}

/** The same count for a box placed at `at` in a document that does not hold it yet (`d` without that box). */
export function issuesAt(d: BscDoc, sh: BscSheet, at: Pt, size = sh.size): number {
  const probe: BscSheet = { ...sh, at, size };
  return boxIssues({ ...d, sheets: [...(d.sheets || []).filter(s => s.id !== sh.id), probe] }, sh.id);
}

/** Would the flag of net label `l`, pointing `dir`, run into the rectangle `r` (grid units)? The flag is about as long as its
 *  name is wide, plus its tip. */
export function flagHits(l: { name: string; at: Pt }, dir: 'r' | 'l' | 'u' | 'd', r: Box): boolean {
  const len = Math.ceil((l.name.length * 6.8 + 24) / 20), [x, y] = l.at;
  const b: Box = dir === 'r' ? [x, y - 0.5, x + len, y + 0.5] : dir === 'l' ? [x - len, y - 0.5, x, y + 0.5] : dir === 'u' ? [x - 0.5, y - len, x + 0.5, y] : [x - 0.5, y, x + 0.5, y + len];
  return b[0] < r[2] && b[2] > r[0] && b[1] < r[3] && b[3] > r[1];
}
