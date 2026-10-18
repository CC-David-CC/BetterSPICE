// Center canvas slot. Hosts the editor's EditorCanvas once '@/editor' lands (see adapters.ts).
import { running } from './adapters';
import { AgentPresence } from './AgentPresence';
import { EditorCanvas } from './editor-slot';

export function CanvasSlot() {
  return (
    <main class="canvas" aria-label="Schematic">
      <EditorCanvas />
      <AgentPresence />
      <div class="ctag">
        <span class="pill"><i class={running.value ? '' : 'off'} />{running.value ? 'Running' : 'Paused'}</span>
        <span class="pill">Live engine · real MNA, Newton, companion models</span>
      </div>
    </main>
  );
}
