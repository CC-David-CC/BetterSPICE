// Document tabs above the canvas (state in @/state/circuit); shown when more than one circuit is open.
import { tabs, activeTab, switchTab, closeTab } from './adapters';

export function DocTabs() {
  if (tabs.value.length < 2) return null;
  return (
    <div class="doctabs" role="tablist" aria-label="Open circuits">
      {tabs.value.map(t => {
        const on = t.id === activeTab.value;
        return (
          <div key={t.id} class={'doctab' + (on ? ' on' : '')} role="tab" aria-selected={on}>
            <button class="dt-l" onClick={() => switchTab(t.id)} title={t.path ?? t.title}>{t.title}{t.dirty ? ' •' : ''}</button>
            <button class="dt-x" aria-label={`Close ${t.title}`} title="Close" onClick={() => closeTab(t.id)}>×</button>
          </div>
        );
      })}
    </div>
  );
}
