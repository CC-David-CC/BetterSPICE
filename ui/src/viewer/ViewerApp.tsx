// The BetterSPICE viewer: the canvas, the live scope, play / pause / speed and the Inspector. No file system, no library,
// no agent hub, no updates. Edits (a slider, a value, a moved part) stay in this window and are never saved back.
import { useEffect } from 'preact/hooks';
import { effect } from '@preact/signals';
import '@/styles/base.css';
import '@/styles/shell.css';
import '@/styles/panels.css';
import './viewer.css';
import { running, simTime, sim, doc } from '@/shell/adapters';
import { EditorCanvas } from '@/shell/editor-slot';
import { Dock } from '@/panels/scope/Dock';
import { Resizer } from '@/shell/Resizer';
import { Timebase } from '@/shell/Timebase';
import { lazyComponent } from '@/shell/lazy';
import { Icon, Wordmark } from '@/shell/icons';
import { eng } from '@/shell/format';
import { theme, themeId, THEMES, nextTheme, voltageColours, toasts, dismissToast, holdToast, hiddenPanes, togglePane, docTitle } from '@/state/ui';
import { viewFit, dirty } from '@/state/circuit';
import { haltReason, emptySheet } from '@/shell/CanvasSlot';
import { pickFile } from '@/shell/files';
import { loaded, vendorNote, loadFromPage, loadFile, revert } from './load';
import { installViewerKeys, runViewerCommand } from './keys';
import { installTouch } from './touch';
import { activeTool } from '@/state/ui';
import { selection, canUndo, canRedo } from '@/state/circuit';
import { viewCss } from '@/shell/uiZoom';

/** In a page of the website (?embed): no wordmark, name or theme button (the page around it shows them). Read when drawn:
 *  the bundle can render before this module's top level has run. */
const isEmbed = () => /[?&]embed/.test(location.search);
const isTouch = () => navigator.maxTouchPoints > 0 || 'ontouchstart' in window;

const Inspector = lazyComponent(() => import('@/panels/inspector/Inspector').then(m => m.Inspector));

effect(() => { const el = document.documentElement; el.dataset.ground = theme.value; el.dataset.theme = themeId.value; el.dataset.vcolor = voltageColours.value; });
effect(() => { const l = loaded.value; document.title = l.state === 'ready' ? `${docTitle.value.replace(/\.bsc$/, '')} - BetterSPICE viewer` : 'BetterSPICE viewer'; });

const simTimeText = () => eng(simTime.value, 's', 4);

function Bar() {
  const l = loaded.value;
  const ready = l.state === 'ready';
  return (
    <div class="tool vbar" role="toolbar" aria-label="Viewer">
      <div class="tool-row">
        {!isEmbed() && <div class="tg vmark"><Wordmark height={18} /><span>Viewer</span></div>}
        {!isEmbed() && <div class="tg vname" title={ready ? doc.value.name : ''}><span>{ready ? doc.value.name : 'No circuit'}</span></div>}
        {ready && <>
          <div class="tg wide vrun">
            {haltReason.value
              ? <button class="run halt" title="The engine stopped on an error: open the Diagnostics tab below" onClick={() => { sim.reset(); sim.play(); }}><Icon name="close" size={16} />Halted</button>
              : <button class="run" aria-label="Run or pause (Space or Ctrl+R)" title="Run or pause (Space or Ctrl+R)" onClick={() => sim.toggle()}><Icon name={running.value ? 'pause' : 'play'} size={16} />{running.value ? 'Pause' : 'Run'}</button>}
            <button class="tb" title="Step the simulation" aria-label="Step" onClick={() => sim.step()}><Icon name="step" /></button>
            <button class="tb" title="Restart the simulation from time zero" aria-label="Restart" onClick={() => { sim.reset(); }}><Icon name="reset" /></button>
            <div class="read"><small>Sim time</small><span class="figure">{simTimeText()}</span></div>
          </div>
          <div class="tg vedit" role="group" aria-label="Edit">
            <button class={'tb' + (activeTool.value === 'select' ? ' on' : '')} title="Select and move (Esc)" aria-label="Select" aria-pressed={activeTool.value === 'select'} onClick={() => runViewerCommand('tool.select')}><Icon name="select" /></button>
            <button class={'tb' + (activeTool.value === 'wire' ? ' on' : '')} title="Draw a wire (W): click a pin, click the corners, click the end. Esc stops" aria-label="Wire" aria-pressed={activeTool.value === 'wire'} onClick={() => runViewerCommand('tool.wire')}><Icon name="wire" /></button>
            <button class="tb" title="Delete the selection (Del)" aria-label="Delete" disabled={!selection.value.length} onClick={() => runViewerCommand('edit.delete')}><Icon name="trash" /></button>
            <button class="tb" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!canUndo.value} onClick={() => runViewerCommand('edit.undo')}><Icon name="undo" /></button>
            <button class="tb" title="Redo (Ctrl+Y)" aria-label="Redo" disabled={!canRedo.value} onClick={() => runViewerCommand('edit.redo')}><Icon name="redo" /></button>
          </div>
          <div class="tg wide vtime"><Timebase /></div>
          <div class="tg">
            <button class="tb" title="Fit the circuit in the window" aria-label="Fit" onClick={viewFit}><Icon name="fit" /></button>
            <button class={'tb' + (hiddenPanes.value.includes('side') ? '' : ' on')} title="Show or hide the Inspector" aria-label="Inspector" aria-pressed={!hiddenPanes.value.includes('side')} onClick={() => togglePane('side')}><Icon name="pane" /></button>
          </div>
          {dirty.value && <div class="tg vrevert"><button class="btn2 sm" title="Open the circuit again as it arrived. Your edits are dropped." onClick={revert}>Revert edits</button></div>}
        </>}
        <div class="tg last vright">
          {ready && <span class="vnote" title="Edits in this window are never saved or sent anywhere. Reload the page or Revert to start again.">Edits are not saved</span>}
          <button class="btn2 sm" title="Open a .bsc circuit file from this computer" onClick={async () => { const f = await pickFile('.bsc,.json,application/json'); if (f) void loadFile(f); }}>Open file</button>
          {!isEmbed() && <button class="btn2 sm" title="Next theme: Dark, Graphite, Slate, Gray, Light" aria-label="Theme" onClick={nextTheme}>{THEMES.find(t => t.id === themeId.value)?.label ?? 'Dark'}</button>}
        </div>
      </div>
    </div>
  );
}

function Notice() {
  const l = loaded.value;
  const v = vendorNote.value;
  if (l.state === 'error') return (
    <div class="vmsg err" role="alert"><b>This circuit did not open</b><p>{l.message}</p>
      <p class="vhint">Ask the sender for the link again, or open the .bsc file with <b>Open file</b>.</p></div>
  );
  if (l.state === 'loading') return <div class="vmsg" role="status"><b>Opening {l.what}</b></div>;
  if (l.state === 'empty') return (
    <div class="vmsg" role="note"><b>Open a circuit</b>
      <p>Open a share link, or a .bsc file from this computer. Drop a file anywhere on this page.</p>
      <p><button class="btn2 pri sm" onClick={async () => { const f = await pickFile('.bsc,.json,application/json'); if (f) void loadFile(f); }}>Open file</button></p>
      <p class="vhint">A share link is made in BetterSPICE with File &gt; Share link. Nothing you open here is sent to a server.</p></div>
  );
  if (v && v.names.length) return (
    <div class="vbanner warn" role="note">
      Vendor models in this circuit are not included in the viewer ({v.names.slice(0, 4).join(', ')}{v.names.length > 4 ? ` and ${v.names.length - 4} more` : ''}).
      Those parts run as generic devices, or not at all, so results near them are approximate. The desktop app runs the real vendor models.
    </div>
  );
  return null;
}

export function ViewerApp() {
  useEffect(() => {
    installViewerKeys();
    const rootEl = document.getElementById('app');
    if (rootEl) installTouch(rootEl, isEmbed());
    void loadFromPage();
    const onHash = () => { void loadFromPage(); };
    window.addEventListener('hashchange', onHash);
    // Space (run / pause) and the other canvas keys are the editor's own (the viewer has nothing to rotate); Ctrl+R runs / pauses
    // too, as in the editor, and never reloads the page
    const ctrlR = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'r') return;
      e.preventDefault();
      if (!e.repeat && !(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')) sim.toggle();
    };
    window.addEventListener('keydown', ctrlR);
    const dragOk = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const over = (e: DragEvent) => { if (dragOk(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; } };
    const drop = (e: DragEvent) => { if (!dragOk(e)) return; e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) void loadFile(f); };
    window.addEventListener('dragover', over); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('keydown', ctrlR); window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, []);
  const hideSide = hiddenPanes.value.includes('side');
  const state = loaded.value.state;
  return (
    <div class={'app viewer' + (hideSide ? ' hide-side' : '') + (state === 'ready' ? '' : ' v-none') + (isEmbed() ? ' embed' : '') + (selection.value.length ? ' has-sel' : '')}>
      <Bar />
      <main class="canvas" aria-label="Schematic">
        <EditorCanvas />
        {state === 'ready' && emptySheet.value && <div class="vmsg" role="note"><b>Empty sheet</b><p>This circuit has no parts.</p></div>}
        <Notice />
      </main>
      <aside class="side" aria-label="Inspector">
        <Resizer v="--side-w" edge="left" min={240} max={() => viewCss().w * 0.45} label="the inspector" />
        <section class="panel insp-panel"><h2>Inspector<button class="tb vside-x" title="Close (tap an empty spot of the sheet)" aria-label="Close the Inspector" onClick={() => { selection.value = []; }}><Icon name="close" size={14} /></button></h2><Inspector /></section>
      </aside>
      <Dock />
      <footer class="status">
        {state === 'ready' && <span>Engine <b>{running.value ? 'running' : 'paused'}</b></span>}
        <span class="grow" />
        <span class="hint-keys">{isTouch()
          ? (isEmbed() ? <>One finger scrolls the page · two fingers move and zoom the circuit · tap a part for its values · Wire button, then tap a pin, the corners, the end</> : <>Tap a part for its values · drag a part to move it · Wire tool: tap pin, corners, end · two fingers move and zoom</>)
          : <><kbd>W</kbd> wire · drag from a pin to wire · drag a part to move · <kbd>Del</kbd> delete · <kbd>Ctrl+Z</kbd> undo · <kbd>Space</kbd> run / pause · wheel zoom · click a part for its values</>}</span>
      </footer>
      {toasts.value.length > 0 && (
        <div class="toasts" role="status" aria-live="polite">
          {toasts.value.map((t, i, a) => (
            <div key={t.id} class={'toast ' + t.kind} title="Click to dismiss" onClick={() => dismissToast(t.id)} onMouseEnter={() => holdToast(t.id, true)} onMouseLeave={() => holdToast(t.id, false)}>
              <span id={i === a.length - 1 ? 'toast' : undefined}>{t.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
