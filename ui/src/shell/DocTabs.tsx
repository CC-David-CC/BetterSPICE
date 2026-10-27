// Document tabs above the canvas (state in @/state/circuit). Always shown, so the open circuit and its saved state are
// visible; × or a middle click closes a tab, a tab with unsaved changes asks Save / Don't save / Cancel in place.
import { signal } from '@preact/signals';
import { tabs, activeTab, switchTab, closeTab } from './adapters';
import { saveFile } from '@/editor/file';

/** Tab whose close was asked while it had unsaved changes: it shows Save / Don't save / Cancel. */
const asking = signal<number | null>(null);

/** Close a tab (×, middle click, Ctrl+W): at once when it is saved, else ask in the tab. */
export function requestCloseTab(id: number) {
  if (closeTab(id)) { if (asking.peek() === id) asking.value = null; return; }
  asking.value = id;
}

/** Save the tab (it becomes the active one: Save works on the open circuit), then close it; a cancelled Save keeps it. */
async function saveAndClose(id: number) {
  asking.value = null;
  if (activeTab.peek() !== id) switchTab(id);
  if (await saveFile()) closeTab(id, true);
}

/** Switch to the next (+1) or previous (-1) tab, wrapping around (Ctrl+Tab / Ctrl+Shift+Tab). */
export function cycleTab(dir: 1 | -1) {
  const list = tabs.peek();
  if (list.length < 2) return;
  const i = list.findIndex(t => t.id === activeTab.peek());
  switchTab(list[(i + dir + list.length) % list.length].id);
}

export function DocTabs() {
  return (
    <div class="doctabs" role="tablist" aria-label="Open circuits">
      {tabs.value.map(t => {
        const on = t.id === activeTab.value;
        // a circuit that was never saved has no file name yet: "untitled · not saved"
        const name = t.path ? t.title : t.title.replace(/\.bsc$/i, '');
        return (
          <div key={t.id} class={'doctab' + (on ? ' on' : '')} role="tab" aria-selected={on}
            onMouseDown={e => { if (e.button === 1) e.preventDefault(); }}
            onMouseUp={e => { if (e.button === 1) { e.preventDefault(); requestCloseTab(t.id); } }}>
            <button class="dt-l" onClick={() => switchTab(t.id)} title={t.path ?? `${name} · not saved yet`}>{name}{t.path ? '' : ' · not saved'}{t.dirty ? ' •' : ''}</button>
            {asking.value === t.id
              ? <span class="dt-ask" role="group" aria-label={`${name} has unsaved changes`}>
                <button class="dt-x dt-confirm dt-save" onClick={() => saveAndClose(t.id)}>Save</button>
                <button class="dt-x dt-confirm" title="Close and lose the unsaved changes" onClick={() => { asking.value = null; closeTab(t.id, true); }}>Don't save</button>
                <button class="dt-x dt-confirm dt-cancel" onClick={() => { asking.value = null; }}>Cancel</button>
              </span>
              : <button class="dt-x" aria-label={`Close ${name}`} title="Close (Ctrl+W, middle click)" onClick={() => requestCloseTab(t.id)}>×</button>}
          </div>
        );
      })}
    </div>
  );
}
