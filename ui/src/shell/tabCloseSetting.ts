// File > Close tabs without asking to save: a bulk close from the tab menu skips the unsaved-changes question.
import { signal } from '@preact/signals';
import { rememberPref } from '@/state/ui';

/** Off by default. Remembered with the other preferences. */
export const closeWithoutAsking = signal(false);
rememberPref('closeWithoutAsking', closeWithoutAsking, v => typeof v === 'boolean');
