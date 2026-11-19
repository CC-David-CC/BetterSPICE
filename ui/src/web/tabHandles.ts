// Which open tab is bound to which file on disk (the hosted web app, Chromium). A tab opened with the Open picker or saved
// with the Save picker holds the file's handle: Save writes back to it. State/session.ts reads this to keep the binding across
// a reload. No imports: also loaded directly by node in tests.

export interface TabHandle {
  /** the id of the stored record (web/handleStore.ts) */
  id: string;
  /** the FileSystemFileHandle */
  handle: any;
  /** the file's name, the tab's path while the binding holds */
  name: string;
  /** lastModified (ms) of the file as this tab last read or wrote it; 0 = not read yet */
  mtime: number;
  /** the size in bytes at that moment */
  size: number;
}

const bound = new Map<number, TabHandle>();

export const handleOfTab = (tab: number): TabHandle | undefined => bound.get(tab);
/** The stored record's id for a tab (kept in the session), or undefined. */
export const handleIdOfTab = (tab: number): string | undefined => bound.get(tab)?.id;
export function bindTab(tab: number, h: TabHandle) { bound.set(tab, h); }
export function unbindTab(tab: number) { bound.delete(tab); }
export const boundTabs = (): number[] => [...bound.keys()];
