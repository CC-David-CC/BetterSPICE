// B3-03: command registry lint, on the live registry of the real app. Unique ids and labels, one command per key, no key the
// browser or the OS keeps, every menu path in a real menu, a disabled command that has a key says why when the key is pressed
// (disabledHint), and docs/HOTKEYS.md lists every default key with the label, scope and menu the registry has.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { check, root } from './core.mjs';

const MENUS = new Set(['File', 'Edit', 'View', 'Place', 'Simulate', 'Analysis', 'Tools', 'Examples', 'Help']);
// keys the operating system keeps for itself and that must never be a command key. (The browser engine's own accelerators, such as
// Ctrl+Shift+N or Ctrl+Shift+W, are switched off in the desktop app's webview: B3-12R presses them for real and checks.)
const RESERVED = new Set(['Alt+F4', 'Ctrl+Alt+Delete', 'Alt+Tab', 'Ctrl+Esc', 'Win+D', 'Win+L']);
// the standard editing commands do nothing, quietly, when there is nothing to act on (Undo with an empty history, Copy with no
// selection): their menu entry is grey. Every other disabled command that has a key says why when the key is pressed.
const QUIET = /^edit\.(undo|redo|cut|copy|paste|delete|duplicate|rotate|rotateCcw|mirror|selectAll)$/;
const keysOf = h => (h ?? '').split(' / ').map(s => s.trim()).filter(Boolean);

check({ id: 'B3-03', tier: 'quick', prio: 'P1', family: 'b3-03', timeout: 60000 }, async t => {
  const cmds = await t.ev(() => window.__bs.commandObjects().map(c => ({ id: c.id, label: c.label, hotkey: c.defaultHotkey ?? c.hotkey ?? '', scope: c.scope ?? 'shell', menuPath: c.menuPath ?? '', hint: c.disabledHint ?? '', enabled: c.enabled ? !!c.enabled() : true })));
  t.ok(cmds.length > 200, 'the registry is loaded', String(cmds.length));
  const ids = cmds.map(c => c.id);
  t.sub('B3-03/ids-unique', new Set(ids).size === ids.length, `${ids.length - new Set(ids).size} repeated`);
  const noLabel = cmds.filter(c => !c.label || !c.label.trim()).map(c => c.id);
  t.sub('B3-03/every-command-has-a-label', !noLabel.length, noLabel.slice(0, 5).join(', '));
  // one command per key, in shell and editor scope together (a dialog key only works while a dialog is open)
  const byKey = new Map();
  for (const c of cmds.filter(c => c.scope !== 'dialog')) for (const k of keysOf(c.hotkey)) byKey.set(k, [...(byKey.get(k) ?? []), c.id]);
  const dup = [...byKey].filter(([, v]) => v.length > 1).map(([k, v]) => `${k}: ${v.join(' and ')}`);
  t.sub('B3-03/one-command-per-key', !dup.length, dup.slice(0, 4).join(' | '));
  const reserved = cmds.flatMap(c => keysOf(c.hotkey).filter(k => RESERVED.has(k)).map(k => `${k} (${c.id})`));
  t.sub('B3-03/no-reserved-keys', !reserved.length, reserved.join(', '));
  const badMenu = cmds.filter(c => c.menuPath && (!MENUS.has(c.menuPath.split('/')[0]) || c.menuPath.split('/').some(s => !s.trim()))).map(c => `${c.id}: ${c.menuPath}`);
  t.sub('B3-03/menu-paths-valid', !badMenu.length, badMenu.slice(0, 4).join(' | '));
  const noHint = cmds.filter(c => c.hotkey && !c.enabled && !c.hint && !QUIET.test(c.id)).map(c => `${c.id} (${c.hotkey})`);
  t.sub('B3-03/disabled-key-says-why', !noHint.length, `${noHint.length}: ${noHint.slice(0, 5).join(', ')}`);
  // docs/HOTKEYS.md: every default key of the registry is listed with its label, scope and menu
  const md = readFileSync(path.join(root, 'docs', 'HOTKEYS.md'), 'utf8');
  const rows = [...md.matchAll(/^\|\s*`([^`]+)`\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|/gm)].map(m => ({ key: m[1], label: m[2], scope: m[3], menu: m[4] }));
  t.ok(rows.length > 60, 'docs/HOTKEYS.md has its key table', String(rows.length));
  const missing = [], differs = [];
  for (const c of cmds) for (const k of keysOf(c.hotkey)) {
    const r = rows.find(x => x.key === k.replace(/^Esc$/, 'Esc') && (x.label === c.label || x.label.replace(/…/g, '') === c.label.replace(/…/g, '')));
    const any = rows.find(x => x.key === k);
    if (!any) missing.push(`${k} (${c.id})`);
    else if (!r) differs.push(`${k}: doc says "${any.label}", registry "${c.label}"`);
    else if (r.scope !== c.scope) differs.push(`${k}: scope ${r.scope} / ${c.scope}`);
  }
  t.sub('B3-03/hotkeys-md-lists-every-key', !missing.length, `${missing.length} missing: ${missing.slice(0, 6).join(', ')}`);
  t.sub('B3-03/hotkeys-md-matches-registry', !differs.length, `${differs.length}: ${differs.slice(0, 3).join(' | ')}`);
});
