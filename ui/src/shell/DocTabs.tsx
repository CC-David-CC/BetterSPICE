// Document tabs above the canvas; shown only when more than one circuit is open.
import { tabs, activeTab, switchTab, closeTab } from './adapters';
import { docTitle, docSaved } from '@/state/ui';

export function DocTabs() {
  if (tabs.value.length < 2) return null;
  return (
    <div class="doctabs" role="tablist" aria-label="Open circuits">
      {tabs.value.map(t => {
        const on = t.id === activeTab.value;
        const title = on ? docTitle.value : t.title;
        const saved = on ? docSaved.value : t.saved;
        return (
          <div key={t.id} class={'doctab' + (on ? ' on' : '')} role="tab" aria-selected={on}>
            <button class="dt-l" onClick={() => switchTab(t.id)}>{title}{saved ? '' : ' •'}</button>
            <button class="dt-x" aria-label={`Close ${title}`} title="Close" onClick={() => closeTab(t.id)}>×</button>
          </div>
        );
      })}
    </div>
  );
}
