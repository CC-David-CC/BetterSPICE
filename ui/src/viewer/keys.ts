// The viewer's keys: a small set of the editor's commands, so people can draw wires, move, delete and undo in the demo
// (nothing is saved). The editor canvas handles undo, redo, delete, fit and step itself; the shell's handler runs the
// rest (W, Esc). Space keeps running and pausing, as the viewer always did.
import { registerAll, installHotkeys, type Command } from '@/shell/commands';
import { undo, redo, canUndo, canRedo, sim, editor } from '@/shell/adapters';
import { activeTool } from '@/state/ui';
import * as C from '@/state/circuit';

const tool = (t: 'select' | 'wire') => () => { activeTool.value = t; editor.setTool(t); };
const hasSel = () => C.selection.value.length > 0;

export const VIEWER_COMMANDS: Command[] = [
  { id: 'sim.toggle', label: 'Run or pause', hotkey: 'Space', scope: 'editor', run: () => sim.toggle() },
  { id: 'tool.wire', label: 'Wire', hotkey: 'W', scope: 'editor', run: tool('wire'), checked: () => activeTool.value === 'wire' },
  { id: 'tool.select', label: 'Select', hotkey: 'Esc', scope: 'editor', run: tool('select'), checked: () => activeTool.value === 'select' },
  { id: 'edit.delete', label: 'Delete', hotkey: 'Del / Backspace', scope: 'editor', enabled: hasSel, run: () => C.deleteSelection() },
  { id: 'edit.undo', label: 'Undo', hotkey: 'Ctrl+Z', scope: 'editor', enabled: () => canUndo.value, run: undo },
  { id: 'edit.redo', label: 'Redo', hotkey: 'Ctrl+Y / Ctrl+Shift+Z', scope: 'editor', enabled: () => canRedo.value, run: redo },
  { id: 'view.fit', label: 'Fit', hotkey: 'F', scope: 'editor', run: () => editor.zoomFit() },
  { id: 'sim.step', label: 'Step one timestep', hotkey: '.', scope: 'editor', run: () => sim.step() },
];

let done = false;
export function installViewerKeys() {
  if (done) return;
  done = true;
  registerAll(VIEWER_COMMANDS.map(c => ({ ...c })));
  installHotkeys(() => false);
}

export const runViewerCommand = (id: string) => { const c = VIEWER_COMMANDS.find(x => x.id === id); if (c && (!c.enabled || c.enabled())) c.run(); };
