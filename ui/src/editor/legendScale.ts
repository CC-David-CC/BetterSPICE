// The voltage colour legend's scale (New live look, editor/legend.ts): where a voltage sits on the bar and which labels
// it carries. Pure functions, shared by the legend and the tests.
//
// The bar runs from +1 kV at the top to -1 kV at the bottom, log in decades from 1 mV to 1 kV on each side, with a
// short linear band through 0 V in the middle: the colours blend linearly from the 0 V grey to the 1 mV colour there
// (looks.ts voltPacked), so the band shows that blend at its true shape.

/** fraction of the bar's height taken by the band below 1 mV (both signs together) */
export const ZERO_BAND = 0.08;
const LO = -3, HI = 3, DECADES = HI - LO;
const SIDE = (1 - ZERO_BAND) / 2;

/** Position of voltage v on the bar: 0 at the top (+1 kV and above), 0.5 at 0 V, 1 at the bottom (-1 kV and below).
 *  NaN for a value that is not a number. */
export function legendY(v: number): number {
  if (!isFinite(v)) return v === Infinity ? 0 : v === -Infinity ? 1 : NaN;
  const a = Math.abs(v), s = v > 0 ? -1 : 1;
  if (a < 1e-3) return 0.5 + s * (a / 1e-3) * (ZERO_BAND / 2);
  const d = (Math.min(HI, Math.max(LO, Math.log10(a))) - LO) / DECADES;
  return 0.5 + s * (ZERO_BAND / 2 + d * SIDE);
}

/** The voltage at bar position y (0..1), the inverse of legendY. */
export function legendVolt(y: number): number {
  const off = Math.abs(Math.min(1, Math.max(0, y)) - 0.5), s = y < 0.5 ? 1 : -1;
  if (off <= ZERO_BAND / 2) return s * (off / (ZERO_BAND / 2)) * 1e-3;
  return s * Math.pow(10, LO + ((off - ZERO_BAND / 2) / SIDE) * DECADES);
}

/** The labelled points of the bar, top to bottom. */
export const LEGEND_TICKS: { v: number; text: string }[] = [
  { v: 1000, text: '1 kV' }, { v: 100, text: '100 V' }, { v: 48, text: '48 V' }, { v: 1, text: '1 V' }, { v: 1e-3, text: '1 mV' },
  { v: 0, text: '0 V' },
  { v: -1e-3, text: '-1 mV' }, { v: -1, text: '-1 V' }, { v: -48, text: '-48 V' }, { v: -100, text: '-100 V' }, { v: -1000, text: '-1 kV' },
];

/** Label positions near their marks `ys` (ascending) with at least `gap` between neighbours, inside [lo, hi]: each
 *  label moves as little as it can, the order stays (a short leader joins a moved label to its mark). */
export function spreadLabels(ys: number[], gap: number, lo: number, hi: number): number[] {
  const n = ys.length;
  if (!n) return [];
  // more labels than fit: an even spread over the whole range
  if ((n - 1) * gap > hi - lo) return ys.map((_, i) => lo + (n === 1 ? 0 : (i * (hi - lo)) / (n - 1)));
  // clusters: neighbours closer than the gap are merged into one block centred on their mean mark, blocks that then
  // touch merge again; a block that runs past an end is pushed back inside
  type Block = { first: number; n: number; top: number };
  const blocks: Block[] = [];
  for (let i = 0; i < n; i++) {
    blocks.push({ first: i, n: 1, top: ys[i] });
    for (;;) {
      const b = blocks[blocks.length - 1];
      const mean = ys.slice(b.first, b.first + b.n).reduce((s, y) => s + y, 0) / b.n;
      b.top = Math.min(hi - (b.n - 1) * gap, Math.max(lo, mean - ((b.n - 1) * gap) / 2));
      const p = blocks[blocks.length - 2];
      if (!p || p.top + p.n * gap <= b.top) break;
      p.n += b.n;
      blocks.pop();
    }
  }
  const out: number[] = new Array(n);
  for (const b of blocks) for (let k = 0; k < b.n; k++) out[b.first + k] = b.top + k * gap;
  return out;
}
