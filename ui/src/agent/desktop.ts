// Typed wrappers over the desktop app's Tauri commands (src-tauri/src/commands.rs). Owned by AG2.
// Every function works in the browser too: it rejects with an exact message instead of crashing.
import type { Diag } from '../engine/types';

export interface OpenedFile { path: string; text: string }
export interface ExampleInfo { path: string; file: string; name: string; category: string; description: string }
export interface FileFilter { name: string; extensions: string[] }

/** True inside the Tauri desktop window. */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isDesktop()) throw new Error(`"${cmd}" needs the BetterSPICE desktop app; this page runs in a plain browser.`);
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

/** Native Open dialog. Resolves null when the user cancels. */
export const openFile = (title?: string, filters?: FileFilter[]) => call<OpenedFile | null>('open_file', { title, filters });
/** Write to `path`, or show the Save dialog when `path` is omitted. Resolves the path, or null on cancel. */
export const saveFile = (text: string, path?: string | null, suggestedName?: string, filters?: FileFilter[]) =>
  call<string | null>('save_file', { text, path: path ?? undefined, suggestedName, filters });
export const readText = (path: string) => call<string>('read_text', { path });
export const writeText = (path: string, text: string) => call<void>('write_text', { path, text });
export const listExamples = () => call<ExampleInfo[]>('list_examples');

/** Native engine on a worker thread. analysis: op | tran | ac | dc. Rejects with Diag[] (engine diagnostics). */
export async function simulate(json: string, analysis: string, params: Record<string, unknown> = {}): Promise<any> {
  try {
    return await call<any>('simulate', { json, analysis, params });
  } catch (e) {
    throw normalizeDiags(e);
  }
}
export const validate = (json: string) => call<Diag[]>('validate', { json }).then(d => normalizeDiags(d));

/** Watch the open file; `cb` runs with the new text on every external write (agent, editor, git). */
export async function watchFile(path: string, cb: (text: string, path: string) => void): Promise<() => void> {
  await call<void>('watch_file', { path });
  const { listen } = await import('@tauri-apps/api/event');
  const un = await listen<{ path: string; text: string }>('file://changed', ev => cb(ev.payload.text, ev.payload.path));
  return () => { un(); call('unwatch_file').catch(() => {}); };
}

/** Engine Diag JSON (severity "Error" | "Warning") -> UI Diag. Accepts a thrown string / array / object. */
export function normalizeDiags(e: unknown): Diag[] {
  let v: any = e;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return [{ severity: 'error', code: 'E_DESKTOP', message: v, fix: 'See the message.', parts: [], at: [], time: null, source: 'native' }]; }
  }
  if (v instanceof Error) return [{ severity: 'error', code: 'E_DESKTOP', message: v.message, fix: 'See the message.', parts: [], at: [], time: null, source: 'native' }];
  const arr = Array.isArray(v) ? v : Array.isArray(v?.diags) ? v.diags : v ? [v] : [];
  return arr.map((x: any) => ({
    severity: String(x.severity || 'error').toLowerCase() === 'warning' ? 'warning' : 'error',
    code: String(x.code || 'E_ENGINE'),
    message: String(x.message ?? x),
    fix: String(x.fix || ''),
    parts: Array.isArray(x.parts) ? x.parts.map(String) : [],
    at: Array.isArray(x.at) ? x.at : [],
    time: typeof x.time === 'number' ? x.time : null,
    source: 'native',
  }));
}
