// The failure estimate's Rates and modes table (Simulation setup, Failure estimate tab): every part's failure rate and
// mode shares as the engine resolves them (bs-wasm fmea_modes), grouped by part type, and the edits as part notes
// (`fit` in FIT and `fm`, the mode list), which the engine reads ahead of its generic table.

/** One mode of a part, as the engine's table gives it (pins, factor and the rest kept as they are). */
export interface ModeJ { mode: string; share: number; source?: string; [k: string]: unknown }
/** One part's resolved modes (bs-engine failure_modes::PartModes). */
export interface PartModesJ { part: string; kind: string; family?: string; source: string; fit?: number; modes: ModeJ[]; note?: string }

export interface RateGroup {
  key: string; label: string; parts: string[]; modes: ModeJ[]; fit: number | null; fitSource: string; sum: number;
  /** a part of the group with a rate of its own */ only: { part: string; fit: number | null }[];
  /** the mode list is the part's own (fm) */ edited: boolean;
}

/** Mode names as the table says them: "stuck_hi" is "output stuck high". */
const MODE_WORD: Record<string, string> = { stuck_hi: 'output stuck high', stuck_lo: 'output stuck low', pin_open: 'pin open', pin_short: 'pin short', esr_up: 'ESR up', leak: 'leak' };
export function modeText(m: ModeJ, kind: string): string {
  const base = MODE_WORD[m.mode] ?? m.mode;
  if (m.mode === 'drift') return (m.factor as number | undefined) != null ? `drift ${(m.factor as number) >= 1 ? 'high' : 'low'}` : 'drift';
  if (m.mode === 'short' && kind === 'switch') return 'short (stuck closed)';
  const pins = (m.pins as string[] | undefined) ?? (m.pin != null ? [String(m.pin)] : []);
  return pins.length && (m.mode === 'pin_open' || m.mode === 'pin_short' || m.mode === 'leak') ? `${base} ${pins.join('-')}` : base;
}

/** Where a figure comes from, short: the MIL handbook rows, else our own starting value. */
export function sourceText(s: string | undefined): string {
  if (s && /MIL-HDBK-(\w+)/.test(s)) return `MIL-HDBK-${/MIL-HDBK-(\w+)/.exec(s)![1]}${/DSIAC/.test(s) ? ', via DSIAC' : ''}`;
  return 'Ours, generic';
}

/** "D1 to D4" for a run of one prefix, else "C1, C2". */
export function partList(ids: string[]): string {
  const m = ids.map(i => /^([A-Za-z_]+)(\d+)$/.exec(i));
  if (ids.length > 2 && m.every(x => x && x[1] === m[0]![1])) {
    const n = m.map(x => +x![2]).sort((a, b) => a - b);
    if (n.every((v, i) => i === 0 || v === n[i - 1] + 1)) return `${m[0]![1]}${n[0]} to ${m[0]![1]}${n[n.length - 1]}`;
  }
  return ids.join(', ');
}

function groupLabel(kind: string, variant: string | undefined, modes: ModeJ[], typeName: (k: string) => string): string {
  if (kind === 'ldo') return 'LDO regulator';
  if (kind === 'diode' && variant && variant !== 'diode') return `${variant[0].toUpperCase()}${variant.slice(1)} diode`;
  if (kind === 'res' && modes.some(m => /film resistor/i.test(m.source ?? ''))) return 'Resistor, film';
  return typeName(kind);
}

const sameModes = (a: ModeJ[], b: ModeJ[]) => JSON.stringify(a) === JSON.stringify(b);

/** Groups of parts with the same type and modes, in the circuit's part order. `now`: the parts as they are; `generic`: the
 *  same parts with no notes of their own, for "Edited" against the generic table. */
export function rateGroups(now: PartModesJ[], generic: PartModesJ[], variantOf: (id: string) => string | undefined, typeName: (k: string) => string): RateGroup[] {
  const gen = new Map(generic.map(g => [g.part, g]));
  const groups: RateGroup[] = [];
  for (const p of now) {
    if (p.source === 'none' || !p.modes.length) continue;
    const key = `${p.kind}|${p.family ?? ''}|${variantOf(p.part) ?? ''}|${JSON.stringify(p.modes)}`;
    let g = groups.find(x => x.key === key);
    if (!g) {
      g = { key, label: groupLabel(p.kind, variantOf(p.part), gen.get(p.part)?.modes ?? p.modes, typeName), parts: [], modes: p.modes, fit: null, fitSource: '', sum: p.modes.reduce((a, m) => a + m.share, 0), only: [], edited: p.source === 'part' };
      groups.push(g);
    }
    g.parts.push(p.part);
  }
  for (const g of groups) {
    // the rate most parts of the group have is the group's; the others are each their own row
    const fits = g.parts.map(id => now.find(p => p.part === id)!.fit ?? null);
    const count = new Map<number | null, number>();
    for (const f of fits) count.set(f, (count.get(f) ?? 0) + 1);
    g.fit = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
    g.only = g.parts.map((part, i) => ({ part, fit: fits[i] })).filter(x => x.fit !== g.fit);
    const genFit = gen.get(g.parts.find((_, i) => fits[i] === g.fit)!)?.fit ?? null;
    g.fitSource = g.fit === genFit ? 'Ours, generic' : 'Edited';
  }
  return groups;
}

/** The ops that set one mode's share on every part of a group. */
export function shareOps(g: RateGroup, mode: number, share: number): { op: 'set'; id: string; key: 'fm'; value: ModeJ[] }[] {
  const fm = g.modes.map((m, i) => (i === mode ? { ...m, share } : m));
  return g.parts.map(id => ({ op: 'set', id, key: 'fm', value: fm }));
}

/** The ops that set the rate of the given parts. */
export function fitOps(parts: string[], fit: number | null): { op: 'set'; id: string; key: 'fit'; value: number | null }[] {
  return parts.map(id => ({ op: 'set', id, key: 'fit', value: fit }));
}

/** Back to the generic table: every part's own rate and modes removed. */
export function resetOps(parts: { id: string; fit?: unknown; fm?: unknown }[]): { op: 'set'; id: string; key: 'fit' | 'fm'; value: null }[] {
  return parts.flatMap(p => [...(p.fit !== undefined ? [{ op: 'set' as const, id: p.id, key: 'fit' as const, value: null }] : []), ...(p.fm !== undefined ? [{ op: 'set' as const, id: p.id, key: 'fm' as const, value: null }] : [])]);
}

/** A rates CSV: part,mode,share,fit per line (a header line is skipped). A line with a part and a rate sets the rate, one
 *  with a part, a mode and a share sets that share. Lines naming no part or mode of the circuit are counted as not used. */
export function csvOps(text: string, now: PartModesJ[]): { ops: { op: 'set'; id: string; key: 'fit' | 'fm'; value: unknown }[]; unused: number } {
  const fm = new Map<string, ModeJ[]>(), fit = new Map<string, number>();
  let unused = 0;
  for (const line of text.split(/\r?\n/)) {
    const c = line.split(/[,;\t]/).map(s => s.trim().replace(/^"(.*)"$/, '$1'));
    if (!c[0] || /^part$/i.test(c[0])) continue;
    const p = now.find(x => x.part === c[0]);
    const share = c[2] ? Number(c[2]) : NaN, rate = c[3] ? Number(c[3]) : NaN;
    let used = false;
    if (p && isFinite(rate) && rate >= 0) { fit.set(p.part, rate); used = true; }
    if (p && c[1] && isFinite(share) && share >= 0) {
      const list = fm.get(p.part) ?? p.modes.map(m => ({ ...m }));
      const i = list.findIndex(m => m.mode === c[1] || modeText(m, p.kind) === c[1]);
      if (i >= 0) { list[i] = { ...list[i], share }; fm.set(p.part, list); used = true; }
    }
    if (!used) unused++;
  }
  return { ops: [...[...fit].map(([id, v]) => ({ op: 'set' as const, id, key: 'fit' as const, value: v })), ...[...fm].map(([id, v]) => ({ op: 'set' as const, id, key: 'fm' as const, value: v }))], unused };
}
