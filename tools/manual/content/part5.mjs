// Part V (UI side): import and export. Part VI: examples, shortcuts, accuracy, troubleshooting.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { root, fig, pair, tbl, k, act, m, note, caution, steps, bullets, example, fields, ref, code, esc, prose } from '../lib.mjs';
import { EXAMPLES, N } from './part1.mjs';

// ------------------------------------------------------------------ import
export const importCh = () => `
<p>${m('File', 'Import KiCad / EasyEDA Pro…')} (${k('Ctrl+I')}), or Import in the toolbar, reads a schematic from another tool and opens it as a new circuit in its own tab.</p>
${tbl(['Tool', 'Files'], [
  ['KiCad 6 to 10', '<code>.kicad_sch</code>, <code>.kicad_pro</code>, or a <code>.zip</code> of the project'],
  ['EasyEDA Pro', '<code>.epro</code>, <code>.epro2</code>, or a local <code>.eprj</code>'],
])}
${caution('Hierarchical KiCad designs.', 'Choose the project <code>.zip</code>. A <code>.kicad_sch</code> or <code>.kicad_pro</code> chosen on its own cannot bring its sub-sheet files with it. LTspice schematics (<code>.asc</code>) cannot be imported. LTspice models can, through the library.')}
<h3>What the importer does</h3>
${steps([
  'Reads every symbol, wire, label, power flag, junction and sheet.',
  'Matches each symbol to a BetterSPICE device by its library name, value and reference, with a rule for each kind of part: resistors, capacitors, inductors, diodes, transistors, op-amps, regulators, connectors and more.',
  'Maps the symbol\'s pins to the device\'s pins and checks that every net still has the same pins as in the source.',
  'Keeps parts it cannot match as boxes with their pins, so the drawing is complete.',
  'Adds a DC source for each supply rail named like a voltage (for example <code>+3V3</code>) that nothing drives, so the board can run.',
  'Where a part names a vendor model in the project, keeps it for Simulate and fits the live model from the catalogue model of the same name.',
])}
<h3>The Import report</h3>
${fig('import-report', 'The Import report after a KiCad import.')}
<p>While the importer runs, a message says <i>"Importing &lt;file&gt;…"</i>, and a second import waits for it. The report opens after the import. It has a summary sentence, number tiles and sections. Rows that name a part are links: a click selects the part, zooms to it (no further than a fit, 1.3×) and closes the report. Parts that were not recognised have an <b>Assign model…</b> button. ${m('File', 'Import report…')} reopens the report of an imported tab.</p>
${tbl(['Item', 'Meaning'], [
  ['Format, Grid in mm', 'The source tool and its grid.'],
  ['Components, Recognised, Not recognised, Skipped', 'How many symbols, how many became simulated devices, how many stayed boxes, and how many have no electrical meaning (logos, mounting holes).'],
  ['Recognised share', 'Recognised as a percentage of the parts that could be.'],
  ['Nets in the source / in the circuit, Pins checked', 'The net check: every net must keep the same pins.'],
  ['Joined with ~ labels, Nets merged', 'Nets joined by name, as the source tool did.'],
  ['Not recognised (placed as boxes)', 'Shown first. Each part with its symbol and the reason.'],
  ['Errors', 'Shown first, red: problems that stopped part of the import, counted in the summary line, such as <i>"0 warnings, 1 error"</i>.'],
  ['Warnings', 'Amber: importer diagnostics with their codes and fixes, and <code>I_MODEL_FIT</code> where live values came from a catalogue model.'],
  ['Recognised', 'Each part: reference, symbol → device type and variant, value, model, confidence, pin map and the rule that matched it.'],
  ['Skipped, Added supplies, Sheets', 'What was left out, which sources were added, and the sheet structure.'],
])}
${note('Boards without supplies or models.', 'An imported board draws completely, but ICs without a model leave their nets undetermined, and a board with no source runs at 0 V. A circuit with no source raises <code>W_NO_SOURCE</code> and the message <i>"No supply in the imported circuit: add a DC source."</i> Assign models to the ICs that matter and add a source.')}
${example('Import a KiCad project', ['Zip the KiCad project folder.', 'Press ' + k('Ctrl+I') + ' and choose the zip.', 'Read the Not recognised section. Assign a model to each IC that matters (' + k('Ctrl+M') + ').', 'Add a DC source if the report did not add one, and press Space.'], 'The board runs. Hover any net to read its voltage, and probe the rails to check them.')}
<p>Command line: <code>bspice import board.kicad_sch --out board.bsc --report report.json</code>, with <code>--flat</code> for one flat sheet and <code>--no-supplies</code> to add no sources (${ref('cli')}).</p>
`;

// ------------------------------------------------------------------ export
export const exportCh = () => `
<h3>Export image</h3>
${fig('export-image', 'Export image: format, colours, background and what to include.')}
<p>${m('File', 'Export image (SVG / PNG)…')} (${k('Ctrl+Shift+P')}) saves a picture of the whole open sheet with a small margin, without the grid or the selection. The preview updates as you change the options.</p>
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
<p>${m('File', 'Export SPICE netlist…')} (${k('Ctrl+Alt+N')}) writes the circuit as an ngspice netlist (<code>.cir</code>), with hierarchical sheets flattened. Parts that are only a symbol are left out and the message counts them; it also names sheets left out because their contents are not loaded. If the export fails, the message gives the first problems with their fixes and the rest go to Diagnostics as <code>E_EXPORT</code>.</p>
<p>The example <code>basics/rc-charge.bsc</code> exports as:</p>
${code(`* RC charge and discharge
* exported by bs-engine for ngspice
V1 IN 0 DC 0 PULSE(0 5e0 0 1e-6 1e-6 5e-3 1e-2)
R1 IN C1 1e3
C1 C1 0 1e-6`)}
<p>Every model parameter is written out, so ngspice's own defaults never change the result. Transmission lines export as T or LTRA elements. Behavioural parts (power blocks, controllers, most of the extended library) are written as comments, because ngspice has no equivalent.</p>
<h3>Generate report</h3>
<p>${m('File', 'Generate report…')} (${k('Ctrl+Shift+G')}) builds one self-contained HTML file. Open it in a browser and print it to PDF.</p>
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

// ------------------------------------------------------------------ examples (a curated path; the in-app browser has all of them)
const CURATED = [
  ['Start here', [
    ['basics/voltage-divider.bsc', 'Read a net voltage, and see a load pull a divider down.'],
    ['basics/rc-charge.bsc', 'One time constant on the scope: 63 % after τ.'],
    ['filters/rc-low-pass.bsc', 'The Quick start circuit: a corner frequency you can check by hand.'],
    ['basics/led-current-limit.bsc', 'Sliders: change R and watch the LED current follow.'],
    ['basics/rlc-series-resonance.bsc', 'Resonance: the capacitor voltage is Q times the input.'],
    ['basics/lc-tank.bsc', 'Initial conditions (ic) and a ringing that decays.'],
  ]],
  ['Measure with the analyses', [
    ['filters/sallen-key-low-pass.bsc', 'AC sweep: a second-order slope of −40 dB per decade.'],
    ['filters/active-high-pass.bsc', 'AC sweep and the margins strip on an active filter.'],
    ['transistor-amplifiers/common-emitter.bsc', 'Operating point of a biased stage, then its gain.'],
    ['logic-families/cmos-inverter-transfer.bsc', 'DC sweep: a transfer curve.'],
    ['oscillators/wien-bridge.bsc', 'FFT of an oscillator and its harmonics.'],
    ['basics/rlc-damping-comparison.bsc', 'Three damping cases side by side, the idea behind a parameter step.'],
  ]],
  ['Power', [
    ['diode-circuits/bridge-rectifier-transformer.bsc', 'Ripple on a reservoir capacitor, measured with Show stats.'],
    ['linear-regulators/opamp-series-regulator.bsc', 'Tutorial 3: a regulation loop, then a vendor op-amp model.'],
    ['linear-regulators/ldo-load-transient.bsc', 'A load step: the dip and recovery of an LDO.'],
    ['switching-converters/buck-12v-to-5v.bsc', 'A buck converter: inductor ripple and start-up.'],
    ['switching-converters/sync-buck.bsc', 'Dead time in a synchronous buck.'],
    ['switching-converters/boost-5v-to-12v.bsc', 'A boost converter and its output ripple.'],
    ['power-management/buck-ic-12v-to-3v3-load-step.bsc', 'A buck IC block with a load step.'],
    ['protection/tvs-surge-clamp.bsc', 'A TVS clamping a surge: peak voltage and current.'],
  ]],
  ['Analog signal', [
    ['op-amp-circuits/inverting-amplifier.bsc', 'Gain set by two resistors.'],
    ['op-amp-circuits/integrator.bsc', 'Square in, triangle out.'],
    ['op-amp-circuits/difference-amplifier.bsc', 'Common-mode rejection.'],
    ['sensors/photodiode-tia.bsc', 'A transimpedance amplifier.'],
    ['sensors/low-side-current-sense.bsc', 'Current sensing with a shunt and an amplifier.'],
    ['audio/lm386-audio-amp.bsc', 'An audio amplifier into a speaker.'],
  ]],
  ['Digital and mixed signal', [
    ['digital-and-mixed/binary-counter-leds.bsc', 'The logic analyzer on a counter.'],
    ['oscillators/555-astable.bsc', 'A 555 blinker: duty cycle with Show stats.'],
    ['digital-and-mixed/comparator-pwm.bsc', 'PWM from a comparator and a triangle wave.'],
    ['mixed-signal/fsm-traffic-light.bsc', 'A programmable state machine block.'],
    ['digital-control/digital-pi-buck.bsc', 'A control block closing a buck converter loop.'],
    ['digital-control/mcu-blink.bsc', 'The smallest MCU program: an LED toggled every 500 ms.'],
    ['digital-control/mcu-pot-pwm-fan.bsc', 'ADC to PWM: a pot sets a fan speed.'],
    ['digital-control/mcu-i2c-oled.bsc', 'An MCU writes text to an I2C OLED. Delete a pull-up to see the warning.'],
    ['digital-control/mcu-can-two-nodes.bsc', 'Two MCUs on a CAN bus with transceivers.'],
    ['mixed-signal/pll-lock.bsc', 'A PLL locking: watch the control voltage settle.'],
  ]],
  ['Lines, motors and interfaces', [
    ['transmission-lines/tline-open-end.bsc', 'A reflection: the step doubles at an open end.'],
    ['transmission-lines/tline-series-termination.bsc', 'Series termination of a fast driver.'],
    ['motors/h-bridge-speed-direction-ramp.bsc', 'An H-bridge with PWM speed and direction.'],
    ['electromechanical/relay-driver-flyback.bsc', 'A relay coil and its flyback diode.'],
    ['interface/i2c-bus-pull-ups-rise-time.bsc', 'I2C pull-ups and rise time.'],
    ['interface/rs485-link.bsc', 'An RS-485 link.'],
  ]],
];
export const examples = () => {
  const byFile = Object.fromEntries(EXAMPLES.map(e => [e.file, e]));
  const cats = [...new Set(EXAMPLES.map(e => e.category))];
  const missing = CURATED.flatMap(([, l]) => l).filter(([f]) => !byFile[f]).map(([f]) => f);
  if (missing.length) console.warn('examples missing from examples/index.json:', missing.join(', '));
  return `
<p class="lead">BetterSPICE ships ${N.examples} example circuits in ${cats.length} categories. Each opens running, with probes on the signals worth watching and a description that says what to try. This chapter is a path through ${CURATED.reduce((n, [, l]) => n + l.length, 0)} of them. The in-app browser (${k('E')}) has every one and searches them all.</p>
${fig('examples', 'The example browser.')}
<h3>The example browser</h3>
${tbl(['Key or gesture', 'What it does'], [
  ['Type', 'Searches names, descriptions and categories.'],
  [k('Up') + ' / ' + k('Down'), 'Moves through the list.'],
  [k('Left') + ' / ' + k('Right'), 'Changes category, when not searching.'],
  [k('Enter') + ' or ' + act('click'), 'Opens the example in a new tab.'],
  [k('Shift+Enter') + ' or ' + act('Shift-click'), 'Opens it in a new tab too; the browser says so. Nothing is replaced, so no unsaved work is lost.'],
  [k('Esc'), 'Closes the browser.'],
])}
<p>While you search, the browser shows the number of results and each category's match count. The Examples menu has one entry per category, and the library search lists matching examples too. The desktop reads the <code>examples</code> folder next to the app, or the folder in <code>BSPICE_EXAMPLES</code>.</p>
${CURATED.map(([group, list]) => `<h3>${group}</h3>${tbl(['Example', 'What it teaches'], list.filter(([f]) => byFile[f]).map(([f, why]) => [`<b>${esc(byFile[f].name)}</b><br><span class="dim small"><code>${esc(f)}</code></span>`, why]), 'ex2')}`).join('')}
<h3>Every category</h3>
<p>${cats.map(c => `${esc(c)} <span class="dim">(${EXAMPLES.filter(e => e.category === c).length})</span>`).join(', ')}.</p>
`;
};

// ------------------------------------------------------------------ verification (the data behind the class labels)
export const verify = () => `
<p>BetterSPICE sorts its devices into two classes, exact and approximate, and says which class every part is in, in reports and in the library's level badges (a group shows a badge only when it is not exact). ${ref('concepts#Exact and approximate')} explains what the classes mean. This chapter is how they are checked.</p>
<h3>The verification set</h3>
<p>${N.verify} circuits in <code>verification/circuits</code> each come with an expected result. Run the check yourself:</p>
${code('bspice verify verification/circuits --html verification/report.html')}
<p>It runs every circuit in both engines, compares every signal and writes an HTML report with overlay plots: BetterSPICE solid, ngspice dashed. It exits with 1 if any circuit fails. <code>--failures</code> lists only failures, <code>--json</code> writes machine-readable results.</p>
<h3>The model catalogue</h3>
<p>Every model in the library was run before it was listed. ${ref('catalogue')} explains how: each model is placed in a test circuit for its kind, run in ngspice (or PSpice for encrypted models), and checked for sensible behaviour. Models that cannot run in any engine are not in the app.</p>
<h3>The numbers</h3>
${tbl(['What', 'Number'], [
  ['Models in the library search', `<span class="n">${Number(N.catalog).toLocaleString('en-US').replace(/,/g, ' ')}</span>`],
  ['Example circuits', `<span class="n">${N.examples}</span> in ${N.exCats} categories`],
  ['Part Wizard templates', `<span class="n">${N.templates}</span>`],
  ['Engine verification circuits', `<span class="n">${N.verify}</span>`],
])}
`;
