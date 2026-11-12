// The Analysis view's CSV of a plot: header row, then one row per sample. A long run is millions of rows (gigabytes of
// text): the desktop app writes it to the file in pieces of a few megabytes (csvPieces + desktop csv_begin /
// csv_append) and never holds the whole text. The browser builds the text as before (csvText), thinned to about
// CSV_ROWS rows. Joined, the pieces are exactly csvText with the same cap. No imports: also loaded directly by node in tests.

/** Rows the browser's export keeps at most (every n-th sample past that), as the export always did. */
export const CSV_ROWS = 200000;

/** One CSV field (RFC 4180): quoted when it holds a comma, quote or line break (net names like V(N@13,36) do). */
function field(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export interface CsvCols { name: string; values: ArrayLike<number> }

/** Samples [i0, i1) taken every `step` (1 = every row): about `cap` rows. */
export function csvStep(i0: number, i1: number, cap = CSV_ROWS): number {
  return Math.max(1, Math.floor((i1 - i0) / cap));
}

/** The CSV of samples [i0, i1) in pieces of about `piece` characters: the first holds the header, each later one starts
 *  with the line break that ends the row before it (the text has no break at its end, as the export always had). */
export function* csvPieces(x: ArrayLike<number>, xName: string, cols: CsvCols[], i0 = 0, i1 = x.length, cap = CSV_ROWS, piece = 4 << 20): Generator<string> {
  const step = csvStep(i0, i1, cap);
  let lines: string[] = [[xName, ...cols.map(c => c.name)].map(field).join(',')];
  let size = lines[0].length, first = true;
  const row: unknown[] = new Array(cols.length + 1);
  for (let i = i0; i < i1; i += step) {
    row[0] = x[i];
    for (let k = 0; k < cols.length; k++) row[k + 1] = cols[k].values[i];
    const line = row.join(',');
    lines.push(line);
    size += line.length + 1;
    if (size >= piece) {
      yield (first ? '' : '\n') + lines.join('\n');
      first = false; lines = []; size = 0;
    }
  }
  if (lines.length) yield (first ? '' : '\n') + lines.join('\n');
}

/** The whole CSV text (thinned to about `cap` rows). */
export function csvText(x: ArrayLike<number>, xName: string, cols: CsvCols[], i0 = 0, i1 = x.length, cap = CSV_ROWS): string {
  return [...csvPieces(x, xName, cols, i0, i1, cap, Infinity)].join('');
}

/** Write the CSV through `begin` (the first piece: Save dialog and new file; resolves the path or null on cancel) and
 *  `append` (each later piece, `last` on the final one). Every row is written (no cap). Resolves the path and the rows. */
export async function writeCsvPieces(x: ArrayLike<number>, xName: string, cols: CsvCols[], i0: number, i1: number,
  begin: (text: string) => Promise<string | null>, append: (path: string, text: string, last: boolean) => Promise<unknown>,
  piece = 4 << 20): Promise<{ path: string; rows: number } | null> {
  const it = csvPieces(x, xName, cols, i0, i1, Infinity, piece);
  let cur = it.next();
  if (cur.done) return null;
  const path = await begin(cur.value);
  if (!path) return null;
  cur = it.next();
  // one piece only: the file is complete, `last` closes it
  if (cur.done) await append(path, '', true);
  while (!cur.done) {
    const next = it.next();
    await append(path, cur.value, !!next.done);
    cur = next;
  }
  return { path, rows: Math.max(0, i1 - i0) };
}
