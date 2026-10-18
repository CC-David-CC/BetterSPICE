// Command registry: one source for menus, toolbar, palette and global hotkeys.
// The editor (AG4) registers its own commands here via `register`.
import { signal } from '@preact/signals';

export interface Command {
  id: string;
  label: string;
  /** Display form, e.g. "Ctrl+S", "F5", "Shift+E", "Space". Also used for matching. */
  hotkey?: string;
  run: () => void;
  /** e.g. "File/Save". The last segment is ignored; the first is the top menu. */
  menuPath?: string;
  /** Menu group number; separators are drawn between groups. */
  group?: number;
  enabled?: () => boolean;
  checked?: () => boolean;
}

const registry = new Map<string, Command>();
/** Bumped on every change so menus and the palette re-render. */
export const commandsVersion = signal(0);

export function register(id: string, label: string, hotkey: string | undefined, run: () => void, menuPath?: string, extra: Partial<Command> = {}): Command {
  const c: Command = { id, label, hotkey, run, menuPath, ...extra };
  registry.set(id, c);
  commandsVersion.value++;
  return c;
}

export function registerAll(cmds: Command[]) {
  for (const c of cmds) registry.set(c.id, c);
  commandsVersion.value++;
}

export function unregister(id: string) {
  registry.delete(id);
  commandsVersion.value++;
}

export function getCommand(id: string) { return registry.get(id); }
export function allCommands(): Command[] { return [...registry.values()]; }

export function runCommand(id: string): boolean {
  const c = registry.get(id);
  if (!c || (c.enabled && !c.enabled())) return false;
  c.run();
  return true;
}

export function menuCommands(menu: string): Command[] {
  return allCommands()
    .filter(c => c.menuPath && c.menuPath.split('/')[0] === menu)
    .sort((a, b) => (a.group ?? 0) - (b.group ?? 0));
}

// ---------- hotkeys ----------

/** Normalise a KeyboardEvent to the hotkey display form ("Ctrl+Shift+S", "F5", "Space", "E"). */
export function eventToHotkey(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  let k = e.key;
  if (k === ' ') k = 'Space';
  else if (k === 'Escape') k = 'Esc';
  else if (k === 'Delete') k = 'Del';
  else if (k.length === 1) k = k.toUpperCase();
  // Shift is significant for letters/named keys, but not for symbols that need it to type ("+", "?").
  if (e.shiftKey && (k.length > 1 || /[A-Z0-9]/.test(k))) parts.push('Shift');
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return '';
  parts.push(k);
  return parts.join('+');
}

function normalise(h: string): string {
  const p = h.split('+').map(s => s.trim());
  const key = p.pop()!;
  const mods = ['Ctrl', 'Alt', 'Shift'].filter(m => p.includes(m));
  return [...mods, key.length === 1 ? key.toUpperCase() : key].join('+');
}

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

/** Install the global hotkey handler. Returns an uninstall function. */
export function installHotkeys(isBlocked: () => boolean): () => void {
  const onKey = (e: KeyboardEvent) => {
    const hk = eventToHotkey(e);
    if (!hk) return;
    const typing = isTyping(e.target);
    // While typing, only Ctrl/F-key combos act globally.
    if (typing && !hk.startsWith('Ctrl') && !/^F\d+$/.test(hk) && hk !== 'Esc') return;
    if (isBlocked() && hk !== 'Esc' && hk !== 'Ctrl+K') return;
    const n = normalise(hk);
    for (const c of registry.values()) {
      if (!c.hotkey) continue;
      for (const alt of c.hotkey.split(' / ')) {
        if (normalise(alt) === n) {
          if (c.enabled && !c.enabled()) return;
          e.preventDefault();
          c.run();
          return;
        }
      }
    }
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

// ---------- fuzzy search ----------

/** Subsequence fuzzy match. Returns a score (higher is better) or -1 when no match. */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, '');
  const t = text.toLowerCase();
  if (!q) return 0;
  const direct = t.indexOf(query.toLowerCase().trim());
  if (direct >= 0) return 1000 - direct * 2 - t.length * 0.1;
  let score = 0, ti = 0, prev = -2;
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi];
    let found = -1;
    while (ti < t.length) {
      if (t[ti] === ch) { found = ti; break; }
      ti++;
    }
    if (found < 0) return -1;
    const startOfWord = found === 0 || /[\s/._-]/.test(t[found - 1]);
    score += 10 + (found === prev + 1 ? 15 : 0) + (startOfWord ? 20 : 0);
    prev = found;
    ti++;
  }
  return score - t.length * 0.1;
}
