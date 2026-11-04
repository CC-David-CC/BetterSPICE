// Tables of a common-mode choke's datasheet curves (impedance against frequency, inductance against DC current): reading
// pasted text or a CSV file into the rows the part stores, in SI units. Pure functions (no DOM): the tests load this in node.
// The fit itself is the engine's (crates/bs-engine/src/devices/ext/cmc_curve.rs); docs/COMMON_MODE_CHOKE.md.

export const F_UNITS: Record<string, number> = { Hz: 1, kHz: 1e3, MHz: 1e6, GHz: 1e9 };
export const Z_UNITS: Record<string, number> = { 'mΩ': 1e-3, 'Ω': 1, 'kΩ': 1e3, 'MΩ': 1e6 };
export const I_UNITS: Record<string, number> = { mA: 1e-3, A: 1 };
export const L_UNITS: Record<string, number> = { nH: 1e-9, 'µH': 1e-6, mH: 1e-3, H: 1 };

const PREFIX: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };

/** One number with an optional SI prefix and unit ("100k", "2.2 kΩ", "1MHz", "47 µH"); `scale` applies when the text has no
 *  prefix or unit. NaN when it is not a number. */
export function parseQty(tok: string, scale: number, unit = ''): number {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([A-Za-zµΩ]*)$/.exec(tok.trim());
  if (!m) return NaN;
  const v = Number(m[1]);
  let suf = m[2];
  if (!suf) return v * scale;
  // strip the unit symbol (Hz, ohm, Ω, A, H) to leave the prefix; "meg" is mega
  const u = unit.toLowerCase();
  const low = suf.toLowerCase();
  if (low.startsWith('meg')) return v * 1e6;
  for (const sym of [u, 'hz', 'ohms', 'ohm', 'Ω', 'a', 'h']) {
    if (sym && low.endsWith(sym.toLowerCase()) && suf.length > sym.length) { suf = suf.slice(0, suf.length - sym.length); break; }
    if (sym && low === sym.toLowerCase()) return v; // the unit alone: SI
  }
  const k = PREFIX[suf];
  return k === undefined ? NaN : v * k;
}

export interface Parsed { rows: number[][]; columns: string; error?: string; notes: string[] }

/** Read an impedance table: columns `f |Z|`, `f R X` or `f |Z| R X`; a header line (any text) names or only skips them. */
export function parseImpedanceTable(text: string, fUnit = 1, zUnit = 1): Parsed {
  const notes: string[] = [];
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^(#|\/\/|;)/.test(l));
  const rows: number[][] = [];
  let cols: string[] | null = null;
  for (let i = 0; i < lines.length; i++) {
    const toks = lines[i].split(/[\t;,]+|\s+/).filter(Boolean);
    if (!toks.length) continue;
    if (Number.isNaN(parseQty(toks[0], 1))) {
      // a header: names of the columns
      const names = toks.map(t => t.toLowerCase().replace(/[^a-z|]/g, ''));
      if (!rows.length) { cols = names; notes.push(`header skipped: ${toks.join(' ')}`); continue; }
      return { rows: [], columns: '', error: `line ${i + 1} is not numeric: "${lines[i].slice(0, 40)}"`, notes };
    }
    rows.push(toks.map((t, k) => (k === 0 ? parseQty(t, fUnit, 'Hz') : parseQty(t, zUnit, 'Ω'))));
  }
  if (!rows.length) return { rows: [], columns: '', error: 'no numbers found', notes };
  const n = rows[0].length;
  if (rows.some(r => r.length !== n)) return { rows: [], columns: '', error: 'rows have different numbers of columns', notes };
  const bad = rows.findIndex(r => r.some(v => Number.isNaN(v)));
  if (bad >= 0) return { rows: [], columns: '', error: `row ${bad + 1} holds something that is not a number`, notes };
  // which columns: a header naming |Z| / R / X wins, else by count
  const has = (names: string[], keys: string[]) => keys.every(k => names.some(x => x === k || x.startsWith(k)));
  let kind = n === 2 ? 'zz' : n === 3 ? 'rx3' : n === 4 ? 'all' : '';
  if (cols && n === 3 && has(cols, ['f', 'z']) && !has(cols, ['x'])) kind = 'zz+';
  if (!kind) return { rows: [], columns: '', error: `${n} columns: use f |Z|, or f R X, or f |Z| R X`, notes };
  if (n === 3 && kind === 'rx3') return { rows: rows.map(r => [r[0], Math.hypot(r[1], r[2]), r[1], r[2]]), columns: 'f, R, X (|Z| computed)', notes };
  if (n === 3) return { rows: rows.map(r => [r[0], r[1]]), columns: 'f, |Z| (third column ignored)', notes };
  return { rows, columns: n === 2 ? 'f, |Z|' : 'f, |Z|, R, X', notes };
}

/** Read a table of two columns: current and inductance. */
export function parsePairTable(text: string, aUnit: number, bUnit: number, unitA: string, unitB: string): Parsed {
  const notes: string[] = [];
  const rows: number[][] = [];
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^(#|\/\/)/.test(l));
  for (let i = 0; i < lines.length; i++) {
    const toks = lines[i].split(/[\t;,]+|\s+/).filter(Boolean);
    if (!toks.length) continue;
    if (Number.isNaN(parseQty(toks[0], 1)) && !rows.length) { notes.push(`header skipped: ${toks.join(' ')}`); continue; }
    if (toks.length !== 2) return { rows: [], columns: '', error: `line ${i + 1}: expected two numbers`, notes };
    const r = [parseQty(toks[0], aUnit, unitA), parseQty(toks[1], bUnit, unitB)];
    if (r.some(v => Number.isNaN(v))) return { rows: [], columns: '', error: `line ${i + 1}: not a number`, notes };
    rows.push(r);
  }
  if (!rows.length) return { rows: [], columns: '', error: 'no numbers found', notes };
  return { rows, columns: 'I, L', notes };
}

const g = (v: number) => (Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-2 && v !== 0) ? v.toExponential(4) : String(Number(v.toPrecision(6))));
/** Rows as the text the table box shows (SI units, one row per line). */
export function tableText(rows: unknown): string {
  if (!Array.isArray(rows)) return '';
  return rows.map((r: unknown) => (Array.isArray(r) ? r.map(v => (typeof v === 'number' ? g(v) : String(v ?? ''))).join('\t') : '')).join('\n');
}
