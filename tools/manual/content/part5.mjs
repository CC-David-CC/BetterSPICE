// Part V (UI side): import and export. Part VI: examples, shortcuts, accuracy, troubleshooting.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { root, fig, pair, tbl, k, note, steps, bullets, example, fields, ref, code, esc, prose } from '../lib.mjs';
import { EXAMPLES, N } from './part1.mjs';

// ------------------------------------------------------------------ import
export const importCh = () => `
<p>File, <b>Import KiCad / EasyEDA Pro…</b> (${k('Ctrl+I')}), or Import in the toolbar, reads a schematic from another tool and opens it as a new circuit in its own tab.</p>
${tbl(['Tool', 'Files'], [
  ['KiCad 6 to 10', '<code>.kicad_sch</code>, <code>.kicad_pro</code>, or a <code>.zip</code> of the project'],
  ['EasyEDA Pro', '<code>.epro</code>, <code>.epro2</code>, or a local <code>.eprj</code>'],
])}
${note('Hierarchical KiCad designs.', 'Pick the project <code>.zip</code>. A <code>.kicad_sch</code> or <code>.kicad_pro</code> picked on its own cannot bring its sub-sheet files with it. LTspice schematics (<code>.asc</code>) cannot be imported. LTspice models can, through the library.')}
<h3>What the importer does</h3>
${steps([
  'Reads every symbol, wire, label, power flag, junction and sheet.',
  'Matches each symbol to a BetterSPICE device by its library name, value and reference, with a rule for each kind of part: resistors, capacitors, inductors, diodes, transistors, op-amps, regulators, connectors and more.',
  'Maps the symbol\'s pins to the device\'s pins and checks that every net still has the same pins as in the source.',
  'Keeps parts it cannot match as boxes with their pins, so the drawing is complete.',
  'Adds a DC source for each supply rail named like a voltage (for example <code>+3V3</code>) that nothing drives, so the board can run.',
  'Where a part names a vendor model in the project, keeps it for Simulate and fits the live view from the catalogue model of the same name.',
])}
<h3>The Import report</h3>
${fig('import-report', 'The Import report after a KiCad import.')}
<p>The report opens after the import. It has a summary sentence, number tiles and sections.</p>
${tbl(['Item', 'Meaning'], [
  ['Format, Grid in mm', 'The source tool and its grid.'],
  ['Components, Recognised, Not recognised, Skipped', 'How many symbols, how many became simulated devices, how many stayed boxes, and how many have no electrical meaning (logos, mounting holes).'],
  ['Recognised share', 'Recognised as a percentage of the parts that could be.'],
  ['Nets in the source / in the circuit, Pins checked', 'The net check: every net must keep the same pins.'],
  ['Joined with ~ labels, Nets merged', 'Nets joined by name, as the source tool did.'],
  ['Not recognised (placed as boxes)', 'Shown first. Each part with its symbol and the reason.'],
  ['Warnings', 'Shown first, amber: importer diagnostics with their codes and fixes, and <code>I_MODEL_FIT</code> where live values came from a catalogue model.'],
  ['Recognised', 'Each part: reference, symbol → device type and variant, value, model, confidence, pin map and the rule that matched it.'],
  ['Skipped, Added supplies, Sheets', 'What was left out, which sources were added, and the sheet structure.'],
])}
${note('Boards without supplies or models.', 'An imported board draws completely, but ICs without a model leave their nets undetermined, and a board with no source runs at 0 V. A circuit with no source raises <code>W_NO_SOURCE</code> and the message <i>"No supply in the imported circuit: add a DC source."</i> Assign models to the ICs that matter and add a source.')}
${example('Import a KiCad project', ['Zip the KiCad project folder.', 'Press ' + k('Ctrl+I') + ' and pick the zip.', 'Read the Not recognised section. Assign a model to each IC that matters (' + k('Ctrl+M') + ').', 'Add a DC source if the report did not add one, and press Space.'], 'The board runs. Hover any net to read its voltage, and probe the rails to check them.')}
<p>Command line: <code>bspice import board.kicad_sch --out board.bsc --report report.json</code>, with <code>--flat</code> for one flat sheet and <code>--no-supplies</code> to add no sources (${ref('cli')}).</p>
`;

// ------------------------------------------------------------------ export
export const exportCh = () => `
<h3>Export image</h3>
${fig('export-image', 'Export image: format, colours, background and what to include.')}
<p>File, <b>Export image (SVG / PNG)…</b> (${k('Ctrl+Shift+P')}) saves a picture of the whole open sheet with a small margin, without the grid or the selection. The preview updates as you change the options.</p>
${fields([
  ['Format', 'SVG, PNG', 'SVG', 'SVG stays sharp at any size, for documents. PNG is for chat and slides.'],
  ['Colours', 'Light (print), Dark, As on screen', 'Light (print)', 'The colour theme of the picture.'],
  ['Live voltage colours', 'Off, On', 'Off', 'Wires coloured by their present voltage, or neutral.'],
  ['Background', 'Filled, Transparent', 'Filled', ''],
  ['Diagnostic markers', 'Hide, Show', 'Hide', 'Include the red and amber markers.'],
  ['Resolution', '1x, 2x, 4x', '2x', 'PNG only. Pixels per screen pixel at 100 % zoom.'],
])}
<p>The file is named after the circuit, for example <code>rc-filter.svg</code> or <code>rc-filter@2x.png</code>. A PNG is at most 16 384 px on a side, and a sheet too large for 4x is exported at the largest scale that fits, with a message. An empty sheet gives <i>"Nothing to export: the sheet is empty."</i></p>
<h3>Export SPICE netlist</h3>
${fig('export-netlist', 'Export SPICE netlist confirms where the file went.')}
<p>File, <b>Export SPICE netlist…</b> (${k('Ctrl+Alt+N')}) writes the circuit as an ngspice netlist (<code>.cir</code>), with hierarchical sheets flattened. Parts that are only a symbol are left out and the message counts them. If the export fails, the message gives the first problems with their fixes and the rest go to Diagnostics as <code>E_EXPORT</code>.</p>
<p>The example <code>basics/rc-charge.bsc</code> exports as:</p>
${code(`* RC charge and discharge
* exported by bs-engine for ngspice
V1 IN 0 DC 0 PULSE(0 5e0 0 1e-6 1e-6 5e-3 1e-2)
R1 IN C1 1e3
C1 C1 0 1e-6`)}
<p>Every model parameter is written out, so ngspice's own defaults never change the result. Transmission lines export as T or LTRA elements. Behavioural parts (power blocks, controllers, most of the extended library) are written as comments, because ngspice has no equivalent.</p>
<h3>Generate report</h3>
<p>File, <b>Generate report…</b> (${k('Ctrl+Shift+G')}) builds one self-contained HTML file. Open it in a browser and print it to PDF.</p>
${tbl(['Section', 'Desktop', 'Browser'], [
  ['Header: name, description, file, date, engine, transient settings', 'Yes', 'Yes'],
  ['Schematic (light theme)', 'Yes', 'Yes'],
  ['Parts with type, model and source, and parameters', 'Yes', 'Yes'],
  ['Operating point table', 'Yes', 'Yes'],
  ['A plot per probe with min, max, mean, RMS, peak to peak, ripple over the last 20 %, frequency and 10-90 % rise time', 'Yes', 'Yes'],
  ['Analysis results, verification class of each device', 'Yes', 'No'],
  ['Diagnostics with fixes', 'Yes', 'Yes'],
])}
<p>The desktop asks where to save <code>name-report.html</code>. The browser runs an operating point and a transient with the present setup first, then downloads the file. Command line: <code>bspice report circuit.bsc --html out.html</code>.</p>
<h3>Export data</h3>
${tbl(['From', 'How', 'File'], [
  ['A scope', 'Right-click, <b>Export CSV</b>', '<code>scopeN.csv</code>: time and one column per trace'],
  ['The Analysis view', '<b>Export CSV</b> in the plot toolbar', '<code>transient.csv</code>, <code>bode.csv</code>, <code>operating-point.csv</code>'],
  ['The Analysis view', '<b>PNG</b>', 'The plot with its legend'],
  ['The command line', '<code>bspice tran … --out f.csv</code>', 'Any analysis to CSV'],
])}
`;

// ------------------------------------------------------------------ examples
export const examples = () => {
  const cats = [...new Set(EXAMPLES.map(e => e.category))];
  return `
<p>Press ${k('E')} to browse the examples. There are ${N.examples} in ${cats.length} categories. Each opens running, with probes on the signals worth watching and a description that says what to try. Every example is checked to converge.</p>
${fig('examples', 'The example browser.')}
<h3>The example browser</h3>
${tbl(['Key or action', 'What it does'], [
  ['Type', 'Searches names, descriptions and categories.'],
  ['Up / Down', 'Moves through the list.'],
  ['Left / Right', 'Changes category, when not searching.'],
  ['Enter or click', 'Opens the example in a new tab.'],
  ['Shift+Enter or Shift-click', 'Replaces the circuit in the current tab. There is no unsaved-changes question and the undo history is cleared, so use Enter if in doubt.'],
  ['Esc', 'Closes the browser.'],
])}
<p>The Examples menu has one entry per category, and the library search lists matching examples too. The desktop reads the <code>examples</code> folder next to the app, or the folder in <code>BSPICE_EXAMPLES</code>.</p>
${cats.map(c => {
    const list = EXAMPLES.filter(e => e.category === c);
    return `<h3>${esc(c)} <span class="dim small">(${list.length})</span></h3>${tbl(['Example', 'What it shows'], list.map(e => [`<b>${esc(e.name)}</b><br><span class="dim small"><code>${esc(e.file)}</code></span>`, prose(e.description)]), 'ex2')}`;
  }).join('')}`;
};

// ------------------------------------------------------------------ shortcuts
function hotkeyRows() {
  const f = path.join(root, 'docs', 'HOTKEYS.md');
  if (!existsSync(f)) return [];
  return readFileSync(f, 'utf8').split(/\r?\n/).filter(l => /^\| `/.test(l)).map(l => l.split('|').slice(1, -1).map(c => c.trim()))
    .map(([key, action, scope, menu]) => [`<span class="kbd">${esc(key.replace(/`/g, ''))}</span>`, esc(action), esc(scope), esc(menu)]);
}
export const shortcuts = () => `
<p>Editor keys act on the schematic canvas. Shell keys work everywhere outside text fields. Dialog keys act inside the open dialog. Help, Keyboard shortcuts (${k('?')}) shows the same list in the app, including the extra place keys of your version.</p>
<h3>Every shortcut</h3>
${tbl(['Key', 'Action', 'Scope', 'Menu'], hotkeyRows(), 'keys')}
<h3>Mouse</h3>
${tbl(['Action', 'Result'], [
  ['Click', 'Select. Shift or Ctrl toggles in the selection.'],
  ['Drag on empty canvas', 'Box select. Left to right: fully inside. Right to left: touching.'],
  ['Drag a part', 'Move the selection.'],
  ['Drag from a pin or wire end', 'Draw a wire, or move a free wire end.'],
  ['Double-click', 'A value label: edit it. A part: Assign model. A net label: rename. A sheet: open it.'],
  ['Right-click', 'The part or net menu. With a tool active: cancel.'],
  ['Middle or right drag, Space and drag', 'Pan.'],
  ['Wheel, pinch', 'Zoom at the cursor.'],
  ['Click a switch', 'Toggle it while running.'],
])}
<h3>In plots</h3>
${tbl(['Action', 'Result'], [
  ['Hover', 'Read every trace.'], ['Drag', 'Box zoom.'], ['Wheel', 'Zoom in time.'], ['Ctrl, Shift, right or middle drag', 'Pan.'], ['Double-click', 'Reset the zoom.'], ['Drag a cursor line', 'Move cursor A or B.'],
])}
<h3>In the logic analyzer</h3>
${tbl(['Action', 'Result'], [['Click', 'Cursor A.'], ['Shift-click', 'Cursor B.'], ['Wheel', 'Zoom.'], ['Drag', 'Pan.'], ['Double-click', 'Follow live again.']])}
`;

// ------------------------------------------------------------------ accuracy
export const accuracy = () => `
<p>BetterSPICE sorts its devices into two classes and says which class every part is in, in reports and in the library's level badges.</p>
${tbl(['Class', 'Devices', 'How it is checked'], [
  ['Exact', 'Resistor, capacitor, inductor, sources, switch, diode, BJT, MOSFET level 1, JFET, controlled sources, transformer', 'The same netlist runs in BetterSPICE and in ngspice-47, and every signal is compared within a tolerance. The overlay plots show BetterSPICE solid and ngspice dashed.'],
  ['Approximate', 'Power blocks, controller ICs, op-amp macromodels, sensors', 'Compared with the vendor model or a transistor-level reference. The report gives the error.'],
])}
<h3>The verification set</h3>
<p>${N.verify} circuits in <code>verification/circuits</code> each come with an expected result. Run the check yourself:</p>
${code('bspice verify verification/circuits --html verification/report.html')}
<p>It runs every circuit in both engines, compares every signal and writes an HTML report with overlay plots. It exits with 1 if any circuit fails. <code>--failures</code> lists only failures, <code>--json</code> writes machine-readable results.</p>
<h3>The model catalogue</h3>
<p>Every model in the library was run before it was listed. ${ref('catalogue')} explains how: each model is placed in a test circuit for its kind, run in ngspice (or PSpice for encrypted models), and checked for sensible behaviour. Models that cannot run in any engine are not in the app.</p>
<h3>When to trust which result</h3>
${tbl(['Question', 'Use'], [
  ['Does the circuit work, and how does it react when I change it?', 'The live view.'],
  ['What exactly is the ripple, overshoot or settling time?', 'Simulate (F5) or a transient with a small maximum timestep.'],
  ['Does an op-amp clip, how close does it get to its rails?', 'Simulate with the vendor model. The live view uses a behavioural fit.'],
  ['What is the gain and phase margin?', 'The AC sweep.'],
  ['Does it work across component tolerances?', 'A parameter step over the minimum, typical and maximum values.'],
])}
${note('Vendor models have limits too.', 'A vendor macromodel is a model, not the part. For example, the TI TLV9062 model cannot drive its output below about 50 mV from the negative rail, while the datasheet allows 20 mV. Check results that depend on the edge of a model against the datasheet.')}
`;

// ------------------------------------------------------------------ troubleshooting
export const troubleshooting = () => `
${tbl(['What you see', 'Why', 'What to do'], [
  ['Every voltage reads 0 V', 'The simulation is paused, or the circuit has no source.', 'Press Space. Check the Running pill. Add a source.'],
  ['Red <b>Halted</b> button', 'The engine cannot continue.', 'Press ' + k('Alt+4') + '. The diagnostic names the part, the net and the fix.'],
  ['<code>E_NO_GROUND</code>', 'No ground in the circuit.', 'Place a ground (' + k('G') + ').'],
  ['<code>E_FLOATING_NET</code>', 'A net has no DC path to ground, for example between two capacitors.', 'Add a large resistor (10 MΩ) to ground, or connect the net.'],
  ['<code>E_VSRC_LOOP</code>', 'Two voltage sources, or a source and an inductor, in parallel.', 'Add a small series resistance (1 mΩ).'],
  ['<code>E_NEWTON</code> or <code>E_TIMESTEP</code>', 'The solver could not converge.', 'The message names the part. Add series resistance, slow the edges of sources, or reduce the maximum timestep. In Simulate, try the Gear method.'],
  ['The status bar says <b>Live MNA · JS</b>', 'A part is not supported by the fast engine.', 'The diagnostic names it. The circuit still runs, more slowly.'],
  ['The plot is empty', 'The circuit has no probes.', 'Press ' + k('P') + ' and click a net, or click a net in Split view.'],
  ['The plot says a trace could not be read', 'The signal is not in the result, for example the AC current of a part that has none.', 'Probe a nearby net or part instead.'],
  ['Simulate shows a banner instead of a plot', 'The run failed.', 'Read the banner. Usually a missing model, ngspice not installed, or a convergence failure.'],
  ['<b>ngspice not found</b> in the status bar', 'ngspice.dll is not where BetterSPICE looks.', 'Reinstall, or set <code>BSPICE_NGSPICE</code> to its folder (' + ref('install#ngspice for accurate runs') + ').'],
  ['A run with an encrypted TI model stops', 'PSpice for TI is not installed, or another PSpice run is going.', 'Install PSpice for TI, or close your own PSpice and run again (' + ref('accurate#PSpice for encrypted models') + ').'],
  ['A long run seems stuck', 'It is still running.', 'The progress bar and seconds show it. Cancel stops it.'],
  ['An imported board reads 0 V everywhere', 'No supply source, or ICs without models.', 'Add a source and assign models to the ICs that matter.'],
  ['Placing a model says it was replaced', 'The model fails in every engine and a working model of the same part stands in.', 'Nothing. The stand-in is the same part from another library.'],
  ['A model I knew is not in the library', 'It cannot run in any engine and was retired.', '<code>library/broken/index.csv</code> lists every retired model with the reason (' + ref('catalogue#Retired models') + ').'],
  ['A PNG export or symbol download does nothing in the desktop app', 'Some downloads use the browser path, which the desktop window may not save.', 'Use SVG, which uses the Save dialog, or the command line <code>bspice render</code>.'],
  ['Theme or colours reset after a restart', 'They are not remembered.', 'Press ' + k('Ctrl+Shift+L') + ' or ' + k('Ctrl+Shift+K') + ' again.'],
  ['A file dragged onto the window does not open', 'Drag and drop of files is not supported.', 'Use Open, or double-click the file in Explorer.'],
  ['<b>AI agents cannot connect</b> message', 'The control port could not open, usually because it is in use.', 'Set <code>BSPICE_PORT</code> to a free port for both the app and the agent (' + ref('agents') + ').'],
])}
<h3>Reporting a problem</h3>
<p>Save the circuit, note what you pressed and what you expected, and include the text of any diagnostic or banner and the file <code>%APPDATA%\\BetterSPICE\\betterspice.log</code>. The circuit file is plain JSON and contains everything needed to reproduce a result.</p>
`;
