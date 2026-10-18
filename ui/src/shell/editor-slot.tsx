// Placeholder for the editor canvas. Replace with: export { EditorCanvas } from '@/editor';
import { doc } from './adapters';

export function EditorCanvas() {
  return <div class="canvas-ph" data-placeholder="editor"><span>Schematic canvas · {doc.value.parts.length} parts · editor module pending</span></div>;
}
