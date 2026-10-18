// Hotkeys follow the key's position, not the letter it produces, on layouts that have no Latin letters (Russian,
// Greek, Hebrew, ...): with such a layout active, Ctrl+Z reports key "я", so Undo, Copy, R for resistor and every other
// letter shortcut would never fire. Latin layouts (QWERTY, AZERTY, Dvorak) keep using the character they produce.

/** `e.key`, with the letter or digit of the key position when the key produced a non-Latin character. */
export function latinKey(e: KeyboardEvent): string {
  const k = e.key;
  if (k.length === 1 && k.charCodeAt(0) > 127) {
    const m = /^Key([A-Z])$/.exec(e.code);
    if (m) return e.shiftKey ? m[1] : m[1].toLowerCase();
    const d = /^Digit(\d)$/.exec(e.code);
    if (d) return d[1];
  }
  return k;
}
