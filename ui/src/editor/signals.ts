// Editor-level signals shared with the shell.
import { signal } from '@preact/signals';

/** "Pick on schematic" from the analysis setup is waiting for a click: plain canvas clicks pick (elsewhere in Split
 *  view a trace takes Alt+click). Set by panels/analysis/state.ts. */
export const pickOnSchematic = signal(false);
/** Set false when the shell handles hotkeys itself (dialogs, menus). */
export const hotkeysEnabled = signal(true);
/** Requests from the canvas to the shell: 'power-blocks' (B pressed), 'edit' (Properties), 'model' (open the model dialog). */
export const uiRequest = signal<{ kind: 'power-blocks' | 'edit' | 'label-name' | 'model' | 'calc'; id?: string; tab?: string; t: number } | null>(null);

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

/** Energy view (View > Energy view): power flow bands on the wires, the power each part takes or gives, the energy held
 *  by capacitors and inductors, and the loss ledger. Off when the app starts. Drawn by the canvas, measured by state/energy.ts. */
export const energyView = signal(false);
/** Energy figures as a short moving average (true) or the instant values of each frame (false). Per viewer. */
const EA_KEY = 'bs.energyAverage';
function loadEa(): boolean { try { return localStorage.getItem(EA_KEY) !== '0'; } catch { return true; } }
export const energyAverage = signal(loadEa());
export function setEnergyAverage(on: boolean) {
  energyAverage.value = on;
  try { localStorage.setItem(EA_KEY, on ? '1' : '0'); } catch { /* storage unavailable: session only */ }
}

/** Where the ledger panel stands (the canvas finds a corner clear of the circuit, folded to its header when none has room for all of it). */
export const energyPanel = signal<{ corner: 'tr' | 'tl' | 'bl' | 'br' | 'tc'; folded: boolean }>({ corner: 'tr', folded: false });
