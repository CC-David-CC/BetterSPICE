// Open / save .bsc. Desktop (Tauri): native dialogs through the app's commands (open_file, save_file — src-tauri/src/commands.rs).
// Browser: file input + download. Errors become E_FILE diagnostics through circuit.openDoc / docDiags; nothing is swallowed.
import * as C from '../state/circuit';

const FILTERS = [{ name: 'BetterSPICE circuit', extensions: ['bsc', 'json'] }];

export function isDesktop(): boolean {
  return typeof window !== 'undefined' && !!((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__);
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

function pick(accept: string): Promise<File | null> {
  return new Promise(resolve => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = () => resolve(i.files?.[0] ?? null);
    // resolves null if the dialog is dismissed and focus returns
    window.addEventListener('focus', () => setTimeout(() => { if (!i.files?.length) resolve(null); }, 600), { once: true });
    i.click();
  });
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fileError(action: string, e: unknown) {
  C.docDiags.value = [...C.docDiags.peek(), {
    severity: 'error', code: 'E_FILE', message: `${action} failed: ${e instanceof Error ? e.message : String(e)}`,
    fix: 'Check the path and permissions, then try again.', parts: [], at: [], time: null, source: 'editor',
  }];
}

/** Show an Open dialog and load the chosen .bsc. Resolves true when a circuit was opened. */
export async function openFile(): Promise<boolean> {
  try {
    if (isDesktop()) {
      const r = await invoke<{ path: string; text: string } | null>('open_file', { title: 'Open circuit', filters: FILTERS });
      if (!r) return false;
      return C.openDoc(r.text, r.path);
    }
    const f = await pick('.bsc,.json,application/json');
    if (!f) return false;
    return C.openDoc(await f.text(), f.name);
  } catch (e) { fileError('Open', e); return false; }
}

/** Save to the current path (desktop), or show Save As / download. Resolves the saved path or name, null on cancel. */
export async function saveFile(saveAs = false): Promise<string | null> {
  const text = C.serialize();
  const name = (C.filePath.peek() || `${C.doc.peek().name || 'circuit'}.bsc`).split(/[\\/]/).pop()!;
  try {
    if (isDesktop()) {
      const path = await invoke<string | null>('save_file', { text, path: saveAs ? undefined : C.filePath.peek() ?? undefined, suggestedName: name, filters: FILTERS });
      if (path) C.markSaved(path);
      return path;
    }
    download(/\.bsc$/i.test(name) ? name : name + '.bsc', text);
    C.markSaved(name);
    return name;
  } catch (e) { fileError('Save', e); return null; }
}
export const saveFileAs = () => saveFile(true);
