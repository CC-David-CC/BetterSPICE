// Where things land under the mouse: a pasted group, a duplicate and a part being placed all go CENTRED on the
// pointer (the middle of their bounding box, on the grid), as in EasyEDA, KiCad and LTspice. Pure functions, no DOM:
// the tests load this in node.
import type { BscDoc, Pt } from '../engine/types';
import { selectionPoints, elementIds, freeOffset, type ClipSrc } from './docops';

/** Offset (whole grid units) that puts the middle of the box of `pts` on `at`. A box with an odd span has its middle
 *  between two grid lines: it rounds up (right / down), the same way every time. */
export function centreShift(pts: Pt[], at: Pt): Pt {
  if (!pts.length) return [0, 0];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  return [at[0] - Math.round((x0 + x1) / 2), at[1] - Math.round((y0 + y1) / 2)];
}

/** The anchor `at` of a part whose pins, placed at [0, 0] (in the part's turn), are `pinsAtOrigin`, so that the middle
 *  of its pins lands on `mouse`. A one-pin part (ground, flag) is its pin. */
export function partAnchor(pinsAtOrigin: Pt[], mouse: Pt): Pt {
  const s = centreShift(pinsAtOrigin, mouse);
  return [s[0], s[1]];
}

/** Points of a clipboard group: parts' pins, wires, labels, flags, graphics, sheet boxes. */
export function clipPoints(src: ClipSrc): Pt[] {
  const d = { parts: src.parts, wires: src.wires, labels: src.labels, probes: [], power: src.power || [], globals: src.globals || [], graphics: src.graphics || [], ports: src.ports || [], buses: src.buses || [], busEntries: src.busEntries || [], sheets: src.sheets || [] } as unknown as BscDoc;
  return selectionPoints(d, elementIds(d, false));
}

/** Offsets to try for a group pasted with its middle on `at`: the exact spot first, then the nearest spots around it
 *  (ring by ring, a step right or down before one left or up). */
export function pasteTries(first: Pt, rings = 6): Pt[] {
  const out: Pt[] = [first];
  const ring: Pt[] = [];
  for (let i = -rings; i <= rings; i++) for (let j = -rings; j <= rings; j++) if (i || j) ring.push([i, j]);
  ring.sort((a, b) => (a[0] * a[0] + a[1] * a[1]) - (b[0] * b[0] + b[1] * b[1]) || (b[1] - a[1]) || (b[0] - a[0]));
  for (const r of ring) out.push([first[0] + r[0], first[1] + r[1]]);
  return out;
}

/** The offset to paste `src` at: its middle on `at`; when that would put a pin, wire end or label on something already
 *  there (it would join nets it only overlaps) the nearest free spot around it; when none is free (a crowded sheet) the
 *  exact spot anyway, which the user asked for. `nudged` says whether it moved off the pointer. */
export function pasteOffset(doc: BscDoc, src: ClipSrc, at: Pt): { dx: number; dy: number; nudged: boolean } {
  const [x, y] = centreShift(clipPoints(src), at);
  const tries = pasteTries([x, y]);
  const t = freeOffset(doc, src, tries, true);
  return { dx: t[0], dy: t[1], nudged: t[0] !== x || t[1] !== y };
}

/** Is `at` inside the box of `src` pasted where it came from? (Ctrl+D with the mouse over the selection keeps the
 *  copy beside the original instead of on top of it.) */
export function insideBox(pts: Pt[], at: Pt): boolean {
  if (!pts.length) return false;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  return at[0] >= x0 && at[0] <= x1 && at[1] >= y0 && at[1] <= y1;
}
