// The Languages menu of the menu bar (G2, approved screen lang-menu): the installed packs, one click each (applies at once),
// the one in use ticked, then "Manage language packs…". The title stays "Languages", never the name of the language in use.
import { openMenu, openDialog } from '@/state/ui';
import { installedPacks, activePack, usePack, refreshPacks } from '@/i18n/packs';
import './languages.css';

export function LanguageMenu() {
  const open = openMenu.value === 'Languages';
  const cur = activePack.value;
  return (
    <div class="mwrap">
      <button class={'mbtn' + (open ? ' open' : '')} aria-haspopup="menu" aria-expanded={open} data-menu="Languages" data-testid="lang-menu"
        onClick={() => { if (!open) void refreshPacks(); openMenu.value = open ? null : 'Languages'; }}
        onMouseEnter={() => { if (openMenu.value && openMenu.value !== 'Languages') openMenu.value = 'Languages'; }}>
        Languages
      </button>
      {open && (
        <div class="drop" role="menu" aria-label="Languages">
          {installedPacks.value.map(p => (
            <button key={p.id} role="menuitem" data-testid={'lang-pick-' + p.id} onClick={() => { usePack(p.id); openMenu.value = null; }}>
              <span class="ck">{cur === p.id ? '✓' : ''}</span>
              <span translate={false}>{p.native}</span>
              <kbd class="lang-en" translate={false}>{p.id === 'en' ? '' : p.english}</kbd>
            </button>
          ))}
          <hr />
          <button role="menuitem" data-testid="lang-manage" onClick={() => { openMenu.value = null; openDialog('language'); }}>
            <span class="ck" /><span>Manage language packs…</span><span />
          </button>
        </div>
      )}
    </div>
  );
}
