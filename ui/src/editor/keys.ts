// Editor key table (canvas focus, no text field focused). AG3 generates docs/HOTKEYS.md and the duplicate check from it.
// The handlers live in editor.ts (onKey); keep this table in sync when a key changes.
/** `cmds`: the commands whose current keys the row shows in the Keyboard shortcuts window (the user may have changed them); `keys` is the default, for the docs */
export interface EditorKey { keys: string; action: string; when?: string; cmds?: string[] }

export const EDITOR_KEYS: EditorKey[] = [
  // draft parts (docs/ARCHITECTURE.md "Draft parts")
  { keys: 'R', action: 'Place resistor' }, { keys: 'C', action: 'Place capacitor' }, { keys: 'L', action: 'Place inductor' },
  { keys: 'D', action: 'Place diode' }, { keys: 'Shift+D', action: 'Place LED' }, { keys: 'Q', action: 'Place NPN transistor' }, { keys: 'Shift+Q', action: 'Place PNP transistor' },
  { keys: 'M', action: 'Place N-channel MOSFET' }, { keys: 'Shift+M', action: 'Place P-channel MOSFET' }, { keys: 'J', action: 'Place JFET' },
  { keys: 'U', action: 'Place op-amp' }, { keys: 'K', action: 'Place relay' }, { keys: 'Shift+K', action: 'Place latching relay' }, { keys: 'S', action: 'Place switch' },
  { keys: 'V', action: 'Place DC voltage source' }, { keys: 'A', action: 'Place AC (sine) source' }, { keys: 'I', action: 'Place current source' },
  { keys: 'B', action: 'Place power block (opens Power blocks)' }, { keys: 'X', action: 'Place subcircuit / IC' }, { keys: 'G', action: 'Place ground' }, { keys: 'Shift+F', action: 'Place fuse' },
  // tools
  { keys: 'W', action: 'Wire tool' }, { keys: 'Shift+W', action: 'Bus tool' }, { keys: 'Shift+E', action: 'Bus entry tool (R turns it)' }, { keys: 'P', action: 'Probe tool' }, { keys: 'Shift+P', action: 'Meter probe tool (the probe shows its value on the schematic)' }, { keys: 'N', action: 'Net label tool' },
  { keys: 'Shift+N', action: 'Global label tool' }, { keys: 'Shift+G', action: 'Power flag tool (VCC)' },
  { keys: 'T', action: 'Text tool' }, { keys: 'Shift+L', action: 'Line tool' }, { keys: 'Shift+R', action: 'Rectangle tool' },
  // while placing
  { keys: 'Same part key', action: 'Rotate the part being placed (another part key switches to that part)', when: 'placing' }, { keys: 'Space / Ctrl+E', action: 'Rotate / mirror the part being placed (Shift+Space: counter-clockwise)', when: 'placing', cmds: ['edit.rotate', 'edit.mirror'] },
  { keys: 'Tab', action: 'Next ground domain: main, ISO1, …, a new one', when: 'placing a ground' },
  // edit
  { keys: 'Space', action: 'Rotate selection, or the part being dragged, in place (Shift: counter-clockwise)' }, { keys: 'Hold Space + drag', action: 'Pan (a tap that panned does not rotate)' }, { keys: 'Ctrl+E', action: 'Mirror selection' },
  { keys: 'O', action: 'Pin the live values of the part under the mouse (else the selected parts) as a card on the schematic; again: unpin', cmds: ['part.pin'] },
  { keys: 'Delete / Backspace', action: 'Delete selection' }, { keys: 'Ctrl+C', action: 'Copy' }, { keys: 'Ctrl+X', action: 'Cut' },
  { keys: 'Ctrl+V', action: 'Paste at the mouse (system clipboard fallback)' }, { keys: 'Ctrl+D', action: 'Duplicate' }, { keys: 'Ctrl+A', action: 'Select all' },
  { keys: 'Ctrl+Z', action: 'Undo' }, { keys: 'Ctrl+Y / Ctrl+Shift+Z', action: 'Redo' },
  { keys: 'Arrow keys', action: 'Nudge selection 1 grid (Shift: 5)', when: 'selection' },
  { keys: 'Ctrl+S', action: 'Save (Shift: Save as)' }, { keys: 'Ctrl+O', action: 'Open' },
  { keys: 'Esc', action: 'Cancel / back to select / clear selection' },
  // view and simulation
  { keys: 'F', action: 'Fit view' }, { keys: 'Ctrl+R', action: 'Run / pause the live simulation' }, { keys: '.', action: 'Step one timestep' },
  // mouse
  { keys: 'Wheel / pinch', action: 'Zoom at cursor' }, { keys: 'Alt+Wheel on a part', action: 'Step its value through standard values (E12, E24, E96)' }, { keys: 'Middle / right drag, two-finger scroll', action: 'Pan' },
  { keys: 'Right-click part', action: 'Context menu' }, { keys: 'Double-click part', action: 'Assign model' },
  { keys: 'Double-click value label', action: 'Edit value' }, { keys: 'Double-click net label', action: 'Rename net' },
  { keys: 'Double-click power flag, global label or sheet port', action: 'Rename it' },
  { keys: 'Double-click text note', action: 'Edit the text in place (Enter new line, Ctrl+Enter or click away to finish, Esc cancels)' },
  { keys: 'Double-click probe tag', action: 'Name the probe' },
  { keys: 'Double-click sheet', action: 'Open sheet' }, { keys: 'Drag from a pin', action: 'Draw a wire' },
  { keys: 'Alt+click', action: 'Add the net or part current as a trace to the plot', when: 'Split view' },
  { keys: 'Shift+click', action: 'Probe against GND (on an isolated side the probe reads against its own ground)', when: 'probe tool' },
];
