// Editor-level signals shared with the shell.
import { signal } from '@preact/signals';

/** Set false when the shell handles hotkeys itself (dialogs, menus). */
export const hotkeysEnabled = signal(true);
/** Requests from the canvas to the shell: 'power-blocks' (B pressed), 'edit' (Properties), 'model' (open the model dialog). */
export const uiRequest = signal<{ kind: 'power-blocks' | 'edit' | 'label-name' | 'model'; id?: string; tab?: string; t: number } | null>(null);

const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
/** Reduced motion: static direction arrows on wires instead of moving current dots.
 *  Follows prefers-reduced-motion; the shell may set it from a setting (setting wins once set). */
export const reducedMotion = signal(!!mq?.matches);
let overridden = false;
export function setReducedMotion(on: boolean | null) { overridden = on !== null; reducedMotion.value = on === null ? !!mq?.matches : on; }
mq?.addEventListener?.('change', e => { if (!overridden) reducedMotion.value = e.matches; });
