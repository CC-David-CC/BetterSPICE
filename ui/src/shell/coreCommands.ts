// Shell commands: every action gets a menu entry, a hotkey and a palette entry.
import { registerAll, type Command } from './commands';
import {
  viewMode, dialog, openMenu, openDialog, closeDialog, scopeTab, theme, voltageColours, followAI, agentPresence, takeOver,
  activeTool, showToast, docTitle, logActivity, activity,
} from '@/state/ui';
import { applyOps, undo, redo, canUndo, canRedo, newDoc, openDoc, saveDocJson, selection, doc, sim, running, speed, editor, type Doc } from './adapters';
import { analysisKind, runCurrentAnalysis } from '@/panels/analysis/state';
import * as FILE from '@/editor/file';
import { runImport } from '@/panels/import/importer';
import { generateReport } from '@/panels/report/report';
import { openModelDialog } from '@/panels/model/ModelDialog';
import { dockExtra } from '@/panels/dock-state';
import { select } from '@/state/circuit';

const place = (type: string, variant?: string) => () => { activeTool.value = 'place'; editor.place(type, variant); };
const tool = (t: string) => () => { activeTool.value = t; editor.setTool(t); };
const setDock = (t: typeof scopeTab.value) => () => { if (viewMode.value === 'analysis') viewMode.value = 'schematic'; scopeTab.value = t; dockExtra.value = 'none'; };
const hasSel = () => selection.value.length > 0;

function escape() {
  if (dialog.value) { closeDialog(); return; }
  if (openMenu.value) { openMenu.value = null; return; }
  if (agentPresence.value) { takeOver(); return; }
  if (selection.value.length) { selection.value = []; return; }
  activeTool.value = 'select'; editor.setTool('select');
}

export function registerCoreCommands() {
  const cmds: Command[] = [
    // File
    { id: 'file.new', label: 'New circuit', hotkey: 'Ctrl+N', menuPath: 'File/New', group: 0, run: newDoc },
    { id: 'file.open', label: 'Open…', hotkey: 'Ctrl+O', menuPath: 'File/Open', group: 0, run: () => { FILE.openFile(); } },
    { id: 'file.save', label: 'Save', hotkey: 'Ctrl+S', menuPath: 'File/Save', group: 1, run: () => { FILE.saveFile().then(p => { if (p) showToast(`Saved ${p.split(/[\\/]/).pop()}`); }); } },
    { id: 'file.saveAs', label: 'Save as…', hotkey: 'Ctrl+Shift+S', menuPath: 'File/Save as', group: 1, run: () => { FILE.saveFileAs().then(p => { if (p) showToast(`Saved ${p.split(/[\\/]/).pop()}`); }); } },
    { id: 'file.report', label: 'Generate report…', hotkey: 'Ctrl+Shift+G', menuPath: 'File/Report', group: 2, run: () => { generateReport(); } },
    { id: 'file.import', label: 'Import KiCad / EasyEDA Pro / LTspice…', hotkey: 'Ctrl+I', menuPath: 'File/Import', group: 2, run: () => { runImport(); } },
    { id: 'file.exportNetlist', label: 'Export SPICE netlist…', hotkey: 'Ctrl+Shift+E', menuPath: 'File/Export', group: 2, run: () => showToast('Netlist export arrives with the engine build') },
    { id: 'file.exportPng', label: 'Export picture (PNG)…', hotkey: 'Ctrl+Shift+P', menuPath: 'File/Export PNG', group: 2, run: () => showToast('Picture export arrives with the editor canvas') },
    // Edit
    { id: 'edit.undo', label: 'Undo', hotkey: 'Ctrl+Z', menuPath: 'Edit/Undo', group: 0, run: undo, enabled: () => canUndo.value },
    { id: 'edit.redo', label: 'Redo', hotkey: 'Ctrl+Y / Ctrl+Shift+Z', menuPath: 'Edit/Redo', group: 0, run: redo, enabled: () => canRedo.value },
    { id: 'edit.cut', label: 'Cut', hotkey: 'Ctrl+X', menuPath: 'Edit/Cut', group: 1, enabled: hasSel, run: () => editor.cut() },
    { id: 'edit.copy', label: 'Copy', hotkey: 'Ctrl+C', menuPath: 'Edit/Copy', group: 1, enabled: hasSel, run: () => { if (editor.copy()) showToast(`Copied ${selection.value.length} item(s)`); } },
    { id: 'edit.paste', label: 'Paste', hotkey: 'Ctrl+V', menuPath: 'Edit/Paste', group: 1, enabled: () => editor.hasClipboard(), run: () => editor.paste() },
    { id: 'edit.delete', label: 'Delete', hotkey: 'Del', menuPath: 'Edit/Delete', group: 1, enabled: hasSel, run: () => editor.deleteSelection() },
    { id: 'edit.selectAll', label: 'Select all', hotkey: 'Ctrl+A', menuPath: 'Edit/Select all', group: 2, run: () => { selection.value = doc.value.parts.map(p => p.id); } },
    { id: 'part.assignModel', label: 'Assign model…', hotkey: 'Ctrl+M', menuPath: 'Edit/Assign model', group: 4, enabled: () => selection.value.some(id => doc.value.parts.some(p => p.id === id)), run: () => { const id = selection.value.find(i => doc.value.parts.some(p => p.id === i)); if (id) openModelDialog(id, 'library'); } },
    { id: 'part.quickModel', label: 'Quick model from datasheet…', hotkey: 'Ctrl+Shift+M', menuPath: 'Edit/Quick model', group: 4, enabled: () => selection.value.some(id => doc.value.parts.some(p => p.id === id)), run: () => { const id = selection.value.find(i => doc.value.parts.some(p => p.id === i)); if (id) openModelDialog(id, 'quick'); } },
    { id: 'edit.rotate', label: 'Rotate', hotkey: 'Ctrl+R', menuPath: 'Edit/Rotate', group: 3, enabled: hasSel, run: () => editor.rotate() },
    { id: 'edit.mirror', label: 'Mirror', hotkey: 'Ctrl+E', menuPath: 'Edit/Mirror', group: 3, enabled: hasSel, run: () => editor.mirror() },
    { id: 'escape', label: 'Close dialog / take over / select tool', hotkey: 'Esc', run: escape, priority: () => !!(dialog.value || openMenu.value || agentPresence.value) },
    // View
    { id: 'view.schematic', label: 'Schematic view', hotkey: 'Ctrl+1', menuPath: 'View/Schematic', group: 0, run: () => { viewMode.value = 'schematic'; }, checked: () => viewMode.value === 'schematic' },
    { id: 'view.analysis', label: 'Analysis view', hotkey: 'Ctrl+2', menuPath: 'View/Analysis', group: 0, run: () => { viewMode.value = 'analysis'; }, checked: () => viewMode.value === 'analysis' },
    { id: 'view.split', label: 'Split view', hotkey: 'Ctrl+3', menuPath: 'View/Split', group: 0, run: () => { viewMode.value = 'split'; }, checked: () => viewMode.value === 'split' },
    { id: 'view.zoomIn', label: 'Zoom in', hotkey: 'Ctrl+=', menuPath: 'View/Zoom in', group: 1, run: () => editor.zoomIn() },
    { id: 'view.zoomOut', label: 'Zoom out', hotkey: 'Ctrl+-', menuPath: 'View/Zoom out', group: 1, run: () => editor.zoomOut() },
    { id: 'view.fit', label: 'Zoom to fit', hotkey: 'F', menuPath: 'View/Fit', group: 1, run: () => editor.zoomFit() },
    { id: 'view.scope', label: 'Scope', hotkey: 'Alt+1', menuPath: 'View/Scope', group: 2, run: setDock('scope') },
    { id: 'view.bode', label: 'Bode plot', hotkey: 'Alt+2', menuPath: 'View/Bode', group: 2, run: setDock('bode') },
    { id: 'view.fft', label: 'FFT', hotkey: 'Alt+3', menuPath: 'View/FFT', group: 2, run: setDock('fft') },
    { id: 'view.diagnostics', label: 'Diagnostics', hotkey: 'Alt+4', menuPath: 'View/Diagnostics', group: 2, run: () => { if (viewMode.value === 'analysis') viewMode.value = 'schematic'; dockExtra.value = 'diagnostics'; } },
    { id: 'view.activity', label: 'Activity', hotkey: 'Alt+5', menuPath: 'View/Activity', group: 2, run: () => { if (viewMode.value === 'analysis') viewMode.value = 'schematic'; dockExtra.value = 'activity'; } },
    { id: 'view.followAI', label: 'Follow AI', hotkey: 'Ctrl+Shift+F', menuPath: 'View/Follow AI', group: 3, run: () => { followAI.value = !followAI.value; }, checked: () => followAI.value },
    { id: 'view.theme', label: 'Light theme', hotkey: 'Ctrl+Shift+L', menuPath: 'View/Light theme', group: 3, run: () => { theme.value = theme.value === 'dark' ? 'light' : 'dark'; }, checked: () => theme.value === 'light' },
    { id: 'view.vcolor', label: 'Design voltage colours', hotkey: 'Ctrl+Shift+V', menuPath: 'View/Voltage colours', group: 3, run: () => { voltageColours.value = voltageColours.value === 'standard' ? 'design' : 'standard'; }, checked: () => voltageColours.value === 'design' },
    { id: 'palette', label: 'Command palette', hotkey: 'Ctrl+K', menuPath: 'View/Command palette', group: 4, priority: true, run: () => { dialog.value === 'palette' ? closeDialog() : openDialog('palette'); } },
    { id: 'view.menuBar', label: 'Open the menu bar', hotkey: 'F10', menuPath: 'View/Menu bar', group: 4, run: () => { openMenu.value = 'File'; requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.menu .drop button:not(:disabled)')?.focus()); } },
    // Place
    { id: 'tool.select', label: 'Select tool', hotkey: 'S', menuPath: 'Place/Select', group: 0, run: tool('select'), checked: () => activeTool.value === 'select' },
    { id: 'tool.wire', label: 'Wire', hotkey: 'W', menuPath: 'Place/Wire', group: 0, run: tool('wire'), checked: () => activeTool.value === 'wire' },
    { id: 'tool.label', label: 'Net label', hotkey: 'N', menuPath: 'Place/Net label', group: 0, run: tool('label'), checked: () => activeTool.value === 'label' },
    { id: 'tool.gnd', label: 'Ground', hotkey: 'G', menuPath: 'Place/Ground', group: 0, run: place('gnd') },
    { id: 'tool.probe', label: 'Probe', hotkey: 'P', menuPath: 'Place/Probe', group: 0, run: tool('probe'), checked: () => activeTool.value === 'probe' },
    { id: 'tool.text', label: 'Text note', hotkey: 'T', menuPath: 'Place/Text', group: 0, run: tool('text'), checked: () => activeTool.value === 'text' },
    { id: 'place.res', label: 'Resistor', hotkey: 'R', menuPath: 'Place/Resistor', group: 1, run: place('res') },
    { id: 'place.cap', label: 'Capacitor', hotkey: 'C', menuPath: 'Place/Capacitor', group: 1, run: place('cap') },
    { id: 'place.ind', label: 'Inductor', hotkey: 'L', menuPath: 'Place/Inductor', group: 1, run: place('ind') },
    { id: 'place.diode', label: 'Diode', hotkey: 'D', menuPath: 'Place/Diode', group: 1, run: place('diode') },
    { id: 'place.led', label: 'LED', hotkey: 'Shift+D', menuPath: 'Place/LED', group: 1, run: place('led') },
    { id: 'place.vdc', label: 'DC voltage source', hotkey: 'V', menuPath: 'Place/DC source', group: 2, run: place('vdc') },
    { id: 'place.vsin', label: 'Sine source', hotkey: 'A', menuPath: 'Place/Sine source', group: 2, run: place('vsin') },
    { id: 'place.vpulse', label: 'Pulse source', hotkey: 'Shift+A', menuPath: 'Place/Pulse source', group: 2, run: place('vpulse') },
    { id: 'place.switch', label: 'Switch', hotkey: 'Shift+S', menuPath: 'Place/Switch', group: 2, run: place('switch') },
    { id: 'place.nmos', label: 'N-channel MOSFET', hotkey: 'M', menuPath: 'Place/NMOS', group: 3, run: place('nmos', 'enh') },
    { id: 'place.npn', label: 'NPN transistor', hotkey: 'Q', menuPath: 'Place/NPN', group: 3, run: place('npn') },
    { id: 'place.opamp', label: 'Op-amp', hotkey: 'O', menuPath: 'Place/Op-amp', group: 3, run: place('opamp', '5pin') },
    { id: 'place.reg', label: 'Power block (LDO)', hotkey: 'B', menuPath: 'Place/Power block', group: 3, run: place('reg', 'ldo') },
    // Simulate
    { id: 'sim.toggle', label: 'Run / pause live simulation', hotkey: 'Space', menuPath: 'Simulate/Run', group: 0, run: () => { sim.toggle(); }, checked: () => running.value },
    { id: 'sim.step', label: 'Step one timestep', hotkey: '.', menuPath: 'Simulate/Step', group: 0, run: () => sim.step() },
    { id: 'sim.reset', label: 'Reset to t = 0', hotkey: 'Home', menuPath: 'Simulate/Reset', group: 0, run: () => sim.reset() },
    { id: 'sim.speed1000', label: 'Speed 1/1000', hotkey: '1', menuPath: 'Simulate/Speed', group: 1, run: () => sim.setSpeed(0.001), checked: () => speed.value === 0.001 },
    { id: 'sim.speed100', label: 'Speed 1/100', hotkey: '2', menuPath: 'Simulate/Speed', group: 1, run: () => sim.setSpeed(0.01), checked: () => speed.value === 0.01 },
    { id: 'sim.speed10', label: 'Speed 1/10', hotkey: '3', menuPath: 'Simulate/Speed', group: 1, run: () => sim.setSpeed(0.1), checked: () => speed.value === 0.1 },
    { id: 'sim.speed1', label: 'Speed 1× (real time)', hotkey: '4', menuPath: 'Simulate/Speed', group: 1, run: () => sim.setSpeed(1), checked: () => speed.value === 1 },
    { id: 'sim.simulate', label: 'Simulate (transient, accurate)', hotkey: 'F5', menuPath: 'Simulate/Simulate', group: 2, run: () => { analysisKind.value = 'tran'; runCurrentAnalysis(); viewMode.value = viewMode.value === 'schematic' ? 'split' : viewMode.value; } },
    { id: 'sim.setup', label: 'Simulation setup…', hotkey: 'F6', menuPath: 'Simulate/Setup', group: 2, run: () => openDialog('simsetup') },
    // Analysis
    ...(['tran', 'ac', 'dc', 'op', 'step', 'fft'] as const).map((k, i): Command => ({
      id: `analysis.${k}`, label: ({ tran: 'Transient…', ac: 'AC sweep (.ac)…', dc: 'DC sweep…', op: 'Operating point', step: 'Parameter step (.step)…', fft: 'FFT…' })[k],
      hotkey: ['Shift+F5', 'F7', 'F8', 'F9', 'Shift+F7', 'Shift+F8'][i], menuPath: `Analysis/${k}`, group: 0,
      run: () => { analysisKind.value = k; if (k === 'op') { runCurrentAnalysis(); viewMode.value = 'analysis'; } else openDialog('simsetup'); },
    })),
    { id: 'analysis.view', label: 'Show waveform viewer', hotkey: 'Ctrl+Shift+W', menuPath: 'Analysis/View', group: 1, run: () => { viewMode.value = 'analysis'; } },
    { id: 'analysis.rerun', label: 'Run last analysis again', hotkey: 'Ctrl+F5', menuPath: 'Analysis/Rerun', group: 1, run: () => { runCurrentAnalysis(); if (viewMode.value === 'schematic') viewMode.value = 'split'; } },
    // Tools
    { id: 'tools.wizard', label: 'Part Wizard…', hotkey: 'Ctrl+Shift+N', menuPath: 'Tools/Part Wizard', group: 0, run: () => openDialog('wizard') },
    { id: 'tools.search', label: 'Search models and parts', hotkey: '/', menuPath: 'Tools/Search', group: 0, run: () => { document.querySelector<HTMLInputElement>('#lib-search')?.focus(); } },
    { id: 'tools.aiDemo', label: 'Simulate an AI agent session (demo)', hotkey: 'Ctrl+Alt+A', menuPath: 'Tools/AI demo', group: 1, run: aiDemo },
    { id: 'tools.clearActivity', label: 'Clear activity log', hotkey: 'Ctrl+Alt+L', menuPath: 'Tools/Clear activity', group: 1, run: () => { activity.value = []; } },
    // Examples
    { id: 'examples.open', label: 'Browse examples…', hotkey: 'E', menuPath: 'Examples/Browse', group: 0, priority: true, run: () => { dialog.value === 'examples' ? closeDialog() : openDialog('examples'); } },
    // Help
    { id: 'help.shortcuts', label: 'Keyboard shortcuts', hotkey: '?', menuPath: 'Help/Shortcuts', group: 0, run: () => openDialog('shortcuts') },
    { id: 'help.about', label: 'About BetterSPICE', hotkey: 'Ctrl+Alt+H', menuPath: 'Help/About', group: 1, run: () => openDialog('about') },
  ];
  registerAll(cmds);
}


/** Plays a short scripted AI session so the presence bar and activity panel can be seen without an agent. */
function aiDemo() {
  const name = 'claude';
  const steps: [string, () => void][] = [
    ['Reading the circuit', () => {}],
    ['Changing RL to 330 Ω', () => applyOps([{ op: 'set', id: 'RL', key: 'r', value: 330 }], `ai:${name}`, 'Set RL to 330 Ω to reduce load current')],
    ['Selecting C1', () => { select(['C1'], `ai:${name}`); editor.focus(['C1']); }],
    ['Raising C1 to 1000 µF', () => applyOps([{ op: 'set', id: 'C1', key: 'c', value: 0.001 }], `ai:${name}`, 'Raised C1 to 1000 µF to cut ripple')],
    ['Running a transient', () => { logActivity(`ai:${name}`, 'Ran transient 200 ms, max step 1 µs'); }],
  ];
  let i = 0;
  const next = () => {
    if (i >= steps.length || (i > 0 && !agentPresence.value)) { agentPresence.value = null; return; }
    const [action, fn] = steps[i++];
    agentPresence.value = { name, action };
    fn();
    setTimeout(next, 1400);
  };
  next();
}
