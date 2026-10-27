// Files dropped on the window (desktop and browser): circuits open in a new tab, parts and symbols go to My parts,
// KiCad / EasyEDA Pro files are imported (the same flow as File > Import). The window keeps HTML5 drag and drop
// (tauri.conf.json dragDropEnabled: false) so library drags onto the canvas keep working; a dropped file therefore
// arrives without its path and opens as an unsaved copy.
import { openDoc } from './adapters';
import { logActivity, openDialog, showToast } from '@/state/ui';

const IMPORTS = /\.(kicad_sch|kicad_pro|zip|epro2?|eprj)$/i;

export function acceptsFiles(e: DragEvent): boolean {
  return !!e.dataTransfer?.types.includes('Files');
}

export async function openDroppedFiles(files: File[]) {
  for (const f of files) {
    try {
      if (/\.(bsc|json)$/i.test(f.name)) {
        if (!openDoc(JSON.parse(await f.text()), f.name, { newTab: true })) throw new Error('not a BetterSPICE circuit; see Diagnostics');
        logActivity('user', `Opened ${f.name} (dropped)`);
      } else if (/\.(bspart|bssym)$/i.test(f.name)) {
        const L = await import('@/editor/userlib');
        const j = JSON.parse(await f.text());
        const it = /\.bssym$/i.test(f.name) ? await L.saveUserSymbol(j) : await L.saveUserPart(j);
        showToast(`Added ${it.name} to My parts`, 2400, { kind: 'ok' });
      } else if (IMPORTS.test(f.name)) {
        const { importFile } = await import('@/import/index');
        const { importReport, noSourceHint } = await import('@/panels/import/importer');
        const r = await importFile(f);
        if (!openDoc(r.doc, undefined, { newTab: true })) throw new Error('the converted circuit did not open; see Diagnostics');
        importReport.value = { file: f.name, report: (r.report ?? {}) as Record<string, unknown> };
        noSourceHint(r.doc);
        logActivity('user', `Imported ${f.name} (dropped)`);
        openDialog('import');
      } else {
        showToast(`${f.name}: BetterSPICE opens .bsc circuits, .bspart / .bssym parts and KiCad / EasyEDA Pro files.`, 5000, { kind: 'warn' });
      }
    } catch (e) {
      showToast(`Could not open ${f.name}: ${e instanceof Error ? e.message : String(e)}`, 6000, { kind: 'error' });
    }
  }
}
