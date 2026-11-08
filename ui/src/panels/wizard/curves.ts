// Datasheet curves for the Part Wizard: reading numbers with units, pasting tables from a PDF or a spreadsheet, checking
// the points, the calibration maths of the digitizer (a screenshot of a graph), and the fits that turn a curve into
// model parameters. Everything here is plain functions on numbers and strings, so node can test it without a browser.
// The file format is docs/BSPART.md section 8.

export type Scale = 'lin' | 'log';
/** One grid row as typed: "250m", "4.7k", "1,5", "10 V". Kept as text so nothing the user typed is rewritten. */
export interface CurveRow { x: string; y: string }
export interface CurveDoc {
  rows: CurveRow[];
  /** axis scales ('' = the default of the curve: log x for frequency curves, linear otherwise) */
  xScale: Scale | ''; yScale: Scale | '';
  /** datasheet page of the graph */
  page: string;
  /** read by eye or digitized from an image, not from a table */
  unverified: boolean;
  /** the points came from the digitizer */
  digitized: boolean;
  /** test conditions printed under the graph, as typed (keyed like a field's conditions) */
  cond: Record<string, string>;
  /** free note (the figure name, the line of a family that was read) */
  note: string;
  /** keys of the imported curve the wizard has no input for (source.figure, ...), written back unchanged */
  extra?: Record<string, unknown>;
}
export const emptyCurve = (): CurveDoc => ({ rows: [], xScale: '', yScale: '', page: '', unverified: false, digitized: false, cond: {}, note: '' });

/* ------------------------------------------------------------ numbers with units */
const PFX: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12 };

/** Unit text written the way PDFs write it, reduced to one spelling: Ω -> Ohm, °C -> C, √Hz -> rtHz. */
function normU(u: string): string {
  return u.replace(/\s+/g, '').replace(/[Ωω℧]/g, 'Ohm').replace(/[Oo]hms?\b/g, 'Ohm').replace(/°/g, '').replace(/^deg(?=C)/i, '')
    .replace(/(√|sqrt\(?|root)\s*\(?Hz\)?/gi, 'rtHz').replace(/\bpercent\b/i, '%');
}
function prefixed(tok: string, base: string): number | undefined {
  if (tok === base) return 1;
  const lo = (s: string) => s.toLowerCase();
  if (lo(tok) === lo(base) && base.length > 1) return 1;
  if (/^meg/i.test(tok) && lo(tok.slice(3)) === lo(base)) return 1e6;
  if (tok.length === base.length + 1 && lo(tok.slice(1)) === lo(base) && PFX[tok[0]] !== undefined) return PFX[tok[0]];
  return undefined;
}
/** Factor that turns a value written in `text` (kHz, mΩ, nC, V/µs) into the SI base unit `base` (Hz, Ohm, C, V/s), or
 *  undefined when `text` is not that unit. */
export function unitFactor(text: string, base: string): number | undefined {
  const a = normU(text), b = normU(base);
  if (!a && !b) return 1;
  if (!a || !b) return undefined;
  if (a === b) return 1;
  const [an, ad] = a.split('/'), [bn, bd] = b.split('/');
  if (!!ad !== !!bd) return undefined;
  const fn = prefixed(an, bn);
  if (fn === undefined) return undefined;
  if (!bd) return fn;
  const fd = prefixed(ad, bd);
  return fd === undefined ? undefined : fn / fd;
}
export const dispU = (u: string) => (u === 'Ohm' ? 'Ω' : u === 'C' ? '°C' : u);

const NUM_RE = /^[-+]?(?:\d+(?:[.,]\d+)*|[.,]\d+)(?:[eE][-+]?\d+)?/;
// a thousands group never starts with 0: "0,500" is 0.5, "1,500" is 1500 and "1.500,25" is 1500.25
const THOUSANDS = /^[-+]?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/;
const EU_THOUSANDS = /^[-+]?[1-9]\d{0,2}(\.\d{3})+,\d+$/;
/** A number as the datasheet prints it: "1.5", "1,5" (decimal comma), "1,000" (thousands), "1.234,5" (European), "4.7E-3", "−3", "1 000". */
function plainNumber(tok: string, decimalComma?: boolean): number {
  let s = tok.replace(/−/g, '-').replace(/\s+/g, '');
  if (EU_THOUSANDS.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (THOUSANDS.test(s) && !decimalComma) s = s.replace(/,/g, '');
  else if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
  else if (s.includes(',')) return NaN;
  return Number(s);
}
/** The text with its leading number in plain JavaScript form ("−3,3 V" -> "-3.3 V", "4,7k" -> "4.7k", "1.234,5" -> "1234.5"), for
 *  code that reads a number with `parseEng`. Text without a comma or a Unicode minus is returned as typed. */
export function plainLeadingNumber(raw: string): string {
  const s = raw.replace(/−/g, '-').replace(/[   ]/g, ' ').trim();
  const m = /^[-+]?\d[\d.,]*/.exec(s) ?? /^[-+]?,\d+/.exec(s);
  if (!m || !m[0].includes(',')) return s;
  const n = plainNumber(m[0]);
  return isFinite(n) ? String(n) + s.slice(m[0].length) : s;
}
/** Reads one cell in the axis unit. "250m" -> 0.25 for V, "250 mV" -> 0.25, "1,5k" -> 1500, "10 mΩ" for an Ohm axis ->
 *  0.01. `headerFactor` is the factor of the column header unit and applies to bare numbers. */
export function readAxis(raw: string, unit: string, opt: { headerFactor?: number; decimalComma?: boolean } = {}): { v?: number; err?: string } {
  let s = (raw ?? '').replace(/−/g, '-').replace(/ /g, ' ').trim();
  if (!s) return {};
  s = s.replace(/^[~≈<>≤≥±]+\s*/, '').replace(/^(typ\.?|max\.?|min\.?)\s*/i, '');
  // a footnote mark ("2.5*", "2.5†", "2.5²") or a trailing qualifier ("2.5 typ", "2.5 (max)") is not part of the number
  s = s.replace(/[*†‡¹²³⁴⁵⁶⁷⁸⁹⁰]+$/, '').replace(/\s*\((?:typ|max|min)\.?\)$/i, '').replace(/\s+(?:typical|typ|maximum|max|minimum|min)\.?$/i, '').trim();
  const m = NUM_RE.exec(s.replace(/(\d)\s+(?=\d{3}\b)/g, '$1'));
  if (!m) return { err: `"${raw.trim()}" is not a number (examples: 4.7k, 250m, 1e-3, 2,5)` };
  const num = plainNumber(m[0], opt.decimalComma);
  if (!isFinite(num)) return { err: `"${raw.trim()}" is not a number (examples: 4.7k, 250m, 1e-3, 2,5)` };
  const rest = s.replace(/(\d)\s+(?=\d{3}\b)/g, '$1').slice(m[0].length).trim();
  const q = (x: number) => Number(x.toPrecision(12));
  if (!rest) return { v: q(num * (opt.headerFactor ?? 1)) };
  // a bare prefix ("4.7k", "250m", "2.2meg")
  if (/^meg$/i.test(rest)) return { v: q(num * 1e6) };
  if (rest.length === 1 && PFX[rest] !== undefined && !(normU(unit) === rest)) return { v: q(num * PFX[rest]) };
  const f = unitFactor(rest, unit);
  if (f === undefined) {
    if (!unit) return { err: `"${rest}": this axis has no unit. Type the number only` };
    return { err: `"${rest}" is not ${dispU(unit)}. Type the value in ${dispU(unit)} (prefixes like m, µ, k are fine)` };
  }
  return { v: q(num * f) };
}

/** Short engineering text for a number that goes into a cell ("250m", "4.7k", "1.2e-12" stays readable). */
export function cellText(n: number, digits = 6): string {
  if (!isFinite(n)) return '';
  if (n === 0) return '0';
  const a = Math.abs(n);
  const ladder: [number, string][] = [[1e12, 'T'], [1e9, 'G'], [1e6, 'meg'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'u'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']];
  for (const [m, p] of ladder) if (a >= m * 0.9999999) return String(Number((n / m).toPrecision(digits))) + p;
  return String(Number(n.toPrecision(digits)));
}

/* ------------------------------------------------------------ the points of a curve */
export interface PointIssue { row: number; col: 'x' | 'y' | 'row'; text: string; level: 'error' | 'warn' }
export interface CurveCheck { points: [number, number][]; issues: PointIssue[]; reordered: boolean }

/** Reads the grid: numbers in SI, the issues per row (plain sentences), and the points sorted by x. Rows with both cells
 *  empty are ignored; a row with one empty cell is an error. */
export function checkCurve(c: CurveDoc, xUnit: string, yUnit: string, defXScale: Scale = 'lin'): CurveCheck {
  const issues: PointIssue[] = [];
  const pts: { x: number; y: number; row: number }[] = [];
  const xs = c.xScale || defXScale, ys = c.yScale || 'lin';
  c.rows.forEach((r, i) => {
    const hx = !!r.x.trim(), hy = !!r.y.trim();
    if (!hx && !hy) return;
    const a = readAxis(r.x, xUnit), b = readAxis(r.y, yUnit);
    if (!hx) issues.push({ row: i, col: 'x', level: 'error', text: `Row ${i + 1}: x is empty` });
    else if (a.err) issues.push({ row: i, col: 'x', level: 'error', text: `Row ${i + 1}, x: ${a.err}` });
    if (!hy) issues.push({ row: i, col: 'y', level: 'error', text: `Row ${i + 1}: y is empty` });
    else if (b.err) issues.push({ row: i, col: 'y', level: 'error', text: `Row ${i + 1}, y: ${b.err}` });
    if (a.v === undefined || b.v === undefined) return;
    if (xs === 'log' && a.v <= 0) { issues.push({ row: i, col: 'x', level: 'error', text: `Row ${i + 1}, x: ${r.x.trim()} is not above zero, and the x axis is logarithmic` }); return; }
    if (ys === 'log' && b.v <= 0) { issues.push({ row: i, col: 'y', level: 'error', text: `Row ${i + 1}, y: ${r.y.trim()} is not above zero, and the y axis is logarithmic` }); return; }
    pts.push({ x: a.v, y: b.v, row: i });
  });
  const reordered = pts.some((p, i) => i > 0 && p.x < pts[i - 1].x);
  const sorted = [...pts].sort((p, q) => p.x - q.x);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].x === sorted[i - 1].x) issues.push({ row: sorted[i].row, col: 'x', level: 'error', text: `Rows ${Math.min(sorted[i].row, sorted[i - 1].row) + 1} and ${Math.max(sorted[i].row, sorted[i - 1].row) + 1} have the same x (${c.rows[sorted[i].row].x.trim()}). The file needs strictly increasing x, so give each x one y` });
  }
  if (sorted.length === 1) issues.push({ row: sorted[0].row, col: 'row', level: 'warn', text: 'One point is a flat line. Add more points to describe the graph' });
  return { points: sorted.map(p => [p.x, p.y]), issues, reordered };
}

/** Value of the curve at x: linear in x and y, or in log x / log y as the axes say; flat outside the points. */
export function interp(pts: [number, number][], x: number, xs: Scale = 'lin', ys: Scale = 'lin'): number {
  if (!pts.length) return NaN;
  if (x <= pts[0][0]) return pts[0][1];
  if (x >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  let i = 1;
  while (i < pts.length - 1 && pts[i][0] < x) i++;
  const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
  const tx = xs === 'log' && x0 > 0 && x1 > 0 && x > 0 ? (Math.log(x) - Math.log(x0)) / (Math.log(x1) - Math.log(x0)) : (x - x0) / (x1 - x0);
  if (ys === 'log' && y0 > 0 && y1 > 0) return Math.exp(Math.log(y0) + tx * (Math.log(y1) - Math.log(y0)));
  return y0 + tx * (y1 - y0);
}

/** n points spread evenly along x (in the axis scale), read off the curve: a traced curve of 300 clicks becomes 15 rows. */
export function resample(pts: [number, number][], n: number, xs: Scale = 'lin', ys: Scale = 'lin'): [number, number][] {
  if (pts.length <= n || n < 2) return pts;
  const a = pts[0][0], b = pts[pts.length - 1][0];
  const logx = xs === 'log' && a > 0;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const x = logx ? Math.exp(Math.log(a) + t * (Math.log(b) - Math.log(a))) : a + t * (b - a);
    out.push([i === 0 ? a : i === n - 1 ? b : x, interp(pts, x, xs, ys)]);
  }
  return out;
}

/** Traced clicks to a clean curve: sorted by x, points closer than `tol` (a fraction of the x span, in the axis scale)
 *  merged into their average. */
export function cleanTrace(pts: [number, number][], xs: Scale = 'lin', tol = 1e-4): [number, number][] {
  const s = [...pts].filter(p => isFinite(p[0]) && isFinite(p[1])).sort((p, q) => p[0] - q[0]);
  if (s.length < 2) return s;
  const f = (x: number) => (xs === 'log' && x > 0 ? Math.log(x) : x);
  const span = Math.max(1e-300, f(s[s.length - 1][0]) - f(s[0][0]));
  const out: [number, number][] = [];
  let group: [number, number][] = [s[0]];
  const flush = () => { out.push([group.reduce((a, p) => a + p[0], 0) / group.length, group.reduce((a, p) => a + p[1], 0) / group.length]); };
  for (let i = 1; i < s.length; i++) {
    if ((f(s[i][0]) - f(group[group.length - 1][0])) / span <= tol) group.push(s[i]);
    else { flush(); group = [s[i]]; }
  }
  flush();
  return out;
}

/** Points to grid rows (text in the engineering form the grid shows). */
export const pointsToRows = (pts: [number, number][], digits = 6): CurveRow[] => pts.map(([x, y]) => ({ x: cellText(x, digits), y: cellText(y, digits) }));

/* ------------------------------------------------------------ clipboard tables */
export interface ParsedTable {
  /** the points in SI units of the curve's axes, in the order pasted */
  rows: [number, number][];
  /** header text and the unit text found in it, per column */
  header: string[];
  /** number of numeric columns found (pick which two to use when it is more than two) */
  columns: number;
  xCol: number; yCol: number;
  /** the pasted block ran across (x in the first row, y in the second) */
  transposed: boolean;
  decimalComma: boolean;
  /** lines left out and why */
  skipped: string[];
  /** things worth telling the user (a header unit that was converted, a unit that does not fit the axis) */
  notes: string[];
  error?: string;
}

const HEADER_UNIT = /[([]\s*([^)\]]+?)\s*[)\]]\s*$/;
/** Unit text at the end of a header cell: "Vgs (V)", "Rds(on) [mΩ]", "Id, A", "f / kHz". */
export function headerUnit(cell: string): string | undefined {
  const c = cell.trim();
  const m = HEADER_UNIT.exec(c);
  if (m) return m[1];
  const t = /(?:,|\s\/\s|\sin\s)\s*([^,/]+)$/.exec(c);
  return t ? t[1].trim() : undefined;
}

function splitLine(line: string, delim: string): string[] {
  if (delim === '\t') return line.split('\t').map(s => s.trim());
  if (delim === ';') return line.split(';').map(s => s.trim());
  if (delim === ',') return line.split(',').map(s => s.trim());
  // whitespace: two or more spaces separate cells; a single space separates only numbers
  const wide = line.trim().split(/\s{2,}/);
  if (wide.length > 1) return wide.map(s => s.trim());
  // one space between cells: a unit word belongs to the number before it ("10 V 25 mΩ")
  const out: string[] = [];
  for (const tok of line.trim().split(/\s+/)) {
    if (out.length && !looksNumber(tok) && looksNumber(out[out.length - 1]) && !/\s/.test(out[out.length - 1])) out[out.length - 1] += ' ' + tok;
    else out.push(tok);
  }
  return out;
}

const looksNumber = (s: string) => NUM_RE.test(s.trim().replace(/^[~≈<>≤≥±]+\s*/, '').replace(/−/g, '-'));

/** Merges "(V)" / "[mΩ]" tokens into the word before them: "Vgs (V) Rds(on) (mΩ)" -> ["Vgs (V)", "Rds(on) (mΩ)"]. */
function headerTokens(line: string): string[] {
  const toks = line.trim().split(/\s+/);
  const out: string[] = [];
  for (const t of toks) { if (out.length && /^[([]/.test(t)) out[out.length - 1] += ' ' + t; else out.push(t); }
  return out;
}

/** CSV with quotes ("1,5";"2,5" or "1.5","2.5"): the cells are unquoted and rejoined with tabs, so a comma inside a cell survives.
 *  Text with an odd number of quotes on a line (an inch mark) is left alone. */
export function unquoteCsv(text: string): string {
  if (!text.includes('"')) return text;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.some(l => (l.match(/"/g) ?? []).length % 2)) return text;
  const counts: Record<string, number> = { '\t': 0, ';': 0, ',': 0 };
  let q = false;
  for (const c of text) { if (c === '"') q = !q; else if (!q && c in counts) counts[c]++; }
  const delim = counts['\t'] ? '\t' : counts[';'] ? ';' : ',';
  return lines.map(l => {
    const cells: string[] = []; let cur = '', inq = false;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (c === '"') { if (inq && l[i + 1] === '"') { cur += '"'; i++; } else inq = !inq; }
      else if (c === delim && !inq) { cells.push(cur); cur = ''; }
      else cur += c;
    }
    cells.push(cur);
    return cells.join('\t');
  }).join('\n');
}

/** Reads a table pasted from a PDF, a web page or a spreadsheet: tab, several spaces, semicolons or commas between
 *  cells, decimal points or decimal commas, a header row with units ("Vgs (V)  Rds(on) (mΩ)"), units inside the cells,
 *  or the table turned on its side (a row of x values over a row of y values). */
export function parseTable(text: string, xUnit: string, yUnit: string, opt: { xCol?: number; yCol?: number } = {}): ParsedTable {
  const res: ParsedTable = { rows: [], header: [], columns: 0, xCol: 0, yCol: 1, transposed: false, decimalComma: false, skipped: [], notes: [] };
  const t = unquoteCsv(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/[    ]/g, ' ').replace(/−/g, '-')
    .replace(/(^|[\s;,\t])[–—](?=\d)/g, '$1-');
  const lines = t.split('\n').map(l => l.replace(/\s+$/, '')).filter(l => l.trim());
  if (!lines.length) { res.error = 'The clipboard has no text. Copy two columns (x and y) from the datasheet or a spreadsheet'; return res; }
  if (lines.length > 5000) { res.error = 'More than 5000 lines: paste only the part of the table you need'; return res; }
  // delimiter
  const dataLines = lines.filter(l => /^[\s~≈<>]*[-+.\d]/.test(l));
  let delim: string;
  if (lines.some(l => l.includes('	'))) delim = '	';
  else if (lines.some(l => l.includes(';'))) delim = ';';
  else if (lines.some(l => l.includes(','))) {
    // "10, 20" and "10,20" are CSV; "1,5 2,3" (spaces between cells) has decimal commas
    if (dataLines.some(l => /,\s/.test(l))) delim = ',';
    else if (dataLines.some(l => /\S\s+\S/.test(l.trim()))) delim = 'ws';
    else delim = ',';
  } else delim = 'ws';
  const commaTokens = t.match(/[-+]?\d[\d]*(?:,\d+)+/g) ?? [];
  res.decimalComma = delim !== ',' && commaTokens.length > 0 && !/\d\.\d/.test(t) && !commaTokens.every(tk => THOUSANDS.test(tk));
  const cells = lines.map(l => splitLine(l, delim));
  // a header row (or a few title rows) before the data; with whitespace cells a header splits at "(unit)" tokens
  const isData = (r: string[]) => r.filter(c => c && looksNumber(c)).length >= 2;
  // sideways table: the rows are "label  n n n n"
  const labelled = cells.filter(r => r.length >= 4 && !looksNumber(r[0]) && r.slice(1).filter(c => looksNumber(c)).length >= 3);
  if (labelled.length >= 2 && !cells.some(r => r.length >= 2 && looksNumber(r[0]) && isData(r))) {
    const [a, b] = labelled;
    const n = Math.min(a.length, b.length) - 1;
    res.transposed = true;
    res.header = [a[0], b[0]];
    const ux = headerUnit(a[0]), uy = headerUnit(b[0]);
    const fx = ux ? unitFactor(ux, xUnit) : undefined, fy = uy ? unitFactor(uy, yUnit) : undefined;
    if (ux && fx === undefined) res.notes.push(`Header unit "${ux}" is not ${dispU(xUnit) || 'the x unit'}. The x row is read as ${dispU(xUnit) || 'plain numbers'}`);
    if (uy && fy === undefined) res.notes.push(`Header unit "${uy}" is not ${dispU(yUnit) || 'the y unit'}. The y row is read as ${dispU(yUnit) || 'plain numbers'}`);
    for (let i = 1; i <= n; i++) {
      const x = readAxis(a[i], xUnit, { headerFactor: fx ?? 1, decimalComma: res.decimalComma }), y = readAxis(b[i], yUnit, { headerFactor: fy ?? 1, decimalComma: res.decimalComma });
      if (x.v !== undefined && y.v !== undefined) res.rows.push([x.v, y.v]); else res.skipped.push(`column ${i}: ${a[i]} / ${b[i]}`);
    }
    res.columns = 2;
    if (labelled.length > 2) res.notes.push(`Only the first two rows were read (${a[0]} and ${b[0]}). ${labelled.length - 2} more rows were left out`);
    if (!res.rows.length) res.error = 'No x and y pair could be read from the two rows';
    return res;
  }
  // header: the last non-data line before the first data line, split at unit tokens when it came as one cell
  const first = cells.findIndex(isData);
  if (first < 0) { res.error = 'No row with two numbers was found. Each row needs an x value and a y value'; return res; }
  let header: string[] = [];
  for (let i = 0; i < first; i++) res.skipped.push(lines[i].trim());
  if (first > 0) {
    const hl = lines[first - 1];
    let h = cells[first - 1];
    if (delim === 'ws') { const wide = hl.trim().split(/\s{2,}/); h = wide.length >= 2 ? wide : headerTokens(hl); }
    header = h;
    res.skipped.pop();
  }
  res.header = header;
  const body = cells.slice(first);
  // numeric columns: those where most data rows read as a number
  const width = Math.max(...body.map(r => r.length));
  const numeric: number[] = [];
  for (let c = 0; c < width; c++) {
    const have = body.filter(r => r[c] !== undefined && r[c] !== '');
    if (have.length && have.filter(r => looksNumber(r[c])).length / have.length >= 0.6) numeric.push(c);
  }
  res.columns = numeric.length;
  if (numeric.length < 2) { res.error = 'Only one column of numbers was found. Paste two columns, x and y'; return res; }
  const xc = opt.xCol !== undefined && numeric.includes(opt.xCol) ? opt.xCol : numeric[0];
  const yc = opt.yCol !== undefined && numeric.includes(opt.yCol) && opt.yCol !== xc ? opt.yCol : numeric.find(c => c !== xc)!;
  res.xCol = xc; res.yCol = yc;
  const hu = (c: number) => (header[c] ? headerUnit(header[c]) : undefined);
  const ux = hu(xc), uy = hu(yc);
  const fx = ux ? unitFactor(ux, xUnit) : undefined, fy = uy ? unitFactor(uy, yUnit) : undefined;
  if (ux && fx === undefined) res.notes.push(`Header unit "${ux}" is not ${dispU(xUnit) || 'the x unit'}: the x column is read as ${dispU(xUnit) || 'plain numbers'}`);
  if (uy && fy === undefined) res.notes.push(`Header unit "${uy}" is not ${dispU(yUnit) || 'the y unit'}: the y column is read as ${dispU(yUnit) || 'plain numbers'}`);
  if (ux && fx !== undefined && fx !== 1) res.notes.push(`x converted from ${ux} to ${dispU(xUnit)}`);
  if (uy && fy !== undefined && fy !== 1) res.notes.push(`y converted from ${uy} to ${dispU(yUnit)}`);
  for (const r of body) {
    const x = readAxis(r[xc] ?? '', xUnit, { headerFactor: fx ?? 1, decimalComma: res.decimalComma }), y = readAxis(r[yc] ?? '', yUnit, { headerFactor: fy ?? 1, decimalComma: res.decimalComma });
    if (x.v !== undefined && y.v !== undefined) res.rows.push([x.v, y.v]);
    else res.skipped.push(r.join(' | '));
  }
  if (!res.rows.length) res.error = 'No row had a readable x and y';
  return res;
}

/* ------------------------------------------------------------ digitizer calibration */
/** One axis of a graph image: two known pixel positions with the values printed there. */
export interface AxisCal { p1: number; v1: number; p2: number; v2: number; scale: Scale }

export function axisIssue(c: Partial<AxisCal>): string | undefined {
  if (c.p1 === undefined || c.p2 === undefined) return 'Click two points on this axis with a known value';
  if (c.v1 === undefined || c.v2 === undefined || !isFinite(c.v1) || !isFinite(c.v2)) return 'Enter the value of both points';
  if (Math.abs(c.p2 - c.p1) < 4) return 'The two points are on top of each other. Pick two points far apart, near the ends of the axis';
  if (c.v1 === c.v2) return 'The two points have the same value. Enter two different values';
  if ((c.scale ?? 'lin') === 'log' && (c.v1 <= 0 || c.v2 <= 0)) return 'A logarithmic axis needs values above zero';
  return undefined;
}
/** Pixel position along the axis to the value it stands for. */
export function pixelToValue(c: AxisCal, p: number): number {
  const t = (p - c.p1) / (c.p2 - c.p1);
  if (c.scale === 'log') return Math.pow(10, Math.log10(c.v1) + t * (Math.log10(c.v2) - Math.log10(c.v1)));
  return c.v1 + t * (c.v2 - c.v1);
}
/** Value to its pixel position (to draw the traced points back on the image). */
export function valueToPixel(c: AxisCal, v: number): number {
  const t = c.scale === 'log' ? (Math.log10(v) - Math.log10(c.v1)) / (Math.log10(c.v2) - Math.log10(c.v1)) : (v - c.v1) / (c.v2 - c.v1);
  return c.p1 + t * (c.p2 - c.p1);
}

/* ------------------------------------------------------------ fitting */
const VT = 0.025852; // the thermal voltage the part mapping uses (editor/bspart.ts)

/** Nelder-Mead simplex minimiser. Small, dependable for the 2 to 4 parameter fits here. */
export function nelderMead(f: (x: number[]) => number, x0: number[], step: number[], maxIter = 4000): { x: number[]; fx: number } {
  const n = x0.length;
  let sim: { x: number[]; f: number }[] = [{ x: x0.slice(), f: f(x0) }];
  for (let i = 0; i < n; i++) { const x = x0.slice(); x[i] += step[i] || 0.1; sim.push({ x, f: f(x) }); }
  for (let it = 0; it < maxIter; it++) {
    sim.sort((a, b) => a.f - b.f);
    const best = sim[0], worst = sim[n];
    if (Math.abs(worst.f - best.f) <= 1e-18 + 1e-14 * Math.abs(best.f)) break;
    const c = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += sim[i].x[j] / n;
    const at = (k: number) => c.map((v, j) => v + k * (worst.x[j] - v));
    const xr = at(-1), fr = f(xr);
    if (fr < best.f) {
      const xe = at(-2), fe = f(xe);
      sim[n] = fe < fr ? { x: xe, f: fe } : { x: xr, f: fr };
    } else if (fr < sim[n - 1].f) sim[n] = { x: xr, f: fr };
    else {
      const xc = fr < worst.f ? at(-0.5) : at(0.5), fc = f(xc);
      if (fc < Math.min(fr, worst.f)) sim[n] = { x: xc, f: fc };
      else sim = sim.map((s, i) => (i === 0 ? s : (() => { const x = s.x.map((v, j) => best.x[j] + 0.5 * (v - best.x[j])); return { x, f: f(x) }; })()));
    }
  }
  sim.sort((a, b) => a.f - b.f);
  return { x: sim[0].x, fx: sim[0].f };
}
function polish(f: (x: number[]) => number, x0: number[], step: number[]) {
  let r = nelderMead(f, x0, step);
  for (let k = 0; k < 3; k++) { const q = nelderMead(f, r.x, step.map(s => s * 0.5)); if (q.fx < r.fx) r = q; else break; }
  return r;
}

export function linreg(xs: number[], ys: number[]): { slope: number; icpt: number; r2: number } {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); syy += (ys[i] - my) ** 2; }
  const slope = sxx > 0 ? sxy / sxx : 0;
  return { slope, icpt: my - slope * mx, r2: syy > 0 ? (sxy * sxy) / (sxx * syy) : 1 };
}

export interface FitResult {
  /** model parameters in the device's own names and units */
  params: Record<string, number>;
  /** the fitted curve, for the overlay */
  model: (x: number) => number;
  /** how far the model is from the entered points: text such as "1.2 mV" or "3.4 %" and the number behind it */
  error: string; errorValue: number;
  /** what the fit assumes, in a sentence */
  note: string;
  /** something the user should look at (a threshold below zero, a poor match) */
  warning?: string;
}
export interface FitCtx {
  /** p-channel: the curve is read in magnitudes and vto comes out negative */
  pch?: boolean;
  /** current the part is rated at (the dropout is read there), A */
  iTest?: number;
  /** current at which a Zener voltage is quoted, A */
  izTest?: number;
  /** threshold from the datasheet field (magnitude, V): the on-resistance fit keeps it and fits only the transconductance */
  vth?: number;
}
export interface Fitter {
  /** curve keys this fitter reads */
  curves: string[];
  /** template kinds (prefix match) */
  kinds: string[];
  /** what it produces, in one line, shown above the Fit button */
  label: string;
  /** device parameter keys it fills */
  keys: string[];
  /** another name for a key when the model has no such parameter (a level-1 MOSFET has cbd, pb, mj where VDMOS has cjo, vj, m) */
  alt?: Record<string, string>;
  fit(pts: [number, number][], ctx: FitCtx): FitResult | { fail: string };
}

const rel = (m: number, y: number) => (m - y) / y;
function relRms(pts: [number, number][], model: (x: number) => number) {
  let s = 0;
  for (const [x, y] of pts) s += rel(model(x), y) ** 2;
  return Math.sqrt(s / pts.length);
}
const pct = (v: number) => `${(v * 100).toFixed(v < 0.01 ? 2 : 1)} %`;
const mv = (v: number) => `${(v * 1000).toFixed(v < 0.001 ? 2 : 1)} mV`;

const DIODE_FIT: Fitter = {
  curves: ['vf_vs_if'], kinds: ['diode.'], keys: ['is', 'n', 'rs'],
  label: 'Diode forward curve: saturation current, emission coefficient and series resistance',
  fit(raw) {
    const pts = raw.filter(p => p[0] > 0 && p[1] > 0);
    if (pts.length < 3) return { fail: 'Needs at least 3 points with current above zero' };
    const lo = pts.slice(0, Math.max(2, Math.ceil(pts.length / 2)));
    const r = linreg(lo.map(p => Math.log(p[0])), lo.map(p => p[1]));
    let n0 = r.slope / VT; if (!(n0 > 0.5 && n0 < 5)) n0 = 1.5;
    const is0 = Math.exp(-(r.icpt) / (n0 * VT));
    const V = (th: number[], i: number) => th[1] * VT * Math.log(i / Math.exp(th[0]) + 1) + i * th[2] * th[2];
    const obj = (th: number[]) => { if (th[1] < 0.3 || th[1] > 6) return 1e9; let s = 0; for (const [i, v] of pts) s += (V(th, i) - v) ** 2; return s; };
    const best = polish(obj, [Math.log(Math.max(is0, 1e-30)), n0, 0.05], [1, 0.1, 0.1]);
    const th = best.x;
    const model = (i: number) => V(th, i);
    const rms = Math.sqrt(best.fx / pts.length);
    return { params: { is: Math.exp(th[0]), n: th[1], rs: th[2] * th[2] }, model, error: mv(rms), errorValue: rms, note: 'Fits V = n·Vt·ln(I/Is + 1) + I·Rs at 25 °C over the points you entered.' };
  },
};
const BJT_FIT: Fitter = {
  curves: ['vbe_vs_ic'], kinds: ['transistor.npn', 'transistor.pnp'], keys: ['is', 'nf'],
  label: 'Base-emitter curve: saturation current and forward emission coefficient',
  fit(raw) {
    const pts = raw.filter(p => p[0] > 0 && p[1] > 0);
    if (pts.length < 3) return { fail: 'Needs at least 3 points with collector current above zero' };
    const r = linreg(pts.map(p => Math.log(p[0])), pts.map(p => Math.abs(p[1])));
    if (!(r.slope > 0)) return { fail: 'V_BE does not rise with the current. Check the axes' };
    const nf = r.slope / VT, is = Math.exp(-r.icpt / r.slope);
    const model = (i: number) => nf * VT * Math.log(i / is);
    let s = 0; for (const [i, v] of pts) s += (model(i) - v) ** 2;
    const rms = Math.sqrt(s / pts.length);
    return { params: { is, nf }, model, error: mv(rms), errorValue: rms, note: 'Fits V_BE = nf·Vt·ln(Ic/Is) over the points you entered.' };
  },
};
const MOS_TRANSFER: Fitter = {
  curves: ['id_vs_vgs'], kinds: ['transistor.nmos', 'transistor.pmos'], keys: ['vto', 'kp'],
  label: 'Transfer curve I_D vs V_GS: threshold and transconductance (square law)',
  fit(raw, ctx) {
    const pts = raw.map(p => [Math.abs(p[0]), Math.abs(p[1])] as [number, number]).filter(p => p[1] > 0).sort((a, b) => a[0] - b[0]);
    if (pts.length < 3) return { fail: 'Needs at least 3 points with drain current above zero' };
    const imax = Math.max(...pts.map(p => p[1]));
    let use = pts.filter(p => p[1] >= 0.1 * imax);
    if (use.length < 3) use = pts;
    const r = linreg(use.map(p => p[0]), use.map(p => Math.sqrt(p[1])));
    if (!(r.slope > 0)) return { fail: 'The current does not rise with the gate voltage. Check the axes' };
    const vto = -r.icpt / r.slope, kp = 2 * r.slope * r.slope;
    const model = (v: number) => { const a = Math.abs(v) - vto; return a > 0 ? 0.5 * kp * a * a : 0; };
    const rms = relRms(use, model);
    const warning = rms > 0.25 ? 'The square law is more than 25 % away from the points. A real power MOSFET is close to linear at high current. Use the points up to the current you need, or keep the values from the datasheet fields.' : undefined;
    return { params: { vto: ctx.pch ? -vto : vto, kp }, model, error: pct(rms), errorValue: rms, warning, note: 'Fits I_D = kp/2·(V_GS − V_TO)² above 10 % of the largest current.' };
  },
};
const MOS_RDS: Fitter = {
  curves: ['rds_vs_vgs'], kinds: ['transistor.nmos', 'transistor.pmos'], keys: ['vto', 'kp'],
  label: 'On-resistance vs V_GS: threshold and transconductance (triode)',
  fit(raw, ctx) {
    const pts = raw.map(p => [Math.abs(p[0]), p[1]] as [number, number]).filter(p => p[1] > 0).sort((a, b) => a[0] - b[0]);
    if (pts.length < 3) return { fail: 'Needs at least 3 points with resistance above zero' };
    let kp: number, vto: number, how: string;
    if (ctx.vth !== undefined && ctx.vth > 0) {
      // threshold known from the datasheet field: only kp is free (least squares on the conductance)
      const use = pts.filter(p => p[0] > ctx.vth!);
      if (use.length < 2) return { fail: `Needs at least 2 points above the threshold of ${ctx.vth} V` };
      let a = 0, b = 0;
      for (const [v, r] of use) { a += (1 / r) * (v - ctx.vth); b += (v - ctx.vth) ** 2; }
      kp = a / b; vto = ctx.vth; how = `Keeps the threshold of ${ctx.vth} V from the datasheet field and fits kp.`;
    } else {
      const r = linreg(pts.map(p => p[0]), pts.map(p => 1 / p[1]));
      if (!(r.slope > 0)) return { fail: 'The resistance does not fall with the gate voltage. Check the axes' };
      kp = r.slope; vto = -r.icpt / r.slope; how = 'Fits the threshold and kp together. Enter the threshold voltage on the Electrical step to fix it.';
    }
    const model = (v: number) => { const a = Math.abs(v) - vto; return a > 0 ? 1 / (kp * a) : Infinity; };
    const use = pts.filter(p => p[0] > vto);
    const rms = use.length ? relRms(use, model) : 1;
    const warning = vto < 0 ? `The fitted threshold is ${vto.toFixed(2)} V, below zero: this curve is far from the triode form. Enter the threshold voltage on the Electrical step and fit again.` : rms > 0.15 ? 'The model is more than 15 % away from the points. Check the units and the axes.' : undefined;
    return { params: { vto: ctx.pch ? -vto : vto, kp }, model, error: pct(rms), errorValue: rms, warning, note: `Fits R_DS(on) = 1 / (kp·(V_GS − V_TO)), the triode form the part mapping uses. ${how}` };
  },
};
const IGBT_FIT: Fitter = {
  curves: ['ic_vs_vge'], kinds: ['transistor.igbt'], keys: ['vth', 'kp'],
  label: 'Transfer curve I_C vs V_GE: threshold and transconductance',
  fit(raw) {
    const pts = raw.filter(p => p[1] > 0).sort((a, b) => a[0] - b[0]);
    if (pts.length < 3) return { fail: 'Needs at least 3 points with collector current above zero' };
    const imax = Math.max(...pts.map(p => p[1]));
    let use = pts.filter(p => p[1] >= 0.1 * imax); if (use.length < 3) use = pts;
    const r = linreg(use.map(p => p[0]), use.map(p => Math.sqrt(p[1])));
    if (!(r.slope > 0)) return { fail: 'The current does not rise with the gate voltage. Check the axes' };
    const vth = -r.icpt / r.slope, kp = r.slope * r.slope / 2;
    const model = (v: number) => (v > vth ? 2 * kp * (v - vth) ** 2 : 0);
    const rms = relRms(use, model);
    return { params: { vth, kp }, model, error: pct(rms), errorValue: rms, note: 'Fits I_C = 2·kp·(V_GE − V_th)², the form the part mapping uses.' };
  },
};
function capFit(keys: string[], what: string, names: [string, string, string]): Fitter {
  return {
    curves: [], kinds: [], keys, label: what,
    fit(raw) {
      const pts = raw.filter(p => p[0] >= 0 && p[1] > 0).sort((a, b) => a[0] - b[0]);
      if (pts.length < 4) return { fail: 'Needs at least 4 points with a capacitance above zero' };
      const C = (th: number[], v: number) => Math.exp(th[0]) / Math.pow(1 + v / th[1], th[2]);
      const obj = (th: number[]) => { if (th[1] < 0.05 || th[1] > 100 || th[2] < 0.05 || th[2] > 1.5) return 1e9; let s = 0; for (const [v, c] of pts) s += (Math.log(C(th, v)) - Math.log(c)) ** 2; return s; };
      let best: { x: number[]; fx: number } | undefined;
      for (const [vj, m] of [[0.7, 0.4], [3, 0.5], [0.3, 0.33], [10, 0.8]]) {
        const r = polish(obj, [Math.log(pts[0][1]), vj, m], [0.2, vj * 0.3, 0.1]);
        if (!best || r.fx < best.fx) best = r;
      }
      const th = best!.x;
      const model = (v: number) => C(th, v);
      const rms = Math.sqrt(best!.fx / pts.length);
      return { params: { [names[0]]: Math.exp(th[0]), [names[1]]: th[1], [names[2]]: th[2] }, model, error: pct(rms), errorValue: rms, note: 'Fits C(V) = C0 / (1 + V/Vj)^M, the junction law, to the logarithm of the capacitance.' };
    },
  };
}
const CAP_DIODE: Fitter = { ...capFit(['cj0', 'vj', 'm'], 'Junction capacitance: zero-bias capacitance, junction potential and grading coefficient', ['cj0', 'vj', 'm']), curves: ['cj_vs_vr'], kinds: ['diode.'] };
const CAP_COSS: Fitter = { ...capFit(['cjo', 'vj', 'm'], 'C_oss vs V_DS: the drain junction (zero-bias capacitance, potential, grading)', ['cjo', 'vj', 'm']), curves: ['coss_vs_vds'], kinds: ['transistor.nmos', 'transistor.pmos'], alt: { cjo: 'cbd', vj: 'pb', m: 'mj' } };
const CRSS_FIT: Fitter = {
  curves: ['crss_vs_vds'], kinds: ['transistor.nmos', 'transistor.pmos'], keys: ['cgdmin', 'cgdmax'],
  label: 'C_rss vs V_DS: the smallest and largest gate-drain capacitance',
  fit(raw) {
    const pts = raw.filter(p => p[1] > 0).sort((a, b) => a[0] - b[0]);
    if (pts.length < 2) return { fail: 'Needs at least 2 points' };
    const cs = pts.map(p => p[1]);
    const params = { cgdmin: Math.min(...cs), cgdmax: Math.max(...cs) };
    return { params, model: x => interp(pts, x, 'lin', 'log'), error: '0 %', errorValue: 0, note: 'Takes the ends of the curve: the lowest and the highest capacitance. The VDMOS model blends between them.' };
  },
};
const AOL_FIT: Fitter = {
  curves: ['aol_vs_f'], kinds: ['analog.opamp'], keys: ['gain', 'gbw'],
  label: 'Open-loop gain vs frequency: DC gain and gain-bandwidth (one pole)',
  fit(raw) {
    const all = raw.filter(p => p[0] > 0);
    if (all.length < 4) return { fail: 'Needs at least 4 points' };
    let pts = all.filter(p => p[1] >= 0);
    if (pts.length < 4) pts = all;
    const dB = (th: number[], f: number) => th[0] - 10 * Math.log10(1 + (f / Math.exp(th[1])) ** 2);
    const a0 = Math.max(...pts.map(p => p[1]));
    let fp0 = pts[pts.length - 1][0];
    for (let i = 1; i < pts.length; i++) if (pts[i][1] <= a0 - 3) { fp0 = pts[i][0]; break; }
    const obj = (th: number[]) => { let s = 0; for (const [f, y] of pts) s += (dB(th, f) - y) ** 2; return s; };
    const best = polish(obj, [a0, Math.log(fp0)], [5, 0.5]);
    const th = best.x, rms = Math.sqrt(best.fx / pts.length);
    const gain = Math.pow(10, th[0] / 20);
    return { params: { gain, gbw: gain * Math.exp(th[1]) }, model: f => dB(th, f), error: `${rms.toFixed(2)} dB`, errorValue: rms,
      note: 'Fits a single pole to the points above 0 dB. The gain-bandwidth is the DC gain times the pole frequency. A second pole near the crossover is not modelled.' };
  },
};
const LDO_FIT: Fitter = {
  curves: ['vdo_vs_iout'], kinds: ['regulator.ldo', 'power.ldo'], keys: ['vdo'],
  label: 'Dropout vs load current: the dropout at the rated current',
  fit(raw, ctx) {
    const pts = raw.filter(p => p[0] >= 0).sort((a, b) => a[0] - b[0]);
    if (pts.length < 2) return { fail: 'Needs at least 2 points' };
    const i = ctx.iTest ?? pts[pts.length - 1][0];
    const vdo = interp(pts, i, 'lin', 'lin');
    const r = linreg(pts.map(p => p[0]), pts.map(p => p[1]));
    const model = (x: number) => r.icpt + r.slope * x;
    let s = 0; for (const [x, y] of pts) s += (model(x) - y) ** 2;
    const rms = Math.sqrt(s / pts.length);
    return { params: { vdo }, model, error: mv(rms), errorValue: rms,
      note: `Reads the curve at ${(i * 1000).toPrecision(3)} mA, the load of the dropout field. The overlay is a straight line (an R_ON of ${(r.slope).toPrecision(3)} Ω plus ${(r.icpt * 1000).toPrecision(3)} mV) for comparison.` };
  },
};
const ZENER_FIT: Fitter = {
  curves: ['iz_vs_vz'], kinds: ['diode.zener'], keys: ['bv', 'ibv', 'rs'],
  label: 'Zener knee: breakdown voltage, test current and dynamic resistance',
  fit(raw, ctx) {
    const pts = raw.filter(p => p[1] > 0).sort((a, b) => a[1] - b[1]);
    if (pts.length < 3) return { fail: 'Needs at least 3 points with current above zero' };
    const iz = ctx.izTest ?? 0.005;
    const hi = pts.filter(p => p[1] >= 0.1 * pts[pts.length - 1][1]);
    const use = hi.length >= 3 ? hi : pts;
    const r = linreg(use.map(p => p[1]), use.map(p => p[0]));
    if (!(r.slope >= 0)) return { fail: 'The voltage falls as the current rises. Check the axes' };
    const vz = r.icpt + r.slope * iz;
    const model = (i: number) => r.icpt + r.slope * i;
    let s = 0; for (const [v, i] of use) s += (model(i) - v) ** 2;
    const rms = Math.sqrt(s / use.length);
    return { params: { bv: vz - iz * r.slope, ibv: iz, rs: r.slope }, model: v => (r.slope > 0 ? (v - r.icpt) / r.slope : 0), error: mv(rms), errorValue: rms,
      note: `Fits V = V0 + Zz·I through the points, then quotes V_Z at ${(iz * 1000).toPrecision(3)} mA as the part mapping does (bv = V_Z − I·Zz).` };
  },
};
const JFET_FIT: Fitter = {
  curves: ['id_vs_vgs'], kinds: ['transistor.jfet'], keys: ['vto', 'beta'],
  label: 'Transfer curve I_D vs V_GS: pinch-off voltage and beta (square law)',
  fit(raw) {
    const pts = raw.map(p => [p[0], Math.abs(p[1])] as [number, number]).filter(p => p[1] > 0).sort((a, b) => a[0] - b[0]);
    if (pts.length < 3) return { fail: 'Needs at least 3 points with drain current above zero' };
    const r = linreg(pts.map(p => p[0]), pts.map(p => Math.sqrt(p[1])));
    if (!(Math.abs(r.slope) > 0)) return { fail: 'The current does not change with the gate voltage. Check the axes' };
    const vto = -r.icpt / r.slope, beta = r.slope * r.slope;
    const model = (v: number) => { const a = (v - vto) * Math.sign(r.slope); return a > 0 ? beta * a * a : 0; };
    const rms = relRms(pts, model);
    return { params: { vto, beta }, model, error: pct(rms), errorValue: rms, warning: rms > 0.25 ? 'The square law is more than 25 % away from the points.' : undefined, note: 'Fits I_D = beta·(V_GS − V_TO)² over all points.' };
  },
};
export const FITTERS: Fitter[] = [JFET_FIT, DIODE_FIT, BJT_FIT, MOS_TRANSFER, MOS_RDS, IGBT_FIT, CAP_DIODE, CAP_COSS, CRSS_FIT, AOL_FIT, LDO_FIT, ZENER_FIT];

/** The fitter for a curve of a template kind, if the model has parameters it can fill. */
export function fitterFor(kind: string, curveKey: string): Fitter | undefined {
  return FITTERS.find(f => f.curves.includes(curveKey) && f.kinds.some(k => kind === k || (k.endsWith('.') && kind.startsWith(k))));
}
export function runFit(f: Fitter, pts: [number, number][], ctx: FitCtx = {}): FitResult | { fail: string } {
  try {
    const r = f.fit(pts, ctx);
    if ('fail' in r) return r;
    for (const [k, v] of Object.entries(r.params)) if (!isFinite(v)) return { fail: `The fit did not settle (${k} is not a number). Check the points and the axes` };
    return r;
  } catch (e) { return { fail: `The fit failed: ${e instanceof Error ? e.message : e}` }; }
}

/** The fitted curve sampled across the x range of the points, for the overlay. */
export function sampleModel(model: (x: number) => number, x0: number, x1: number, xs: Scale, n = 80): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const x = xs === 'log' && x0 > 0 ? Math.exp(Math.log(x0) + t * (Math.log(x1) - Math.log(x0))) : x0 + t * (x1 - x0);
    const y = model(x);
    if (isFinite(y)) out.push([x, y]);
  }
  return out;
}

/* ------------------------------------------------------------ automatic trace of a coloured line */
export interface PixelImage { data: ArrayLike<number>; width: number; height: number }
/** Follows a coloured line across an image: for every `stepPx` columns inside the box, the middle of the run of pixels
 *  whose colour is within `tol` (sum of the three channel differences) of `rgb`. When a column holds several runs (a
 *  grid line of the same colour, a second curve) the run nearest to the previous point wins. Pixel coordinates. */
export function traceByColour(img: PixelImage, rgb: [number, number, number], tol: number, box: { x0: number; x1: number; y0: number; y1: number }, stepPx = 2): [number, number][] {
  const out: [number, number][] = [];
  const x0 = Math.max(0, Math.floor(Math.min(box.x0, box.x1))), x1 = Math.min(img.width - 1, Math.ceil(Math.max(box.x0, box.x1)));
  const y0 = Math.max(0, Math.floor(Math.min(box.y0, box.y1))), y1 = Math.min(img.height - 1, Math.ceil(Math.max(box.y0, box.y1)));
  let prev: number | undefined;
  for (let x = x0; x <= x1; x += Math.max(1, stepPx)) {
    const runs: [number, number][] = [];
    let start = -1;
    for (let y = y0; y <= y1 + 1; y++) {
      let hit = false;
      if (y <= y1) { const i = (y * img.width + x) * 4; hit = Math.abs(img.data[i] - rgb[0]) + Math.abs(img.data[i + 1] - rgb[1]) + Math.abs(img.data[i + 2] - rgb[2]) <= tol; }
      if (hit && start < 0) start = y;
      if (!hit && start >= 0) { runs.push([start, y - 1]); start = -1; }
    }
    if (!runs.length) continue;
    const mid = (r: [number, number]) => (r[0] + r[1]) / 2;
    const pick = prev === undefined ? runs.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a)) : runs.reduce((a, b) => (Math.abs(mid(b) - prev!) < Math.abs(mid(a) - prev!) ? b : a));
    prev = mid(pick);
    out.push([x, prev]);
  }
  return out;
}
