// View > Interface size: one saved page zoom for the whole window (desktop app only; the web app uses the browser's zoom).
import { signal } from '@preact/signals';
import { rememberPref } from '@/state/ui';
import { isDesktop } from '@/agent/desktop';
import { isBrowserMode } from '@/shell/browserMode';

export { STEPS, MIN_W, MIN_H, clampStep, stepFits, effectiveStep, type Step } from './interfaceSizeRules';
import { STEPS, clampStep, stepFits, effectiveStep, type Step } from './interfaceSizeRules';

/** True where the window can zoom itself (desktop app); false in the web app and in a browser tab. */
export const canZoom = () => isDesktop() && !isBrowserMode();

/** The saved choice, remembered with the other preferences (read here, at import, before the first paint). */
export const interfaceSize = signal<Step>(100);
rememberPref('interfaceSize', interfaceSize, v => (STEPS as readonly unknown[]).includes(v));
/** The size now applied to the window. */
export const appliedSize = signal<Step>(100);

let busy = false, again = false;
async function setZoom(pct: number): Promise<boolean> {
  try { const { getCurrentWebview } = await import('@tauri-apps/api/webview'); await getCurrentWebview().setZoom(pct / 100); return true; } catch { return false; }
}
/** Apply the saved size, stepping down while the window is too small for it. Does nothing at 100 % on a fresh start. */
export async function applyInterfaceSize() {
  if (!canZoom()) return;
  if (busy) { again = true; return; }
  busy = true;
  try {
    do {
      again = false;
      const want = effectiveStep(interfaceSize.peek(), window.innerWidth, window.innerHeight, appliedSize.peek());
      if (want !== appliedSize.peek() && await setZoom(want)) appliedSize.value = want;
    } while (again);
  } finally { busy = false; }
}

export function setInterfaceSize(step: Step) { interfaceSize.value = clampStep(step); void applyInterfaceSize(); }
/** Why a step is greyed in the menu, or '' when it fits. */
export const stepHint = (step: Step) => stepFits(step, window.innerWidth, window.innerHeight, appliedSize.peek()) ? '' : 'Window too small for this size';

/** Start-up: apply the saved size now and again whenever the window is resized. */
export function startInterfaceSize() {
  if (!canZoom()) return;
  void applyInterfaceSize();
  window.addEventListener('resize', () => { void applyInterfaceSize(); });
}
