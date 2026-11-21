// The start-up question after a run that ended without closing (state/autosave.ts asks it, shell/CrashPrompt.tsx shows it).
import { signal } from '@preact/signals';

export type CrashChoice = 'reopen' | 'fresh';
export interface CrashAsk { titles: string[]; when: string; answer: (c: CrashChoice) => void }

/** The open question, or null. */
export const crashAsk = signal<CrashAsk | null>(null);

/** Show the question and wait for the answer. */
export function askAfterCrash(titles: string[], when: string): Promise<CrashChoice> {
  return new Promise(res => {
    crashAsk.value = { titles, when, answer: c => { crashAsk.value = null; res(c); } };
  });
}
