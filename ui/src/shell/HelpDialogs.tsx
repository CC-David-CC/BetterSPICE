// Keyboard shortcuts and About dialogs.
import { dialog, closeDialog } from '@/state/ui';
import { allCommands, commandsVersion, menuCommands } from './commands';
import { MENUS } from './MenuBar';
import { EDITOR_KEYS } from '@/editor/keys';
import { appInfo } from '@/agent/desktop-shell';
import { useState } from 'preact/hooks';

export function HelpDialogs() {
  commandsVersion.value;
  if (dialog.value === 'about') {
    return (
      <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
        <div class="dlg about" role="dialog" aria-label="About BetterSPICE">
          <div class="dlg-h"><h2>BetterSPICE</h2><span class="x">Esc to close</span></div>
          <div class="about-b">
            <p>A live circuit simulator with a real MNA engine, accurate SPICE runs through ngspice, a part standard you can fill from a datasheet, and an AI agent that works in the same view you do.</p>
            <AboutVersions />
          </div>
          <div class="dlg-f"><span class="grow" /><button class="btn2 pri" onClick={closeDialog}>Close</button></div>
        </div>
      </div>
    );
  }
  if (dialog.value !== 'shortcuts') return null;
  return <Shortcuts />;
}

/** Every shortcut grouped by menu, with a filter (label or key: "zoom", "ctrl+shift"). */
function Shortcuts() {
  const [q, setQ] = useState('');
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (...s: string[]) => { const t = s.join(' ').toLowerCase(); return words.every(w => t.includes(w)); };
  const cmds = allCommands().filter(c => c.hotkey && hit(c.label, c.hotkey!, c.menuPath ?? ''));
  // each menu's rows in its menu order (registration order put Next tab first under View, Create subcircuit before Select all)
  const groups = [...MENUS.map(m => ({ m, list: menuCommands(m).filter(c => cmds.includes(c)) })), { m: 'Other', list: cmds.filter(c => !c.menuPath) }].filter(g => g.list.length);
  const canvas = EDITOR_KEYS.filter(k => (k.when || /(wheel|drag|click|pinch|scroll|arrow)/i.test(k.keys)) && hit(k.action, k.keys));
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg keys" role="dialog" aria-label="Keyboard shortcuts">
        <div class="dlg-h"><h2>Keyboard shortcuts</h2>
          <label class="srch keys-q"><input placeholder="Filter: zoom, scope, ctrl+shift…" aria-label="Filter shortcuts" value={q} onInput={e => setQ((e.currentTarget as HTMLInputElement).value)} /></label>
          <span class="x">Esc to close · Ctrl K searches every command</span></div>
        <div class="keys-b">
          {groups.map(g => (
            <div key={g.m} class="keys-g">
              <h4>{g.m}</h4>
              {g.list.map(c => <div key={c.id} class="keys-r"><span>{c.label}</span><kbd>{c.hotkey!.split(' / ')[0]}</kbd></div>)}
            </div>
          ))}
          {!groups.length && !canvas.length && <div class="empty">No shortcut matches “{q}”.</div>}
          {canvas.length > 0 && <div class="keys-g">
            <h4>Canvas</h4>
            {canvas.map(k => <div key={k.keys + k.action} class="keys-r"><span>{k.action}{k.when ? ` (while ${k.when === 'placing' ? 'placing' : 'something is selected'})` : ''}</span><kbd>{k.keys}</kbd></div>)}
          </div>}
        </div>
      </div>
    </div>
  );
}

/** Versions of the app, engines and runtime (desktop: from the Tauri `app_info` command, AG14). */
function AboutVersions() {
  const v = appInfo.value;
  const rows: [string, string | undefined][] = [
    ['Version', `${v.version}${v.mode === 'browser' ? ' (browser)' : ''}`],
    ['Engine', v.engine],
    ['ngspice', v.ngspice],
    ['WebView2', v.webview],
    ['Tauri', v.tauri],
    ['System', v.os],
    ['Settings and parts', v.configDir],
  ];
  return (
    <table class="about-v muted" style={{ fontSize: '12px', borderCollapse: 'collapse', marginTop: '8px' }}>
      <tbody>{rows.filter(r => r[1]).map(([k, val]) => <tr key={k}><td style={{ paddingRight: '14px', whiteSpace: 'nowrap' }}>{k}</td><td style={{ userSelect: 'text', wordBreak: 'break-all' }}>{val}</td></tr>)}</tbody>
    </table>
  );
}
