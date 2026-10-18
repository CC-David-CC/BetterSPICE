// Editor-level signals shared with the shell.
import { signal } from '@preact/signals';

/** Set false when the shell handles hotkeys itself (dialogs, menus). */
export const hotkeysEnabled = signal(true);
/** Requests from the canvas to the shell: 'power-blocks' (B pressed), 'edit' (Properties), 'model' (open the model dialog). */
export const uiRequest = signal<{ kind: 'power-blocks' | 'edit' | 'label-name' | 'model'; id?: string; tab?: string; t: number } | null>(null);
