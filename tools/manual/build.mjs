#!/usr/bin/env node
// BetterSPICE user manual: docs/manual/manual.html -> docs/manual/BetterSPICE-User-Manual.pdf.
// Layout and rules follow the other customer documents (other/build/make_pdf.py): A4, dark cover, white body
// pages, Barlow only, one orange accent used for rules and the wordmark, no coloured text on light pages,
// numbered sections, header with the mark and footer with the orange rule and page number.
// Screenshots come from tools/manual/capture.mjs (docs/manual/img). Merging cover + body uses Python pypdf.
//   node tools/manual/build.mjs
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const require = createRequire(path.join(root, 'ui', 'package.json'));
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const outDir = path.join(root, 'docs', 'manual');
const imgDir = path.join(outDir, 'img');
mkdirSync(outDir, { recursive: true });
const meta = JSON.parse(readFileSync(path.join(imgDir, 'meta.json'), 'utf8'));
const FONTDIR = 'C:/Users/user/Documents/other/assets/fonts';
const VERSION = '1.0';
const CATALOG = JSON.parse(readFileSync(path.join(root, 'ui', 'public', 'catalog', 'categories.json'), 'utf8')).total;
const VERIFY_N = readdirSync(path.join(root, 'verification', 'circuits')).filter(f => f.endsWith('.verify.json')).length;
const DATE = '23 October 2026';

// ------------------------------------------------------------------ helpers
const font = (w, n) => {
  const f = path.join(FONTDIR, `Barlow-${n}.woff2`);
  if (!existsSync(f)) return '';
  return `@font-face{font-family:Barlow;font-style:normal;font-weight:${w};src:url(data:font/woff2;base64,${readFileSync(f).toString('base64')}) format('woff2')}`;
};
const FONTS = [[400, 'Regular'], [500, 'Medium'], [600, 'SemiBold'], [700, 'Bold'], [800, 'ExtraBold']].map(([w, n]) => font(w, n)).join('');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// the app's own mark (ui Menu bar): a pulse on one line, square caps, accent stroke
const MARK = (px, stroke = '#FF6B00', bg = null) => `<svg viewBox="0 0 26 26" width="${px}" height="${px}" fill="none" role="img" aria-label="BetterSPICE">${bg ? `<rect width="26" height="26" fill="${bg}"/>` : ''}<path d="M2 13 L7 13 L9 7 L13 19 L17 7 L19 13 L24 13" stroke="${stroke}" stroke-width="2.4" stroke-linecap="square"/></svg>`;
const BREAK = new Set();
let figN = 0;
const has = name => existsSync(path.join(imgDir, name + '.jpg'));
const fig = (name, caption, cls = '') => {
  if (!has(name)) return `<div class="note"><b>Picture missing:</b> ${esc(name)}. Run tools/manual/capture.mjs.</div>`;
  figN++;
  return `<figure class="${cls}"><img src="img/${name}.jpg" alt=""><figcaption><span class="fn">Figure ${figN}</span>${caption}</figcaption></figure>`;
};
const pair = (a, ca, b, cb) => `<div class="g2">${fig(a, ca, 'half')}${fig(b, cb, 'half')}</div>`;
const tbl = (head, rows, cls = '') => `<table class="${cls}"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const k = s => s.split(' / ').map(x => `<span class="kbd">${esc(x)}</span>`).join(' or ');
const note = (title, body) => `<div class="note"><b>${title}</b> ${body}</div>`;
const steps = items => `<ol class="steps">${items.map(i => `<li>${i}</li>`).join('')}</ol>`;
const sec = (num, title, body, brk = true) => `<section${brk ? ' class="brk"' : ''} id="s${num}"><div class="shead"><span class="snum">${num}</span><h2>${title}</h2></div>${body}</section>`;

const cmds = meta.commands ?? [];
const byMenu = m => cmds.filter(c => c.menu === m);
const menuTable = m => tbl(['Command', 'Shortcut', 'What it does'], byMenu(m).map(c => [esc(c.label), c.hotkey ? k(c.hotkey) : '<span class="dim">none</span>', esc(WHAT[c.id] ?? '')]), 'cmds');
const exCats = (meta.examples ?? []).filter(c => !c.category.startsWith('_') && c.files.length);
const exCount = exCats.reduce((a, c) => a + c.files.length, 0);

// one line per command: what it does (written here, the registry only has labels)
const WHAT = {
  'file.new': 'Opens an empty circuit in a new tab.', 'file.open': 'Opens a .bsc circuit file.', 'file.save': 'Saves the circuit to its file. The first save asks for a name.',
  'file.saveAs': 'Saves under a new name or folder.', 'file.report': 'Builds a self-contained HTML report of the circuit and its results.',
  'file.import': 'Reads a KiCad or EasyEDA Pro schematic and opens it as a circuit.', 'file.exportNetlist': 'Writes the circuit as an ngspice netlist (.cir).',
  'file.exportPng': 'Saves the schematic as an SVG or PNG picture.', 'edit.undo': 'Reverses the last edit. Every edit is one step.', 'edit.redo': 'Repeats an undone edit.',
  'edit.cut': 'Copies the selection and deletes it.', 'edit.copy': 'Copies the selected parts, wires and labels.', 'edit.paste': 'Pastes at the mouse position with new designators.',
  'edit.delete': 'Deletes the selection.', 'edit.duplicate': 'Copies and pastes the selection next to itself.', 'edit.subcircuit': 'Turns the selection into a hierarchical sheet.',
  'edit.selectAll': 'Selects everything on the sheet.', 'part.assignModel': 'Opens the model dialog for the selected part.', 'part.quickModel': 'Fits a model to datasheet numbers.',
  'edit.rotate': 'Rotates the selection by 90 degrees.', 'edit.mirror': 'Mirrors the selection left to right.', escape: 'Closes the open dialog or menu. Stops an AI agent.',
  'view.schematic': 'Shows only the schematic.', 'view.analysis': 'Shows only the analysis results.', 'view.split': 'Shows the schematic and the results side by side.',
  'view.zoomIn': 'Zooms in at the centre.', 'view.zoomOut': 'Zooms out.', 'view.fit': 'Fits the whole circuit in the window.', 'view.currentFaster': 'Current dots move faster.',
  'view.currentSlower': 'Current dots move slower.', 'view.currentFit': 'Sets the dot speed from the selected part\'s current.', 'view.resetLayout': 'Puts every pane back to its default size.',
  'view.currentReset': 'Sets the dot speed back to 1x.', 'view.scope': 'Opens the Scope tab.', 'view.bode': 'Opens the Bode tab.', 'view.fft': 'Opens the FFT tab.',
  'view.logic': 'Opens the Logic analyzer tab.', 'view.diagnostics': 'Opens the Diagnostics tab.', 'view.activity': 'Opens the Activity log.', 'view.followAI': 'Your view follows the AI agent\'s cursor.',
  'view.theme': 'Switches between the dark and the light theme.', 'view.vcolor': 'Colours wires by voltage on a fixed design scale.', palette: 'Searches and runs any command by name.',
  'view.menuBar': 'Moves keyboard focus to the menu bar.', 'tool.select': 'Back to selecting and moving.', 'tool.wire': 'Draws wires point by point.', 'tool.bus': 'Draws a bus.',
  'tool.busEntry': 'Places a bus entry.', 'tool.label': 'Places a net label. Same name means same net.', 'tool.global': 'Places a label that connects across sheets.',
  'tool.port': 'Places a port on a hierarchical sheet.', 'tool.power': 'Places a named supply flag.', 'tool.gnd': 'Places a ground.', 'tool.probe': 'Click a net for voltage or a part for current.',
  'tool.text': 'Places text.', 'tool.line': 'Draws a line (no electrical meaning).', 'tool.rect': 'Draws a rectangle.', 'tool.circle': 'Draws a circle.',
  'sim.toggle': 'Runs or pauses the live simulation.', 'sim.step': 'Pauses and advances the live simulation by 50 timesteps.', 'sim.reset': 'Restarts the live simulation at t = 0.',
  'sim.speed1000': 'Simulated time runs at 1/1000 of real time.', 'sim.speed100': '1/100 of real time.', 'sim.speed10': '1/10 of real time.', 'sim.speed1': 'Real time.',
  'sim.simulate': 'Runs an accurate transient and shows it in the Analysis view.', 'sim.setup': 'Opens the setup for every analysis.',
  'analysis.tran': 'Transient analysis setup.', 'analysis.ac': 'Small-signal frequency sweep setup.', 'analysis.dc': 'DC sweep setup.', 'analysis.op': 'Runs the DC operating point.',
  'analysis.step': 'Repeats an analysis for a list of parameter values.', 'analysis.fft': 'Spectrum of a probe.', 'analysis.view': 'Shows the waveform viewer.', 'analysis.rerun': 'Runs the last analysis again.',
  'tools.wizard': 'Builds a part file from a datasheet in seven steps.', 'tools.symbolEditor': 'Draws a schematic symbol.', 'tools.myParts': 'Your own parts and symbols.',
  'tools.search': 'Jumps to the library search box.', 'tools.aiDemo': 'Plays a recorded AI agent session on the current circuit.', 'tools.clearActivity': 'Empties the Activity log.',
  'examples.open': 'Browses the example circuits.', 'help.shortcuts': 'Lists every keyboard shortcut.', 'help.about': 'Version, engine and model information.',
};

// ------------------------------------------------------------------ the window callout figure
function windowFigure() {
  const R = meta.regions ?? {};
  const W = 1600, H = 1000;
  const marks = [
    ['menu', 1, 0.33, 0.5], ['toolbar', 2, 0.5, 0.5], ['simgrp', 3, 0.5, 0.5], ['viewsw', 4, 0.5, 0.5], ['library', 5, 0.5, 0.35], ['canvas', 6, 0.5, 0.3],
    ['inspector', 7, 0.5, 0.5], ['measurements', 8, 0.5, 0.2], ['dock', 9, 0.4, 0.45], ['status', 10, 0.5, 0.5],
  ].filter(([n]) => R[n]).map(([n, i, fx, fy]) => { const r = R[n]; return `<span class="pin" style="left:${((r.x + r.w * fx) / W * 100).toFixed(2)}%;top:${((r.y + r.h * fy) / H * 100).toFixed(2)}%">${i}</span>`; }).join('');
  figN++;
  return `<figure><div class="callout"><img src="img/window.jpg" alt="">${marks}</div><figcaption><span class="fn">Figure ${figN}</span>The BetterSPICE window with a circuit running. The numbers match the table below.</figcaption></figure>`;
}

// ------------------------------------------------------------------ content
const S = [];

S.push(sec('01', 'What BetterSPICE is', `
<p class="lead">BetterSPICE is a circuit simulator that runs the circuit while you draw it, and runs it again in ngspice with the manufacturers' own models when you need the exact answer.</p>
<p>There are two engines. The <b>live engine</b> solves the circuit continuously as you place parts, so wires show their voltage in colour, dots show current, and every part shows its voltage, current and power while you edit. The <b>accurate engine</b> runs when you press <span class="kbd">F5</span>: a transient in the native engine, or in ngspice when the circuit contains vendor subcircuit models such as a TI op-amp or an INA240 current-sense amplifier.</p>
${tbl(['What', 'Number', 'Where it comes from'], [
  ['Models in the library search', `<span class="n">${CATALOG.toLocaleString('en-US')}</span>`, 'Vendor libraries (TI, ADI, LTspice, PSpice, HSPICE), KiCad models and the BetterSPICE part files'],
  ['Example circuits', `<span class="n">${exCount}</span>`, `${exCats.length} categories, every one opens running with probes on the signals worth watching`],
  ['Commands', `<span class="n">${cmds.length}</span>`, 'Every one is in a menu, in the command palette (Ctrl+K) and most have a shortcut'],
  ['Analyses', '<span class="n">6</span>', 'Transient, AC sweep, DC sweep, operating point, parameter step, FFT'],
  ['Engine accuracy check', `<span class="n">${VERIFY_N}</span> circuits`, 'Compared signal by signal with ngspice-47 on the same netlist (section 22)'],
])}
<h3>Who this manual is for</h3>
<p>Engineers and students who draw and simulate analogue, power and mixed-signal circuits. It assumes you know what a node voltage and a transient are. It does not assume you have used SPICE.</p>
<h3>How to read it</h3>
<p>Sections 02 to 04 cover installing the app and finding your way around the window. Sections 05 to 09 are the daily work: drawing, the library, the live simulation, Simulate and the analyses. Sections 10 to 17 cover models, making parts, digital control, transmission lines, importing boards, files and AI agents. Sections 18 to 23 are reference: diagnostics, the command line, every shortcut, the examples, accuracy and troubleshooting.</p>
${note('Desktop and browser.', 'The desktop app for Windows has everything in this manual. The browser version has everything except native file dialogs, recent files and reload on change, the parts library on disk, ngspice (vendor subcircuits) and the full report. AI agents reach the browser version through <code>bspice serve</code>. Where a feature is desktop only, the section says so.')}
`, false));

S.push(sec('02', 'Install and start', `
<h3>The desktop app</h3>
${steps([
  'Run the installer <code>BetterSPICE_0.1.0_x64-setup.exe</code>. It installs the app for the current user, adds BetterSPICE to the Start menu, installs the WebView2 runtime if Windows does not have it, and registers <code>.bsc</code>, <code>.bspart</code> and <code>.bssym</code> files.',
  'Start BetterSPICE from the Start menu. It opens with a demonstration circuit already running.',
  'Double-click any <code>.bsc</code> file in Explorer to open it. If BetterSPICE is already open, the file opens in the running window instead of starting a second copy. A file opened while the app is still starting opens once the window is ready. Double-clicking a <code>.bspart</code> or <code>.bssym</code> file adds the part or symbol to My parts.',
])}
<h3>ngspice for accurate runs</h3>
<p>Simulate uses ngspice-47 (<code>ngspice.dll</code>) for circuits with vendor subcircuit models. BetterSPICE looks for it in the folder named by the <code>BSPICE_NGSPICE</code> environment variable, next to <code>betterspice.exe</code>, and in <code>vendor\\ngspice\\bin</code> of a source checkout (<code>scripts\\fetch-ngspice.ps1</code> downloads it there). If ngspice is missing, Simulate still runs circuits without vendor subcircuits in the native engine, and a circuit that needs ngspice stops with a banner (<code>E_NGSPICE_MISSING</code>) instead of failing silently.</p>
<h3>The browser version</h3>
<p>The same interface runs in Chrome or Edge. Files open through the browser's file picker and save as downloads. Your own parts are kept in the browser's storage. Simulate runs the BetterSPICE engine compiled to WebAssembly.</p>
<h3>The command line</h3>
<p><code>bspice.exe</code> runs the same engine without a window: validate circuits, run analyses into CSV, render pictures, build reports, import boards and verify against ngspice. Build it from the source with <code>cargo build -p bs-cli --release</code>. Section 19 lists every command.</p>
<h3>Where the desktop app keeps its files</h3>
${tbl(['File in %APPDATA%\\BetterSPICE', 'What it holds'], [['<code>betterspice.log</code>', 'Problems the app cannot show anywhere else, and startup timings. About shows its path.'], ['<code>recent.json</code>', 'Recent files.'], ['<code>window.json</code>', 'Window size and position, restored at the next start.'], ['<code>agent-token</code>', 'The key an AI agent uses to reach the running app.'], ['<code>parts\\</code>', 'My parts: your own parts and symbols.']])}
${tbl(['Requirement', 'Value'], [
  ['Operating system', 'Windows 10 or 11, 64-bit'],
  ['Memory', '8 GB. Large vendor-model transients in ngspice use more.'],
  ['Display', '1440 x 900 or larger. The layout is checked at 1440 x 900 and 1920 x 1080.'],
  ['Browser version', 'A current Chrome or Edge'],
])}
`));

S.push(sec('03', 'The window', `
${windowFigure()}
${tbl(['', 'Area', 'What it is for'], [
  ['1', '<b>Menu bar</b>', 'File, Edit, View, Place, Simulate, Analysis, Tools, Examples, Help. Section 04 shows every menu.'],
  ['2', '<b>Toolbar</b>', 'File and edit buttons, zoom, the drawing tools, Run / Pause, step, reset, simulated time, the Timebase and Current sliders, the timestep, and quick buttons for the AC sweep and parameter step. On a narrow window the rest go into the More menu.'],
  ['3', '<b>Simulate group</b>', 'Simulate for (stop time), max step, and the Simulate button (F5). While a run is going it shows the elapsed seconds and Cancel, and the percentage done when ngspice reports it.'],
  ['4', '<b>View switch</b>', 'Schematic, Analysis or Split. To the left: Follow AI and the file name with its saved state.'],
  ['5', '<b>Library</b>', 'Search box, source filters and the part tree: families, subcategories, symbol variants and models.'],
  ['6', '<b>Canvas</b>', 'The schematic. While it runs, wire colour is voltage and moving dots are current. Hover a part for its voltage, current and power.'],
  ['7', '<b>Inspector</b>', 'The selected part: live readings, model, every parameter with a slider, Assign model, Quick model, Add to scope, Delete.'],
  ['8', '<b>Measurements</b>', 'Every part with its value, voltage, current and power, live.'],
  ['9', '<b>Dock</b>', 'Scope, Bode, FFT, Logic, Console, Diagnostics, Activity.'],
  ['10', '<b>Status bar</b>', 'Engine in use, the accurate engine (ngspice on the desktop, the built-in engine in the browser), timestep, cost per step, node count, frame rate, the number of diagnostics, and a hint for the active tool.'],
], 'legend')}
<h3>Tabs, panes and windows</h3>
<p>Each open circuit has a tab above the canvas. Closing a tab with unsaved changes asks first. In the desktop app, File lists recent files (with Clear recent), and the window opens at the size and position it had when you closed it. The dock, a single scope, all scopes and the Analysis view can each be popped out into their own window and docked back.</p>
<h3>Resizing and themes</h3>
<p>Drag any pane edge to resize it, or focus the edge and use the arrow keys. Double-click an edge to put it back, or use View, Reset pane sizes. The light theme (<span class="kbd">Ctrl+Shift+L</span>) is meant for printing and bright rooms. Both themes use the same layout.</p>
${fig('toolbar', 'The toolbar. Run / Pause is orange while the live simulation runs. The Simulate group is on the right.')}
${fig('statusbar', 'The status bar. Live MNA WASM is the fast engine, Accurate ngspice 47 ready means Simulate can run vendor models.')}
${fig('window-light', 'The light theme with a capacitor selected.')}
`));

S.push(sec('04', 'Menus, palette and shortcuts', `
<p>Every command lives in a menu. The same commands are in the command palette, and most have a key. The tables list each menu entry exactly as the app shows it.</p>
${['File', 'Edit', 'View', 'Place', 'Simulate', 'Analysis', 'Tools', 'Help'].map(m => `<h3>${m}</h3><div class="menurow">${has('menu-' + m.toLowerCase()) ? `<div class="mshot">${fig('menu-' + m.toLowerCase(), `The ${m} menu.`, 'menu')}</div>` : ''}<div class="mtable">${menuTable(m)}</div></div>`).join('')}
<h3>Examples</h3><p>The Examples menu opens the example browser (<span class="kbd">E</span>). Section 21 lists every example.</p>
<h3>Command palette</h3>
<p><span class="kbd">Ctrl+K</span> opens a search box over every command. Type part of a name, use the arrow keys and press Enter. The palette shows each command's shortcut, so it is also the quickest way to learn them.</p>
${pair('palette', 'The command palette (Ctrl+K).', 'shortcuts', 'Help, Keyboard shortcuts (?). Section 20 has the full table.')}
${fig('about', 'Help, About BetterSPICE: version, engines and model counts.', 'narrow')}
`));

S.push(sec('05', 'Drawing a circuit', `
<h3>Placing parts</h3>
${steps([
  'Press the part\'s key (<span class="kbd">R</span> resistor, <span class="kbd">C</span> capacitor, <span class="kbd">V</span> DC source and so on), or click a tile in the library.',
  'Move the mouse to where the part goes. While it follows the cursor, <span class="kbd">R</span> rotates it and <span class="kbd">X</span> mirrors it.',
  'Click to place it. The tool stays active so you can place another. <span class="kbd">Esc</span> returns to the select tool.',
])}
${fig('placing', 'Placing a resistor. The ghost follows the mouse until you click.')}
${tbl(['Key', 'Part', 'Key', 'Part'], [
  [k('R'), 'Resistor', k('Q') + ' / ' + k('Shift+Q'), 'NPN / PNP transistor'],
  [k('C'), 'Capacitor', k('M') + ' / ' + k('Shift+M'), 'N / P-channel MOSFET'],
  [k('L'), 'Inductor', k('J'), 'JFET'],
  [k('D') + ' / ' + k('Shift+D'), 'Diode / LED', k('U'), 'Op-amp'],
  [k('V'), 'DC voltage source', k('A') + ' / ' + k('Alt+A'), 'Sine / pulse source'],
  [k('I'), 'Current source', k('B'), 'Power block (LDO, buck, boost)'],
  [k('K') + ' / ' + k('Shift+K'), 'Relay / latching relay', k('S'), 'Switch'],
  [k('X'), 'Subcircuit or IC', k('G'), 'Ground'],
  [k('Shift+F'), 'Fuse', k('Y') + ' / ' + k('Shift+Y'), 'Crystal / oscillator module'],
  [k('H') + ' / ' + k('Shift+H'), 'Connectors / test points', k('Alt+G') + ' / ' + k('Alt+L'), 'Logic gates / 74xx packages'],
  [k('Alt+T'), 'Transformers', k('Shift+O'), 'Optocouplers'],
  [k('Z') + ' / ' + k('Shift+Z'), 'Analogue / Hall sensor', k('Alt+M'), 'DC motors and fans'],
])}
<h3>Wires</h3>
<p>Drag from a pin to another pin, or press <span class="kbd">W</span> and click the corners. A wire that ends on another wire makes a junction, drawn as a dot. Right-click ends a chain of wires. Wires snap to the grid and to pins, and moving a part drags its wires with it.</p>
<h3>Labels, ground and power</h3>
${tbl(['Key', 'Element', 'Meaning'], [
  [k('N'), 'Net label', 'Every label with the same name is the same net on this sheet.'],
  [k('Shift+N'), 'Global label', 'Connects nets with the same name across every sheet.'],
  [k('Shift+G'), 'Power flag', 'A named supply such as +3.3V. Same name, same net.'],
  [k('G'), 'Ground', 'The 0 V reference. Every circuit needs one.'],
  [k('Alt+P'), 'Sheet port', 'Connects a net inside a hierarchical sheet to its parent.'],
  [k('Shift+W') + ' / ' + k('Shift+E'), 'Bus / bus entry', 'Groups signals drawn as one thick line.'],
])}
<h3>Graphics</h3>
<p>Text (<span class="kbd">T</span>), lines (<span class="kbd">Shift+L</span>), rectangles (<span class="kbd">Shift+R</span>) and circles (<span class="kbd">Alt+C</span>) have no electrical meaning. Use them for notes and boxes around blocks.</p>
<h3>Selecting and editing</h3>
${tbl(['Action', 'How'], [
  ['Select', 'Click a part, wire or label. Drag a box on empty canvas to select everything inside it. Shift-click adds to the selection.'],
  ['Move', 'Drag the selection. The arrow keys nudge by one grid step, with Shift by five.'],
  ['Rotate / mirror', k('Ctrl+R') + ' / ' + k('Ctrl+E')],
  ['Delete', k('Del') + ' or ' + k('Backspace')],
  ['Copy, cut, paste', k('Ctrl+C') + ', ' + k('Ctrl+X') + ', ' + k('Ctrl+V') + '. Pasted parts get new designators.'],
  ['Duplicate', k('Ctrl+D')],
  ['Undo / redo', k('Ctrl+Z') + ' / ' + k('Ctrl+Y') + '. Every edit is one step, including one drag of a slider.'],
  ['Edit a value', 'Double-click the value label (4k7, 10u) and type, or type in the inspector.'],
  ['Rename a net', 'Double-click its label.'],
])}
<p>Values take SI suffixes: <code>4k7</code>, <code>10u</code>, <code>2.2meg</code>, <code>100p</code>. <code>m</code> is milli and <code>meg</code> is mega.</p>
<h3>The right-click menu</h3>
${fig('context-menu', 'Right-click on a part: assign model, quick model, rotate, mirror, delete, probe, subcircuit, properties.')}
<p>Right-click a wire or a label for its own menu, with Add probe and Add to logic analyzer. Clicking a switch on the canvas toggles it while the circuit runs.</p>
<h3>The inspector</h3>
<p>Select a part to see it in the inspector. The top row shows its live voltage, current and power. Below are its model and its main parameters. Every number has a slider that changes the value while the circuit runs. Set the slider's <b>Min</b> and <b>Max</b> (negative values are allowed) and tick <b>Log</b> for equal steps per decade. The range is saved with the circuit.</p>
${pair('inspector', 'An LDO power block in the inspector, with sliders.', 'inspector-resistor', 'A resistor: value, tolerance, power and its sliders.')}
<p><b>All N parameters</b> opens every parameter of the device. <b>Add to scope</b> probes the voltage across the part. Parts last changed by an AI agent carry an AI badge.</p>
<h3>Moving around</h3>
<p>The mouse wheel zooms at the cursor. Middle-drag, right-drag, or holding Space and dragging pans, as does a two-finger scroll on a touchpad. <span class="kbd">Ctrl+Shift+R</span> rotates counter-clockwise. <span class="kbd">F</span> fits the circuit to the window. The <b>Overview</b> button at the bottom right of the canvas opens a minimap. Click or drag in it to move the view.</p>
${fig('overview', 'The overview minimap, bottom right of the canvas.')}
<h3>Hierarchical sheets</h3>
<p>Select a group of parts, press <span class="kbd">Ctrl+G</span>, type a name for the sheet and press Enter. The parts become one sheet symbol, with a port for every net that crossed the boundary. Double-click the sheet to open it. The bar at the top left shows where you are: click a level or Up, or press Backspace with nothing selected, to go back. Sheets simulate as part of the whole circuit.</p>
${fig('hierarchy', 'Inside a sheet. The bar at the top left leads back to the parent.')}
`));

S.push(sec('06', 'The library and model search', `
<p>The library is the left pane. It holds every placeable part type and every model BetterSPICE knows, organised in families such as Passives, Sources, Diodes and thyristors, Transistors, Amplifiers and Power.</p>
${pair('library', 'The library tree. Families open into subcategories and symbol variants.', 'library-search', 'Searching for TLV9062: the TI PSpice model, with pins and maker.')}
<h3>Searching</h3>
<p>Press <span class="kbd">/</span> to jump to the search box. The search finds part types, symbol variants, vendor models and examples. It matches part numbers, makers and descriptions, so <code>IRLZ44</code>, <code>logic level mosfet</code> and <code>Texas Instruments comparator</code> all work. The first results appear while the catalogue is still loading, and the line above the results says how much of it is loaded.</p>
${fig('library-search-mosfet', 'Searching IRLZ44: every IRLZ44 variant from every library, with its source.', 'narrow')}
<h3>Source filters</h3>
${tbl(['Chip', 'Shows'], [
  ['All', 'Everything.'], ['BSPART', 'BetterSPICE part files: a symbol, a model and the datasheet limits in one file.'],
  ['LTspice', 'Models from the LTspice libraries.'], ['PSpice', 'PSpice-format vendor models.'], ['TI', 'Texas Instruments models.'], ['ADI', 'Analog Devices models.'],
  ['HSPICE', 'HSPICE-format models.'], ['Verified only', 'Models that BetterSPICE has run and checked against their source.'],
])}
<h3>Placing from the library</h3>
<p>Click a variant tile or a model row, then click on the canvas. A model placed from the search keeps everything needed to simulate it: the device type, the pin map from your symbol's pins to the model's pins, the live-view parameters and the reference to the vendor file that Simulate runs.</p>
${note('A model with no live fit.', 'Some vendor subcircuits, for example current-sense amplifiers, have no fitted live-view model. They place and run normally under Simulate, and the inspector says that the live view uses typical values for them.')}
`));

S.push(sec('07', 'Live simulation', `
<p>The circuit runs while you draw. Edits take effect at once without a restart, and changing a value keeps the circuit's state, so you can turn a potentiometer and watch a capacitor charge to the new level.</p>
${fig('live-run', 'An active high-pass filter running. Wire colour is voltage, the dots are current, the scope shows the input and output.')}
${tbl(['Control', 'Key', 'What it does'], [
  ['Run / Pause', k('Space'), 'Starts or pauses the live simulation.'],
  ['Step', k('.'), WHAT['sim.step']],
  ['Reset', k('Ctrl+Shift+Backspace'), 'Back to t = 0.'],
  ['Speed', k('1') + ' ' + k('2') + ' ' + k('3') + ' ' + k('4'), '1/1000, 1/100, 1/10 of real time, or real time.'],
  ['Timebase', 'toolbar', 'Simulated time per real second, 1 ps/s to 10 s/s. Type a value with a unit (500 ps, 2u) to switch the unit.'],
  ['Current dots', k('[') + ' / ' + k(']'), 'Dot speed: the slider covers 0.01x to 100x, and [ and ] go further. Fit (Shift+]) sets it from the selected part\'s current.'],
  ['Design voltage colours', k('Ctrl+Shift+K'), 'Switches wire colours to the design palette: orange for positive, blue for negative, grey at zero.'],
])}
${fig('voltage-colours', 'Design voltage colours: orange positive, blue negative.')}
<h3>Probes</h3>
<p>Press <span class="kbd">P</span> and click a net or a pin to probe its voltage, or click the body of a two-pin part to probe its current. You can also select a part and press <b>Add to scope</b>. Probes appear in the Scope tab with their colour and live value, and they are saved with the circuit. Probes are also what the analyses plot (section 09).</p>
${fig('scope', 'The Scope tab: two voltage probes, each with its live value in the header.')}
<h3>Several scopes</h3>
<p><b>+ Scope</b> in the dock header adds another scope below. Click a scope to make it the target: new probes go there, and with several scopes the target's name is orange. The scope header has buttons to add a probe, zoom, fit and clear. Drag a trace name onto another scope to move it, and click a name to hide the trace.</p>
<h3>Reading a waveform</h3>
<p>Hover over a waveform to read every trace at that instant. Right-click the scope for its menu: show, hide, move or remove traces, FFT, scale (auto, max hold, fixed), time x2 and /2, trigger on a rising or falling edge, stacked traces, statistics (maximum, minimum, average, RMS, peak to peak, frequency, duty cycle), cursors, hold and CSV export.</p>
${fig('scope-menu', 'The scope menu, opened with a right-click on the plot.')}
<h3>Bode and FFT tabs</h3>
${pair('bode-dock', 'The Bode tab in the dock.', 'fft-dock', 'The FFT tab: the spectrum of a Wien-bridge oscillator.')}
<h3>Measurements</h3>
<p>The Measurements panel lists every part with its value and its live voltage, current and power. Click a row to select the part on the canvas.</p>
${fig('measurements', 'The Measurements panel.', 'narrow')}
<h3>Diagnostics</h3>
<p>When the engine cannot continue, it stops and the Run button turns into a red <b>Halted</b> button. <span class="kbd">Alt+4</span> opens the Diagnostics tab. Each row has a code, a sentence that names the part and the net, and the fix. Click a row to highlight the parts on the canvas. Section 18 lists every code.</p>
${fig('diagnostics', 'C2 leaves the middle node with no DC path to ground. The diagnostic names the net, the parts and the fix.')}
`));

S.push(sec('08', 'Simulate (F5) and the accurate engine', `
<p class="lead">Simulate runs an accurate transient from t = 0 to the stop time in the toolbar and shows the result in the Analysis view.</p>
${steps([
  'Set <b>Simulate for</b> (the stop time, for example 3 ms) and <b>max step</b> (the largest timestep, for example 500 ns) in the toolbar.',
  'Place probes on the signals you want to see (section 07).',
  'Press <span class="kbd">F5</span> or click <b>Simulate</b>. The view switches to Split so the schematic stays visible.',
  'While it runs, the Analysis panel shows a progress bar and the Simulate button the elapsed seconds, with the percentage done when ngspice reports it. <b>Cancel</b> stops the run. A run that cannot be stopped says so.',
  'The plot shows your probes when the run finishes. Click a net or a part on the schematic to add its trace.',
])}
${fig('simulate-f5', 'Simulate in the browser: the result in Split view.')}
<h3>Which engine runs</h3>
${tbl(['Circuit contains', 'Desktop app', 'Browser'], [
  ['Only built-in parts and discrete vendor models (diodes, BJTs, MOSFETs, JFETs)', 'Native BetterSPICE engine', 'BetterSPICE engine in WebAssembly'],
  ['Vendor subcircuit models (op-amps, regulators, current-sense amplifiers, references)', 'ngspice-47 with the vendor\'s own model files', 'Not available. A banner says the circuit needs the desktop app.'],
])}
<h3>What the plot shows</h3>
<p>The plot shows the circuit's probes, named as on the schematic. A circuit without probes shows an empty plot with a hint, not every node at once. Click a net or a part in Split view to add its trace, and the trace stays until you remove it. To see every node and branch current, switch on <b>All signals</b> in the analysis toolbar.</p>
<h3>Progress and errors</h3>
<p>A run never fails silently. A run that takes more than a moment shows its progress. If you press Simulate while a run is going, a message says so and offers Cancel. If a run fails, a red banner in the Analysis view gives the reason and the fix, and stays until you dismiss it. A cancelled run says it was cancelled.</p>
${note('Large vendor models.', 'A transient with many vendor subcircuits, for example five op-amps and fifteen current-sense amplifiers, takes about 30 seconds in ngspice. The progress bar shows how far it has got.')}
`));

S.push(sec('09', 'Analyses', `
<p>The Analysis menu runs the classic SPICE analyses. <span class="kbd">F6</span> opens Simulation setup, with one tab per analysis, an explanation beside every field, and a Run button.</p>
${tbl(['Analysis', 'Key', 'Settings', 'Result'], [
  ['Transient', k('Shift+F5'), 'Stop time, start saving at, maximum timestep, integration method, start from initial conditions', 'Probed signals against time'],
  ['AC sweep', k('F7'), 'Input source, start and stop frequency, points per decade, output node', 'Gain and phase against frequency, with the -3 dB points and crossovers marked'],
  ['DC sweep', k('F8'), 'Swept source, start, stop, increment', 'Probed signals against the swept value'],
  ['Operating point', k('F9'), 'Gmin stepping, source stepping', 'Table of node voltages and branch currents'],
  ['Parameter step', k('Shift+F7'), 'Parameter (part.key, for example R1.r), list of values, analysis to repeat, probe to plot (empty: every probe)', 'One trace per value, overlaid'],
  ['FFT', k('Shift+F8'), 'Signal, window, number of points, use data from', 'Spectrum in dB against frequency'],
])}
${pair('setup-tran', 'Setup, Transient tab.', 'setup-ac', 'Setup, AC sweep tab.')}
${pair('setup-dc', 'Setup, DC sweep tab.', 'setup-op', 'Setup, Operating point tab.')}
${pair('setup-step', 'Setup, Parameter step tab.', 'setup-fft', 'Setup, FFT tab.')}
<h3>Results</h3>
${fig('analysis-tran', 'Transient result in the Analysis view.')}
${fig('analysis-ac', 'AC sweep of the active high-pass filter: gain and phase.')}
${pair('analysis-dc', 'DC sweep of a voltage divider.', 'analysis-op', 'Operating point table.')}
${pair('analysis-step', 'Parameter step: an RC charge for four resistor values.', 'analysis-fft', 'FFT of a Wien-bridge oscillator.')}
<h3>Working in the Analysis view</h3>
${tbl(['Action', 'How'], [
  ['Zoom', 'Drag a box, or use the mouse wheel.'], ['Pan', 'Ctrl-drag.'], ['Reset the view', 'Double-click the plot.'],
  ['Add a trace', 'In Split view, click a net (voltage) or a part (current) on the schematic.'], ['Remove clicked traces', '<b>Remove probed traces</b> in the plot toolbar.'],
  ['Cursors', 'The cursor button in the plot toolbar. The readout shows both cursors and their difference.'],
  ['Export', 'The download button saves the data as CSV, and PNG saves the plot as a picture. The operating point table exports as CSV.'],
  ['All signals', 'Plots every node voltage and branch current instead of the probes. Off by default.'],
  ['One pane per unit', 'Puts volts, amps and decibels on separate panes. The AC view adds a gain and phase margin strip.'], ['Run again', k('Ctrl+F5') + ' repeats the last analysis.'],
])}
${fig('split-crossprobe', 'Split view: a trace added by clicking a net on the schematic.')}
`));

S.push(sec('10', 'Models', `
<p>Double-click a part, right-click it and choose <b>Assign model</b>, or press <span class="kbd">Ctrl+M</span>. The model dialog lists only models that fit the part.</p>
<h3>Library tab</h3>
<p>Search the indexed vendor models and the BetterSPICE part files, filter by maker and format, click a row to see its parameters, then <b>Assign</b>. The pin map and the parameters are set for you.</p>
${fig('model-library', 'Assign model, Library tab, for an N-channel MOSFET.')}
<h3>Quick model tab</h3>
<p>Type the numbers from the datasheet: Vf at If for a diode, hFE at Ic for a BJT, Vth and Rds(on) for a MOSFET, GBW and slew rate for an op-amp. Press <b>Apply</b>. BetterSPICE fits the model parameters to those points and shows the fitted values. <b>Save as .bspart</b> keeps the result as a part file.</p>
${fig('model-quick', 'Quick model: datasheet numbers on the left, fitted parameters on the right.')}
<h3>Advanced tab</h3>
${fig('model-advanced', 'Advanced: every raw parameter of the device model.')}
<h3>Live view and Simulate</h3>
${tbl(['Model type', 'Live view', 'Simulate'], [
  ['Built-in parts', 'Exact device equations', 'Same engine, accurate timestep'],
  ['Discrete vendor models (.model: D, NPN, PNP, NMOS, PMOS, JFET)', 'ngspice\'s equations for that model, inside the live engine', 'Same'],
  ['Vendor subcircuits (.subckt: op-amps, regulators, CSAs)', 'A fitted behavioural model where one exists, typical values otherwise', 'The vendor\'s subcircuit in ngspice (desktop)'],
  ['Encrypted vendor models', 'Not usable. The library marks them.', 'Not usable. ngspice cannot run encrypted models.'],
])}
`));

S.push(sec('11', 'Part Wizard and part files', `
<p>Tools, <b>Part Wizard</b> (<span class="kbd">Ctrl+Shift+N</span>) turns a datasheet into a BetterSPICE part file (<code>.bspart</code>) in seven steps. Every value takes minimum, typical and maximum with the datasheet page it came from. Progress is kept if you close the wizard.</p>
${pair('wizard-0', 'Step 1, Part type: 131 templates.', 'wizard-1', 'Step 2, Identity: part number, maker, datasheet.')}
${pair('wizard-2', 'Step 3, Electrical: min, typ, max and page.', 'wizard-3', 'Step 4, Pins and package.')}
${pair('wizard-4', 'Step 5, Thermal.', 'wizard-5', 'Step 6, Model and verify.')}
${fig('wizard-6', 'Step 7, Save: download the file or save it to My parts.')}
<p>The panel on the right of every step lists what is still missing and shows the part file as it is being written. From the command line: <code>bspice parts new --template ldo -o my.bspart</code>, then replace every TODO in the file. <code>bspice parts validate my.bspart</code> lists what is still missing.</p>
`));

S.push(sec('12', 'Symbol editor and My parts', `
<p>Tools, <b>Symbol editor</b> (<span class="kbd">Ctrl+Alt+B</span>) draws a schematic symbol: pins, lines, arcs and text, an IC-box generator that lays out pins from a list, and a live check for overlapping pins and missing names. Tools, <b>My parts</b> (<span class="kbd">Ctrl+Alt+M</span>) lists the parts and symbols you have made. In the desktop app they are stored in <code>%APPDATA%\\BetterSPICE\\parts\\</code>.</p>
${fig('symbol-editor', 'The symbol editor with the IC-box generator.')}
${fig('my-parts', 'My parts in the library.')}
`));

S.push(sec('13', 'Digital, logic analyzer and programmable control', `
<p>Logic gates, flip-flops, counters and 74xx packages simulate with the analogue circuit. <span class="kbd">Alt+6</span> opens the Logic tab: digital channels and buses with their states over time. Right-click a net and choose <b>Add to logic analyzer</b> to add a channel with its threshold.</p>
${fig('logic', 'A binary counter driving LEDs, with the Logic tab open.')}
<h3>Programmable control blocks</h3>
<p>A <code>ctrl</code> block runs a short program each sample period: <code>init</code> once, <code>step</code> every sample. It reads ADC inputs and writes PWM, digital and DAC outputs, so a digital control loop such as a PI-controlled buck converter can be simulated with its power stage. The code is in the inspector's <b>Code</b> tab. <code>log()</code> prints to the <b>Console</b> tab, and a script error becomes an <code>E_SCRIPT</code> diagnostic with the line and column.</p>
${fig('console-code', 'A digital PI buck converter: the Code tab in the inspector and log() output in the Console.')}
`));

S.push(sec('14', 'Transmission lines, PCB traces and cables', `
<p>The library's Transmission lines group places a line with controlled impedance: an ideal line (Z0 and delay), a PCB trace (microstrip, stripline, coplanar waveguide), a wire over ground, a wire pair, a coax cable, a twisted pair, and differential pairs. Pins A+ and A- are one end, B+ and B- the other. A- and B- are the reference conductor.</p>
${pair('tline', 'A microstrip: cross section, geometry and the computed Z0, delay and loss.', 'tline-diff', 'A differential microstrip pair: Zdiff, Zcm and delay.')}
<p>Type the geometry in the inspector: trace width, dielectric height, copper thickness, permittivity and loss tangent, or wire diameter and spacing, or the coax diameters. Values take suffixes (<code>3m</code> is 3 mm, <code>35u</code> is 35 um, <code>10mil</code>). Copper weight sets thickness from ounces, wire gauge sets diameter from AWG. The impedance, delay and loss update as you type and the running simulation follows.</p>
${tbl(['Termination at the far end', 'What you see at the source after the round trip'], [
  ['Open', 'The step doubles.'], ['Short', 'The step inverts.'], ['Resistor ZL', 'A reflection of (ZL - Z0) / (ZL + Z0).'], ['Matched (ZL = Z0)', 'No reflection.'],
])}
<p>Command line: <code>bspice tline-calc microstrip w=3m h=1.6m er=4.5 len=0.1</code> prints the same numbers.</p>
`));

S.push(sec('15', 'Importing KiCad and EasyEDA Pro', `
<p>File, <b>Import</b> (<span class="kbd">Ctrl+I</span>) reads a schematic from another tool and opens it as a new circuit.</p>
${tbl(['Tool', 'Files'], [['KiCad 6 to 10', '<code>.kicad_sch</code>, <code>.kicad_pro</code> or a <code>.zip</code> of the project'], ['EasyEDA Pro', '<code>.epro</code>, <code>.epro2</code> or a local <code>.eprj</code>']])}
<p>The <b>Import report</b> lists every part that was matched to a simulation model (with the rule that matched it and its pin map), every part kept as a box without a model, and warnings such as flattened sheets.</p>
${fig('import-report', 'The Import report after a KiCad import.')}
${note('Boards without models.', 'An imported board draws completely, but ICs without a model leave their nets undetermined, and a board with no supply source runs at 0 V. Assign models to the ICs that matter and add a source to simulate it.')}
<p>Command line: <code>bspice import board.kicad_sch --out board.bsc --report report.json</code>.</p>
`));

S.push(sec('16', 'Files, export and reports', `
${tbl(['Task', 'Command', 'Notes'], [
  ['New, open, save, save as', k('Ctrl+N') + ' ' + k('Ctrl+O') + ' ' + k('Ctrl+S') + ' ' + k('Ctrl+Shift+S'), 'Circuits are <code>.bsc</code> files: plain JSON, readable and diffable. Saves go through a temporary file, so a crash cannot leave a half-written circuit. A file saved by Notepad (with a byte-order mark) opens normally. The desktop app keeps recent files and asks before closing a circuit with unsaved changes.'],
  ['Reload on change', 'automatic', 'In the desktop app, a file changed on disk by another program reloads in place.'],
  ['Export image', k('Ctrl+Shift+P'), 'SVG or PNG (1x, 2x or 4x). Print (light), dark or as on screen. Optional live voltage colours and diagnostic markers. Filled or transparent background.'],
  ['Export SPICE netlist', k('Ctrl+Alt+N'), 'An ngspice <code>.cir</code> netlist of the circuit.'],
  ['Generate report', k('Ctrl+Shift+G'), 'Desktop: one HTML file with the schematic, part list with model sources, operating point, every probe\'s waveform with statistics, analysis results, diagnostics and the verification class of each device. Print it to PDF. In the browser the report covers the schematic, parts, operating point, probe waveforms and diagnostics.'],
])}
${fig('export-image', 'Export image: format, colours, background and what to include.')}
${fig('export-netlist', 'Export SPICE netlist confirms where the file went.')}
`));

S.push(sec('17', 'Working with an AI agent', `
<p>An AI agent such as Claude Code connects through MCP (Model Context Protocol) and edits the same circuit you see, with the same operations as your own clicks. Setup: <code>claude mcp add bspice -- &lt;path&gt;\\bspice.exe mcp</code>. The app listens on <code>ws://127.0.0.1:47800</code> (<code>BSPICE_PORT</code> changes it), and the agent's key is in <code>%APPDATA%\\BetterSPICE\\agent-token</code>.</p>
${fig('ai-presence', 'An agent at work: the top bar says what it is doing, its cursor marks the part, and Activity logs each edit.')}
${tbl(['What you see', 'Meaning'], [
  ['Following AI: name, action', 'The top bar names the agent and what it is doing. Its labelled cursor moves to each part it touches.'],
  ['Esc or Take over', 'Takes control back: Follow AI turns off and the agent\'s edits are refused for 10 seconds.'],
  ['Follow AI off (Ctrl+Shift+F)', 'Your view stays where it is while the agent\'s edits still appear.'],
  ['Activity (Alt+5)', 'Every edit and run by you or by an agent, oldest at the top and newest at the bottom. Click an entry to highlight what it touched.'],
  ['AI badge', 'In the inspector, on parts an agent changed last.'],
])}
<p>Agents can place and wire parts, set values, run the live simulation and every analysis, read measurements and waveforms, take screenshots, build reports, verify against ngspice, create parts and symbols, open examples and import projects. Without the desktop app running, the MCP server edits <code>.bsc</code> files directly. If the app is open but the agent cannot reach it, every tool result says why and that it worked on the file instead. If the AI control port cannot be opened, the app says so in a message.</p>
`));

const DIAG = [
  ['E_NO_GROUND', 'The circuit has no ground.', 'Place a ground (G).'], ['E_FLOATING_NET', 'A net has no DC path to ground.', 'Add a resistor to ground or connect the net.'],
  ['E_UNCONNECTED_PIN', 'A pin touches nothing.', 'Wire the pin or delete the part.'], ['E_VSRC_LOOP', 'Voltage sources (or inductors) form a loop.', 'Add a small series resistance.'],
  ['E_VSRC_SHORT', 'A voltage source is shorted.', 'Remove the short or add resistance.'], ['E_ISRC_OPEN', 'A current source has no path.', 'Give it a load.'],
  ['E_SINGULAR', 'The circuit matrix cannot be solved.', 'Usually a floating node or a source loop. The message names the node.'],
  ['E_NEWTON', 'Newton iteration did not converge.', 'The message names the part with the largest update. Add series resistance or reduce the maximum step.'],
  ['E_TIMESTEP', 'The timestep became too small.', 'Reduce the stop time resolution, add damping, or check for an ideal switch into a capacitor.'],
  ['E_PARAM', 'A parameter is out of range or not a number.', 'Fix the value in the inspector.'], ['E_MODEL', 'A model is missing or invalid.', 'Assign a model.'],
  ['E_ENCRYPTED', 'The vendor model is encrypted.', 'Pick an unencrypted version of the part.'], ['E_INCLUDE', 'A model file includes a file that is missing.', 'Add the missing library.'],
  ['E_NGSPICE', 'ngspice reported an error.', 'The message quotes ngspice.'], ['E_NGSPICE_MISSING', 'ngspice is not installed.', 'Install it (section 02).'],
  ['E_SCRIPT', 'A control block\'s code has an error.', 'Fix the code at the line and column given.'], ['E_PARSE / E_FILE / E_FORMAT', 'A file could not be read.', 'The message names the file and the line.'],
  ['E_RENDER / E_REPORT', 'A picture or report could not be made.', 'The message gives the reason.'], ['E_INTERNAL', 'An internal error.', 'Report it with the circuit file.'],
  ['W_NO_MODEL', 'A part has no model. Its pins are open.', 'Assign a model.'], ['W_FLOATING_NET', 'A net is held only by leakage.', 'Check the wiring.'],
  ['W_GMIN_SHUNT', 'A tiny conductance was added to solve a floating node.', 'Usually harmless. Fix the floating node to remove it.'],
  ['W_RATING', 'A part exceeds a datasheet rating (voltage, current, power).', 'Use a part with a higher rating.'], ['W_SUPPLY', 'A supply is outside a part\'s range.', 'Check the supply.'],
  ['W_FUSE_BLOWN', 'A fuse opened.', 'Find the overcurrent.'], ['W_LATCH_MARGIN / W_LATCH_BOTH', 'A latching relay is near or past its limits.', 'Check the coil drive.'],
  ['W_NGSPICE', 'ngspice gave a warning.', 'The message quotes it.'], ['W_CONVERT', 'A model needed conversion and something was approximated.', 'The message says what.'],
  ['W_PART', 'A part file has a problem.', 'The message names the field.'],
  ['E_PART_TODO', 'A part file still holds a TODO value.', 'Fill in the named field.'],
  ['E_NUMERIC', 'A result is not a finite number (NaN or infinity).', 'The message names the part and pin. Check its parameters.'],
  ['E_IMPORT_FORMAT / _PARSE / _MISSING / _CHECK', 'A KiCad or EasyEDA file could not be read.', 'The message names the file and the problem.'],
  ['W_IMPORT_VALUE / _UNMATCHED / _PIN / _NET / _MODEL / _APPROX', 'An imported part could not be matched exactly.', 'The Import report lists each part and what was done.'],
  ['E_ENGINE_MISSING', 'The engine could not be loaded.', 'Reload the app. The message gives the reason.'],
];
S.push(sec('18', 'Diagnostics reference', `
<p>Every problem the engine finds becomes a diagnostic with a code, a sentence that names the part and the net, and a fix. <b>E_</b> codes stop the simulation. <b>W_</b> codes are warnings and it keeps running.</p>
${tbl(['Code', 'Meaning', 'What to do'], DIAG.map(([c, m, f]) => [`<code>${c}</code>`, m, f]), 'diag')}
`));

S.push(sec('19', 'Command line (bspice)', `
<p><code>bspice.exe</code> uses the same engine and file format as the app. Numbers take SI suffixes. Exit codes: 0 OK, 1 diagnostics with errors, 2 usage error.</p>
${tbl(['Command', 'What it does'], [
  ['<code>bspice validate &lt;file.bsc|dir&gt;</code>', 'Diagnostics as JSON lines. Exit 1 if any error.'],
  ['<code>bspice op &lt;file.bsc&gt;</code>', 'DC operating point as JSON.'],
  ['<code>bspice tran &lt;file&gt; [--stop 10m] [--max-step 1u] [--out f.csv]</code>', 'Transient analysis.'],
  ['<code>bspice ac &lt;file&gt; [--source V1] [--fstart 1] [--fstop 1meg] [--ppd 20]</code>', 'AC sweep.'],
  ['<code>bspice dc &lt;file&gt; --source V1 --start 0 --stop 5 [--step 0.05]</code>', 'DC sweep.'],
  ['<code>bspice render &lt;file&gt; --png out.png [--scale 20]</code>', 'Picture of the schematic.'],
  ['<code>bspice export-spice &lt;file&gt; [-o out.cir]</code>', 'ngspice netlist.'],
  ['<code>bspice ngspice &lt;netlist.cir&gt; [--analysis ".tran 1u 1m"] [--out f.csv]</code>', 'Runs a netlist in ngspice.'],
  ['<code>bspice verify &lt;dir|file&gt; [--html report.html]</code>', 'Engine against ngspice, signal by signal. Exit 1 on any failure.'],
  ['<code>bspice verify-vendor</code>, <code>verify-approx</code>, <code>verify-status</code>', 'Vendor model, approximate block and per-device verification.'],
  ['<code>bspice report &lt;file&gt; [--html out.html]</code>', 'The HTML circuit report.'],
  ['<code>bspice import &lt;file&gt; [--out x.bsc] [--report r.json]</code>', 'KiCad or EasyEDA Pro import.'],
  ['<code>bspice parts list | show | validate | new --template &lt;kind&gt;</code>', 'Part files.'],
  ['<code>bspice mcp</code>', 'MCP server for AI agents.'],
  ['<code>bspice serve [--port 47800]</code>', 'Relay that lets an agent drive the browser version.'],
  ['<code>bspice tline-calc &lt;variant&gt; [key=value ...]</code>', 'Transmission line calculator.'],
], 'cli')}
<p>Further options: <code>verify --json out.json --failures --all --grid union|ngspice</code>, <code>report --fft &lt;probe&gt; --svg schematic.svg</code>, <code>import --no-supplies --flat --schematic &lt;name&gt;</code>, <code>parts quick &lt;kind&gt; key=value</code>, <code>tline-calc &lt;file.bsc&gt; --part T1</code> and <code>--diff</code>. <code>bspice &lt;command&gt; --help</code> prints the usage. A value that is not a number, or an unknown option, is an error and never a silent default.</p>
`));

function hotkeyRows() {
  const f = path.join(root, 'docs', 'HOTKEYS.md');
  if (!existsSync(f)) return [];
  return readFileSync(f, 'utf8').split(/\r?\n/).filter(l => /^\| `/.test(l)).map(l => l.split('|').slice(1, -1).map(c => c.trim()))
    .map(([key, action, scope, menu]) => [`<span class="kbd">${esc(key.replace(/`/g, ''))}</span>`, esc(action), esc(scope), esc(menu)]);
}
S.push(sec('20', 'Keyboard shortcuts', `
<p>Editor keys act on the schematic canvas. Shell keys work everywhere outside text fields. Dialog keys act inside the open dialog.</p>
${tbl(['Key', 'Action', 'Scope', 'Menu'], hotkeyRows(), 'keys')}
`));

S.push(sec('21', 'Example circuits', `
<p>Press <span class="kbd">E</span> to browse the examples. Each opens running, with probes on the signals worth watching and a note that explains the circuit.</p>
${fig('examples', 'The example browser.')}
${tbl(['Category', 'Count', 'Examples'], exCats.map(c => [`<b>${esc(c.category.replace(/-/g, ' '))}</b>`, `<span class="n">${c.files.length}</span>`, `<span class="small">${esc(c.files.map(f => f.replace(/\.bsc$/, '').replace(/-/g, ' ')).join(', '))}</span>`]), 'ex')}
`));

S.push(sec('22', 'Accuracy and verification', `
<p>BetterSPICE sorts its devices into two classes and says which class every part is in, in reports and in the inspector.</p>
${tbl(['Class', 'Devices', 'How it is checked'], [
  ['Exact', 'Resistor, capacitor, inductor, sources, switch, diode, BJT, MOSFET level 1, JFET, controlled sources, transformer', 'The same netlist runs in BetterSPICE and in ngspice-47, and every signal is compared within a tolerance. Overlay plots: ours solid, ngspice dashed.'],
  ['Approximate', 'Power blocks, controller ICs, op-amp macromodels, sensors', 'Compared with the vendor model or a transistor-level reference. The report gives the error.'],
])}
<p>Run the check yourself: <code>bspice verify verification/circuits --html verification/report.html</code>. When a circuit needs the exact vendor behaviour, for example an op-amp near its output swing limit, use Simulate, which runs the vendor's own model in ngspice.</p>
${note('Vendor models have limits too.', 'A vendor macromodel is a model, not the part. For example, the TI TLV9062 model cannot drive its output below about 50 mV from the negative rail, while the datasheet allows 20 mV. Check results that depend on an edge of a model against the datasheet.')}
`));

S.push(sec('23', 'Troubleshooting', `
${tbl(['What you see', 'Why', 'What to do'], [
  ['The status bar says Live MNA JS', 'The fast WebAssembly engine did not load, or a part in the circuit is not supported by it.', 'The diagnostic names the part. The circuit still runs, more slowly.'],
  ['Halted, red', 'The engine cannot continue.', 'Alt+4 lists the reason with the part, the net and the fix.'],
  ['The plot says a trace could not be read', 'The signal is not in the result, for example an AC current of a diode.', 'The message names it. Probe a nearby net or part instead.'],
  ['Simulate shows a banner instead of a plot', 'The run failed. The banner gives the reason.', 'Usually a missing model, ngspice not installed, or a convergence failure. Follow the fix in the banner.'],
  ['The plot is empty', 'The circuit has no probes.', 'Press P and click a net, or click a net in Split view.'],
  ['A vendor model is greyed out', 'It is encrypted.', 'Pick an unencrypted version (the search shows other formats of the same part).'],
  ['An imported board reads 0 V everywhere', 'No supply source, or ICs without models.', 'Add a source and assign models to the ICs that matter.'],
  ['Every voltage reads 0 V', 'The simulation is paused or has not started.', 'Press Space.'],
  ['A long run seems stuck', 'It is still running.', 'The progress bar and seconds show it. Cancel stops it.'],
])}
<h3>Reporting a problem</h3>
<p>Save the circuit, note what you pressed and what you expected, and include the text of any diagnostic or banner. The circuit file is plain JSON and contains everything needed to reproduce a result.</p>
`));

const BACK = `
<div class="back">
  <h2>The source of truth</h2>
  <p>This manual is a rendering, not an original. Where it and the files disagree, the files win and this manual is out of date.</p>
  <table class="src">
    <tr><td><code>docs/USER_GUIDE.md</code></td><td>The short guide this manual expands</td></tr>
    <tr><td><code>docs/HOTKEYS.md</code></td><td>Every shortcut, generated from the app</td></tr>
    <tr><td><code>docs/AGENT_API.md</code></td><td>Every tool an AI agent can call</td></tr>
    <tr><td><code>docs/DEVICES.md</code></td><td>Every device, its parameters and its equations</td></tr>
    <tr><td><code>docs/VERIFICATION.md</code></td><td>How accuracy is measured, and the results</td></tr>
    <tr><td><code>tools/manual/capture.mjs</code></td><td>Takes every picture in this manual from the running app</td></tr>
    <tr><td><code>tools/manual/build.mjs</code></td><td>Builds this PDF</td></tr>
  </table>
  <p class="small dim">Every picture was taken from the app by script, not mocked up. Rebuild the manual after a change with <code>node tools/manual/capture.mjs</code> and <code>node tools/manual/build.mjs</code>.</p>
  <div class="backfoot">BetterSPICE &nbsp;&middot;&nbsp; User manual &nbsp;&middot;&nbsp; Version ${VERSION} &nbsp;&middot;&nbsp; ${DATE}</div>
</div>`;

const TOC = `<section id="toc"><div class="shead"><span class="snum">00</span><h2>Contents</h2></div><table class="toc">${S.map(s => { const m = s.match(/<span class="snum">(\d+)<\/span><h2>([^<]+)<\/h2>/); return `<tr><td class="tn">${m[1]}</td><td>${m[2]}</td></tr>`; }).join('')}</table></section>`;

// ------------------------------------------------------------------ CSS (other document rules)
const CSS = `
${FONTS}
@page { size: A4; margin: 24mm 16mm 18mm 16mm; }
* { box-sizing: border-box; }
html, body { margin:0; padding:0; }
body { font-family: Barlow, sans-serif; font-size: 9.6pt; line-height: 1.5; color:#141414; background:#FFFFFF; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
h2 { font-size: 15pt; font-weight: 800; margin:0; letter-spacing:-.01em; color:#0D0D0D; }
h3 { font-size: 10pt; font-weight: 700; margin: 16px 0 7px; color:#0D0D0D; page-break-after: avoid; }
p { margin: 0 0 9px; max-width: 82ch; }
b, strong { font-weight: 700; color:#0D0D0D; }
code { font-weight: 600; font-size: .95em; }
.dim { color:#5A5A5A; } .small { font-size: 8.4pt; }
.lead { font-size: 11.5pt; font-weight: 600; color:#0D0D0D; line-height:1.36; margin:0 0 11px; }
.n { font-weight:600; font-variant-numeric: tabular-nums; white-space:nowrap; }
.kbd { display:inline-block; font-weight:600; font-size:8.2pt; line-height:1.25; padding:0 4px; border:.6pt solid #9A9A9A; border-radius:2px; background:#F5F5F5; color:#0D0D0D; white-space:nowrap; font-variant-numeric: tabular-nums; }
section { margin-bottom: 22px; }
section.brk { page-break-before: always; }
.shead { display:flex; align-items:baseline; gap:10px; border-bottom:1.6pt solid #0D0D0D; padding-bottom:4.5px; margin-bottom:11px; page-break-after:avoid; page-break-inside:avoid; }
.snum { font-size:8pt; font-weight:600; color:#5A5A5A; letter-spacing:.1em; }
table { border-collapse:collapse; width:100%; font-size:8.9pt; margin:0 0 11px; }
tr { page-break-inside: avoid; }
thead { display: table-header-group; }
th, td { text-align:left; padding:5px 11px 5px 0; border-bottom:.5pt solid #DCDCDC; vertical-align:top; line-height:1.42; }
th { font-size:7pt; letter-spacing:.11em; text-transform:uppercase; color:#5A5A5A; font-weight:600; border-bottom:.8pt solid #9A9A9A; }
table.legend td:first-child { width:22px; font-weight:800; color:#0D0D0D; }
table.cmds td:first-child { width:42%; } table.cmds td:nth-child(2) { width:24%; white-space:nowrap; }
table.keys td, table.diag td, table.cli td { padding-top:3.5px; padding-bottom:3.5px; font-size:8.5pt; }
table.cli td:first-child { width:58%; } table.diag td:first-child { width:30%; }
table.ex td:nth-child(2) { width:40px; } table.ex td:first-child { width:150px; text-transform:capitalize; }
table.src td { border:none; padding:3px 12px 3px 0; } table.src td:first-child { width:210px; font-weight:600; }
table.toc td { border-bottom:.5pt solid #EBEBEB; padding:4px 0; font-size:10pt; } table.toc td.tn { width:40px; font-weight:600; color:#5A5A5A; }
.note { border-left:2.5pt solid #FF6B00; background:#F5F5F5; padding:9px 12px; margin:11px 0; font-size:8.9pt; line-height:1.47; page-break-inside:avoid; }
ol.steps { margin:0 0 10px; padding-left:18px; max-width:82ch; } ol.steps li { margin-bottom:5px; padding-left:2px; }
figure { margin: 6px 0 14px; page-break-inside: avoid; }
figure img { display:block; width:100%; border:.5pt solid #C8C8C8; border-radius:2px; }
figure.narrow { max-width: 62%; } figure.menu img { width:auto; max-width:100%; max-height:118mm; }
figcaption { font-size:8.2pt; color:#3A3A3A; margin-top:5px; line-height:1.4; }
.fn { font-weight:700; color:#0D0D0D; margin-right:6px; letter-spacing:.02em; }
.g2 { display:grid; grid-template-columns:1fr 1fr; gap:11px; page-break-inside: avoid; }
.g2 figure { margin-bottom:8px; }
.menurow { display:grid; grid-template-columns: minmax(0, 38%) 1fr; gap:12px; align-items:start; page-break-inside: avoid; }
.menurow .mtable table { margin-top:6px; }
.callout { position:relative; }
.pin { position:absolute; transform:translate(-50%,-50%); width:17px; height:17px; border-radius:50%; background:#FF6B00; color:#0D0D0D; font-weight:800; font-size:8.6pt; line-height:17px; text-align:center; box-shadow:0 0 0 2px #0D0D0D; }
.cover { background:#0D0D0D; color:#FFFFFF; height:297mm; width:210mm; padding:26mm 20mm; display:flex; flex-direction:column; }
.covmark { margin-bottom:16mm; }
.covtext { flex:1; }
.covname { font-size:58pt; font-weight:800; letter-spacing:.005em; line-height:1; color:#FFFFFF; }
.covname b { color:#FF6B00; font-weight:800; }
.covtag { font-size:13pt; font-weight:500; letter-spacing:.2em; text-transform:uppercase; color:#888888; margin-top:7mm; }
.covshot { margin-top:14mm; border:.5pt solid #2A2A2A; }
.covshot img { width:100%; display:block; }
.covfoot { font-size:9.5pt; color:#888888; border-top:2px solid #FF6B00; padding-top:5mm; line-height:1.9; }
.covfoot div:first-child { color:#FFFFFF; font-weight:600; }
.back { page-break-before:always; }
.backfoot { margin-top:16px; padding-top:7px; border-top:2px solid #FF6B00; font-size:8.2pt; color:#5A5A5A; }
`;

const COVER = `
<div class="cover">
  <div class="covmark">${MARK(150)}</div>
  <div class="covtext">
    <div class="covname">BETTER<b>SPICE</b></div>
    <div class="covtag">Circuit simulator</div>
    ${has('window') ? `<div class="covshot"><img src="img/window.jpg" alt=""></div>` : ''}
  </div>
  <div class="covfoot">
    <div>User manual</div>
    <div>Version ${VERSION} &nbsp;&middot;&nbsp; ${DATE}</div>
    <div>Windows desktop app and browser &nbsp;&middot;&nbsp; every feature, with pictures taken from the app</div>
  </div>
</div>`;

const HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>BetterSPICE User Manual</title><style>${CSS}</style></head><body>${TOC}${S.join('\n')}${BACK}</body></html>`;
const COVER_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>BetterSPICE</title><style>${CSS} @page { size: A4; margin: 0; }</style></head><body>${COVER}</body></html>`;

// the rules this document holds itself to (other VOICE.md): no em dash, no exclamation mark, no semicolon in prose
const prose = HTML.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ');
const bad = [['em dash', /\u2014/], ['exclamation mark', /!(?!=)/], ['semicolon', /;(?![a-z]*\b(?:nbsp|middot|amp|lt|gt))/]].filter(([, re]) => re.test(prose.replace(/&[a-z]+;/g, '')));
if (bad.length) console.warn('VOICE: found', bad.map(b => b[0]).join(', '));

writeFileSync(path.join(outDir, 'manual.html'), HTML);
writeFileSync(path.join(outDir, 'cover.html'), COVER_HTML);

const style = 'font-family:Barlow,sans-serif;-webkit-print-color-adjust:exact;width:100%;font-size:7pt;letter-spacing:.1em;text-transform:uppercase;font-weight:600;color:#8A8A8A;padding:0 16mm;box-sizing:border-box;';
const markData = 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26" fill="none"><path d="M2 13 L7 13 L9 7 L13 19 L17 7 L19 13 L24 13" stroke="#FF6B00" stroke-width="2.4" stroke-linecap="square"/></svg>`).toString('base64');
const header = `<div style="${style}"><style>${FONTS}</style><div style="display:flex;align-items:center;justify-content:space-between;border-bottom:0.5px solid #E0E0E0;padding-bottom:2mm;">`
  + `<div style="display:flex;align-items:center;gap:2.2mm;line-height:1;"><img src="${markData}" style="width:5.6mm;height:5.6mm;display:block;">`
  + `<span style="font-size:9pt;font-weight:800;letter-spacing:.04em;color:#0D0D0D;text-transform:none;line-height:1;">BETTER<span style="color:#FF6B00;">SPICE</span></span></div>`
  + `<div style="line-height:1;">User manual</div></div></div>`;
const footer = `<div style="${style}"><div style="display:flex;align-items:center;justify-content:space-between;border-top:1.5px solid #FF6B00;padding-top:2mm;">`
  + `<div>BetterSPICE &middot; Circuit simulator</div><div>Version ${VERSION} &middot; <span class="pageNumber"></span></div></div></div>`;

const tmp = os.tmpdir();
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(path.join(outDir, 'manual.html')).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({ path: path.join(tmp, 'bs_body.pdf'), format: 'A4', printBackground: true, displayHeaderFooter: true, headerTemplate: header, footerTemplate: footer,
    margin: { top: '24mm', bottom: '18mm', left: '16mm', right: '16mm' } });
  const p2 = await browser.newPage();
  await p2.goto(pathToFileURL(path.join(outDir, 'cover.html')).href, { waitUntil: 'load' });
  await p2.evaluate(() => document.fonts.ready);
  await p2.pdf({ path: path.join(tmp, 'bs_cover.pdf'), format: 'A4', printBackground: true, pageRanges: '1', margin: { top: '0', bottom: '0', left: '0', right: '0' } });
} finally { await browser.close(); }

const out = path.join(outDir, 'BetterSPICE-User-Manual.pdf');
execFileSync('python', ['-c', `
import pypdf, sys, warnings
warnings.filterwarnings("ignore")
w = pypdf.PdfWriter()
w.append(sys.argv[1]); w.append(sys.argv[2])
w.add_metadata({"/Title": "BetterSPICE User Manual", "/Author": "BetterSPICE", "/Subject": "User manual, version ${VERSION}"})
w.write(sys.argv[3])
print(len(w.pages), "pages")
`, path.join(tmp, 'bs_cover.pdf'), path.join(tmp, 'bs_body.pdf'), out], { stdio: 'inherit' });
console.log('wrote', path.relative(root, out));
