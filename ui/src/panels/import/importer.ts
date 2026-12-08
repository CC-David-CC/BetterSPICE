// File -> Import (KiCad / EasyEDA Pro / LTspice / Multisim / SPICE netlist). Calls importFile from '@/import' (AG8) when that module exists.
// Expected shape (tolerant): importFile(file: File) -> { doc | bsc, name?, report?: { matched?: [], unmatched?: [], pinMaps?: [], warnings?: [] } }
import { signal } from '@preact/signals';
import { openDialog, showToast, logActivity, toasts, dismissToast } from '@/state/ui';
import { register } from '@/shell/commands';
import { openDoc } from '@/shell/adapters';
import * as C from '@/state/circuit';
import { isDesktop } from '@/agent/desktop';
/** File types bs-import reads (same list as IMPORT_ACCEPT in @/import and bs_import::IMPORT_EXTS). */
const IMPORT_ACCEPT = '.kicad_sch,.kicad_pro,.asc,.schdoc,.prjpcb,.epro,.epro2,.eprj,.eprj2,.zip,.ms10,.ms11,.ms12,.ms13,.ms14,.cir,.net,.sp,.spi,.spice,.ckt,.cki';

/** The browser's file picker with several files allowed: a schematic goes in together with its .asy / .lib files. */
function pickFiles(accept: string): Promise<File[]> {
  return new Promise(resolve => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept + ',.asy,.lib,.sub,.mod,.inc,.sym,.kicad_sym,.kicad_pcb'; i.multiple = true;
    i.setAttribute('data-testid', 'import-file-input');
    i.style.display = 'none';
    document.body.appendChild(i);
    const done = (fs: File[]) => { i.remove(); resolve(fs); };
    i.onchange = () => done([...(i.files ?? [])]);
    i.oncancel = () => done([]);
    i.click();
  });
}
/** What the picker says while it is open (web): the schematic goes in with its neighbours. */
export const PICK_HINT = 'Pick the schematic together with its .asy and .lib files, or a .zip of the folder.';

const mod = import.meta.glob('../../import/index.ts');
export const importReport = signal<{ file: string; report: Record<string, unknown> } | null>(null);
/** The import report of each tab opened by an import this session (File → Import report… shows it again). */
const reports = new Map<number, { file: string; report: Record<string, unknown> }>();
/** File name of the import in progress (a big board takes seconds): a second import waits for it. */
export const importing = signal<string | null>(null);
register('file.importReport', 'Import report…', undefined, () => {
  const r = reports.get(C.activeDoc.peek());
  if (r) { importReport.value = r; openDialog('import'); }
}, 'File/Import report', { group: 2, after: 'file.import', enabled: () => reports.has(C.activeDoc.peek()), disabledHint: 'This circuit was not imported in this session.' });
export function importAvailable() { return Object.keys(mod).length > 0; }

/** Device types that drive a circuit (a board with none runs live at 0 V everywhere). */
const SOURCES = new Set(['vdc', 'vsin', 'vpulse', 'vpwl', 'vfunc', 'vsquare', 'idc', 'isin', 'ifunc', 'battery', 'solar']);
/** After an import: a board without any source gets a warning that says so and how to fix it. */
export function noSourceHint(d: any) {
  const parts: any[] = [];
  const walk = (x: any, depth: number) => { if (!x || depth > 8) return; parts.push(...(x.parts ?? [])); for (const sh of x.sheets ?? []) walk(sh?.doc, depth + 1); };
  walk(d, 0);
  if (!parts.length || parts.some(p => SOURCES.has(p?.type))) return;
  const msg = 'This imported circuit has no supply or signal source, so every voltage and current is 0. Schematics usually show supplies as power flags only.';
  C.docDiags.value = [...C.docDiags.peek().filter(x => x.code !== 'W_NO_SOURCE'),
    { severity: 'warning', code: 'W_NO_SOURCE', message: msg, fix: 'Place a DC source (V) on the supply net, e.g. between +3V3 and GND, or import with supplies added for rails named like a voltage.', parts: [], at: [], time: null, source: 'editor' }];
  showToast('No supply in the imported circuit: add a DC source (see Diagnostics)');
}

/** Open an importer result in a new tab with its report (File > Import and files dropped on the window alike). */
export function finishImport(file: string, r: any, how = '', note?: string) {
  const d = r?.doc ?? r?.bsc ?? r;
  // a junk or unsupported file converts to an empty circuit: say so instead of opening a blank tab as if it had worked
  if (d && typeof d === 'object' && !(d.parts?.length || d.wires?.length || d.labels?.length || d.sheets?.length || d.power?.length)) {
    const w0 = Array.isArray(r?.report?.warnings) ? r.report.warnings[0] : undefined;
    // a warning is a diagnostic ({ message, fix, ... }) from the importers, a bare string from older ones
    const why = w0 ? ` ${typeof w0 === 'string' ? w0 : String(w0.message ?? '')}`.trimEnd() : '';
    throw new Error(`${file} gave nothing to import: no parts or wires that BetterSPICE could read. Is it a schematic file of that type?${why}`);
  }
  // no path: the circuit is not on disk yet (Save asks where; the tab is named after the document)
  if (!openDoc(d, undefined, { newTab: true })) throw new Error('the converted circuit did not open. See Diagnostics');
  importReport.value = { file, report: r?.report ?? {} };
  reports.set(C.activeDoc.peek(), importReport.value);
  noSourceHint(d);
  logActivity('user', `Imported ${file}${how}`);
  openDialog('import');
  if (note) showToast(note, 7000, { kind: 'info' });
}

export async function runImport() {
  const key = Object.keys(mod)[0];
  if (!key) { showToast('Import is not in this build yet (KiCad / EasyEDA Pro importer, @/import).'); return; }
  const m = (await mod[key]()) as { chooseRoot: (files: File[]) => { root: File; extra: File[]; note?: string } | null; importFile?: (file: File | { name: string; bytes: number[]; path?: string }, options?: object, extra?: File[]) => Promise<any>; pickImportFile?: () => Promise<string | null> };
  // desktop: picked by path, so sub-sheets next to the file and the schematic of a .kicad_pro are found
  const chooseRoot = m.chooseRoot;
  const path = isDesktop() && m.pickImportFile ? await m.pickImportFile() : undefined;
  if (path === null) return;
  let f: File | { name: string; bytes: number[]; path?: string };
  let extra: File[] = [];
  let note: string | undefined;
  if (path) f = { name: path.split(/[\\/]/).pop()!, bytes: [], path };
  else {
    showToast(PICK_HINT, 20000, { kind: 'info' });
    const hint = toasts.peek()[toasts.peek().length - 1]?.id;
    const picked = await pickFiles(IMPORT_ACCEPT);
    if (hint !== undefined) dismissToast(hint);
    if (!picked.length) return;
    const set = chooseRoot(picked);
    if (!set) { showToast(`${picked[0].name} is not a schematic BetterSPICE imports. Pick the schematic together with its .asy and .lib files, or a .zip of the folder.`, 6000, { kind: 'warn' }); return; }
    f = set.root; extra = set.extra; note = set.note;
  }
  if (importing.peek()) { showToast(`Still importing ${importing.peek()}…`); return; }
  // busy notice while the importer runs (a big board takes seconds), gone when it is done
  // no timer ends it: it stays while the importer runs, however long (a 120 s timer took the busy sign off a long import)
  showToast(`Importing ${f.name}…`, 6 * 3600 * 1000, { kind: 'info' });
  const busy = toasts.peek()[toasts.peek().length - 1]?.id;
  importing.value = f.name;
  try {
    if (typeof m.importFile !== 'function') throw new Error('@/import has no importFile export');
    const r = await m.importFile(f, {}, extra);
    if (busy !== undefined) dismissToast(busy);
    finishImport(f.name, r, extra.length ? ` with ${extra.length} more file${extra.length === 1 ? '' : 's'}` : '', note);
  } catch (e) {
    if (busy !== undefined) dismissToast(busy);
    showToast(`Import of ${f.name} failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally { importing.value = null; if (busy !== undefined) dismissToast(busy); }
}
