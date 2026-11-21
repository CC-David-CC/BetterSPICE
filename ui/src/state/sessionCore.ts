// Start-up session restore, the pure part (no browser, no signals): what is kept about every open tab, and what a
// restart does with it. state/session.ts does the storage and the opening.
//
// A tab is kept in one of two ways:
//   'file'  a saved circuit on disk (an absolute path) with no unsaved edits: only the path is kept, the restart reads
//           the file again, so edits made outside the app show up and a deleted file is skipped with a note;
//   'copy'  everything else (an example, a new circuit that was never saved, a file with unsaved edits, a browser file
//           that only has a name): the document text itself, so nothing is lost.

export interface SessionTab {
  kind: 'file' | 'copy';
  title: string;
  path: string | null;
  /** unsaved edits: the tab reopens marked unsaved */
  dirty: boolean;
  /** an opened example that was not saved (reads "example" until it is saved) */
  example?: boolean;
  /** document text ('copy' tabs, and 'file' tabs with unsaved edits) */
  text?: string;
  sheetFiles?: string[];
  /** unsaved file tabs: hash of the file as last loaded or saved, to tell at the next start whether it changed meanwhile */
  base?: string;
  /** the hosted web app: the id of the file handle the tab is bound to (web/handleStore.ts), so Save still writes back after a reload */
  handle?: string;
}
export interface Session {
  v: 1; time: number; active: number; tabs: SessionTab[];
  /** the browser tab (state/tabs.ts id) that wrote it: its autosave copy holds the same unsaved circuits. Copies other
   *  tabs left behind are reopened beside the session (state/autosave.ts recoverAutosave) */
  tab?: string;
}

/** A tab as the document store reports it. */
export interface OpenTab { title: string; path: string | null; dirty: boolean; example?: boolean; text: string; sheetFiles?: string[]; handle?: string; base?: string }

/** C:\x, C:/x, \\server\x and /x are places on disk; a bare "name.bsc" (a browser file) is not. */
export const isAbsolutePath = (p: string | null): p is string => !!p && /^([a-zA-Z]:[\\/]|[\\/])/.test(p);

/** Keep the open tabs in order. `active` is the index of the shown tab. */
export function buildSession(tabs: OpenTab[], active: number, time = Date.now()): Session {
  return {
    v: 1, time, active: Math.min(Math.max(active, 0), Math.max(tabs.length - 1, 0)),
    tabs: tabs.map((t): SessionTab => {
      const file = isAbsolutePath(t.path);
      if (file && !t.dirty) return { kind: 'file', title: t.title, path: t.path, dirty: false };
      return {
        kind: file ? 'file' : 'copy', title: t.title, path: t.path, dirty: t.dirty, ...(t.example ? { example: true } : {}),
        text: t.text, ...(t.sheetFiles?.length ? { sheetFiles: t.sheetFiles } : {}), ...(t.handle ? { handle: t.handle } : {}), ...(t.base ? { base: t.base } : {}),
      };
    }),
  };
}

/** Read a stored session; anything that is not one (older or damaged storage) is nothing to restore. */
export function parseSession(raw: string | null | undefined): Session | null {
  if (!raw) return null;
  let s: unknown;
  try { s = JSON.parse(raw); } catch { return null; }
  const o = s as Partial<Session> | null;
  if (!o || o.v !== 1 || !Array.isArray(o.tabs)) return null;
  const tabs = o.tabs.filter((t): t is SessionTab => !!t && (t.kind === 'file' || t.kind === 'copy') && typeof t.title === 'string'
    && (t.kind === 'file' ? typeof t.path === 'string' : typeof t.text === 'string'));
  if (!tabs.length) return null;
  const idx = typeof o.active === 'number' && o.active >= 0 && o.active < o.tabs.length ? o.tabs[o.active] : undefined;
  return { v: 1, time: typeof o.time === 'number' ? o.time : 0, active: Math.max(0, tabs.indexOf(idx as SessionTab)), tabs, ...(typeof o.tab === 'string' && o.tab ? { tab: o.tab } : {}) };
}

/** The tabs to reopen. After "Don't save" on close (`discarded`) the unsaved edits are gone on purpose: a file comes
 *  back as it is on disk and a never-saved circuit or example is not brought back at all. */
export function planRestore(s: Session, discarded: boolean): { tabs: SessionTab[]; active: number } {
  const keep: SessionTab[] = [];
  let active = 0;
  s.tabs.forEach((t, i) => {
    let u: SessionTab | null = t;
    if (discarded && t.dirty) u = isAbsolutePath(t.path) ? { kind: 'file', title: t.title, path: t.path, dirty: false } : null;
    if (!u) return;
    if (i <= s.active) active = keep.length;
    keep.push(u);
  });
  return { tabs: keep, active: Math.min(active, Math.max(keep.length - 1, 0)) };
}

/** Short note for a file that could not be reopened. */
export function skippedNote(skipped: { title: string; why: string }[]): string {
  if (!skipped.length) return '';
  const names = skipped.map(s => s.title).join(', ');
  return skipped.length === 1
    ? `${names} was not reopened: ${skipped[0].why}.`
    : `${skipped.length} files were not reopened (${names}): they are missing or unreadable.`;
}

/** Short note for the unsaved circuits a start reopened (what a crash or a forced close left), `when` the time they were
 *  kept. USER_GUIDE: "the next start reopens those circuits in their own tabs, marked unsaved, and says so". */
export function reopenedNote(unsaved: number, when: string): string {
  if (!(unsaved > 0)) return '';
  return `Reopened ${unsaved} unsaved circuit${unsaved > 1 ? 's' : ''} from ${when}. Save to keep ${unsaved > 1 ? 'them' : 'it'}.`;
}
