// Document tabs above the canvas (state in @/state/circuit). Always shown, so the open circuit and its saved state are
// visible; × or a middle click closes a tab, a tab with unsaved changes asks Save / Don't save / Cancel in place.
import { signal } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { tabs, activeTab, switchTab, closeTab } from './adapters';
import { saveFile } from '@/editor/file';
import { applyOps, root, sheetPath, sheetTabs, liveSheetTabs, gotoSheetPath, gotoSheetLevel, closeSheetTab, type DocTab } from '@/state/circuit';
import { ScrollTabs } from './ScrollTabs';
import { planBulkClose, bulkEnabled, runBulkClose, type BulkMode, type BulkPlan } from './tabClose';
import { closeWithoutAsking } from './tabCloseSetting';
import { toCss } from './uiZoom';

/** Tab whose close was asked while it had unsaved changes: it shows Save / Don't save / Cancel. */
const asking = signal<number | null>(null);

/** Close a tab (×, middle click, Ctrl+W): at once when it is saved, else ask in the tab. */
export function requestCloseTab(id: number) {
  if (closeTab(id)) { if (asking.peek() === id) asking.value = null; return; }
  asking.value = id;
}

/** Ctrl+W: closes the tab shown. In a sheet's tab ("↳ X1") that is the sheet's tab: the circuit's whole tab closed
 *  (at once when saved) while the user meant to leave the sheet. */
export function closeActiveTab() {
  const ids = sheetPath.peek().map(r => r.id);
  if (ids.length) closeSheetTab(activeTab.peek(), ids); else requestCloseTab(activeTab.peek());
}

/** The tab menu (right-click, the Menu key or Shift+F10 on a tab): where it is and for which tab. */
const tabMenu = signal<{ id: number; x: number; y: number } | null>(null);
/** A bulk close waiting for its one answer about the unsaved tabs. */
const bulkAsk = signal<{ plan: BulkPlan; titles: string[] } | null>(null);

/** Close several tabs: at once when none has unsaved changes (or the setting says not to ask), else one question for all. */
export function requestBulkClose(id: number, mode: BulkMode) {
  const plan = planBulkClose(tabs.peek(), id, mode, closeWithoutAsking.peek());
  asking.value = null;
  if (plan.ask) { bulkAsk.value = { plan, titles: tabs.peek().filter(t => plan.unsaved.includes(t.id)).map(tabName) }; return; }
  void runBulkClose(plan, 'silent', { close: closeTab, saveAndClose });
}
async function answerBulk(answer: 'save' | 'discard') {
  const b = bulkAsk.peek(); bulkAsk.value = null;
  if (b) await runBulkClose(b.plan, answer, { close: closeTab, saveAndClose });
}

/** Save the tab (it becomes the active one: Save works on the open circuit), then close it; a cancelled Save keeps it. */
async function saveAndClose(id: number): Promise<boolean> {
  asking.value = null;
  if (activeTab.peek() !== id) switchTab(id);
  if (await saveFile()) { closeTab(id, true); return true; }
  return false;
}

/** Switch to the next (+1) or previous (-1) tab, wrapping around (Ctrl+Tab / Ctrl+Shift+Tab). */
export function cycleTab(dir: 1 | -1) {
  const list = tabs.peek();
  if (list.length < 2) return;
  const i = list.findIndex(t => t.id === activeTab.peek());
  switchTab(list[(i + dir + list.length) % list.length].id);
}

/** The tab's name: the file name once saved, else (and for an opened example) the circuit's own name. */
const tabName = (t: DocTab) => (t.path && !t.example ? t.title : t.name);
const tabState = (t: DocTab) => (t.example ? ' · example' : t.path ? '' : ' · not saved');
/** The tab list (▾) is open; the tab being renamed (double-click on a circuit that has no file yet). */
const listOpen = signal(false);
const renaming = signal<number | null>(null);

/** Rename the active circuit (doc.name, one undo step). */
function rename(text: string) {
  const name = text.trim();
  renaming.value = null;
  if (name && name !== root.peek().name) applyOps({ op: 'doc', key: 'name', value: name }, 'user', { summary: `Renamed the circuit to ${name}` });
}

/** The right-click menu of a tab. Esc closes it, the arrow keys move, Enter picks. */
function TabMenu() {
  const m = tabMenu.value!;
  const ref = useRef<HTMLDivElement>(null);
  const close = () => { tabMenu.value = null; };
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    // (screen px from the rect and the window, written as CSS px: they differ under the web app's CSS zoom)
    const r = el.getBoundingClientRect();
    if (r.right > window.innerWidth - 8) el.style.left = toCss(Math.max(8, window.innerWidth - 8 - r.width)) + 'px';
    if (r.bottom > window.innerHeight - 8) el.style.top = toCss(Math.max(8, window.innerHeight - 8 - r.height)) + 'px';
    el.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    const down = (e: Event) => { if (!(e.target as HTMLElement).closest?.('.dt-ctx')) close(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = [...el.querySelectorAll<HTMLElement>('button:not(:disabled)')];
      const i = items.indexOf(document.activeElement as HTMLElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    window.addEventListener('mousedown', down, true); window.addEventListener('keydown', key, true); window.addEventListener('blur', close);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); window.removeEventListener('blur', close); };
  }, []);
  const can = bulkEnabled(tabs.value, m.id);
  const act = (f: () => void) => () => { close(); f(); };
  return createPortal(
    <div ref={ref} class="drop ctx-menu dt-ctx" role="menu" aria-label="Tab options" style={{ left: toCss(m.x) + 'px', top: toCss(m.y) + 'px' }}>
      <button role="menuitem" onClick={act(() => requestCloseTab(m.id))}><span />Close<kbd>Ctrl+W</kbd></button>
      <button role="menuitem" disabled={!can.others} onClick={act(() => requestBulkClose(m.id, 'others'))}><span />Close other tabs<span /></button>
      <button role="menuitem" disabled={!can.right} onClick={act(() => requestBulkClose(m.id, 'right'))}><span />Close tabs to the right<span /></button>
      <button role="menuitem" disabled={!can.all} title="Leaves one blank sheet" onClick={act(() => requestBulkClose(m.id, 'all'))}><span />Close all tabs<span /></button>
    </div>,
    document.body,
  );
}

export function DocTabs() {
  // the tab list closes on a click elsewhere or Esc
  useLayoutEffect(() => {
    if (!listOpen.value) return;
    const off = (e: Event) => { if (!(e.target as HTMLElement).closest?.('.dt-menu, .dt-list')) listOpen.value = false; };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); listOpen.value = false; } };
    window.addEventListener('mousedown', off, true); window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('mousedown', off, true); window.removeEventListener('keydown', esc, true); };
  }, [listOpen.value]);
  // Esc answers a Save / Don't save / Cancel prompt with Cancel (the prompt stayed on the tab until a button was clicked)
  useLayoutEffect(() => {
    if (asking.value === null) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); asking.value = null; } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [asking.value]);
  useLayoutEffect(() => {
    if (!bulkAsk.value) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); bulkAsk.value = null; } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [bulkAsk.value]);
  const list = tabs.value;
  // sheets opened for editing get their own tabs after their circuit's tab (same document: edits are the circuit's)
  sheetTabs.value; root.value;
  const here = sheetPath.value.map(r => r.id).join('/');
  return (
    <div class="doctabs">
      {/* many tabs scroll, with ‹ › arrows; the active tab is scrolled into view */}
      <ScrollTabs label="Open circuits" cls="doctabs-strip">
        {list.flatMap(t => {
          const on = t.id === activeTab.value && !here, name = tabName(t);
          const canRename = on && (!t.path || !!t.example);
          return [
            <div key={t.id} class={'doctab' + (on ? ' on' : '') + (tabMenu.value?.id === t.id ? ' ctx-open' : '')} role="tab" aria-selected={on}
              onMouseDown={e => { if (e.button === 1) e.preventDefault(); }}
              onMouseUp={e => { if (e.button === 1) { e.preventDefault(); requestCloseTab(t.id); } }}
              onContextMenu={e => { e.preventDefault(); tabMenu.value = { id: t.id, x: e.clientX, y: (e.currentTarget.closest('.doctabs') ?? e.currentTarget).getBoundingClientRect().bottom }; }}
              onKeyDown={e => { if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); tabMenu.value = { id: t.id, x: r.left, y: (e.currentTarget.closest('.doctabs') ?? e.currentTarget).getBoundingClientRect().bottom }; } }}>
              {renaming.value === t.id && on
                ? <input class="input dt-ren" aria-label="Circuit name" value={t.name} ref={el => { if (el && document.activeElement !== el) { el.focus(); el.select(); } }}
                  onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') rename((e.currentTarget as HTMLInputElement).value); if (e.key === 'Escape') renaming.value = null; }}
                  onBlur={e => { if (renaming.value === t.id) rename((e.currentTarget as HTMLInputElement).value); }} />
                : <button class="dt-l" onClick={() => { if (t.id === activeTab.peek()) gotoSheetLevel(0); else switchTab(t.id); }} onDblClick={() => { if (canRename) renaming.value = t.id; }}
                  title={t.example ? `${name} · an example: Save as keeps a copy` : t.path ? t.path : `${name} · not saved yet${canRename ? ' · double-click to rename' : ''}`}>{name}{tabState(t)}{t.dirty ? ' •' : ''}</button>}
              {asking.value === t.id
                ? <span class="dt-ask" role="group" aria-label={`${name} has unsaved changes`}>
                  <button class="dt-x dt-confirm dt-save" onClick={() => saveAndClose(t.id)}>Save</button>
                  <button class="dt-x dt-confirm" title="Close and lose the unsaved changes" onClick={() => { asking.value = null; closeTab(t.id, true); }}>Don't save</button>
                  <button class="dt-x dt-confirm dt-cancel" onClick={() => { asking.value = null; }}>Cancel</button>
                </span>
                : <button class="dt-x" aria-label={`Close ${name}`} title="Close (Ctrl+W, middle click)" onClick={() => requestCloseTab(t.id)}>×</button>}
            </div>,
            ...liveSheetTabs(t.id).map(sh => {
              const key = sh.ids.join('/'), son = t.id === activeTab.value && here === key;
              const open = async () => { if (t.id !== activeTab.peek()) switchTab(t.id); await gotoSheetPath(sh.ids); };
              return (
                <div key={t.id + ':' + key} class={'doctab dt-sheet' + (son ? ' on' : '')} role="tab" aria-selected={son}
                  onMouseDown={e => { if (e.button === 1) e.preventDefault(); /* no autoscroll on a middle click, as on the circuit's tab */ }}
                  onMouseUp={e => { if (e.button === 1) { e.preventDefault(); closeSheetTab(t.id, sh.ids); } }}>
                  <button class="dt-l" onClick={open} title={`Subcircuit ${sh.name} of ${name}: its edits are part of ${name} (saved and simulated with it)`}>↳ {sh.name}</button>
                  <button class="dt-x" aria-label={`Close subcircuit ${sh.name}`} title="Close this sheet's tab" onClick={() => closeSheetTab(t.id, sh.ids)}>×</button>
                </div>
              );
            }),
          ];
        })}
      </ScrollTabs>
      {list.length > 1 && <button class="dt-list" aria-label="All open circuits" title="All open circuits" aria-haspopup="menu" aria-expanded={listOpen.value} onClick={() => { listOpen.value = !listOpen.value; }}>▾</button>}
      {tabMenu.value && <TabMenu />}
      {bulkAsk.value && <div class="dt-bulk" role="alertdialog" aria-label="Unsaved changes">
        <div class="dt-bulk-t">{bulkAsk.value.titles.length === 1 ? `${bulkAsk.value.titles[0]} has unsaved changes.` : `${bulkAsk.value.titles.length} circuits have unsaved changes:`}</div>
        {bulkAsk.value.titles.length > 1 && <ul>{bulkAsk.value.titles.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        <div class="dt-bulk-b">
          <button class="btn2 pri" onClick={() => { void answerBulk('save'); }}>Save</button>
          <button class="btn2" title="Close and lose the unsaved changes" onClick={() => { void answerBulk('discard'); }}>Don't save</button>
          <button class="btn2" onClick={() => { bulkAsk.value = null; }}>Cancel</button>
        </div>
      </div>}
      {listOpen.value && <div class="dt-menu" role="menu" aria-label="Open circuits">
        {list.map(t => <button key={t.id} role="menuitem" class={t.id === activeTab.value ? 'on' : ''} onClick={() => { listOpen.value = false; switchTab(t.id); }}>{tabName(t)}{tabState(t)}{t.dirty ? ' •' : ''}</button>)}
      </div>}
    </div>
  );
}
