// File helpers: a download in the browser, the native Save dialog in the desktop app (a webview download has nowhere to go).
import * as D from '@/agent/desktop';
import { bigDownloadNote } from '@/web/support';
export function downloadText(name: string, text: string, type = 'application/json') {
  const blob = new Blob([text], { type });
  warnBig(blob.size);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** One CSV field (RFC 4180): quoted when it holds a comma, quote or line break (net names like V(N@13,36) do). */
/** A download of 100 MB or more is built in memory first: say so (a browser that can write the file straight to disk does that instead). */
function warnBig(bytes: number) {
  const note = bigDownloadNote(bytes);
  if (note) void import('@/state/ui').then(m => m.showToast(note, 10000, { kind: 'warn' }));
}

export function csvField(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise(resolve => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = () => resolve(i.files?.[0] ?? null);
    i.click();
  });
}

/** Save a file the user asked for: the Save dialog in the desktop app, a download in the browser. Resolves the saved path
 *  or name, or null when the user cancelled the dialog. Text and binary (Blob) content both work. */
export async function saveUserFile(name: string, data: Blob | string, filter: D.FileFilter): Promise<string | null> {
  const blob = typeof data === 'string' ? new Blob([data], { type: 'application/octet-stream' }) : data;
  if (D.isDesktop()) {
    if (typeof data === 'string') return D.saveFile(data, null, name, [filter]);
    const b64 = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
    return D.saveBytes(b64, name, [filter], `Save ${filter.name}`);
  }
  warnBig(blob.size);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}
