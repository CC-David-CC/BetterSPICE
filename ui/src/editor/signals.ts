// Editor-level signals shared with the shell.
import { signal } from '@preact/signals';

/** "Pick on schematic" from the analysis setup is waiting for a click: plain canvas clicks pick (elsewhere in Split
 *  view a trace takes Alt+click). Set by panels/analysis/state.ts. */
export const pickOnSchematic = signal(false);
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

/** Current-dot speed multiplier: 1 = default. Higher values make small currents visible
 *  (large currents then saturate at the per-frame cap), lower values calm down high-current sections. Per viewer. */
const CS_KEY = 'bs.currentSpeed';
function loadCs(): number { try { const v = Number(localStorage.getItem(CS_KEY)); return v > 0 && isFinite(v) ? v : 1; } catch { return 1; } }
export const currentSpeed = signal(loadCs());
export function setCurrentSpeed(v: number) {
  const x = Math.max(1e-3, Math.min(1e3, v));
  currentSpeed.value = x;
  try { localStorage.setItem(CS_KEY, String(x)); } catch { /* storage unavailable: session only */ }
}
