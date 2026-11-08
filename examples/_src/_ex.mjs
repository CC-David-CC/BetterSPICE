// Helpers for the pitfall examples (60-65): sch() from _an.mjs plus S.off(dx, dy), a shift added to the cell (col, row) of every part
// placed after the call. A circuit that shows two or three variants uses it to put the variants side by side instead of one below the other,
// so the sheet is wide and low like the pane it opens in. Parts in column 0 (the sources) are never shifted.
import { sch as sch1 } from './_an.mjs';
export * from './_an.mjs';

export function sch(c, o = {}) {
  const S = sch1(c, o);
  const p1 = S.p;
  let dx = 0, dy = 0;
  S.off = (x = 0, y = 0) => { dx = x; dy = y; return S; };
  S.p = (id, type, col, row, ...rest) => p1(id, type, col > 0.5 ? col + dx : col, col > 0.5 ? row + dy : row, ...rest);
  return S;
}
