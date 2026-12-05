// What the hosted web app can do with files, decided from the browser (no imports beyond mode.ts, so file.ts and the
// Analysis view can ask it without pulling the web file code into the desktop build).
import { IS_WEB_APP } from './mode';

/** The hosted web app in a browser with the File System Access API (Chromium: Chrome, Edge, Opera, Brave): Open keeps the
 *  file, Save writes it back, Save As and big exports use the native pickers. Firefox and Safari answer false. */
export function fsaAvailable(): boolean {
  return import.meta.env.MODE !== 'webos' && IS_WEB_APP && typeof window !== 'undefined'
    && typeof (window as any).showOpenFilePicker === 'function' && typeof (window as any).showSaveFilePicker === 'function';
}

/** Files at or above this many bytes get a warning when they can only be a download (a browser that cannot write a file
 *  straight to disk builds the whole file in memory first). */
export const BIG_DOWNLOAD = 100 * 1000 * 1000;

/** The sentence for a download of `bytes` (null when small enough). */
export function bigDownloadNote(bytes: number): string | null {
  if (!(bytes >= BIG_DOWNLOAD)) return null;
  return `This file is ${Math.round(bytes / 1e6).toLocaleString('en-US')} MB and is built in memory before it downloads, which can fail in this browser. Chrome and Edge write big files straight to disk.`;
}

/** What Save wrote last: 'place' (back to the file) or 'download' (a copy), null before the first save. The Save command words
 *  its message from it. */
let lastHow: 'place' | 'download' | null = null;
export const lastSave = () => lastHow;
export const setLastSave = (h: 'place' | 'download') => { lastHow = h; };
