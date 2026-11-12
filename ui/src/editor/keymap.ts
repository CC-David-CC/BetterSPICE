// Hotkeys follow the key's position, not the letter it produces, on layouts that have no Latin letters (Russian,
// Greek, Hebrew, ...): with such a layout active, Ctrl+Z reports key "я", so Undo, Copy, R for resistor and every other
// letter shortcut would never fire. Latin layouts (QWERTY, AZERTY, Dvorak) keep using the character they produce.

// Punctuation keys follow the key position too while such a layout is active: Russian puts letters on [ ] . and turns
// the / key into ".", so "." (step), "/" (search), "[ ]" (dot speed) and "?" ran the wrong command or none.

/** US glyphs of the punctuation keys by key position: unshifted, shifted. */
export const PUNCT: Record<string, [string, string]> = {
  BracketLeft: ['[', '{'], BracketRight: [']', '}'], Period: ['.', '>'], Comma: [',', '<'], Slash: ['/', '?'], Semicolon: [';', ':'],
  Quote: ["'", '"'], Minus: ['-', '_'], Equal: ['=', '+'], Backquote: ['`', '~'], Backslash: ['\\', '|'],
};
/** The active layout types non-Latin letters: learned from every letter key (it follows a layout switch) and, before the
 *  first one, from the browser's layout map. */
let nonLatin = false;
(globalThis.navigator as any)?.keyboard?.getLayoutMap?.().then((m: Map<string, string>) => { const q = m.get('KeyQ'); if (q) nonLatin = q.charCodeAt(0) > 127; }).catch(() => {});

/** Does a focused control take this key itself? Text fields take every key; a slider only its arrows (a slider or tick box
 *  that had been clicked used to swallow every single-key shortcut until the canvas was clicked), a tick box Space. */
export function fieldOwnsKey(t: EventTarget | null, key: string): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    if (type === 'range') return /^(Arrow|Home$|End$|Page)/.test(key);
    if (/^(checkbox|radio|button|submit|reset|color|file)$/.test(type)) return key === ' ' || key === 'Enter';
  }
  // a focused button (or an element acting as one) presses on Space and Enter, as everywhere else; Space played or
  // paused the live simulation instead and the button did nothing
  if ((el.tagName === 'BUTTON' || el.tagName === 'SUMMARY' || /^(button|checkbox|radio|switch|tab|menuitem|option)$/.test(el.getAttribute?.('role') ?? '')) && (key === ' ' || key === 'Enter')) return true;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable;
}

/** `e.key`, with the letter or digit of the key position when the key produced a non-Latin character. */
export function latinKey(e: KeyboardEvent): string {
  const k = e.key;
  if (k.length === 1 && /^Key[A-Z]$/.test(e.code)) nonLatin = k.charCodeAt(0) > 127;
  if (k.length === 1 && k.charCodeAt(0) > 127) {
    const m = /^Key([A-Z])$/.exec(e.code);
    if (m) return e.shiftKey ? m[1] : m[1].toLowerCase();
    const d = /^Digit(\d)$/.exec(e.code);
    if (d) return d[1];
  }
  const p = PUNCT[e.code];
  if (p && k.length === 1 && (nonLatin || k.charCodeAt(0) > 127)) return e.shiftKey ? p[1] : p[0];
  return k;
}
