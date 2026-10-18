import { useEffect, useRef } from 'preact/hooks';
import { openMenu, viewMode, docTitle, docSaved, followAI, type ViewMode } from '@/state/ui';
import { commandsVersion, menuCommands, type Command } from './commands';
import { Logo } from './icons';
import { exampleMenuExtras } from '@/panels/examples/menu';

export const MENUS = ['File', 'Edit', 'View', 'Place', 'Simulate', 'Analysis', 'Tools', 'Examples', 'Help'] as const;

export function MenuItems({ cmds, onDone }: { cmds: Command[]; onDone: () => void }) {
  const out: preact.JSX.Element[] = [];
  let g: number | undefined;
  for (const c of cmds) {
    if (g !== undefined && c.group !== g) out.push(<hr key={'hr' + c.id} />);
    g = c.group;
    const dis = c.enabled ? !c.enabled() : false;
    out.push(
      <button key={c.id} role="menuitem" disabled={dis} data-cmd={c.id} onClick={() => { onDone(); c.run(); }}>
        <span class="ck">{c.checked?.() ? '✓' : ''}</span>
        <span>{c.label}</span>
        {c.hotkey ? <kbd>{c.hotkey.split(' / ')[0]}</kbd> : <span />}
      </button>,
    );
  }
  return <>{out}</>;
}

function Menu({ name }: { name: string }) {
  commandsVersion.value; // re-render when commands change
  const open = openMenu.value === name;
  const cmds = menuCommands(name);
  const extras = name === 'Examples' ? exampleMenuExtras() : [];
  return (
    <div class="mwrap">
      <button class={'mbtn' + (open ? ' open' : '')} aria-haspopup="menu" aria-expanded={open} data-menu={name}
        onClick={() => { openMenu.value = open ? null : name; }}
        onMouseEnter={() => { if (openMenu.value && openMenu.value !== name) openMenu.value = name; }}>
        {name}
      </button>
      {open && (
        <div class={'drop' + (cmds.length + extras.length > 36 ? ' cols3' : cmds.length + extras.length > 18 ? ' cols2' : '')} role="menu" aria-label={name}>
          <MenuItems cmds={[...cmds, ...extras]} onDone={() => { openMenu.value = null; }} />
        </div>
      )}
    </div>
  );
}

const MODES: [ViewMode, string][] = [['schematic', 'Schematic'], ['analysis', 'Analysis'], ['split', 'Split']];

export function MenuBar() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!openMenu.value) return;
      const t = e.target as HTMLElement;
      if (!t.closest('.mwrap') && !t.closest('.tool-more')) openMenu.value = null;
    };
    // keyboard: ↑ ↓ move between entries, ← → switch menus, Enter runs (native button click)
    const onKey = (e: KeyboardEvent) => {
      const m = openMenu.value;
      if (!m || !MENUS.includes(m as typeof MENUS[number])) return;
      const items = [...document.querySelectorAll<HTMLButtonElement>('.menu .drop button:not(:disabled)')];
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation();
        const n = items.length; if (!n) return;
        items[e.key === 'ArrowDown' ? (i + 1 + n) % n : (i - 1 + n) % n].focus();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault(); e.stopPropagation();
        const k = MENUS.indexOf(m as typeof MENUS[number]);
        openMenu.value = MENUS[(k + (e.key === 'ArrowRight' ? 1 : MENUS.length - 1)) % MENUS.length];
        requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.menu .drop button:not(:disabled)')?.focus());
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey, true); };
  }, []);
  return (
    <nav class="menu" ref={ref} aria-label="Main menu">
      <div class="mark"><Logo /><span>BETTER</span><b>SPICE</b></div>
      {MENUS.map(m => <Menu key={m} name={m} />)}
      <div class="right">
        <button class={'follow-ai' + (followAI.value ? ' on' : '')} aria-pressed={followAI.value} title="Follow AI: your view follows an AI agent while it works (Ctrl+Shift+F)"
          onClick={() => { followAI.value = !followAI.value; }}><i />Follow AI</button>
        <span>{docTitle.value} · {docSaved.value ? 'saved' : 'edited'}</span>
        <div class="viewsw" role="tablist" aria-label="View mode">
          {MODES.map(([m, l]) => (
            <button key={m} role="tab" aria-selected={viewMode.value === m} class={viewMode.value === m ? 'on' : ''} onClick={() => { viewMode.value = m; }}>{l}</button>
          ))}
        </div>
      </div>
    </nav>
  );
}
