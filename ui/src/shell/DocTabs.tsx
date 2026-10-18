// Document tabs above the canvas (state in @/state/circuit); shown when more than one circuit is open.
import { signal } from '@preact/signals';
import { tabs, activeTab, switchTab, closeTab } from './adapters';

/** Tab whose close button was pressed while it had unsaved changes (a second press closes it). */
const armed = signal<number | null>(null);

export function DocTabs() {
  if (tabs.value.length < 2) return null;
  return (
    <div class="doctabs" role="tablist" aria-label="Open circuits">
      {tabs.value.map(t => {
        const on = t.id === activeTab.value;
        return (
          <div key={t.id} class={'doctab' + (on ? ' on' : '')} role="tab" aria-selected={on}>
            <button class="dt-l" onClick={() => switchTab(t.id)} title={t.path ?? t.title}>{t.title}{t.dirty ? ' •' : ''}</button>
            {armed.value === t.id
              ? <button class="dt-x dt-confirm" title="Unsaved changes are lost" onClick={() => { armed.value = null; closeTab(t.id, true); }}>Discard changes?</button>
              : <button class="dt-x" aria-label={`Close ${t.title}`} title="Close" onClick={() => {
                if (!closeTab(t.id)) { armed.value = t.id; setTimeout(() => { if (armed.peek() === t.id) armed.value = null; }, 4000); }
              }}>×</button>}
          </div>
        );
      })}
    </div>
  );
}
