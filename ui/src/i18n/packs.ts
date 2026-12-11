// Language packs: the list of installed packs and the one in use (G2). The pack loader (G1) fills `installedPacks` from the
// packs folder and sets `packsFolder` with a function that opens that folder; until then English is the one pack.
import { signal } from '@preact/signals';

export interface LangPack {
  id: string;          // file name without .json, e.g. 'en', 'zh-Hans'
  file: string;        // e.g. 'en.json'
  native: string;      // name in its own script
  english: string;     // name in English
  done: number;        // texts present
  total: number;       // texts in en.json
  by: string;
  ver: string;
}

/** Text count of en.json; 0 until the loader reads the real file. */
export const ENGLISH: LangPack = { id: 'en', file: 'en.json', native: 'English', english: 'English (baseline)', done: 0, total: 0, by: 'BetterSPICE', ver: '' };

export const installedPacks = signal<LangPack[]>([ENGLISH]);
export const activePack = signal<string>('en');

/** Set by the loader: opens the packs folder in the system file manager. Null while there is no loader. */
export const packsFolder = signal<null | (() => void | Promise<void>)>(null);

/** Switch language. The loader listens to `activePack` and applies the pack; English needs nothing. */
export function usePack(id: string) {
  if (installedPacks.peek().some(p => p.id === id)) activePack.value = id;
}
