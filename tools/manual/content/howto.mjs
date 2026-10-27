// Part II, How do I...?: the task index and goal-titled task pages, assembled from the reference chapters.
import { fig, tbl, k, m, act, note, tip, caution, see, ref, pref, task, code, esc } from '../lib.mjs';

// Every task: the group chapter key, its title (a goal), and the other words readers use for it.
// The task index and the index's see-entries are generated from this list.
export const TASKS = [];
const T = (group, title, syn, body) => { TASKS.push({ group, title, syn }); return task(title, body); };

// ------------------------------------------------------------------ draw and edit
const draw = () => [
T('howto-draw', 'Place, rotate and wire parts', ['add a component', 'draw a schematic', 'connect parts', 'rotate', 'mirror'], {
  goal: 'Put parts on the sheet, turn them the right way and connect them.',
  before: 'An open circuit. ' + k('Ctrl+N') + ' starts a new one.',
  steps: [
    'Press the part\'s key, for example ' + k('R') + ' for a resistor, or click its tile in the library.' + see('The part follows the pointer.'),
    'Press the same key again, or ' + k('Ctrl+R') + ', to rotate it 90°. ' + k('Ctrl+E') + ' mirrors it. Another part\'s key switches to that part.',
    'Click to drop it. Click again to drop another of the same part.',
    'Press ' + k('Esc') + ' once to stop placing.',
    'Move the pointer onto a pin until it becomes a crosshair, drag to another pin and release.' + see('A wire joins the two pins. Each click of the Wire tool (' + k('W') + ') places a corner instead.'),
  ],
  result: 'The parts are connected and the live simulation runs them at once: wires take colour as soon as a loop closes.',
  ifNot: [
    ['A second copy of the part when you meant to stop', 'Press ' + k('Esc') + ' after the last drop, or ' + k('Ctrl+Z') + ' to remove the extra one.'],
    ['A wire end in mid-air', 'It missed the pin. Drag the end onto the pin: the pointer is a crosshair when it is on one.'],
    ['Two wires cross but do not connect', 'Wires connect only at ends and pins. End one wire on the other: a junction dot appears.'],
  ],
  seeAlso: `${ref('drawing#Placing parts')} (every place key), ${ref('drawing#Wires')}, ${ref('shortcuts')}.`,
}),
T('howto-draw', 'Name nets and use ground and power flags', ['net label', 'node name', 'supply rail', 'VCC', 'GND', 'global label', '0 V reference'], {
  goal: 'Give nets names, so readings and probes say OUT and VCC, and join nets without drawing wires.',
  steps: [
    'Press ' + k('N') + ' (net label) and click a wire.',
    'Type the name, for example <code>OUT</code>, and press ' + k('Enter') + '. Names cannot contain spaces: use an underscore.',
    'For a supply, press ' + k('Shift+G') + ' (power flag), click the wire and type <code>VCC</code>. Every flag and label named VCC is one net.',
    'Press ' + k('G') + ' for ground: the 0 V reference, net <code>0</code>. Every circuit needs one.',
  ],
  result: 'Holding the pointer over a wire shows its name and voltage. Probes on it are named after it, like <code>V OUT</code>.',
  ifNot: [['<i>"Type a name or press Esc."</i>', 'An empty name is refused. Type one, or press ' + k('Esc') + '.'], ['Two labels with the same name did not join', 'Net labels join only on the same sheet. Use a global label (' + k('Shift+N') + ') across sheets.']],
  seeAlso: `${ref('drawing#Labels, flags and ground')}, ${ref('concepts#Nets and ground')}.`,
}),
T('howto-draw', 'Keep sides isolated with their own grounds', ['isolated ground', 'floating ground', 'galvanic isolation', 'optocoupler', 'transformer', 'ISO1', 'secondary side', 'second ground'], {
  goal: 'Draw circuits whose sides do not share the main ground, such as the secondary of a transformer or the output of an optocoupler, and tie them together only through the isolating part.',
  before: 'A circuit with a main ground (' + k('G') + ').',
  steps: [
    'In the library, open <b>Sources</b> and place <b>Isolated ground</b> (the open triangle) on the 0 V wire of the isolated side.' + see('It is named <code>ISO1</code>, or the name of the last isolated ground you placed, under the triangle.'),
    'Place more isolated grounds on that side as needed. Grounds with the same name are one net, like labels.',
    'For another isolated side, select its ground and type a new name in <b>Ground name</b> in the inspector, for example <code>ISO2</code>. The list offers the names in use and the next free one.',
    'Join the sides only through the isolating part: a transformer (' + ref('dev-passive') + '), an optocoupler or a digital isolator.',
    'To read a voltage on an isolated side, probe it against that side’s ground: a differential probe, or a scope trace minus the ground net.',
  ],
  result: 'Each isolated side is its own net family, tied to the main ground only through its isolation barrier: <b>Isolation resistance</b> (1 GΩ) in parallel with <b>Isolation capacitance</b> (10 pF), both in the inspector. The example <b>Isolated grounds: transformer and optocoupler</b> has two such sides.',
  ifNot: [
    ['<code>W_ISO_TIED</code>: <i>"Isolated ground ISO1 is joined to the main ground, so it is not isolated."</i>', 'A wire, label or main ground symbol sits on the isolated side. Remove it, or clear <b>Ground name</b> if that ground should be the main one.'],
    ['<code>E_NO_GROUND</code>: <i>"The circuit has only isolated grounds (ISO1) and no main ground."</i>', 'Isolated grounds are measured from the main ground. Place one ground (' + k('G') + ') with no name.'],
    ['<code>E_SINGULAR</code> on a net of an isolated side', 'Its isolation is too perfect for the solver at that step. Raise <b>Isolation capacitance</b> or lower <b>Isolation resistance</b> of that side’s ground.'],
  ],
  seeAlso: `${ref('drawing#Labels, flags and ground')}, ${ref('concepts#Nets and ground')}.`,
  extra: fig('iso-grounds', 'Two isolated grounds, ISO1 and ISO2 (open triangles), next to the main ground. T1 and U1 are the only links between the sides; the inspector shows the selected ground’s name and its isolation barrier.', '', { crop: [280, 120, 1312, 456] }),
}),
T('howto-draw', 'Select, move, copy and undo', ['duplicate', 'copy paste', 'box select', 'nudge', 'undo', 'redo'], {
  goal: 'Change the drawing without breaking connections.',
  steps: [
    'Click a part, or drag a box on empty canvas. Left to right selects what is fully inside, right to left also what it touches.',
    'Drag the selection to move it. Wires stretch to stay connected. The arrow keys nudge by one grid step, with ' + k('Shift') + ' by five.',
    'Press ' + k('Ctrl+D') + ' to duplicate, or ' + k('Ctrl+C') + ' and ' + k('Ctrl+V') + ' to paste at the pointer.' + see('Copies get the next free designators: R1 becomes R4 if R1 to R3 exist.'),
    'Press ' + k('Ctrl+Z') + ' to undo and ' + k('Ctrl+Y') + ' to redo. Each tab keeps 300 steps.',
  ],
  result: 'Every edit, including a whole slider drag and an AI agent\'s edits, is one undo step.',
  seeAlso: `${ref('drawing#Selecting')}, ${ref('drawing#Editing')}.`,
}),
T('howto-draw', 'Find a part or a vendor model in the library', ['search parts', 'find a model', 'part number', 'MPN', 'component library'], {
  goal: 'Find a part by its number, maker or function and place it with its model.',
  steps: [
    'Press ' + k('/') + ' to jump to the library search.',
    'Type a part number, maker or function, for example <code>IRLZ44</code> or <code>logic level mosfet</code>. Every word must match. A value and a kind, such as <code>10k resistor</code>, offers a generic part with that value first.' + see('Results in sections: <b>My parts</b>, <b>Symbols</b>, <b>Examples</b> and <b>Models</b>. Exact part numbers come first, one row per part number with <b>+N other models</b>.'),
    'Optional: click a source chip such as <b>TI</b> or <b>Verified only</b> to narrow the list.',
    'Press ' + k('Down') + ' to highlight a row and ' + k('Enter') + ' to place it, or click a row, or drag it onto the canvas. Click the sheet to drop it.' + see('The part is placed with its model, its pin map and its live values.'),
  ],
  result: 'Simulate runs the vendor\'s own file for that part. A green status dot means it runs in ngspice as it is.',
  ifNot: [['No results', 'The card shows near matches and <b>Clear filters</b>. Try a function search such as <code>ldo 3.3</code>.'], ['A message that the model was replaced', 'The model fails in every engine. A working model of the same part was placed instead.']],
  seeAlso: `${ref('library')}, ${ref('catalogue')}.`,
}),
T('howto-draw', 'Type exact values and tune them with sliders', ['change a value', 'SI prefix', 'potentiometer', 'slider range', 'set resistance'], {
  goal: 'Set a part\'s value exactly, or sweep it by hand while the circuit runs.',
  steps: [
    'Click the part. The inspector shows its main parameters. Select several parts of one type to set them all at once.',
    'Click a field (its value is selected), type the value with an SI prefix, for example <code>4k7</code>, <code>100n</code> or <code>1Meg</code>, and press ' + k('Enter') + '.' + see('The value applies at once and keeps the circuit running.'),
    'To tune, drag the slider under the field. The whole drag is one undo step.',
    'Optional: set the slider\'s <b>Min</b>, <b>Max</b> and <b>Log</b> under it for a useful range.',
  ],
  result: 'The value is saved with the part. Double-clicking a value label on the canvas edits it in place too.',
  ifNot: [['The field turns red', 'The text is not a number. <code>1,5</code> (comma decimal), <code>1.2.3</code>, <code>12/3</code> and junk after the number such as <code>4k7x</code> are refused.'], ['A value a million times off', 'In fields, <code>M</code> is mega. Write <code>1Meg</code> for mega and <code>1m</code> for milli to be safe.']],
  seeAlso: `${ref('inspector#Typing numbers')}, ${ref('inspector#Sliders')}.`,
}),
T('howto-draw', 'Organise a big circuit with sheets and buses', ['hierarchy', 'subcircuit', 'block', 'sub-sheet', 'bus'], {
  goal: 'Put a block of the circuit inside a box with ports, so the top sheet stays readable.',
  steps: [
    'Select the parts, wires and labels of the block.',
    'Press ' + k('Ctrl+G') + '. Type a name, for example <code>HPF</code>, and press ' + k('Enter') + '.' + see('One sheet symbol replaces the selection, with a port for every net that crossed its edge.'),
    'Double-click the sheet symbol to open it. ' + k('Backspace') + ' with nothing selected goes back up.',
    'Inside the sheet, place a <b>Sheet port</b> (' + k('Alt+P') + ') on any net that must reach the parent.',
  ],
  result: 'The circuit simulates exactly as before. Parts inside are named with a prefix, like <code>S1/R3</code>.',
  seeAlso: `${ref('sheets')}.`,
}),
].join('');

// ------------------------------------------------------------------ simulate and measure
const sim = () => [
T('howto-sim', 'Watch a circuit run, slow it down or pause it', ['run', 'pause', 'timebase', 'speed', 'real time', 'reset'], {
  goal: 'See a fast signal move at a speed you can follow.',
  steps: [
    'Press ' + k('Space') + ' to run or pause the live simulation.',
    'Choose a speed: ' + k('1') + ' 1 ms/s, ' + k('2') + ' 10 ms/s, ' + k('3') + ' 100 ms/s, ' + k('4') + ' real time. Or type a timebase in the toolbar, such as <code>20u</code>.' + see('The scope always shows the last 6 real seconds, so at 1 ms/s it spans 6 ms of circuit time.'),
    'Paused, press ' + k('.') + ' to advance one timestep.',
    'Press ' + k('Ctrl+Shift+Backspace') + ' to restart at t = 0, with capacitors empty.',
  ],
  result: 'A 1 kHz signal at 1 ms/s draws one period per second. Use ' + k('1') + ' for switching converters, ' + k('2') + ' for mains and audio, ' + k('3') + ' for RC charging, ' + k('4') + ' for thermal and battery circuits.',
  seeAlso: `${ref('live#Timebase and speed')}.`,
}),
T('howto-sim', 'Probe a signal and read it on the scope', ['scope', 'oscilloscope', 'measure voltage', 'measure current', 'trace', 'waveform'], {
  goal: 'Plot a voltage or a current live, and keep it for every analysis and the report.',
  steps: [
    'Press ' + k('P') + ' (probe tool).',
    'Click a wire for the net voltage (not the label itself), near a pin for that pin\'s voltage, or the body of a two-pin part for its current.' + see('A trace named like <code>V OUT</code> or <code>I R1</code> appears on the scope, with its latest value in the header.'),
    'Press ' + k('Esc') + ' to stop probing.',
    'Hold the pointer over the plot to read every trace at that instant.',
  ],
  result: 'Probes are saved in the circuit. Simulate and the analyses plot them, and the report includes them.',
  ifNot: [['A probe named after a pin, like <code>V C1 pin 1</code>', 'The net has no name. Label it (' + k('N') + ') and probe the label.'], ['<i>"… already shows this net"</i> and nothing new on the scope', 'That net or current is already probed. Its probe is selected and flashes on the canvas.']],
  seeAlso: `${ref('scope#Adding probes')}, ${ref('scope#The scope menu')}.`,
}),
T('howto-sim', 'Measure time, amplitude and frequency with cursors and stats', ['delay', 'rise time', 'peak to peak', 'RMS', 'frequency', 'duty cycle', 'measure'], {
  goal: 'Read a time difference, a level or a frequency off a plot.',
  steps: [
    'Click <b>Cursors</b> in the dock header, or in the Analysis view\'s toolbar.' + see('Lines A (solid) and B (dashed), with a readout.'),
    'Drag A and B to the two points.' + see('The readout gives the time at each, Δ, 1/Δ in hertz, and each trace\'s value at A and B.'),
    'For levels, right-click the scope and choose <b>Show stats</b>.' + see('Max, Min, Avg, RMS, P-P, Freq and Duty for each trace over the visible window.'),
    'For a steady picture of a periodic signal, choose <b>Rising edge</b> under Trigger in the same menu.',
  ],
  result: 'The same cursors work in the scope, the Bode and FFT tabs and the Analysis view.',
  seeAlso: `${ref('scope#Cursors')}, ${ref('analysis-view#The tools')}.`,
}),
T('howto-sim', 'Run a transient with Simulate', ['exact transient', 'time domain', 'F5', 'accurate run', 'tran'], {
  goal: 'Get a result you can measure, from t = 0 to a stop time, with vendor models where the circuit has them.',
  before: 'Probes on the signals you want (' + k('P') + ').',
  steps: [
    'In the toolbar, set <b>Simulate for</b> (the stop time), for example <code>5m</code>.',
    'Set <b>max step</b>, for example <code>1u</code>. Use a tenth of the fastest edge you care about.',
    'Press ' + k('F5') + '.' + see('The view splits: the schematic on top, the Analysis view below. The Simulate button shows the percentage and <b>Cancel</b> while it runs.'),
    'Click a net or a two-pin part on the schematic to add its trace.',
  ],
  result: 'Signals against time, ready for cursors, Export CSV and PNG. BetterSPICE chose the engine: the progress line says when it used ngspice or PSpice.',
  ifNot: [['A red banner <i>Simulation failed:</i>', 'Read the reason and press <b>Dismiss</b>. ' + ref('trouble#Models and the library') + ' lists the usual ones.'], ['Edges look rounded', 'Lower <b>max step</b> and run again.']],
  seeAlso: `${ref('accurate')}, ${ref('analyses#Transient')}.`,
}),
T('howto-sim', 'Find the frequency response and the phase margin', ['Bode plot', 'AC analysis', 'gain margin', 'stability', '-3 dB', 'bandwidth', 'cutoff frequency', 'loop gain'], {
  goal: 'Plot gain and phase against frequency and read the −3 dB point and the margins.',
  steps: [
    'Press ' + k('F7') + '.' + see('Simulation setup on the <b>AC sweep</b> tab.'),
    'Check <b>Input source</b>: the source that gets the 1 V small-signal stimulus. Its pick button lets you click the source on the schematic instead.',
    'Set the range, for example <code>1</code> Hz to <code>1Meg</code> Hz, and <b>Points per decade</b>.',
    'Click <b>Run AC sweep</b>.' + see('A Bode plot of every probe. The strip above it gives the −3 dB frequencies and, for a loop, the gain crossover, the phase margin, the phase crossover and the gain margin.'),
  ],
  result: 'A phase margin under 45° and a gain margin under 6 dB show in amber. The Bode tab in the dock keeps the last sweep.',
  ifNot: [['No margins in the strip', 'Margins need a loop gain that crosses 0 dB. Probe the loop, not the closed-loop output.'], ['<i>Unknown source</i>', 'Choose one of the circuit\'s sources. The message lists them.']],
  seeAlso: `${ref('analyses#AC sweep')}, ${ref('t2')}.`,
}),
T('howto-sim', 'Sweep a part value and compare the curves', ['parameter step', '.step', 'sweep resistor', 'what if', 'compare values'], {
  goal: 'Run the same analysis for several values of one parameter, overlaid.',
  steps: [
    'Press ' + k('Shift+F7') + '.',
    'In <b>Parameter</b>, type the part and key, for example <code>R1.r</code> or <code>C1.c</code>. The keys are in the device tables.',
    'In <b>Values</b>, type up to 12 values separated by commas, for example <code>500, 1k, 2k, 4k</code>.',
    'Choose the analysis in <b>Analysis to repeat</b>: <b>Transient</b>, <b>AC sweep</b> or <b>DC sweep</b>.',
    'Click <b>Run parameter step</b>.' + see('One curve per value, named like <code>V OUT · R1.r = 2k</code>.'),
  ],
  result: 'Each run uses the setup on its own tab. In the browser the values run in parallel.',
  ifNot: [['<i>"X has no value "key", its values: …"</i>', 'Use one of the keys the message lists.']],
  seeAlso: `${ref('analyses#Parameter step')}.`,
}),
T('howto-sim', 'Plot a transfer curve with a DC sweep', ['DC analysis', 'transfer characteristic', 'IV curve', 'diode curve', 'sweep a source'], {
  goal: 'Sweep one source slowly and plot the steady result at each value.',
  steps: [
    'Press ' + k('F8') + '.',
    'Choose the <b>Swept source</b>: a DC voltage or current source.',
    'Set <b>Start value</b>, <b>Stop value</b> and <b>Increment</b>, for example <code>0</code>, <code>2</code>, <code>5m</code>.',
    'Click <b>Run DC sweep</b>.' + see('The probes against the source value.'),
  ],
  result: 'For a diode in series with 100 Ω the current stays near zero until about 0.6 V, then rises steeply.',
  ifNot: [['A battery cannot be swept', 'Use a DC voltage or current source.']],
  seeAlso: `${ref('analyses#DC sweep')}.`,
}),
T('howto-sim', 'Find the DC operating point of every net', ['bias point', 'quiescent point', 'DC voltages', 'node voltages', 'OP'], {
  goal: 'Get a table of every net voltage and every part current at DC.',
  steps: [
    'Press ' + k('F9') + '.' + see('A table: probes first, then <code>V(net)</code> for every net, then <code>I(part)</code> and, for runs in the BetterSPICE engine, <code>P(part)</code>.'),
    'Type in the filter box to find a row.',
    'Click <b>Export CSV</b> to keep it.',
  ],
  result: 'Nets are named after their labels, which is one more reason to label them.',
  ifNot: [['<code>W_GMIN_SHUNT</code>', 'Some net has no real DC path. Give it one.'], ['<code>W_DC_CYCLE</code>', 'The circuit oscillates and has no DC point. Use a transient.']],
  seeAlso: `${ref('analyses#Operating point')}.`,
}),
T('howto-sim', 'See the spectrum and distortion of a signal', ['FFT', 'harmonics', 'THD', 'spectrum analyser', 'noise floor'], {
  goal: 'Turn a waveform into a spectrum and compare the harmonics with the fundamental.',
  before: 'A probe on the signal, and a Transient stop time long enough for many periods.',
  steps: [
    'Press ' + k('Shift+F8') + '.',
    'Choose the <b>Signal</b> (a probe) and a <b>Window</b>: <b>Blackman</b> for distortion, <b>Rectangular (none)</b> for signals periodic in the window.',
    'Set <b>Use data from</b> past the start-up, for example <code>10m</code>.',
    'Click <b>Run FFT</b>.' + see('The spectrum in dB. The harmonics sit below the fundamental by the distortion.'),
  ],
  result: 'For a quick look while it runs, choose <b>FFT</b> on a trace in the scope menu: the FFT tab shows it live.',
  ifNot: [['<i>Asks for a longer stop time</i>', 'Fewer than 16 samples were left. Lengthen the Transient stop time.']],
  seeAlso: `${ref('analyses#FFT')}, ${ref('scope#FFT tab')}.`,
}),
T('howto-sim', 'Check a power supply: start-up, load step and ripple', ['ripple', 'load transient', 'soft start', 'overshoot', 'settling time', 'regulator', 'buck converter', 'LDO'], {
  goal: 'Measure how a supply starts, how it answers a load change and how much ripple it leaves.',
  before: 'A supply circuit. The examples in <b>Linear regulators</b> and <b>Switching converters</b> are ready to use. <b>LDO load-transient response</b> already has a load step.',
  steps: [
    'Probe the output and the input (' + k('P') + ').',
    'For a load step, place a current source (' + k('I') + ') from the output to ground. In the inspector, change its <b>Source type</b> to a pulse and set the two load currents.',
    'Set <b>Simulate for</b> past the start-up and the step, and <b>max step</b> to a tenth of the switching period, for example <code>50n</code> for 1 MHz.',
    'Press ' + k('F5') + '.' + see('The output rising with its soft start, then the dip and recovery at the load step.'),
    'Zoom to the end of the run, turn on <b>Cursors</b>, and read the ripple peak to peak.',
  ],
  result: 'Start-up time, the dip and its recovery, and the steady ripple, from one run. The report (' + k('Ctrl+Shift+G') + ') also lists the ripple over the last 20 % of each probe.',
  ifNot: [['Ripple far smaller than expected', 'Lower <b>max step</b>: a large step smooths the switching edges.'], ['The run is very slow', 'Shorten <b>Simulate for</b>, or set <b>Start saving at</b> to skip the start-up.']],
  seeAlso: `${ref('t3')}, ${ref('analyses#Transient')}, ${ref('export#Generate report')}.`,
}),
T('howto-sim', 'Check a circuit across component tolerances', ['tolerance', 'worst case', 'min typ max', 'corner', 'Monte Carlo'], {
  goal: 'See whether a circuit still meets its target with each part at its minimum and maximum value.',
  steps: [
    'Choose the part that matters most, for example C1 of a filter.',
    'Press ' + k('Shift+F7') + '. In <b>Parameter</b> type <code>C1.c</code>, in <b>Values</b> its minimum, typical and maximum, for example <code>90n, 100n, 110n</code> for ±10 %.',
    'Choose the analysis to repeat, for example <b>AC sweep</b>, and click <b>Run parameter step</b>.' + see('Three curves. The spread between them is the tolerance band.'),
    'Repeat for the next part that matters.',
  ],
  result: 'A min, typ and max view of the response. BetterSPICE steps one parameter at a time. There is no Monte Carlo analysis.',
  seeAlso: `${ref('analyses#Parameter step')}, ${ref('concepts#When to trust which result')}.`,
}),
T('howto-sim', 'Look at digital signals on the logic analyzer', ['logic analyzer', 'digital waveform', 'bus value', 'trigger on edge', 'counter'], {
  goal: 'See gates, counters and buses as high and low lines with their values.',
  steps: [
    'Press ' + k('Alt+4') + '.' + see('The Logic tab lists the digital outputs of gates, flip-flops, counters and control blocks.'),
    'To add an analog net, right-click its wire and choose <b>Add to logic analyzer…</b>. Give the threshold in volts (1.65 for 3.3 V CMOS).',
    'Set <b>Trigger</b> to <b>Normal</b>, choose the signal and <b>Rising edge</b>.',
    'Click one edge and ' + act('Shift-click') + ' another.' + see('Δt and 1/Δt at the top right.'),
  ],
  result: 'The picture locks on each trigger. Double-click the plot to follow the live time again.',
  seeAlso: `${ref('scope#Logic analyzer')}, ${ref('digital')}.`,
}),
T('howto-sim', 'Go back in time in a paused run', ['scrub', 'playhead', 'replay', 'history', 'go to a time'], {
  goal: 'Pause the live simulation and look at any instant since the start of the run.',
  steps: [
    'Press ' + k('Space') + ' to pause.' + see('A <b>Go to</b> bar appears under the scopes. Paused, the scopes hold the whole run.'),
    'Type a time in the box, for example <code>65.5m</code>, and press ' + k('Enter') + ', or drag the slider.' + see('An orange playhead on every scope, with the value of each trace at that time.'),
    'Zoom one scope with the wheel: linked scopes follow and centre on the playhead.',
    'Press ' + k('Space') + ' to run again. The playhead goes away.',
  ],
  result: 'A very long run keeps all of it at a coarser spacing, so a short early spike can look thinner than it did live.',
  seeAlso: `${ref('scope#Scrubbing a paused run')}.`,
}),
].join('');

// ------------------------------------------------------------------ build parts and choose models
const parts = () => [
T('howto-parts', 'Choose the model a part uses', ['assign model', 'vendor model', 'SPICE model', 'change model', 'model card'], {
  goal: 'Give a placed part a manufacturer\'s model, so Simulate runs the real part.',
  steps: [
    'Double-click the part, or select it and press ' + k('Ctrl+M') + '.' + see('The model dialog on the <b>Library</b> tab, listing models that fit this kind of part.'),
    'Type the part number in the search box. Filter by maker or format with the chips.',
    'Click a row to see its maker, pins, status and the <b>Live view</b> line on the right.',
    'Click <b>Assign</b>.' + see('A message confirms it. The inspector header names the model.'),
  ],
  result: 'Assign is one undo step. It sets the model, the pin map and the live values, and the file Simulate loads.',
  ifNot: [['<i>"its N pins (…) do not match this op-amp"</i>', 'Place the model from the library instead, so it brings its own pins.'], ['<i>"encrypted: Simulate cannot run it"</i>', 'Choose another model of the part, or install PSpice for TI if it is a TI model.']],
  seeAlso: `${ref('models#Library tab')}, ${ref('t3')}.`,
}),
T('howto-parts', 'Get a model from datasheet numbers', ['Quick model', 'fit a model', 'datasheet values', 'no model available'], {
  goal: 'Build a working model from a few datasheet numbers when the library has none. Resistors and capacitors need none: type their value.',
  steps: [
    'Select the part and press ' + k('Ctrl+Shift+M') + '.' + see('The Quick model tab: datasheet fields on the left, fitted parameters on the right.'),
    'Type the values from the datasheet, for example for a MOSFET V_GS(th) <code>1.8</code>, R_DS(on) <code>8m</code> at V_GS <code>4.5</code>.' + see('The fitted parameters update as you type.'),
    'Click <b>Apply</b>.',
    'Optional: click <b>Save as .bspart</b> to keep it as a part file.',
  ],
  result: 'The part now behaves as the datasheet says at the test point. A part that had a vendor model is renamed <i>model</i> (fitted) and no longer loads the vendor file.',
  seeAlso: `${ref('models#Quick model tab')}.`,
}),
T('howto-parts', 'Make a part from a datasheet', ['Part Wizard', 'new part', 'custom part', 'bspart', 'create component'], {
  goal: 'Turn a datasheet into a part file with min, typ and max values, pins and an optional symbol and SPICE model.',
  steps: [
    'Press ' + k('Ctrl+Shift+N') + ' and choose a template, for example <b>Power · LDO regulator IC</b>.',
    'Type the part number and the manufacturer.',
    'Fill in the electrical values with their datasheet pages. Fields marked * are required for simulation.',
    'Map each package pin to its function.',
    'On step 7, click <b>Save to My parts</b>.' + see('The part appears in My parts at the top of the library.'),
  ],
  result: 'A <code>.bspart</code> file. The live model uses the typical values. Progress is saved as you type, so you can close the wizard and come back.',
  ifNot: [['A red check in <b>Checks</b>', 'Click it to jump to its step.']],
  seeAlso: `${ref('t4')}, ${ref('wizard')}, ${ref('templates')}.`,
}),
T('howto-parts', 'Draw or edit a symbol', ['symbol editor', 'custom symbol', 'pinout', 'IC box', 'bssym'], {
  goal: 'Draw a schematic symbol with the pins where you want them.',
  steps: [
    'Press ' + k('Ctrl+Alt+B') + ', or <b>Edit symbol</b> on a row in My parts.',
    'In <b>Pin list</b>, type one pin per line as <code>number name function</code>, for example <code>1 VIN in</code>.',
    'Click <b>Auto-place pins</b>.' + see('The pins laid out as an IC box: supplies on top, grounds at the bottom, inputs left, outputs right.'),
    'Fix anything the <b>Audit</b> card lists. Saving is off while it shows errors.',
    'Click <b>Save to My parts</b>.',
  ],
  result: 'A <code>.bssym</code> file in My parts, or the symbol inside the part you were editing.',
  seeAlso: `${ref('symbols')}.`,
}),
T('howto-parts', 'Run a model that is encrypted', ['PSpice', 'Cadence encrypted', 'TI model', 'encrypted model'], {
  goal: 'Simulate a Texas Instruments model that only PSpice can read.',
  before: 'The desktop app and PSpice for TI, installed free from ti.com.',
  steps: [
    'Place or assign the model. Its library row says <i>"Cadence-encrypted, verified in PSpice"</i>.',
    'Probe at most four signals: PSpice for TI keeps no more.',
    'Close any PSpice window of your own.',
    'Press ' + k('F5') + '.' + see('The progress line says <b>in PSpice (encrypted vendor models)</b>. The result appears like any other run.'),
  ],
  result: 'The whole circuit ran in PSpice, hidden. The live simulation uses parameters fitted in PSpice, so it is approximate.',
  ifNot: [['A message that names PSpice for TI', 'It is not installed, or <code>BSPICE_PSPICE</code> points elsewhere.'], ['<code>E_MODEL</code>: needs PSpice for some parts and ngspice for others', 'Replace the parts on one side.']],
  seeAlso: `${ref('accurate#PSpice for encrypted models')}.`,
}),
T('howto-parts', 'Replace a model that does not run', ['broken model', 'retired model', 'model fails', 'stand-in', 'replacement'], {
  goal: 'Get a working model for a part whose model fails.',
  steps: [
    'Read the diagnostic (' + k('Alt+6') + '). It names the part and the file.',
    'Double-click the part and search its part number.',
    'Choose a row with a green or amber dot, from another library if needed, and click <b>Assign</b>.',
    'If nothing fits, build one with Quick model (' + k('Ctrl+Shift+M') + ').',
  ],
  result: 'Models that fail in every engine are not in the library at all. Where a working model of the same part exists, placing the broken one places that instead, with a message.',
  seeAlso: `${ref('catalogue#Retired models')}, ${ref('trouble#Models and the library')}.`,
}),
].join('');

// ------------------------------------------------------------------ bring work in and out
const io = () => [
T('howto-io', 'Import a KiCad or EasyEDA Pro design', ['KiCad', 'EasyEDA', 'import schematic', 'kicad_sch', 'epro'], {
  goal: 'Open a schematic from another tool as a circuit that runs.',
  before: 'For a hierarchical KiCad design, a zip of the whole project folder.',
  steps: [
    'Press ' + k('Ctrl+I') + ' and choose the file: <code>.kicad_sch</code>, <code>.kicad_pro</code>, a project <code>.zip</code>, <code>.epro</code> or <code>.eprj</code>. You can also drop the file on the window.' + see('<i>"Importing &lt;file&gt;…"</i> while it runs, then a new tab and the <b>Import report</b>.'),
    'Read <b>Not recognised</b> in the report: parts placed as boxes. Click a row to select and zoom to its part.',
    'Click <b>Assign model…</b> on each IC that matters. ' + m('File', 'Import report…') + ' reopens the report later.',
    'If the report added no supply, place a DC source on the supply net.',
    'Press ' + k('Space') + ' if the circuit is paused.' + see('The board runs. Hold the pointer over a net to read its voltage.'),
  ],
  result: 'Every net keeps the same pins as in the source. The report says how many it checked.',
  ifNot: [['<i>"No supply in the imported circuit: add a DC source"</i>', 'Place a DC source on the supply net.'], ['<code>E_IMPORT_FORMAT</code>', 'KiCad 5 files are not read. Save the design in KiCad 6 or later.']],
  seeAlso: `${ref('import')}.`,
}),
T('howto-io', 'Save a picture, a plot or the data', ['export image', 'PNG', 'SVG', 'CSV', 'screenshot', 'copy plot'], {
  goal: 'Get the schematic, a plot or the numbers into a document or a spreadsheet.',
  steps: [
    'For the schematic, press ' + k('Ctrl+Shift+P') + '. Choose <b>SVG</b> for documents or <b>PNG</b> for slides, and <b>Light (print)</b> colours. <b>Copy PNG</b> puts the picture on the clipboard for a chat or a slide.',
    'For a plot, click <b>PNG</b> in the Analysis view\'s toolbar.',
    'For data, click <b>Export CSV</b> in the Analysis view, or right-click a scope and choose <b>Export CSV</b>.',
  ],
  result: 'Files named after the circuit, such as <code>rc-filter.svg</code>, <code>transient.csv</code> or <code>scope1.csv</code>.',
  ifNot: [['<i>"Nothing to export: the sheet is empty."</i>', 'Open the circuit you meant, or draw something first.'], ['<i>"Nothing to export: run an analysis first."</i>', 'Run the analysis, then export.']],
  seeAlso: `${ref('export')}.`,
}),
T('howto-io', 'Write a report', ['report', 'documentation', 'HTML report', 'print to PDF'], {
  goal: 'Make one file with the schematic, the parts, the results and the diagnostics.',
  steps: [
    'Place probes on the signals that matter.',
    'Press ' + k('Ctrl+Shift+G') + '.' + see('Desktop: a Save dialog for <code>name-report.html</code>. Browser: an operating point and a transient run first, then the file downloads.'),
    'Open the file in a browser and print it to PDF if you need one.',
  ],
  result: 'A self-contained HTML file with a plot per probe and its min, max, mean, RMS, peak to peak, ripple, frequency and rise time.',
  seeAlso: `${ref('export#Generate report')}.`,
}),
T('howto-io', 'Export a netlist for another simulator', ['netlist', 'ngspice', 'cir', 'LTspice', 'SPICE export'], {
  goal: 'Write the circuit as a SPICE netlist that ngspice runs.',
  steps: [
    'Press ' + k('Ctrl+Alt+N') + '.' + see('A message says where the <code>.cir</code> file went and how many symbol-only parts were left out.'),
    'Run it with <code>bspice ngspice file.cir</code>, or in ngspice.',
  ],
  result: 'Hierarchical sheets are flattened and every model parameter is written out. Behavioural parts that ngspice has no equivalent for become comments.',
  ifNot: [['<code>E_EXPORT</code>', 'The message gives the first problems and their fixes. The rest are in Diagnostics.']],
  seeAlso: `${ref('export#Export SPICE netlist')}, ${ref('files')}.`,
}),
T('howto-io', 'Run simulations from a script', ['command line', 'bspice', 'batch', 'CI', 'automation', 'headless'], {
  goal: 'Check and simulate circuits without the window, for scripts and build servers.',
  steps: [
    'Open a terminal in the install folder, or add it to your path.',
    'Check a folder of circuits: <code>bspice validate examples</code>.',
    'Run an analysis to CSV: <code>bspice tran rc.bsc --stop 10m --max-step 10u --out run.csv</code>.',
    'Use the exit code: 0 success, 1 diagnostics with errors, 2 a usage error.',
  ],
  result: 'The same engine and the same files as the app. Vendor-model runs need the app, or <code>export-spice</code> and <code>ngspice</code>.',
  ifNot: [['<i>Unknown option</i>', 'The message lists the options that command knows.'], ['A value a thousand million times off', 'On the command line <code>1M</code> is milli. Write <code>1meg</code>.']],
  seeAlso: `${ref('cli')}.`,
}),
T('howto-io', 'Hand a task to an AI agent and check what it did', ['Claude', 'AI', 'MCP', 'agent', 'automate design'], {
  goal: 'Let an AI agent edit and simulate the circuit you have open, while you watch.',
  before: 'Claude Code (or another MCP client) set up with the <code>bspice mcp</code> server (' + ref('agents#Setting up Claude Code') + ').',
  steps: [
    'Open the circuit in the desktop app.',
    'Ask the agent, for example <i>"Add a 10 µF output capacitor and show me the ripple."</i>' + see('A bar at the top of the canvas names the agent and what it is doing. Its cursor moves to each part it touches.'),
    'Press ' + k('Esc') + ' or <b>Take over</b> at any time to stop it.',
    'Open <b>Activity</b> (' + k('Alt+7') + ') to read every edit and run it made.',
    'Press ' + k('Ctrl+Z') + ' to undo any of its edits.',
  ],
  result: 'Parts it changed carry an <b>AI · <i>name</i></b> badge in the inspector. Parts and symbols it creates go to My parts.',
  ifNot: [['<b>AI agents cannot connect</b>', 'Set <code>BSPICE_PORT</code> to a free port for both the app and the agent.']],
  seeAlso: `${ref('agents')}.`,
}),
].join('');

// ------------------------------------------------------------------ the task index
// Extra phrases readers use that lead to a troubleshooting or reference page rather than a task.
const PHRASES = [
  ['Stop it halting (did not converge, E_NEWTON)', 'trouble#Red Halted, a red badge, or a diagnostic code'],
  ['Find out why every voltage is 0 V', 'trouble#Nothing happens, or every reading is 0 V'],
  ['Understand an E_ or W_ code', 'diagnostics'],
  ['Know which result to trust', 'concepts#When to trust which result'],
  ['Learn every key', 'shortcuts'],
  ['Read a circuit file by hand', 'files#Circuit files (.bsc)'],
  ['Set up ngspice or PSpice', 'install-details#ngspice for vendor models'],
  ['Open an example circuit', 'examples'],
  ['Change the colours or the theme', 'window#Themes and colours'],
  ['Pop a scope out onto a second monitor', 'window#Pop-out windows'],
  ['Recover unsaved work after a crash', 'window#Autosave and recovery'],
  ['Simulate a transmission line or PCB trace', 'tline'],
  ['Script a control block (PWM, state machine)', 'ctrl'],
];
// Built once at load, so TASKS is complete before the task index and the index use it.
const BODIES = { draw: draw(), sim: sim(), parts: parts(), io: io() };
const taskIndex = () => {
  const rows = [
    ...TASKS.map(t => ({ goal: t.title, syn: t.syn, ref: `${t.group}#${t.title}` })),
    ...PHRASES.map(([goal, r]) => ({ goal, syn: [], ref: r })),
  ].sort((a, b) => a.goal.localeCompare(b.goal));
  return `
<p class="lead">Find your goal, in your own words. The grey words are what other people call the same thing, so a search for "Bode" or "bias point" lands here too.</p>
${tbl(['I want to …', 'Page'], rows.map(r => [`<b>${esc(r.goal)}</b>${r.syn.length ? ` <span class="syn">(${r.syn.map(esc).join(', ')})</span>` : ''}`, pref(r.ref)]), 'tasks')}
`;
};
/** Index see-entries from the task synonyms. */
export const taskSee = () => TASKS.flatMap(t => t.syn.map(s => ({ from: s, to: t.title, ref: `${t.group}#${t.title}` })));

export const HOWTO = { id: 'p2', roman: 'II', title: 'How do I…?', tab: 'How do I', blurb: 'One page per job, titled by the goal. Each says what you need first, gives the steps, what you should see, what to do if it does not work, and where to read more.', chapters: [
  { key: 'tasks', title: 'Task index', kind: 'lookup', body: taskIndex, indexHeadings: false, minitoc: false },
  { key: 'howto-draw', title: 'Draw and edit', kind: 'howto', body: () => BODIES.draw, indexHeadings: false },
  { key: 'howto-sim', title: 'Simulate and measure', kind: 'howto', body: () => BODIES.sim, indexHeadings: false },
  { key: 'howto-parts', title: 'Build parts and choose models', short: 'Parts and models', kind: 'howto', body: () => BODIES.parts, indexHeadings: false },
  { key: 'howto-io', title: 'Bring work in and out', kind: 'howto', body: () => BODIES.io, indexHeadings: false },
] };
