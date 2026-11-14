// Where the waveform hover card goes and how much of it fits in the plot (WaveView: the live scope, the Analysis plot and
// the pop-outs share it). A short pane cannot hold a card of many rows, and the card used to be cut off at the pane's
// edge. The card goes below the pointer, else above it, else is held inside the pane; when even that is too tall it keeps
// the nearest traces and a short "more" note, and in a very short pane it shrinks to one line (time and the nearest trace).
// The heights are those of .wave-tip in styles/panels.css.

const PAD = 13; // top and bottom padding and the border
const X_ROW = 15; // the time line and its gap
const ROW = 19; // one trace row
const NOTE_FULL = 44; // the "N nearest of M" note, wrapped on up to three lines
const NOTE_SHORT = 22; // the short note: one line
const GAP = 12; // between the pointer and the card
const EDGE = 4; // the card keeps this far from the pane's edge

export type TipFit = {
  /** how many trace rows the card lists (the nearest ones when fewer than `total`) */
  rows: number;
  /** one line: the time and the nearest trace, no heading */
  compact: boolean;
  /** which note under the rows: the full sentence, a short one, or none */
  note: 'full' | 'short' | 'none';
  /** the card's height (px, as laid out) */
  h: number;
  /** the card's top edge in the plot (px) */
  top: number;
};

/** `total` rows the card would list, `hasMore` when the card also carries the "nearest of" note, `plotH` the plot's height,
 *  `pointerY` the pointer's y in the plot (the pinned playhead card passes `null`: it stays at the top). */
export function fitTip(total: number, hasMore: boolean, plotH: number, pointerY: number | null): TipFit {
  const avail = plotH - 2 * EDGE;
  const full = PAD + X_ROW + ROW * total + (hasMore ? NOTE_FULL : 0);
  let rows = total, compact = false, note: TipFit['note'] = hasMore ? 'full' : 'none', h = full;
  if (full > avail) {
    note = 'short';
    rows = 0;
    for (let k = total; k >= 1; k--) {
      const hk = PAD + X_ROW + ROW * k + (k < total || hasMore ? NOTE_SHORT : 0);
      if (hk <= avail) { rows = k; h = hk; break; }
    }
    if (rows === 0) { rows = Math.min(1, total); compact = true; note = 'none'; h = PAD + ROW; }
    if (rows === total && !hasMore) note = 'none';
  }
  h = Math.min(h, Math.max(avail, 0));
  let top: number;
  if (pointerY === null) top = EDGE;
  else if (pointerY + GAP + h <= plotH - EDGE) top = pointerY + GAP;
  else if (pointerY - GAP - h >= EDGE) top = pointerY - GAP - h;
  else top = Math.max(EDGE, plotH - h - EDGE);
  return { rows, compact, note, h, top };
}
