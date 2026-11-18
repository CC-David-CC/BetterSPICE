// Where the keyboard goes when a panel, card or editor closes: back to what had it before (a field, the canvas), and to the
// schematic canvas when that is gone or was nothing. Without it focus fell to BODY and the keys (Esc, the tool keys) went nowhere.
const canvas = () => document.querySelector<HTMLElement>('.bs-editor canvas[tabindex]');

/** Call after the thing has closed. `before` = document.activeElement from when it opened. Does nothing when focus already sits somewhere real. */
export function focusBack(before: Element | null | undefined) {
  const put = () => {
    const a = document.activeElement;
    if (a && a !== document.body && a.isConnected) return; // something else (a dialog the close opened) already has it
    if (before instanceof HTMLElement && before.isConnected && before !== document.body) before.focus({ preventScroll: true });
    else canvas()?.focus({ preventScroll: true });
  };
  put();
  // closing re-renders: look again after the frame
  if (typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(put);
}
