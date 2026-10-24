// Part I: getting started (what it is, install, a first circuit, the window, menus and the palette)
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { root, meta, fig, pair, tbl, k, note, steps, bullets, example, fields, ref, term, callout, esc } from '../lib.mjs';

const CATALOG = JSON.parse(readFileSync(path.join(root, 'ui', 'public', 'catalog', 'categories.json'), 'utf8'));
export const EXAMPLES = JSON.parse(readFileSync(path.join(root, 'examples', 'index.json'), 'utf8'));
const exCats = [...new Set(EXAMPLES.map(e => e.category))];
const VERIFY_N = existsSync(path.join(root, 'verification', 'circuits')) ? readdirSync(path.join(root, 'verification', 'circuits')).filter(f => f.endsWith('.verify.json')).length : 0;
const TEMPLATES = readdirSync(path.join(root, 'parts', 'templates')).filter(f => f.endsWith('.json') && f !== 'index.json').length
  + readdirSync(path.join(root, 'parts', 'templates', 'ext')).filter(f => f.endsWith('.json')).length;
export const N = { catalog: CATALOG.total, examples: EXAMPLES.length, exCats: exCats.length, verify: VERIFY_N, templates: TEMPLATES };
const fmt = n => Number(n).toLocaleString('en-US');

function windowFigure() {
  const R = meta.regions ?? {};
  const W = 1600, H = 1000;
  const marks = [
    ['menu', 1, 0.33, 0.5], ['toolbar', 2, 0.5, 0.5], ['simgrp', 3, 0.5, 0.5], ['viewsw', 4, 0.5, 0.5], ['library', 5, 0.5, 0.35], ['canvas', 6, 0.5, 0.3],
    ['inspector', 7, 0.5, 0.5], ['measurements', 8, 0.5, 0.2], ['dock', 9, 0.4, 0.45], ['status', 10, 0.5, 0.5],
  ].filter(([n]) => R[n]).map(([n, i, fx, fy]) => { const r = R[n]; return `<span class="pin" style="left:${((r.x + r.w * fx) / W * 100).toFixed(2)}%;top:${((r.y + r.h * fy) / H * 100).toFixed(2)}%">${i}</span>`; }).join('');
  return callout('window', marks, 'The BetterSPICE window with a circuit running. The numbers match the table below.');
}

// ------------------------------------------------------------------ 01
const intro = () => `
<p class="lead">BetterSPICE is a circuit simulator that runs the circuit while you draw it, and runs it again with the manufacturers' own models when you need the exact answer.</p>
<p>Most simulators make you draw first and simulate later. BetterSPICE starts the simulation the moment the window opens. Every wire shows its voltage in colour, moving dots show the current, and every part shows its voltage, current and power while you edit. Change a resistor with a slider and the circuit answers at once, without a restart.</p>
<h3>Two engines, one circuit</h3>
${tbl(['Engine', 'When it runs', 'What it is for'], [
  ['<b>Live engine</b>', 'All the time, from the moment a circuit opens. Space pauses it.', 'Seeing the circuit work while you design it. It is a real modified nodal analysis (MNA) solver with Newton iteration and companion models, compiled to WebAssembly so it keeps up with your edits.'],
  ['<b>Accurate engine</b>', 'When you press Simulate (F5) or run an analysis from the Analysis menu.', 'The exact answer: a transient, AC sweep, DC sweep, operating point, parameter step or FFT. Circuits with vendor subcircuit models run in ngspice with the vendor\'s own files, and Cadence-encrypted vendor models run in PSpice for TI. Both are hidden, no extra windows open.'],
])}
<h3>The numbers</h3>
${tbl(['What', 'Number', 'Where it comes from'], [
  ['Models in the library search', `<span class="n">${fmt(N.catalog)}</span>`, `Vendor libraries (TI, ADI, LTspice, PSpice, HSPICE), KiCad models and the BetterSPICE part files. Every model left in the catalogue has been run and works (${ref('catalogue')}).`],
  ['Example circuits', `<span class="n">${N.examples}</span>`, `${N.exCats} categories. Every one opens running, with probes on the signals worth watching (${ref('examples')}).`],
  ['Part Wizard templates', `<span class="n">${N.templates}</span>`, `One per kind of part, each with the datasheet fields to fill in (${ref('wizard')}).`],
  ['Analyses', '<span class="n">6</span>', 'Transient, AC sweep, DC sweep, operating point, parameter step, FFT'],
  ['Engine accuracy check', `<span class="n">${N.verify}</span> circuits`, `Compared signal by signal with ngspice-47 on the same netlist (${ref('accuracy')})`],
])}
<h3>Who this manual is for</h3>
<p>Engineers, technicians and students who design analogue, power and mixed-signal circuits. It assumes you know what a node voltage and a transient are. It does not assume you have used SPICE before. Where a SPICE term matters it is explained where it first appears.</p>
<h3>How the manual is organised</h3>
${tbl(['Part', 'Chapters', 'Read it when'], [
  ['I Getting started', `${ref('intro')} to ${ref('menus')}`, 'You are new. The tutorial in ' + ref('first') + ' builds and simulates a circuit in ten minutes.'],
  ['II Drawing circuits', `${ref('drawing')} to ${ref('inspector')}`, 'You want to draw faster, find parts or understand every inspector field.'],
  ['III Simulating', `${ref('live')} to ${ref('diagnostics')}`, 'You want to measure, plot, sweep or understand why a run stopped.'],
  ['IV Parts and models', `${ref('dev-passive')} to ${ref('symbols')}`, 'You need to know what a parameter does, where its value comes from, or how to make your own part.'],
  ['V Files and integration', `${ref('files')} to ${ref('cli')}`, 'You import boards, export, script with the command line or work with an AI agent.'],
  ['VI Reference', `${ref('examples')} to ${ref('troubleshooting')}`, 'You look something up: every example, diagnostic, shortcut, environment variable and fix.'],
])}
<h3>Conventions</h3>
${tbl(['Written as', 'Means'], [
  [k('Ctrl+S'), 'A key or key combination. Ctrl also matches Cmd on a Mac keyboard in the browser version.'],
  ['<b>Simulate</b>', 'A button, menu entry, tab or field exactly as the app labels it.'],
  ['File, Save as', 'A menu path: the File menu, then Save as.'],
  ['<code>4k7</code>', 'Something you type. Numbers take SI prefixes, see ' + ref('inspector#Typing numbers') + '.'],
  ['Example box', 'A worked example with the steps and what you should see. Every chapter has at least one.'],
  ['Value comes from', 'In parameter tables, where a value is taken from: a built-in default, a vendor model card, a datasheet fit, a part file or your own entry.'],
])}
${note('Desktop and browser.', 'The Windows desktop app has everything in this manual. The browser version has the editor, live simulation, analyses in the built-in engine, the library, the wizard and the symbol editor, but no native file dialogs, recent files, reload on change, ngspice or PSpice runs, or the native report. ' + ref('install#Desktop or browser') + ' lists every difference.')}
`;

// ------------------------------------------------------------------ 02
const install = () => `
<h3>Install the desktop app</h3>
${steps([
  'Run the installer <code>BetterSPICE_0.1.0_x64-setup.exe</code>. It installs for the current user (no administrator rights needed), adds BetterSPICE to the Start menu, installs the Microsoft WebView2 runtime if Windows does not have it, and registers the file types <code>.bsc</code> (circuit), <code>.bspart</code> (part) and <code>.bssym</code> (symbol).',
  'Start BetterSPICE from the Start menu. It opens with a demonstration circuit already running: a bridge rectifier feeding an LDO (<code>rectifier_ldo.bsc</code>).',
  'Double-click any <code>.bsc</code> file in Explorer to open it. If BetterSPICE is already open, the file opens in the running window, in a new tab, and the window comes to the front. Only one copy of the app runs at a time.',
  'Double-click a <code>.bspart</code> or <code>.bssym</code> file to add that part or symbol to My parts. A message says "Added <i>name</i> to My parts".',
])}
<h3>What the installer puts where</h3>
${tbl(['Location', 'What it holds'], [
  ['Install folder', '<code>betterspice.exe</code>, <code>bspice.exe</code> (the command line), <code>ngspice.dll</code> and its code models (<code>vendor\\ngspice\\bin</code>), the <code>examples</code> folder and the model catalogue (the list of models). The vendor model files themselves are not installed: Simulate finds them in a folder with the model library (' + ref('catalogue#Where the models come from') + ').'],
  ['<code>%APPDATA%\\BetterSPICE\\window.json</code>', 'Window size, position and maximised state. Restored at the next start if the monitor is still there.'],
  ['<code>%APPDATA%\\BetterSPICE\\recent.json</code>', 'The last 10 circuits you opened or saved. File shows 8 of them.'],
  ['<code>%APPDATA%\\BetterSPICE\\parts\\</code>', 'My parts: the <code>.bspart</code> and <code>.bssym</code> files you made or added.'],
  ['<code>%APPDATA%\\BetterSPICE\\agent-token</code>', 'The key an AI agent needs to reach the running app (' + ref('agents') + ').'],
  ['<code>%APPDATA%\\BetterSPICE\\betterspice.log</code>', 'Problems the app cannot show anywhere else, and start-up timings. It restarts at 1 MB and keeps the previous one as <code>.old</code>. Help, About shows the folder.'],
])}
<h3>ngspice for accurate runs</h3>
<p>Simulate runs circuits with vendor subcircuit models (op-amps, regulators, current-sense amplifiers, references) in ngspice-47 through <code>ngspice.dll</code>. The installer ships it. BetterSPICE looks for it in this order:</p>
${steps([
  'The folder named by the environment variable <code>BSPICE_NGSPICE</code>.',
  'Next to <code>betterspice.exe</code>.',
  'In <code>vendor\\ngspice\\bin</code> of a source checkout. <code>scripts\\fetch-ngspice.ps1</code> downloads it there.',
])}
<p>The status bar says <b>ngspice 47 ready</b> when it is found and <b>ngspice not found</b> when it is not. Without ngspice, Simulate still runs circuits made only of built-in parts and discrete vendor models (diodes, transistors) in the native engine. A circuit that needs ngspice stops with a banner, <code>E_NGSPICE_MISSING</code>, and never fails silently.</p>
<h3>PSpice for TI for encrypted models</h3>
<p>Some Texas Instruments models are encrypted by Cadence and only PSpice can read them. If PSpice for TI is installed (free from ti.com, default folder <code>C:\\Cadence\\PSpiceTI</code>), Simulate runs those models in PSpice, hidden, and shows the result like any other run. The progress line says <b>Simulating in PSpice (encrypted vendor models)</b>. The environment variable <code>BSPICE_PSPICE</code> points to another installation, or turns PSpice off when set to <code>0</code>. ${ref('accurate#PSpice for encrypted models')} explains the limits.</p>
<h3>The browser version</h3>
<p>The same interface runs in a current Chrome or Edge. Files open through the browser's file picker and save as downloads. Your own parts are kept in the browser's storage (IndexedDB). Simulate and the analyses run the BetterSPICE engine compiled to WebAssembly, in a pool of background workers. The browser version cannot run ngspice or PSpice.</p>
<h3>The command line</h3>
<p><code>bspice.exe</code> runs the same engine without a window: check circuits, run analyses into CSV, render pictures, build reports, import boards and verify against ngspice. It is installed next to the app. ${ref('cli')} lists every command and option.</p>
<h3>Desktop or browser</h3>
${tbl(['Feature', 'Desktop', 'Browser'], [
  ['Editor, live simulation, scopes, logic analyzer, inspector, library, model dialog, Part Wizard, symbol editor, examples, import, export image and netlist', 'Yes', 'Yes'],
  ['Native Open and Save dialogs, Save as remembering the folder', 'Yes', 'File picker and downloads'],
  ['Recent files, file associations, one window for every file opened from Explorer', 'Yes', 'No'],
  ['Reload when the open file changes on disk', 'Yes', 'No'],
  ['Window size and position remembered, Save / Don\'t save / Cancel on close', 'Yes', 'The browser\'s "Leave site?" prompt'],
  ['ngspice for vendor models, PSpice for encrypted models', 'Yes', 'No, built-in engine only'],
  ['Report', 'Native, with every analysis', 'Built in the page: schematic, parts, operating point, waveforms, diagnostics'],
  ['AI agents', 'Built in, port 47800', 'Through <code>bspice serve</code> on the same computer'],
  ['Pop-out windows for scopes, the dock and the Analysis view', 'Yes', 'Yes, if pop-ups are allowed'],
  ['My parts storage', '<code>%APPDATA%\\BetterSPICE\\parts</code>', 'Browser storage'],
  ['Autosave and recovery of unsaved circuits', 'Yes', 'Yes'],
])}
<h3>System requirements</h3>
${tbl(['Requirement', 'Value'], [
  ['Operating system', 'Windows 10 or 11, 64-bit'],
  ['Memory', '8 GB. Large vendor-model transients in ngspice use more.'],
  ['Display', 'The window needs at least 1024 x 800. The layout is designed for 1440 x 900 and up, and opens at 1600 x 1000.'],
  ['Fonts', 'Barlow and JetBrains Mono are loaded from Google Fonts. Offline, the app falls back to the system sans-serif.'],
  ['Browser version', 'A current Chrome or Edge'],
])}
`;

// ------------------------------------------------------------------ 03
const first = () => `
<p class="lead">This tutorial builds an RC low-pass filter, watches it run, measures it and sweeps it. It uses every basic tool once and takes about ten minutes.</p>
<h3>Step 1: a new circuit</h3>
${steps([
  'Press ' + k('Ctrl+N') + '. A new tab named <b>untitled</b> opens with an empty sheet. The live simulation is already running, there is just nothing to simulate yet.',
  'Look at the status bar at the bottom. It says <b>Live MNA · WASM</b>, which is the live engine, and on the desktop <b>ngspice 47 ready</b>.',
])}
<h3>Step 2: place the parts</h3>
${steps([
  'Press ' + k('A') + ' for a sine source. The source follows the mouse. Click on the left of the sheet to drop it. Press ' + k('Esc') + ' to stop placing.',
  'Press ' + k('R') + ' for a resistor. Before you click, press ' + k('R') + ' again to rotate it so it lies horizontally. Click to the right of the source.',
  'Press ' + k('C') + ' for a capacitor and click to the right of the resistor. Leave it vertical.',
  'Press ' + k('G') + ' for ground and drop one under the source and one under the capacitor.',
])}
<h3>Step 3: wire it</h3>
${steps([
  'Move the mouse over the top pin of the source. The cursor becomes a crosshair. Press and drag to the left pin of the resistor, and release. A wire appears.',
  'Drag from the right pin of the resistor to the top pin of the capacitor.',
  'Drag from the bottom pin of each part to its ground. The wires light up in colour as soon as the circuit is complete, because it is already running.',
])}
${note('No ground, no circuit.', 'If you forget the ground, the Diagnostics badge in the status bar turns red with <code>E_NO_GROUND</code>. Every circuit needs one 0 V reference.')}
<h3>Step 4: set the values</h3>
${steps([
  'Click the resistor. The inspector on the right shows it. Type <code>1k</code> in <b>Resistance</b> and press Enter.',
  'Click the capacitor and type <code>100n</code> in <b>Capacitance</b>. The corner frequency is now 1 / (2 pi x 1 k x 100 n) = 1.59 kHz.',
  'Click the source. Set <b>Amplitude</b> to <code>1</code> and <b>Frequency</b> to <code>1k</code>. The waveform preview in the inspector shows the sine.',
])}
<h3>Step 5: watch it live</h3>
${steps([
  'Press ' + k('P') + ' for the probe tool. Click the wire between the source and the resistor, then the wire at the top of the capacitor. Press ' + k('Esc') + '.',
  'The Scope tab at the bottom shows both voltages. The output is smaller and later than the input.',
  'Set the timebase in the toolbar to <code>1m</code> per second so one period of 1 kHz takes one real second. ' + k('3') + ' (speed 1/10) also works.',
  'Drag the slider under <b>Capacitance</b> in the inspector. The output amplitude changes while the circuit runs.',
])}
<h3>Step 6: an accurate transient</h3>
${steps([
  'In the toolbar, set <b>Simulate for</b> to <code>5m</code> and <b>max step</b> to <code>1u</code>.',
  'Press ' + k('F5') + '. The view splits: schematic on top, the Analysis view below with both probes against time.',
  'Click <b>Cursors</b> in the plot toolbar. Drag cursor A to a peak of the input and B to the next peak of the output. The readout shows the delay between them.',
])}
<h3>Step 7: the frequency response</h3>
${steps([
  'Press ' + k('F7') + ' for the AC sweep setup. <b>Input source</b> is already the sine source. Leave 1 Hz to 1 MHz and press <b>Run AC sweep</b>.',
  'The Bode plot shows the output falling at 20 dB per decade. The margins strip under the toolbar reads <b>-3 dB at 1.59 kHz</b>.',
])}
<h3>Step 8: sweep a value</h3>
${steps([
  'Press ' + k('Shift+F7') + '. <b>Parameter</b> is already <code>R1.r</code>. Type <code>500, 1k, 2k, 4k</code> in <b>Values</b>, choose <b>ac</b> in <b>Analysis to repeat</b>, and press <b>Run parameter step</b>.',
  'Four Bode curves appear, one per resistor value, each named like <code>V net · R1.r = 2k</code>.',
])}
<h3>Step 9: save</h3>
${steps([
  'Press ' + k('Ctrl+S') + ', choose a folder and a name, for example <code>rc-lowpass.bsc</code>. The file is plain JSON with the parts, wires, probes and the analysis setup.',
])}
${example('Try it with a ready-made circuit', ['Press ' + k('E') + ' to open the examples.', 'Open <b>Filters</b> and pick any RC filter. Press Enter.', 'Press ' + k('F7') + ' and run the AC sweep.'], 'The example opens running with its probes already placed, and the AC sweep shows its corner frequency in the margins strip.')}
`;

// ------------------------------------------------------------------ 04
const windowCh = () => `
${windowFigure()}
${tbl(['', 'Area', 'What it is for'], [
  ['1', '<b>Menu bar</b>', 'File, Edit, View, Place, Simulate, Analysis, Tools, Examples, Help. On the right: the Follow AI switch, the file name with <b>saved</b> or <b>edited</b>, and the view switch.'],
  ['2', '<b>Toolbar</b>', 'File, undo, clipboard, rotate, zoom, drawing and net tools, Run / Pause, Step, Reset, simulated time, Timebase, Current dots, Timestep. When the window is narrow, the groups that matter least fold into a <b>More tools</b> menu. Nothing is ever clipped.'],
  ['3', '<b>Simulate group</b>', 'Simulate for (stop time), max step and the <b>Simulate F5</b> button. While a run is going the button shows the percentage, the elapsed seconds and Cancel. The <b>.ac</b> and <b>.step</b> buttons show the AC range and the parameter being stepped.'],
  ['4', '<b>View switch</b>', 'Schematic, Analysis or Split.'],
  ['5', '<b>Library</b>', 'Search box, source filters, My parts and the part families with their symbol variants and models.'],
  ['6', '<b>Canvas</b>', 'The schematic. While it runs, wire colour is voltage and moving dots are current. Hover any part, wire or label for its readings.'],
  ['7', '<b>Inspector</b>', 'The selected part: live readings, model, parameters with sliders, Add to scope, Delete.'],
  ['8', '<b>Measurements</b>', 'Every part with its value, voltage, current and power, live.'],
  ['9', '<b>Dock</b>', 'Scope, Bode, FFT, Logic, Console, Diagnostics and Activity tabs.'],
  ['10', '<b>Status bar</b>', 'Engine, accurate engine, timestep, cost per step, node count, frame rate, the diagnostics count, and a hint for the active tool.'],
], 'legend')}
<h3>The toolbar in detail</h3>
${fig('toolbar', 'The toolbar. Run / Pause is orange while the live simulation runs. The Simulate group is on the right.')}
${tbl(['Group', 'Controls'], [
  ['File', 'New, Open, Save, Import'],
  ['Undo', 'Undo, Redo'],
  ['Clipboard', 'Cut, Copy, Paste'],
  ['Transform', 'Rotate, Mirror, Delete'],
  ['Zoom', 'Zoom in, Zoom out, Zoom to fit'],
  ['Draw', 'Select tool, Wire, Bus, Ground, Power flag, Probe. The active tool is highlighted.'],
  ['Nets', 'Net label, Global label, Sheet port, Bus entry'],
  ['Graphics', 'Text, Line, Rectangle, Circle'],
  ['Run', '<b>Run / Pause</b>. When the live engine stops on an error it becomes a red <b>Halted</b> button that opens Diagnostics. Then Step, Reset and the simulated time.'],
  ['Timebase', 'Simulated time per real second: a slider, a field, a unit list (ps, ns, µs, ms, s) and "/s". Range 1 ps/s to 10 s/s. ' + ref('live#Timebase and speed') + ' explains it.'],
  ['Current', 'Current dot speed, 0.01x to 100x, and <b>Fit</b>. Display only, the simulation does not change.'],
  ['Timestep', 'The live engine\'s timestep, read only.'],
  ['Simulate', '<b>Simulate for</b> and <b>max step</b> are the Transient setup\'s stop time and maximum timestep. <b>Simulate F5</b> runs it.'],
  ['.ac', 'Shows the AC range, for example <code>1 Hz–1 MHz</code>. Click to open the AC setup.'],
  ['.step', 'Shows the stepped parameter and the number of values, for example <code>R1.r ×5</code>. Click to open the step setup.'],
])}
<p>Number fields in the toolbar show the value with its unit, such as <code>200 ms</code>. Click to edit, type <code>200m</code>, <code>0.2</code> or <code>1u</code>, and press Enter. Esc cancels. Text that is not a number turns the field red and a message says what was kept, for example <i>"Simulate for: "abc" is not a value (try 4.7k, 100n, 2.2u), kept 200 ms."</i></p>
<h3>The status bar in detail</h3>
${fig('statusbar', 'The status bar.')}
${tbl(['Item', 'Shows'], [
  ['Engine', '<b>Live MNA · WASM</b> for the fast engine, <b>Live MNA · JS</b> when a part forces the slower fallback, and <b>· halted</b> after an error.'],
  ['Accurate', 'Desktop: <b>checking…</b>, then <b>ngspice 47 ready</b> or <b>ngspice not found</b>. Browser: <b>built-in engine</b>.'],
  ['Step', 'The live engine\'s timestep.'],
  ['Cost', 'Microseconds of computer time per simulated step.'],
  ['Nodes', 'The number of nets in the circuit.'],
  ['Render', 'Frames per second while running, a dash when paused.'],
  ['Diagnostics', 'A red badge with the number of errors, an amber badge with the warnings, or <b>none</b>. Click it to open Diagnostics (' + k('Alt+4') + ').'],
  ['Hint', 'What the active tool does, for example <i>"Wire: click to start, click to bend or end · double-click ends · Esc stops"</i>. With no tool active: <i>"Space run · . step · R C L D place · Ctrl K everything · E examples"</i>.'],
])}
<h3>Canvas pills and overlays</h3>
<p>The top of the canvas shows <b>Running</b> or <b>Paused</b>, or a red <b>Halted · <i>code</i></b> pill that opens Diagnostics. Next to it the pill <b>Live engine · real MNA, Newton, companion models</b> says which engine draws the colours. An AI agent at work adds the presence bar (${ref('agents')}). Inside a hierarchical sheet a breadcrumb sits at the top left (${ref('sheets')}). The <b>Overview</b> button at the bottom right opens the minimap (${ref('drawing#Moving around')}).</p>
<h3>Tabs</h3>
<p>Every open circuit has a tab above the canvas once two or more are open. The tab shows the file name, with a dot when there are unsaved changes, and the full path as its tooltip. Click to switch. The <b>×</b> on a tab with unsaved changes first turns into <b>Discard changes?</b> for four seconds. Press it again to close without saving. New, Open, Import, opening an example while you have work open, crash recovery and files opened from Explorer all open new tabs.</p>
<h3>Views</h3>
${tbl(['View', 'Key', 'Shows'], [
  ['Schematic', k('Ctrl+1'), 'The canvas and the dock.'],
  ['Analysis', k('Ctrl+2'), 'Only the Analysis view: the result of the last analysis.'],
  ['Split', k('Ctrl+3'), 'The schematic on top and the Analysis view below. Click a net or a part in the schematic to add its trace. Simulate (F5) switches to Split.'],
])}
<h3>Resizing panes</h3>
<p>Every pane edge can be dragged: the library width, the inspector width (260 px to 45 % of the window), the Measurements height, the dock height and the split height. Double-click an edge to put that one back. With an edge focused, the arrow keys move it by 16 px, with Shift by 64 px. The sizes are remembered. View, <b>Reset pane sizes</b> puts every pane back.</p>
<h3>Themes and colours</h3>
${pair('window', 'The dark theme (default).', 'window-light', 'The light theme, for printing and bright rooms.')}
${tbl(['Setting', 'Key', 'What changes'], [
  ['Light theme', k('Ctrl+Shift+L'), 'The whole interface switches to a light background. The layout stays the same.'],
  ['Voltage colours', k('Ctrl+Shift+K'), 'Default: positive wires green, negative red, zero grey, current dots yellow. Design colours: positive orange, negative blue, zero grey, dots white. The colour saturates at the circuit\'s voltage range, 10 V by default.'],
])}
${note('Not remembered.', 'Theme and voltage colours start dark and default every time the app opens. There is no settings dialog. Pane sizes and the current dot speed are remembered.')}
<h3>Pop-out windows</h3>
<p>The whole dock, any scope, all scopes together and the Analysis view can each move into their own window, which you can put on a second monitor. They show the same live data, with no copying. Close the window or press <b>Dock back</b> to return it. Keys pressed in a pop-out, such as Space, reach the main window. Pop-outs close when the app closes.</p>
<h3>Autosave and recovery</h3>
<p>Every circuit with unsaved changes is copied to the app's storage 1.5 seconds after each change. If the app or the computer stops, the next start reopens those circuits in their own tabs, marked unsaved, with the message <i>"Recovered N unsaved circuit(s) from <date>. Save to keep it."</i></p>
<p>In the desktop app, closing the window with unsaved tabs asks <b>Save before closing BetterSPICE?</b> with <b>Save</b>, <b>Don't save</b> and <b>Cancel</b>. Save saves every unsaved tab, asking for a name where there is none. Don't save also throws away the autosave copy, so it is not recovered next time.</p>
`;

// ------------------------------------------------------------------ 05
const MENUS = {
  File: [['New circuit', 'Ctrl+N', 'Opens an empty circuit in a new tab.'], ['Open…', 'Ctrl+O', 'Opens a <code>.bsc</code> (or <code>.json</code>) circuit. A file that is already open is brought to the front.'],
    ['Save', 'Ctrl+S', 'Saves to the circuit\'s file. The first save asks for a name. The browser downloads <code>name.bsc</code>.'], ['Save as…', 'Ctrl+Shift+S', 'Saves under a new name or in another folder.'],
    ['Generate report…', 'Ctrl+Shift+G', 'Builds one HTML file with the schematic, parts, results and diagnostics (' + ref('export#Generate report') + ').'],
    ['Import KiCad / EasyEDA Pro…', 'Ctrl+I', 'Reads a schematic from another tool into a new tab (' + ref('import') + ').'], ['Export SPICE netlist…', 'Ctrl+Alt+N', 'Writes the circuit as an ngspice netlist (<code>.cir</code>).'],
    ['Export image (SVG / PNG)…', 'Ctrl+Shift+P', 'Saves a picture of the schematic.'], ['Recent: <i>file</i>', '', 'Desktop only. The last 8 circuits.'], ['Clear recent files', '', 'Desktop only. Empties the recent list.']],
  Edit: [['Undo', 'Ctrl+Z', 'Reverses the last edit. 300 steps per tab.'], ['Redo', 'Ctrl+Y / Ctrl+Shift+Z', 'Repeats an undone edit.'], ['Cut', 'Ctrl+X', 'Copies the selection and deletes it.'],
    ['Copy', 'Ctrl+C', 'Copies the selection, also to the system clipboard as text.'], ['Paste', 'Ctrl+V', 'Pastes at the mouse with new designators.'], ['Delete', 'Del / Backspace', 'Deletes the selection.'],
    ['Duplicate', 'Ctrl+D', 'Copies and pastes the selection two grid steps away.'], ['Select all', 'Ctrl+A', 'Selects everything on the sheet.'], ['Rotate', 'Ctrl+R', 'Rotates the selection 90° clockwise. With Shift, counter-clockwise.'],
    ['Mirror', 'Ctrl+E', 'Mirrors the selection left to right.'], ['Create subcircuit from selection', 'Ctrl+G', 'Turns the selection into a hierarchical sheet (' + ref('sheets') + ').'],
    ['Assign model…', 'Ctrl+M', 'Opens the model dialog for the selected part.'], ['Quick model from datasheet…', 'Ctrl+Shift+M', 'Fits a model to datasheet numbers.']],
  View: [['Schematic view / Analysis view / Split view', 'Ctrl+1 / Ctrl+2 / Ctrl+3', 'Chooses what the main area shows.'], ['Zoom in / Zoom out', 'Ctrl+= / Ctrl+-', 'Zooms at the centre.'], ['Fit', 'F', 'Fits the whole circuit in the window.'],
    ['Current dots faster / slower', '] / [', 'Dot speed x1.5 or /1.5.'], ['Fit current dots to selection', 'Shift+]', 'Sets the dot speed from the selected part\'s current.'], ['Reset current dot speed', '', 'Back to 1x.'],
    ['Reset pane sizes', '', 'Every pane back to its default size.'], ['Scope / Bode / FFT', 'Alt+1 / Alt+2 / Alt+3', 'Opens that dock tab.'], ['Logic', 'Alt+6', 'Opens the logic analyzer.'], ['Diagnostics', 'Alt+4', 'Opens the Diagnostics tab.'],
    ['Activity', 'Alt+5', 'Opens the Activity log.'], ['Follow AI', 'Ctrl+Shift+F', 'Your view follows an AI agent while it works.'], ['Light theme', 'Ctrl+Shift+L', 'Light or dark interface.'],
    ['Voltage colours', 'Ctrl+Shift+K', 'Default or design colour scale for wires.'], ['Command palette', 'Ctrl+K', 'Search and run any command.'], ['Menu bar', 'F10', 'Opens the File menu for keyboard use.']],
  Place: [['Select tool', 'Esc', 'Back to selecting and moving.'], ['Wire / Bus / Bus entry', 'W / Shift+W / Shift+E', 'Draw connections.'], ['Net label / Global label / Sheet port', 'N / Shift+N / Alt+P', 'Name nets.'],
    ['Power flag / Ground', 'Shift+G / G', 'Supply flags and the 0 V reference.'], ['Probe', 'P', 'Probe a voltage or a current.'], ['Text / Line / Rectangle / Circle', 'T / Shift+L / Shift+R / Alt+C', 'Drawing with no electrical meaning.'],
    ['Resistor, Capacitor, Inductor', 'R, C, L', ''], ['Diode, LED', 'D, Shift+D', ''], ['NPN, PNP transistor', 'Q, Shift+Q', ''], ['N-channel, P-channel MOSFET', 'M, Shift+M', ''], ['JFET', 'J', ''], ['Op-amp', 'U', ''],
    ['Subcircuit / IC', 'X', 'A generic IC box for a vendor model.'], ['Power block', 'B', 'LDO, buck, boost and more. Also opens the Power family in the library.'], ['Relay, Switch', 'K, S', ''],
    ['DC voltage source, AC (sine) source, Pulse source, Current source', 'V, A, Alt+A, I', ''], ['Transmission line', '', 'Submenu: ideal line, PCB microstrip, stripline, coplanar waveguide, wire over ground, wire pair, coax, twisted pair, plain wire, and the differential pairs.']],
  Simulate: [['Run', 'Space', 'Runs or pauses the live simulation.'], ['Step', '.', 'Advances the paused simulation by one timestep.'], ['Reset', 'Ctrl+Shift+Backspace', 'Restarts the live simulation at t = 0.'],
    ['Speed 1/1000, 1/100, 1/10, 1×', '1, 2, 3, 4', 'Sets the timebase to 1 ms, 10 ms, 100 ms or 1 s of simulated time per real second.'], ['Simulate (transient, accurate)', 'F5', 'Runs the accurate transient. Switches Schematic to Split.'],
    ['Simulation setup…', 'F6', 'Opens the setup with a tab for every analysis.']],
  Analysis: [['Transient…', 'Shift+F5', 'Setup on the Transient tab.'], ['AC sweep (.ac)…', 'F7', 'Setup on the AC tab.'], ['DC sweep…', 'F8', 'Setup on the DC tab.'], ['Operating point', 'F9', 'Runs at once and shows the table.'],
    ['Parameter step (.step)…', 'Shift+F7', 'Setup on the Step tab.'], ['FFT…', 'Shift+F8', 'Setup on the FFT tab.'], ['Show waveform viewer', 'Ctrl+Shift+W', 'Switches to the Analysis view.'], ['Run last analysis again', 'Ctrl+F5', 'Repeats the last analysis with its setup.']],
  Tools: [['Part Wizard…', 'Ctrl+Shift+N', 'Builds a part file from a datasheet (' + ref('wizard') + ').'], ['Symbol editor…', 'Ctrl+Alt+B', 'Draws a schematic symbol (' + ref('symbols') + ').'], ['My parts (library)', 'Ctrl+Alt+M', 'Opens My parts at the top of the library.'],
    ['Search models and parts', '/', 'Jumps to the library search box.'], ['Simulate an AI agent session (demo)', 'Ctrl+Alt+I', 'Plays a short scripted agent session to show the presence bar and Activity. It edits parts named RL and C1 if the circuit has them.'],
    ['Clear activity log', 'Ctrl+Alt+L', 'Empties the Activity tab.']],
  Examples: [['Browse examples…', 'E', 'Opens the example browser.'], ['<i>Category</i> (N)', '', 'One entry per category. Opens the browser on that category.']],
  Help: [['Keyboard shortcuts', '?', 'Every shortcut, grouped by menu.'], ['About BetterSPICE', 'Ctrl+Alt+H', 'Version, engines, ngspice, WebView2, the settings folder.']],
};
const menus = () => `
<p>Every command lives in a menu. The same commands are in the command palette, and most have a key. The tables list each entry as the app shows it.</p>
<h3>Using the menus</h3>
${bullets(['Click a menu title to open it. While one is open, hovering another title switches to it. Click outside to close.',
  'Keyboard: ' + k('F10') + ' opens File. Up and Down move between entries, Left and Right switch menus, Enter runs, Esc closes.',
  'Each row shows a tick when the setting is on, the label and the first shortcut. Greyed rows cannot run now. Running one anyway, from the palette or a key, shows a message saying why, for example <i>"Select a part first, then assign its model (or double-click the part)."</i>',
  'Long menus use two or three columns. Submenus such as Place, Transmission line open to the side.'])}
${Object.entries(MENUS).map(([m, rows]) => `<h3>${m}</h3>${has0('menu-' + m.toLowerCase()) ? `<div class="menurow"><div class="mshot">${fig('menu-' + m.toLowerCase(), `The ${m} menu.`, 'menu')}</div><div class="mtable">${menuTbl(rows)}</div></div>` : menuTbl(rows)}`).join('')}
<h3>Command palette</h3>
<p>${k('Ctrl+K')} opens a search box over every command and every part and model in the library. Type part of a name, for example <code>exp png</code> or <code>tlv9062</code>. The search matches letters in order, so a few letters are enough, and whole-word matches rank first. Up and Down choose, Enter runs, Esc closes. Every row shows the command's menu and shortcut, so the palette is also the quickest way to learn the keys. It shows up to 60 results.</p>
${pair('palette', 'The command palette (Ctrl+K).', 'shortcuts', 'Help, Keyboard shortcuts (?).')}
<h3>Keyboard rules</h3>
${bullets(['Keys are matched by letter, so they work on any keyboard layout.',
  'While you type in a text field, only Ctrl combinations, F-keys and Esc reach the app. Ctrl+S, Ctrl+Shift+S and Ctrl+O always work.',
  'While a dialog or menu is open, only Esc, Ctrl+K and E reach the app.',
  'The symbol editor turns every other key off while it is open, except Esc.',
  'Esc does the most useful thing first: close a dialog, close a menu, take over from an AI agent, clear the selection, and finally return to the Select tool.'])}
<h3>About</h3>
${fig('about', 'Help, About BetterSPICE.', 'narrow')}
<p>About lists the version, the live engine, the ngspice version, WebView2, Tauri, Windows and the settings folder (<code>%APPDATA%\\BetterSPICE</code>). The browser version shows the version and engine only.</p>
`;
const has0 = n => existsSync(path.join(root, 'docs', 'manual', 'img', n + '.jpg'));
const menuTbl = rows => tbl(['Command', 'Shortcut', 'What it does'], rows.map(([l, h, w]) => [`<b>${l}</b>`, h ? k(h) : '<span class="dim">none</span>', w]), 'cmds');

export const PART1 = { id: 'p1', roman: 'I', title: 'Getting started', blurb: 'What BetterSPICE is, how to install it, a ten-minute first circuit, and a tour of the window, the menus and the command palette.', chapters: [
  { key: 'intro', title: 'What BetterSPICE is', body: intro },
  { key: 'install', title: 'Install and start', body: install },
  { key: 'first', title: 'Your first circuit in ten minutes', body: first },
  { key: 'window', title: 'The window', body: windowCh },
  { key: 'menus', title: 'Menus, palette and shortcuts', body: menus },
] };
