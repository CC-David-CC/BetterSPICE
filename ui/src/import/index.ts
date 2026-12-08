// In-app import (AG8): KiCad (.kicad_sch, .kicad_pro project .zip), EasyEDA Pro (.epro, .epro2, .eprj, .eprj2), LTspice (.asc), Altium (.SchDoc, .PrjPcb),
// Multisim (.ms11 to .ms14) and SPICE netlists (.cir, .net, .sp) -> .bsc.
// The converter is crates/bs-import: in the desktop app through the Tauri command `import_file`
// (src-tauri/src/import.rs, native, finds sub-sheets next to the file when a path is known), in a plain browser
// through the WASM export `importFile(bytes, name, options)` of crates/bs-wasm. Both return the same JSON.
//
// importFile(file: File | { name, bytes, path? }, options?) -> { doc, name, report, diags }
//   doc     .bsc object (hierarchical sheets embedded; `flat: true` gives one flat document)
//   report  { summary, matched: [{ref, symbol, type, variant, model?, confidence, pinmap, rule}],
//             unmatched: [{ref, symbol, reason}], warnings: Diag[], nets: {...}, addedSupplies: [...] }
// Throws an Error whose message names the file and what to do; `.diags` holds the importer's Diag[].
import { isDesktop } from '../agent/desktop';
import { loadWasmModule, wasmAvailable } from '../engine/wasm';

export interface ImportOptions {
  /** one flat document instead of embedded sheets (default false) */
  flat?: boolean;
  /** add DC sources for rails named like a voltage that nothing drives (default true) */
  addSupplies?: boolean;
}

export interface ImportSource { name: string; bytes: Uint8Array | ArrayBuffer | number[]; path?: string }

export interface ImportResult {
  doc: any;
  name: string;
  report: {
    summary?: string;
    matched?: any[];
    unmatched?: any[];
    warnings?: any[];
    [k: string]: unknown;
  };
  diags: any[];
}

/** File types the importer reads (for <input accept> / dialogs). */
export const IMPORT_ACCEPT = '.kicad_sch,.kicad_pro,.schdoc,.prjpcb,.zip,.epro,.epro2,.eprj,.eprj2,.asc,.ms10,.ms11,.ms12,.ms13,.ms14,.cir,.net,.sp,.spi,.spice,.ckt,.cki';

/** What a picked file is when it is a schematic the importer can start from (the rest of a pick are its neighbours). */
const ROOT_RE = /\.(kicad_sch|kicad_pro|schdoc|prjpcb|zip|epro2?|eprj2?|asc|ms1[0-4]|cir|net|sp|spi|spice|ckt|cki)$/i;
/** A project file names the whole design, so it wins over the sheets and netlists picked beside it. */
const PROJECT_RE = /\.(kicad_pro|prjpcb)$/i;

export interface PickedSet { root: File; extra: File[]; note?: string }

/** Several files picked or dropped together: the schematic is the root, everything else is passed along as its neighbours
 *  (.asy parts, .lib / .sub models, sub-sheets). With several schematics the project file wins, else the first by name;
 *  the note says which one was taken. Null when no file is a schematic. */
export function chooseRoot(files: File[]): PickedSet | null {
  const roots = files.filter(f => ROOT_RE.test(f.name)).sort((a, b) => Number(PROJECT_RE.test(b.name)) - Number(PROJECT_RE.test(a.name)) || a.name.localeCompare(b.name, 'en', { numeric: true }));
  const root = roots[0];
  if (!root) return null;
  const note = roots.length > 1 ? `${roots.length} schematics were picked: imported ${root.name}, the others are its neighbours (open them one by one to import them).` : undefined;
  return { root, extra: files.filter(f => f !== root), note };
}

function fail(name: string, message: string, diags: any[] = []): Error {
  const e = new Error(message.startsWith(name) ? message : `${name}: ${message}`);
  (e as any).diags = diags;
  return e;
}

async function bytesOf(src: File | ImportSource): Promise<Uint8Array> {
  if (typeof File !== 'undefined' && src instanceof File) return new Uint8Array(await src.arrayBuffer());
  const b = (src as ImportSource).bytes;
  if (b instanceof Uint8Array) return b;
  if (b instanceof ArrayBuffer) return new Uint8Array(b);
  return Uint8Array.from(b as number[]);
}

function stem(name: string): string {
  const base = name.split(/[\\/]/).pop() || name;
  return base.replace(/\.[^.]+$/, '');
}

/** The importer writes severity like the engine ("Error" / "Warning"); the UI compares lower case. */
const lower = (ds: any[]): any[] => ds.map(d => (d && typeof d === 'object' ? { ...d, severity: String(d.severity ?? 'error').toLowerCase() } : d));

function diagsOf(e: any): any[] {
  if (Array.isArray(e)) return lower(e);
  if (e && Array.isArray(e.diags)) return lower(e.diags);
  return [];
}

function messageOf(e: any, d: any[]): string {
  if (d.length) return d.map(x => `${x.message}${x.fix ? ' ' + x.fix : ''}`).join(' ');
  return e instanceof Error ? e.message : String(e);
}

/** Desktop: the native Open dialog for a schematic; resolves its path (null on cancel). A file picked in the webview
 *  has no path, so the importer could not find its sub-sheets or the schematic next to a .kicad_pro. */
export async function pickImportFile(): Promise<string | null> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string | null>('pick_import_file');
}

/** `extra`: files that came with the schematic (its .asy parts, .lib models, sub-sheets): the importer finds them as neighbours. */
export async function importFile(src: File | ImportSource, options: ImportOptions = {}, extra: (File | ImportSource)[] = []): Promise<ImportResult> {
  const name = (src as any).name || 'schematic';
  const path: string | undefined = (src as any).path;
  let raw: any;
  const nameOf = (x: File | ImportSource) => (x as any).name as string;
  if (isDesktop()) {
    const { invoke } = await import('@tauri-apps/api/core');
    try {
      raw = path ? await invoke('import_file', { path, options }) : await invoke('import_file', { name, bytes: Array.from(await bytesOf(src)), extra: await Promise.all(extra.map(async x => ({ name: nameOf(x), bytes: Array.from(await bytesOf(x)) }))), options });
    } catch (e) {
      const d = diagsOf(e);
      throw fail(name, messageOf(e, d), d);
    }
  } else {
    if (!wasmAvailable()) throw fail(name, 'the importer needs the WebAssembly engine, which is not built in this page. Run scripts/build-wasm (or npm run dev, which builds it).');
    const m = await loadWasmModule();
    if (typeof m.importFile !== 'function') throw fail(name, 'this WebAssembly build has no importFile. Rebuild it with scripts/build-wasm.');
    const bytes = await bytesOf(src);
    try {
      raw = m.importFile(bytes, name, JSON.stringify(options), extra.map(nameOf), await Promise.all(extra.map(bytesOf)));
    } catch (e) {
      const d = diagsOf(e);
      throw fail(name, messageOf(e, d), d);
    }
  }
  if (!raw || typeof raw !== 'object' || !raw.doc) throw fail(name, 'the importer returned no circuit.');
  const report = raw.report || {};
  for (const k of ['errors', 'warnings'] as const) if (Array.isArray(report[k])) report[k] = lower(report[k] as any[]);
  await applyCatalogFits(raw.doc, report).catch(() => { /* the catalog is optional: parts keep the generic values */ });
  return { doc: raw.doc, name: raw.doc?.name || stem(name), report, diags: lower(raw.diags || []) };
}

/** Typed parts (op-amp, diode, ...) that name a vendor model from the project (p.model + p.lib) get the live-view
 *  values fitted from the catalog model of that name, so the live view behaves like it; Simulate keeps using the
 *  project's model file. Values the importer set from the project's simulation fields win. */
async function applyCatalogFits(doc: any, report: ImportResult['report']) {
  const parts: any[] = [];
  const walk = (d: any) => { for (const p of d?.parts || []) parts.push(p); for (const sh of d?.sheets || []) walk(sh.doc); };
  walk(doc);
  const todo = parts.filter(p => p.type !== 'subckt' && typeof p.p?.model === 'string' && p.p.model && p.p.lib && !p.p.modelId);
  if (!todo.length) return;
  const { fitByMpn } = await import('../panels/library/catalog');
  const notes: string[] = [];
  for (const p of todo) {
    const hit = await fitByMpn(p.type, p.p.model);
    if (!hit) continue;
    p.p = { ...hit.fit.params, ...p.p };
    notes.push(`${p.id} (${p.p.model})`);
  }
  if (notes.length) {
    const warnings = Array.isArray(report.warnings) ? report.warnings : (report.warnings = []);
    warnings.push({ severity: 'info', code: 'I_MODEL_FIT', message: `Live view uses the values fitted from the catalog model of the same name for ${notes.join(', ')}. Simulate uses the project's model files.`, parts: todo.filter(p => notes.some(n => n.startsWith(p.id + ' '))).map(p => p.id) });
  }
}

export default importFile;
