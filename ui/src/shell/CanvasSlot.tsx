// Center canvas slot: the editor canvas, the AI presence bar and the engine state pills.
import { computed } from '@preact/signals';
import { running, halted, diags, doc } from './adapters';
import { AgentPresence } from './AgentPresence';
import { EditorCanvas } from './editor-slot';
import { runCommand } from './commands';

/** A sheet with no parts yet: nothing to diagnose. "No ground" and the JS-engine fallback it triggers made the first
 *  screen of a new circuit look broken. */
export const emptySheet = computed(() => doc.value.parts.length === 0);
/** Diagnostics as the shell shows them (status bar, Diagnostics panel, halt pill): none for an empty sheet. */
export const shownDiags = computed(() => (emptySheet.value ? [] : diags.value));
/** The error that stopped the engine (first error diagnostic), or null while it can run. */
export const haltReason = computed(() => (halted.value && !emptySheet.value ? shownDiags.value.find(d => d.severity === 'error')?.code ?? 'error' : null));

export function CanvasSlot() {
  const why = haltReason.value;
  return (
    <main class="canvas" aria-label="Schematic">
      <EditorCanvas />
      {emptySheet.value && (
        <div class="empty-hint" role="note">
          <b>Empty sheet</b>
          <span>Press <kbd>R</kbd> <kbd>C</kbd> <kbd>L</kbd> <kbd>V</kbd> <kbd>G</kbd> to place a part, <kbd>W</kbd> to wire, or click a part in the library.</span>
          <span><kbd>Ctrl</kbd> <kbd>K</kbd> finds every command.</span>
          <span class="empty-acts"><button class="btn2 sm" onClick={() => runCommand('examples.open')}>Open an example <kbd>E</kbd></button><button class="btn2 sm" onClick={() => runCommand('file.import')}>Import KiCad / EasyEDA…</button></span>
        </div>
      )}
      <AgentPresence />
      <div class="ctag">
        {why ? (
          <button class="pill halt" title="The engine stopped on an error: open Diagnostics" onClick={() => runCommand('view.diagnostics')}><i class="err" />Halted · {why}</button>
        ) : (
          <span class="pill"><i class={running.value ? '' : 'off'} />{running.value ? 'Running' : 'Paused'}</span>
        )}
        <span class="pill">Live engine · real MNA, Newton, companion models</span>
      </div>
    </main>
  );
}
