// File -> Import (KiCad / EasyEDA Pro). Calls importFile from '@/import' (AG8) when that module exists.
// Expected shape (tolerant): importFile(file: File) -> { doc | bsc, name?, report?: { matched?: [], unmatched?: [], pinMaps?: [], warnings?: [] } }
import { signal } from '@preact/signals';
import { openDialog, showToast, logActivity } from '@/state/ui';
import { openDoc } from '@/shell/adapters';
import { pickFile } from '@/shell/files';
/** File types bs-import reads (same list as IMPORT_ACCEPT in @/import; no LTspice reader exists). */
const IMPORT_ACCEPT = '.kicad_sch,.kicad_pro,.epro,.epro2,.eprj,.zip';

const mod = import.meta.glob('../../import/index.ts');
export const importReport = signal<{ file: string; report: Record<string, unknown> } | null>(null);
export function importAvailable() { return Object.keys(mod).length > 0; }

export async function runImport() {
  const key = Object.keys(mod)[0];
  if (!key) { showToast('Import is not in this build yet (KiCad / EasyEDA Pro importer, @/import).'); return; }
  const f = await pickFile(IMPORT_ACCEPT);
  if (!f) return;
  try {
    const m = (await mod[key]()) as { importFile?: (file: File) => Promise<any> };
    if (typeof m.importFile !== 'function') throw new Error('@/import has no importFile export');
    const r = await m.importFile(f);
    const d = r?.doc ?? r?.bsc ?? r;
    const name = (r?.name ?? f.name.replace(/\.[^.]+$/, '')) + '.bsc';
    if (!openDoc(d, name, { newTab: true })) throw new Error('the converted circuit did not open; see Diagnostics');
    importReport.value = { file: f.name, report: r?.report ?? {} };
    logActivity('user', `Imported ${f.name}`);
    openDialog('import');
  } catch (e) {
    showToast(`Import of ${f.name} failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
