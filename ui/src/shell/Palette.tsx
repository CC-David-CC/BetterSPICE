// Command palette (Ctrl+K): fuzzy search over every registered command plus library models.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { closeDialog } from '@/state/ui';
import { allCommands, commandsVersion, fuzzyScore, runCommand } from './commands';
import { searchPaletteExtras, type PaletteItem } from '@/panels/library/palette';

export function Palette() {
  commandsVersion.value;
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => { input.current?.focus(); }, []);

  const items = useMemo<PaletteItem[]>(() => {
    // commands that cannot run now are listed dimmed; running one says why (disabledHint), as the menus and keys do
    const cmds: PaletteItem[] = allCommands().filter(c => c.id !== 'escape' && c.id !== 'palette')
      .map(c => ({ id: c.id, label: c.label, path: c.menuPath?.split('/')[0] ?? '', hotkey: c.hotkey?.split(' / ')[0], run: () => { runCommand(c.id); }, disabled: !!c.enabled && !c.enabled() }));
    const all = [...cmds, ...searchPaletteExtras(q)];
    if (!q.trim()) return cmds.slice(0, 60);
    return all.map(i => ({ i, s: Math.max(fuzzyScore(q, i.label), fuzzyScore(q, i.path + ' ' + i.label) - 5) }))
      .filter(x => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 60).map(x => x.i);
  }, [q, commandsVersion.value]);

  useEffect(() => { setSel(0); }, [q]);
  useEffect(() => { list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }, [sel]);

  const go = (i: number) => { const it = items[i]; closeDialog(); it?.run(); };
  return (
    <div class="backdrop pal-back" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="pal" role="dialog" aria-label="Command palette">
        <input ref={input} placeholder="Search commands, parts, models" value={q} aria-label="Search commands"
          onInput={e => setQ((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(items.length - 1, s + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(0, s - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); go(sel); }
          }} />
        <ul ref={list} role="listbox">
          {items.map((it, i) => (
            <li key={it.id} role="option" aria-selected={i === sel} aria-disabled={it.disabled || undefined} class={(i === sel ? 'on' : '') + (it.disabled ? ' dis' : '')} onMouseMove={() => setSel(i)} onClick={() => go(i)}>
              <span class="lab">{it.label}</span><span class="path">{it.path}</span>{it.hotkey ? <kbd>{it.hotkey}</kbd> : <span />}
            </li>
          ))}
          {items.length === 0 && <li class="none">Nothing matches “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}
