// View > Interface size: one saved size for the whole interface. The desktop window zooms its webview (Tauri setZoom);
// the web app, and the desktop app in a browser tab, draw the page with CSS zoom (uiZoom.ts).
import { signal } from '@preact/signals';
import { rememberPref } from '@/state/ui';
import { isDesktop } from '@/agent/desktop';
import { isBrowserMode } from '@/shell/browserMode';
import { setCssZoom, uiZoom } from './uiZoom';

export { STEPS, MIN_W, MIN_H, clampStep, stepFits, effectiveStep, type Step } from './interfaceSizeRules';
import { STEPS, clampStep, effectiveStep, type Step } from './interfaceSizeRules';

/** True where the window zooms itself (desktop app); false in the web app and in a browser tab (CSS zoom there). */
export const canZoom = () => isDesktop() && !isBrowserMode();

/** The saved choice, remembered with the other preferences (read here, at import, before the first paint). */
export const interfaceSize = signal<Step>(100);
rememberPref('interfaceSize', interfaceSize, v => (STEPS as readonly unknown[]).includes(v));
/** The size now applied to the window (smaller than the saved one while the window is too small for it). */
export const appliedSize = signal<Step>(100);

let busy = false, again = false;
async function setZoom(pct: number): Promise<boolean> {
  if (!canZoom()) { setCssZoom(pct / 100); return true; }
  try { const { getCurrentWebview } = await import('@tauri-apps/api/webview'); await getCurrentWebview().setZoom(pct / 100); return true; } catch { return false; }
}
/** The window in CSS px at the size now applied (innerWidth is screen px under CSS zoom, CSS px under webview zoom). */
const cssWindow = () => [window.innerWidth / uiZoom(), window.innerHeight / uiZoom()] as const;

/** Apply the saved size, stepping down while the window is too small for it. Does nothing at 100 % on a fresh start. */
export async function applyInterfaceSize() {
  if (busy) { again = true; return; }
  busy = true;
  try {
    do {
      again = false;
      const [w, h] = cssWindow();
      const want = effectiveStep(interfaceSize.peek(), w, h, appliedSize.peek());
      if (want !== appliedSize.peek() && await setZoom(want)) appliedSize.value = want;
    } while (again);
  } finally { busy = false; }
}

export function setInterfaceSize(step: Step) { interfaceSize.value = clampStep(step); void applyInterfaceSize(); }

/** Start-up: apply the saved size now and again whenever the window is resized. */
export function startInterfaceSize() {
  void applyInterfaceSize();
  window.addEventListener('resize', () => { void applyInterfaceSize(); });
}
