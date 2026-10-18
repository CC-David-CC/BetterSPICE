// Center canvas slot: the editor canvas, the AI presence bar and the engine state pills.
import { computed } from '@preact/signals';
import { running, halted, diags } from './adapters';
import { AgentPresence } from './AgentPresence';
import { EditorCanvas } from './editor-slot';
import { runCommand } from './commands';

/** The error that stopped the engine (first error diagnostic), or null while it can run. */
export const haltReason = computed(() => (halted.value ? diags.value.find(d => d.severity === 'error')?.code ?? 'error' : null));

export function CanvasSlot() {
  const why = haltReason.value;
  return (
    <main class="canvas" aria-label="Schematic">
      <EditorCanvas />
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
