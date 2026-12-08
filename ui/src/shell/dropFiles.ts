// Files dropped on the window (desktop and browser): circuits open in a new tab, parts and symbols go to My parts,
// KiCad / EasyEDA Pro / LTspice / Multisim files and SPICE netlists are imported (the same flow as File > Import). The window keeps HTML5 drag and drop
// (tauri.conf.json dragDropEnabled: false) so library drags onto the canvas keep working; a dropped file therefore
// arrives without its path and opens as an unsaved copy. Several files dropped together (or a folder) with a schematic are one import: the
// others (.asy, .lib, sub-sheets) go along as its neighbours.
import { openDoc } from './adapters';
import { logActivity, plainFileError, showToast, whileBusy } from '@/state/ui';
import * as C from '@/state/circuit';

const IMPORTS = /\.(kicad_sch|kicad_pro|schdoc|prjpcb|zip|epro2?|eprj2?|asc|ms1[0-4]|cir|net|sp|spi|spice|ckt|cki)$/i;

export function acceptsFiles(e: DragEvent): boolean {
  return !!e.dataTransfer?.types.includes('Files');
}

/** Neighbours of a schematic that are not circuits themselves: LTspice .asy parts, SPICE model files, symbol libraries. */
const COMPANIONS = /\.(asy|lib|sub|mod|inc|sym|kicad_sym|kicad_pcb)$/i;

function readEntries(dir: any): Promise<any[]> {
  return new Promise(res => {
    const r = dir.createReader(); const all: any[] = [];
    const next = () => r.readEntries((b: any[]) => { if (b.length) { all.push(...b); next(); } else res(all); }, () => res(all));
    next();
  });
}
async function entryFiles(e: any, depth = 0): Promise<File[]> {
  if (!e || depth > 4) return [];
  if (e.isFile) return new Promise(res => e.file((f: File) => res([f]), () => res([])));
  if (!e.isDirectory) return [];
  const out: File[] = [];
  for (const c of await readEntries(e)) out.push(...await entryFiles(c, depth + 1));
  return out;
}

/** The files of a drop; a dropped folder gives the files inside it (browsers that cannot read folders give the plain list). */
export async function filesOfDrop(dt: DataTransfer | null): Promise<File[]> {
  if (!dt) return [];
  const items = [...(dt.items ?? [])];
  // the entries must be taken while the drop event is still running
  const entries = items.map(i => (i.kind === 'file' ? (i as any).webkitGetAsEntry?.() : null));
  if (!entries.some(e => e?.isDirectory)) return [...dt.files];
  const out: File[] = [];
  for (const e of entries) if (e) out.push(...await entryFiles(e));
  return out.length ? out : [...dt.files];
}

export async function openDropped(dt: DataTransfer | null) { return openDroppedFiles(await filesOfDrop(dt)); }

export async function openDroppedFiles(all: File[]) {
  // a schematic dropped with its .asy / .lib files (or a folder) is one import: the others are its neighbours
  let files = all;
  const set = all.length > 1 && all.some(f => COMPANIONS.test(f.name)) ? (await import('@/import/index')).chooseRoot(all.filter(f => !/\.(bsc|json|bspart|bssym)$/i.test(f.name))) : null;
  if (set) files = [set.root];
  for (const f of files) {
    try {
      if (/\.(bsc|json)$/i.test(f.name)) {
        const text = await f.text();
        const j = C.parseDocJson(text);
        // a file of many megabytes takes seconds to open: a busy note with a spinner (HX4-16)
        const open = () => openDoc(j, f.name, { newTab: true });
        const ok = text.length >= 1_500_000 ? await whileBusy(`Opening ${f.name} (${(text.length / 1e6).toFixed(1)} MB)…`, open) : open();
        if (!ok) throw new Error('not a BetterSPICE circuit. See Diagnostics');
        // a dropped file arrives without its folder, so a sheet kept in a file of its own cannot be found (D42)
        if (Array.isArray(j?.sheets) && j.sheets.some((x: { file?: unknown; doc?: unknown }) => x && x.file && !x.doc)) showToast(`${f.name} uses sheet files, which a drop cannot find. Open it with File > Open to keep them.`, 7000, { kind: 'warn' });
        logActivity('user', `Opened ${f.name} (dropped)`);
      } else if (/\.(bspart|bssym)$/i.test(f.name)) {
        const L = await import('@/editor/userlib');
        const j = JSON.parse(await f.text());
        const it = /\.bssym$/i.test(f.name) ? await L.saveUserSymbol(j) : await L.saveUserPart(j);
        showToast(`Added ${it.name} to My parts`, 2400, { kind: 'ok' });
      } else if (IMPORTS.test(f.name)) {
        const { importFile } = await import('@/import/index');
        // the same flow as File > Import: one import at a time, the report kept for File > Import report…
        const { finishImport, importing } = await import('@/panels/import/importer');
        if (importing.peek()) { showToast(`Still importing ${importing.peek()}…`); continue; }
        importing.value = f.name;
        try { finishImport(f.name, await importFile(f, {}, set?.extra ?? []), ` (dropped${set?.extra.length ? ` with ${set.extra.length} more file${set.extra.length === 1 ? '' : 's'}` : ''})`, set?.note); } finally { importing.value = null; }
      } else {
        showToast(`${f.name}: BetterSPICE opens .bsc circuits, .bspart / .bssym parts, KiCad / EasyEDA Pro / LTspice (.asc) / Altium (.SchDoc, .PrjPcb) / Multisim (.ms14) files and SPICE netlists (.cir, .net, .sp).`, 5000, { kind: 'warn' });
      }
    } catch (e) {
      showToast(`Could not open ${f.name}: ${plainFileError(e)}`, 6000, { kind: 'error' });
    }
  }
}
