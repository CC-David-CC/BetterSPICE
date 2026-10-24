// File helpers: a download in the browser, the native Save dialog in the desktop app (a webview download has nowhere to go).
import * as D from '@/agent/desktop';
export function downloadText(name: string, text: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** One CSV field (RFC 4180): quoted when it holds a comma, quote or line break (net names like V(N@13,36) do). */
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
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}
