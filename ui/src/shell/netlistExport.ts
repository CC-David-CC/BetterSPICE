// File > Export SPICE netlist: the netlist text, the facts the Export dialog shows, and the file it writes.
// Flat (the default): sheets merged into the root. Hierarchical (P17): one .subckt per sheet, an X line per placed sheet.
import { flatten, hasSheets, withAuxLabels, withAuxLabelsDeep } from '@/editor/flatten';
import { signal } from '@preact/signals';
import { showToast, docTitle, logActivity } from '@/state/ui';
import { downloadText } from './files';
import * as C from '@/state/circuit';
import * as D from '@/agent/desktop';
import type { Diag } from '@/engine/types';

/** Which format the Export dialog opens on. */
export const netlistFormat = signal<'flat' | 'hier'>('flat');

export interface Netlist {
  text: string;
  /** symbol-only parts the flat export leaves out */
  left: string[];
  /** the toast tail: parts with no ngspice form, sheets that were not loaded */
  notes: { out: string; gone: string };
}

/** One row of the Subcircuits table: a sheet of the root, its .subckt and how often the netlist places it. */
export interface SubRow { id: string; name: string; subckt: string; xlines: number }
export interface NetFacts { lines: number; transistors: number; subckts: number; rows: SubRow[] }

/** The netlist for the open circuit. Desktop: the flat export carries vendor models as Simulate runs them. */
export async function buildNetlist(hier: boolean): Promise<Netlist> {
  const r = C.root.peek();
  const fl = hasSheets(r) && !hier ? flatten(r) : null;
  const d = fl ? fl.doc : hier ? withAuxLabelsDeep(r) : withAuxLabels(r);
  // sheets whose contents are not loaded (a file that was never opened) are missing from the netlist: say so
  const gone = (fl?.missing.length ? ` · sheet${fl.missing.length > 1 ? 's' : ''} ${fl.missing.join(', ')} not loaded, left out` : '')
    + (fl?.refused.length ? ` · sheet id${fl.refused.length > 1 ? 's' : ''} ${fl.refused.join(', ')} with a slash, colon or backslash, left out` : '');
  const { exportSpiceNetlist, notExported } = await import('@/engine/wasm');
  // desktop: parts with vendor models go in as Simulate runs them (the deck with their definitions); the engine's own
  // export only writes a comment for them, and the toast said "Exported" over a netlist without those parts
  let deck: string | null = null;
  if (D.isDesktop() && !hier) {
    const { invoke } = await import('@tauri-apps/api/core');
    try { deck = await invoke<string | null>('export_accurate_deck', { json: JSON.stringify(d), path: C.filePath.peek() }); }
    catch (e) { throw Object.assign(new Error(typeof e === 'string' ? e : 'The vendor models could not be read.'), { diags: Array.isArray(e) ? e : [] }); }
  }
  const { text, left } = deck !== null ? { text: deck, left: [] as string[] } : await exportSpiceNetlist(d, hier);
  const skipped = notExported(text);
  const out = skipped.length ? ` · not in the netlist: ${skipped.slice(0, 6).join(', ')}${skipped.length > 6 ? ` and ${skipped.length - 6} more` : ''} (${D.isDesktop() || hier ? 'no ngspice form' : 'the desktop app writes vendor models, this browser cannot read them'})` : '';
  return { text, left, notes: { out, gone } };
}

/** What the Written block and the Subcircuits table say, read from the netlist text itself. */
export function netFacts(text: string, hier: boolean): NetFacts {
  const lines = text.split('\n');
  const n = lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
  const transistors = lines.filter(l => /^[MQJ]/i.test(l)).length;
  const subckts = lines.filter(l => /^\.subckt\s/i.test(l)).length;
  const rows: SubRow[] = [];
  if (hier) {
    const top = lines.slice(0, Math.max(0, lines.findIndex(l => /^\.subckt\s/i.test(l)) < 0 ? lines.length : lines.findIndex(l => /^\.subckt\s/i.test(l))));
    const x = top.filter(l => /^X/i.test(l)).map(l => ({ inst: l.split(/\s+/)[0].slice(1), def: l.trim().split(/\s+/).filter(t => !t.includes('=')).pop() ?? '' }));
    for (const sh of C.root.peek().sheets ?? []) {
      const mine = x.find(e => e.inst === sh.id);
      if (mine) rows.push({ id: sh.id, name: sh.name || sh.id, subckt: mine.def, xlines: x.filter(e => e.def === mine.def).length });
    }
  }
  return { lines: n, transistors, subckts, rows };
}

export const netlistName = () => (docTitle.value || C.root.peek().name || 'circuit').replace(/\.bsc$/i, '').replace(/[\/:*?"<>|]+/g, '_') + '.cir';

/** Writes the netlist: the desktop asks where, the browser downloads. True when a file was written. */
export async function saveNetlist(nl: Netlist): Promise<boolean> {
  const name = netlistName();
  const { out, gone } = nl.notes;
  const long = gone || out ? 9000 : undefined;
  if (D.isDesktop()) {
    const path = await D.saveFile(nl.text, null, name, [{ name: 'SPICE netlist', extensions: ['cir', 'sp', 'net'] }]);
    if (!path) return false;
    showToast(`Exported ${path.split(/[\/]/).pop()}${nl.left.length ? ` · left out ${nl.left.length} symbol-only part(s)` : ''}${out}${gone}`, long);
  } else {
    downloadText(name, nl.text, 'text/plain');
    showToast(`Exported ${name}${nl.left.length ? ` · left out ${nl.left.length} symbol-only part(s): ${nl.left.join(', ')}` : ''}${out}${gone}`, long);
  }
  logActivity('user', `Exported SPICE netlist ${name}`);
  return true;
}

/** The reason an export failed, as the toast says it; the engine's diagnostics also go to Diagnostics. */
export function netlistFailure(e: unknown): string {
  const ds: Diag[] = (e as any)?.diags || [];
  if (ds.length) C.docDiags.value = [...C.docDiags.peek().filter(x => x.code !== 'E_EXPORT'), ...ds.map(x => ({ ...x, code: x.code || 'E_EXPORT' }))];
  // the reason first: a big board's 60 "has no model" warnings used to fill the toast before the one error
  // the backend may send 'Error' as well as 'error': with the case missed, every such export said only the load error
  const errs = ds.filter(x => String(x.severity ?? '').toLowerCase() === 'error');
  const why = errs.length ? errs.slice(0, 2).map(x => `${x.message}${x.fix ? ' ' + x.fix : ''}`).join(' ') + (errs.length > 2 ? ` (+${errs.length - 2} more)` : '') : e instanceof Error ? e.message : String(e);
  return `Netlist export failed: ${why}${ds.length > errs.length ? ' · details in Diagnostics' : ''}`;
}

/** Export straight to a file, no dialog (scripts, tests, the MCP-free path). */
export async function exportNetlistNow(hier = false): Promise<void> {
  try { await saveNetlist(await buildNetlist(hier)); }
  catch (e) { showToast(netlistFailure(e), 9000); }
}
