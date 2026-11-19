// A plain part number finds the vendor models of the catalog (`1N5819` -> M_1N5819, `LM1117` -> one model per voltage).
// The same rules as crates/bs-models/src/partname.rs (read its header for them); both are tested against
// tests/fixtures/part-names.json. Used by the library search ranking (catalog.ts) and the agent's model_info.

const PREFIXES = ['di_', 'd_', 'm_', 'x_', 'u_'];
const SUFFIXES = ['_trans', '-trans', '_ca', '_c', '_cordell', '-springer', '_npn', '_pnp', '_model', '_spice'];
const WORDS = new Set(['n', 'p', 'adj', 'fixed', 'trans', 'c', 'ca', 'cordell', 'springer', 'x', 't', 'hw', 'ts', 'ev']);

/** The part a vendor name stands for, lower case: vendor prefixes and suffixes removed. */
export function partCore(s: string): string {
  let t = s.trim().toLowerCase();
  const p = PREFIXES.find(x => t.startsWith(x) && t.length > x.length + 2);
  if (p) t = t.slice(p.length);
  else if (t.length > 4 && t[0] === 'q' && /\d/.test(t[1])) {
    t = t.slice(1);
    if (t.endsWith('x') && t.length > 4) t = t.slice(0, -1);
  }
  for (;;) {
    const before = t.length;
    for (const x of SUFFIXES) if (t.length > x.length + 3 && t.endsWith(x)) t = t.slice(0, -x.length);
    if (t.length === before) break;
  }
  return t.replace(/^[_-]+|[_-]+$/g, '');
}

function isVoltage(tok: string): boolean {
  if (tok === 'adj') return true;
  const b = tok.endsWith('v') ? tok.slice(0, -1) : tok;
  return /^\d+([.p]\d+)?$/.test(b);
}

/** How `core` extends the query core `q`: null = another part, true = the tail names an output voltage, false = package / vendor letters. */
export function tailOf(core: string, q: string): boolean | null {
  if (!core.startsWith(q) || core.length === q.length) return null;
  const rest = core.slice(q.length);
  const i = rest.search(/[_-]/);
  const glued = i < 0 ? rest : rest.slice(0, i);
  const tokens = i < 0 ? '' : rest.slice(i);
  if (glued && !/^[a-z]{1,2}$/.test(glued)) return null;
  let volt = false;
  for (const tok of tokens.split(/[_-]/).filter(Boolean)) {
    if (isVoltage(tok)) volt = true;
    else if (!(WORDS.has(tok) || /^[a-z]{1,2}$/.test(tok))) return null;
  }
  return volt;
}

/** 1 = the vendor-wrapped name of the part, 2 = a variant of it (package letters, output voltage), null = not that part.
 *  `volt` is true for a variant that differs by output voltage. Queries under four characters match nothing here. */
export function partLevel(query: string, mpn: string): { level: 1 | 2; volt: boolean } | null {
  const q = partCore(query);
  if (q.length < 4) return null;
  const c = partCore(mpn);
  if (c === q) return { level: 1, volt: false };
  const t = tailOf(c, q);
  return t === null ? null : { level: 2, volt: t };
}

export interface PartCand { id?: string; mpn: string; kind: string; mfr?: string; status?: string }
export interface PartHits {
  level: 0 | 1 | 2;
  /** the entry picked, or every candidate when `choose` */
  hits: PartCand[];
  /** several models differ only by output voltage: the user picks */
  choose: boolean;
  others: PartCand[];
  note: string;
}

/** Entries named like `q` when it is not an exact name: validated models first, a list when they differ only by output
 *  voltage, else the best (maker known, shortest name) with the others named. null when nothing matches. */
export function findPart(cands: PartCand[], q: string): PartHits | null {
  const ql = q.toLowerCase();
  const rows: { level: number; valid: boolean; volt: boolean; e: PartCand }[] = [];
  for (const e of cands) {
    if (e.id === q || e.mpn.toLowerCase() === ql) { rows.push({ level: 0, valid: true, volt: false, e }); continue; }
    const l = partLevel(q, e.mpn);
    if (l) rows.push({ level: l.level, valid: e.status === 'ok' || e.status === 'cv', volt: l.volt, e });
  }
  if (!rows.length) return null;
  let all = rows.some(r => r.valid) ? rows.filter(r => r.valid) : rows;
  const level = Math.min(...all.map(r => r.level));
  const lower = all.filter(r => r.level !== level);
  all = all.filter(r => r.level === level);
  all.sort((a, b) => Number(!a.e.mfr) - Number(!b.e.mfr) || a.e.mpn.length - b.e.mpn.length || (a.e.mpn < b.e.mpn ? -1 : a.e.mpn > b.e.mpn ? 1 : 0));
  const names = (v: typeof all) => v.map(r => r.e.mpn).join(', ');
  if (level === 0) return { level: 0, hits: all.map(r => r.e), choose: false, others: [], note: '' };
  const how = level === 1 ? 'under its vendor name' : 'as variants of it';
  if (all.length > 1 && all.filter(r => r.volt).length >= 2) {
    return { level: level as 1 | 2, hits: all.map(r => r.e), choose: true, others: [], note: `\`${q}\` is in the catalog ${how}, one model per output voltage: ${names(all)}. Pick one by its exact name or id.` };
  }
  const [picked, ...same] = all;
  const rest = [...same, ...lower];
  const why = rest.length ? ` It is the best of ${rest.length + 1} matches (validated first, then maker known, then shortest name). Also matched: ${names(rest)}.` : '';
  return { level: level as 1 | 2, hits: [picked.e], choose: false, others: rest.map(r => r.e), note: `\`${q}\` is in the catalog ${how}: using ${picked.e.mpn} (${picked.e.kind}, ${picked.e.id ?? ''}).${why}` };
}
