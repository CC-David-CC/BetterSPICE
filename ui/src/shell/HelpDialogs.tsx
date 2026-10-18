// Keyboard shortcuts and About dialogs.
import { dialog, closeDialog } from '@/state/ui';
import { allCommands, commandsVersion } from './commands';
import { MENUS } from './MenuBar';
import { EDITOR_KEYS } from '@/editor/keys';

export function HelpDialogs() {
  commandsVersion.value;
  if (dialog.value === 'about') {
    return (
      <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
        <div class="dlg about" role="dialog" aria-label="About BetterSPICE">
          <div class="dlg-h"><h2>BetterSPICE</h2><span class="x">Esc to close</span></div>
          <div class="about-b">
            <p>A live circuit simulator with a real MNA engine, accurate SPICE runs through ngspice, a part standard you can fill from a datasheet, and an AI agent that works in the same view you do.</p>
            <p class="muted">Version 0.1.0 · UI shell preview</p>
          </div>
          <div class="dlg-f"><span class="grow" /><button class="btn2 pri" onClick={closeDialog}>Close</button></div>
        </div>
      </div>
    );
  }
  if (dialog.value !== 'shortcuts') return null;
  const cmds = allCommands().filter(c => c.hotkey);
  const groups = [...MENUS, 'Other'].map(m => ({ m, list: cmds.filter(c => (c.menuPath?.split('/')[0] ?? 'Other') === m) })).filter(g => g.list.length);
  const canvas = EDITOR_KEYS.filter(k => k.when || /(wheel|drag|click|pinch|scroll|arrow)/i.test(k.keys));
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg keys" role="dialog" aria-label="Keyboard shortcuts">
        <div class="dlg-h"><h2>Keyboard shortcuts</h2><span class="x">Esc to close · Ctrl K searches every command</span></div>
        <div class="keys-b">
          {groups.map(g => (
            <div key={g.m} class="keys-g">
              <h4>{g.m}</h4>
              {g.list.map(c => <div key={c.id} class="keys-r"><span>{c.label}</span><kbd>{c.hotkey!.split(' / ')[0]}</kbd></div>)}
            </div>
          ))}
          <div class="keys-g">
            <h4>Canvas</h4>
            {canvas.map(k => <div key={k.keys + k.action} class="keys-r"><span>{k.action}{k.when ? ` (while ${k.when === 'placing' ? 'placing' : 'something is selected'})` : ''}</span><kbd>{k.keys}</kbd></div>)}
          </div>
        </div>
      </div>
    </div>
  );
}
