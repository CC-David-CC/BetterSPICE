// Operating point on the schematic (editor/oplabels.ts): where each value goes. Pure functions, shared by the editor
// and the tests. Rects are [x0, y0, x1, y1] in world px.

export type Rect = [number, number, number, number];
export interface OpItem {
  /** "v:<net>" or "i:<part id>" */
  id: string;
  w: number; h: number;
  /** top-left corners to try, best first */
  cands: [number, number][];
}
export interface Placed { id: string; r: Rect }

const overlap = (a: Rect, b: Rect) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/**
 * Greedy placement without overlaps: each item takes its first candidate that is clear of the hard obstacles
 * (`hard(rect, item id)`: part bodies, part and net labels, probe tags), of the soft ones (`soft`: wires) and of the values placed
 * before it. Items that found nothing get a second pass that lets them sit on a wire; an item with no clear spot even
 * then is left out (a value is never drawn over another one or over a part). Order matters: earlier items win.
 */
export function placeLabels(items: OpItem[], hard: (r: Rect, id: string) => boolean, soft: (r: Rect) => boolean = () => false, cell = 64): { placed: Placed[]; left: string[] } {
  const placed: Placed[] = [];
  // the values placed so far, in a coarse grid (a big circuit has thousands)
  const grid = new Map<string, Rect[]>();
  const keys = (r: Rect) => { const out: string[] = []; for (let x = Math.floor(r[0] / cell); x <= Math.floor(r[2] / cell); x++) for (let y = Math.floor(r[1] / cell); y <= Math.floor(r[3] / cell); y++) out.push(x + ',' + y); return out; };
  const taken = (r: Rect) => keys(r).some(k => grid.get(k)?.some(o => overlap(o, r)));
  const take = (id: string, r: Rect) => { placed.push({ id, r }); for (const k of keys(r)) { const l = grid.get(k); if (l) l.push(r); else grid.set(k, [r]); } };
  let todo = items;
  for (const pass of [0, 1]) {
    const next: OpItem[] = [];
    for (const it of todo) {
      let got: Rect | null = null;
      for (const [x, y] of it.cands) {
        const r: Rect = [x, y, x + it.w, y + it.h];
        if (taken(r) || hard(r, it.id) || (pass === 0 && soft(r))) continue;
        got = r; break;
      }
      if (got) take(it.id, got); else next.push(it);
    }
    todo = next;
    if (!todo.length) break;
  }
  return { placed, left: todo.map(i => i.id) };
}

/** Candidate corners for a w x h value beside a horizontal (`horiz`) or vertical wire segment from (ax, ay) to (bx, by):
 *  above / below the middle of a horizontal one, right / left of a vertical one, then at its quarters. */
export function wireCands(ax: number, ay: number, bx: number, by: number, w: number, h: number, gap = 3): [number, number][] {
  const out: [number, number][] = [];
  const horiz = ay === by;
  for (const t of [0.5, 0.25, 0.75]) {
    const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
    if (horiz) out.push([x - w / 2, y - gap - h], [x - w / 2, y + gap]);
    else out.push([x + gap + 1, y - h / 2], [x - gap - 1 - w, y - h / 2]);
  }
  return out;
}

/** Candidate corners for a w x h value beside a part body `box` whose pins run vertically (`vertical`) or horizontally:
 *  beside the body's middle first, then towards its ends, then a little further out, then beside its leads past the
 *  body (`hit`: body and pins), where a tight row of parts still has room. */
export function partCands(box: Rect, vertical: boolean, w: number, h: number, gap = 4, hit: Rect = box): [number, number][] {
  const out: [number, number][] = [];
  const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  for (const far of [0, 10, 20]) {
    if (vertical) {
      for (const dy of [0, -(box[3] - box[1]) / 4, (box[3] - box[1]) / 4]) out.push([box[2] + gap + far, cy + dy - h / 2], [box[0] - gap - far - w, cy + dy - h / 2]);
    } else {
      for (const dx of [0, -(box[2] - box[0]) / 4, (box[2] - box[0]) / 4]) out.push([cx + dx - w / 2, box[1] - gap - far - h], [cx + dx - w / 2, box[3] + gap + far]);
    }
  }
  // beside the lead past each end of the body, clear of the lead itself
  if (vertical) {
    for (const y of [box[1] - gap - h, box[3] + gap, hit[1] - gap - h, hit[3] + gap]) out.push([cx + gap, y], [cx - gap - w, y]);
  } else {
    for (const x of [box[0] - gap - w, box[2] + gap, hit[0] - gap - w, hit[2] + gap]) out.push([x, cy - gap - h], [x, cy + gap]);
  }
  return out;
}
