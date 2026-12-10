// The bill of materials of the open circuit. The rules live once, in Rust (crates/bs-cli/src/bom.rs); the desktop app's
// `bom_build` command returns the table as JSON and the CSV `bspice bom --format csv` writes. This file only types that
// answer and turns it into what the dialog shows: which columns, the one-line counts and the one warning line.
import { tauriInvoke } from '@/agent/desktop';
import type { Diag } from '@/engine/types';

export interface BomRow { designators: string[]; quantity: number; type: string; value: string; partNumber: string; manufacturer: string; package: string; tolerance: string; notes: string[] }
export interface BomLeftOut { type: string; quantity: number; reason: string }
export interface Bom { counts: { parts: number; rows: number; excluded: number; real: number }; rows: BomRow[]; excluded: BomLeftOut[] }
export interface BomResult { bom: Bom; csv: string }

/** The BOM of a circuit's JSON text; `path` is the circuit's file (the folder its sheet files are read from). Rejects with a Diag list or a string. */
export const buildBom = (json: string, path: string | null) => tauriInvoke<BomResult>('bom_build', { json, path });

/** The words of a rejection: the first diagnostic with its fix, or the message. */
export function bomError(e: unknown): string {
  if (Array.isArray(e) && e.length) { const d = e[0] as Diag; return `${d.message}${d.fix ? ' ' + d.fix : ''}`; }
  return e instanceof Error ? e.message : typeof e === 'string' ? e : 'The bill of materials could not be built.';
}

export const HEAD = ['Qty', 'Designators', 'Type', 'Value', 'Part number', 'Manufacturer', 'Package', 'Tolerance', 'Notes'] as const;
export const cells = (r: BomRow): string[] => [String(r.quantity), r.designators.join(', '), r.type, r.value, r.partNumber, r.manufacturer, r.package, r.tolerance, r.notes.join('; ')];
/** The columns to show: a column that is empty in every row is hidden. */
export const shownColumns = (rows: BomRow[]): number[] => HEAD.map((_, i) => i).filter(i => rows.some(r => cells(r)[i] !== ''));

const WHAT: Record<string, string> = {
  gnd: 'ground', label: 'net label', probe: 'probe', v: 'probe', i: 'probe', vd: 'probe', net_tie: 'net tie',
  vdc: 'source', vsin: 'source', vpulse: 'source', vpwl: 'source', vfunc: 'source', vsquare: 'source', idc: 'source', isin: 'source', ifunc: 'source',
  vcvs: 'controlled source', vccs: 'controlled source', ccvs: 'controlled source', cccs: 'controlled source', bsrc: 'controlled source',
};
/** What was left out, by reason, short: "10 grounds, 3 sources". */
export function leftOutText(excluded: BomLeftOut[]): string {
  const by = new Map<string, number>();
  for (const e of excluded) { const w = WHAT[e.type] ?? e.type; by.set(w, (by.get(w) ?? 0) + e.quantity); }
  return [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([w, n]) => `${n} ${n === 1 ? w : w + 's'}`).join(', ');
}

/** The one warning line: the parts that have no part chosen (a row note of the BOM), else nothing. */
export function warningOf(rows: BomRow[]): string {
  const ds = rows.filter(r => r.notes.some(n => n.startsWith('no part chosen'))).flatMap(r => r.designators);
  return ds.length ? `${ds.join(', ')}: no part chosen` : '';
}
