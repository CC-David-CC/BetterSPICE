// Languages > Manage language packs… (G2, approved screen lang-dialog): the installed packs, one row each, how complete each
// is, the one in use marked, and the button that opens the packs folder. A click on a row switches language. The list
// is read again each time the dialog opens, so a pack just put in the folder shows up (G1 loader, i18n/packs.ts).
import { useEffect } from 'preact/hooks';
import { closeDialog } from '@/state/ui';
import { installedPacks, activePack, packsFolder, packError, usePack, refreshPacks } from '@/i18n/packs';
import './languages.css';

const num = (n: number) => n.toLocaleString('en-US').replace(/,/g, ' ');

export function LanguagesDialog() {
  const cur = activePack.value;
  const opener = packsFolder.value;
  useEffect(() => { void refreshPacks(); }, []);
  return (
    <div class="backdrop clear lang-bd" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg lang" role="dialog" aria-label="Language packs">
        <div class="dlg-h"><h2>Language packs</h2><span class="x">Esc to close</span></div>
        <div class="about-b lang-b">
          <div class="lang-list" aria-label="Installed language packs">
            {installedPacks.value.map(p => {
              const on = cur === p.id, full = p.done === p.total;
              return (
                <div key={p.id} class={'lang-row' + (on ? ' on' : '')} data-testid={'lang-' + p.id} role="button" tabIndex={0}
                  onClick={() => usePack(p.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') usePack(p.id); }}>
                  <span class="lang-name"><b translate={false}>{p.native}</b><span>{p.english}</span><em>{p.ver ? `by ${p.by} · v${p.ver}` : `by ${p.by}`}</em></span>
                  <span class="lang-done">
                    <span class="lang-bar" aria-hidden="true"><i class={full ? '' : 'part'} style={{ width: (p.total ? 100 * p.done / p.total : 100) + '%' }} /></span>
                    <span>{!p.total ? 'All texts' : full ? `${num(p.done)} of ${num(p.total)} texts` : `${num(p.done)} of ${num(p.total)} texts, the rest in English`}</span>
                  </span>
                  {p.id === 'en' ? <span class="lang-base">Baseline</span> : <span />}
                  <span class="lang-use">{on ? 'In use' : ''}</span>
                </div>
              );
            })}
          </div>
          {packError.value && <p class="lang-note badtxt" role="alert">{packError.value}</p>}
          <p class="lang-note">Language packs are JSON files you can edit in any text editor. Not the user manual.</p>
        </div>
        <div class="dlg-f">
          <button class="btn2" data-testid="lang-folder" disabled={!opener} title={opener ? 'Open the folder the packs are read from' : 'The packs folder is not set up yet'}
            onClick={() => { if (opener) void opener(); }}>Open packs folder</button>
          <span class="grow" />
          <button class="btn2 pri" onClick={closeDialog}>Close</button>
        </div>
      </div>
    </div>
  );
}
