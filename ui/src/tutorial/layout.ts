// Where the step card goes: beside the primary target, never on any target, never on the cues drawn on the canvas.
export interface R { x: number; y: number; w: number; h: number }
export interface Place { x: number; y: number; w: number; h: number; side: '' | 'l' | 'r' | 't' | 'b'; ax: number; ay: number; clean: boolean }

const M = 10, GAP = 16, PAD = 8;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const overlap = (a: R, b: R, pad: number) => Math.max(0, Math.min(a.x + a.w, b.x + b.w + pad) - Math.max(a.x, b.x - pad)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h + pad) - Math.max(a.y, b.y - pad));

export interface PlaceIn {
  VW: number; VH: number;
  /** every spotlighted piece (the card must not cover any) */
  targets: R[];
  /** other things the card must keep off: the cues on the canvas, the Overview button */
  clear: R[];
  primary: R | null;
  /** where the pointer of the card aims */
  anchor: [number, number] | null;
  side?: 'l' | 'r' | 't' | 'b';
  /** card heights at a given width (the text wraps differently) */
  heightAt: (w: number) => number;
  widths: number[];
}

export function place(o: PlaceIn): Place {
  const { VW, VH, primary: P } = o;
  const ax = o.anchor ? o.anchor[0] : P ? P.x + P.w / 2 : VW / 2, ay = o.anchor ? o.anchor[1] : P ? P.y + P.h / 2 : VH / 2;
  type Cand = { x: number; y: number; side: Place['side']; o: number };
  let best: (Place & { score: number }) | null = null;
  for (const w of o.widths) {
    const h = o.heightAt(w);
    const cands: Cand[] = [];
    if (P) {
      const ys = clamp(ay - 56, M, VH - h - M), xs = clamp(ax - 48, M, VW - w - M);
      cands.push({ side: 'r', x: P.x + P.w + GAP, y: ys, o: 0 }, { side: 'r', x: VW - w - M, y: ys, o: 0.5 });
      cands.push({ side: 'l', x: P.x - GAP - w, y: ys, o: 1 }, { side: 'l', x: M, y: ys, o: 1.5 });
      cands.push({ side: 'b', x: xs, y: P.y + P.h + GAP, o: 2 }, { side: 'b', x: xs, y: VH - h - M, o: 2.5 });
      cands.push({ side: 't', x: xs, y: P.y - GAP - h, o: 3 }, { side: 't', x: xs, y: M, o: 3.5 });
      if (o.side) for (const c of cands) if (c.side === o.side) c.o -= 10;
    }
    for (const [x, y, k] of [[VW - w - M, VH - h - M, 0], [M, VH - h - M, 1], [VW - w - M, 44 + M, 2], [M, 44 + M, 3], [(VW - w) / 2, VH - h - M, 4], [(VW - w) / 2, 90, 5]] as [number, number, number][]) cands.push({ side: '', x, y, o: 9 + k });
    for (const c of cands) {
      if (c.x < M - 1 || c.y < M - 1 || c.x + w > VW - M + 1 || c.y + h > VH - M + 1) continue;
      const box: R = { x: c.x, y: c.y, w, h };
      const onT = o.targets.reduce((a, t) => a + overlap(box, t, PAD), 0), onC = o.clear.reduce((a, t) => a + overlap(box, t, 6), 0);
      const clean = onT === 0 && onC === 0;
      // a card that touches nothing wins by order (side preference, then narrower is worse); one that does is a last resort
      const score = (clean ? 0 : 1e6 + onT * 4 + onC * 20) + c.o * 100 + (o.widths.indexOf(w)) * 40 + (c.side ? 0 : 300);
      if (!best || score < best.score) best = { x: Math.round(c.x), y: Math.round(c.y), w, h, side: c.side, ax, ay, clean, score };
    }
  }
  if (!best) { const w = o.widths[o.widths.length - 1], h = o.heightAt(w); best = { x: M, y: Math.max(M, VH - h - M), w, h, side: '', ax, ay, clean: false, score: 0 }; }
  const { score: _s, ...out } = best;
  return out;
}
