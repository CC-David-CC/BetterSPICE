// Breakpoints of the MCU debugger follow the code they are on (McuDebug.tsx, CodeTab.tsx). Pure, for the unit tests.

/** Breakpoints after a code edit: a line keeps its breakpoint when it moved with lines added or taken out above it
 *  (the unchanged start and end of the text line up); one inside the changed lines keeps its number, or goes when those lines were taken out. */
export function shiftBreakpoints(before: string, after: string, bps: number[]): number[] {
  if (!bps.length || before === after) return bps;
  const a = before.split('\n'), b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const d = b.length - a.length;
  // inside the changed lines: the same number while the new text still has a changed line there, else it goes
  const out = bps.map(n => (n <= head ? n : n > a.length - tail ? n + d : n <= b.length - tail ? n : 0)).filter(n => n >= 1 && n <= b.length);
  return [...new Set(out)].sort((x, y) => x - y);
}
