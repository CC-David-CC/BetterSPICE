// Part IV (second half): the model dialog, the Part Wizard, the symbol editor and My parts, and the template reference
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { root, fig, pair, tbl, k, note, steps, bullets, example, fields, ref, code, esc, prose, m } from '../lib.mjs';

const TDIR = path.join(root, 'parts', 'templates');
const TINDEX = JSON.parse(readFileSync(path.join(TDIR, 'index.json'), 'utf8'));
const TEMPLATES = TINDEX.map(t => ({ ...t, ...JSON.parse(readFileSync(path.join(TDIR, t.file), 'utf8')) }));

// ------------------------------------------------------------------ the model dialog
export const models = () => `
<p>Every part can carry a model: the description of how it behaves that the engines simulate. The model dialog finds, fits and edits models. Open it by double-clicking the part, with ${k('Ctrl+M')}, the right-click menu, or <b>Assign model…</b> in the inspector. ${k('Ctrl+Shift+M')} opens it on the Quick model tab, and <b>All N parameters</b> in the inspector on the All parameters tab.</p>
<p>The header shows the part, its type and variant, and its model. The three tabs are <b>Library</b>, <b>Quick model</b> (for part kinds that have one) and <b>All parameters</b>. All three change the same model, so switching tabs never loses a value. <b>Done</b>, Esc or a click outside closes it.</p>
<h3>Library tab</h3>
${fig('model-library', 'Assign model, Library tab, for an N-channel MOSFET.')}
${bullets([
  'The search box searches the models that fit this part: the same device type. A generic IC box accepts any vendor subcircuit. Every word must match.',
  'Chips filter by maker (<b>Any maker</b> and up to 12 makers) and by format (<b>Any format</b>, SPICE, LTspice, PSpice, HSPICE, BSPART).',
  'The list puts BetterSPICE part files first, then working vendor models, then encrypted ones. The present model is marked <b>· current</b>.',
  'Click a row to see it on the right. Double-click to assign it and close.',
])}
${fig('model-preview', 'A vendor op-amp selected in the Library tab: maker, format, status, pins and the Live view line.')}
<p>The preview on the right shows the model name and description, the manufacturer, the format, the status, the pins of a subcircuit, the file, and for part files the electrical, noise and thermal values and the package. The <b>Live view</b> line says how the live engine will treat it:</p>
${tbl(['Live view line', 'Meaning'], [
  ['Vendor model card, exact', 'A discrete model. The live engine uses the same equations as ngspice.'],
  ['Fitted from the vendor model', 'A subcircuit whose live parameters were measured by running the vendor model.'],
  ['Live view: fitted from PSpice (approximate)', 'A Cadence-encrypted model, measured in PSpice. Simulate runs the vendor model in PSpice.'],
  ['No fit: left out of the live simulation', 'Simulate only. The live simulation treats the part as open.'],
  ['No mapping: generic values in the live simulation', 'The live simulation uses typical values. Simulate uses the vendor card.'],
])}
<p><b>Assign</b> is one undo step. It sets the model, changes the symbol variant if the model needs other pins, sets the live parameters and the pin map, and stores the file reference that Simulate loads. A message confirms it, with a warning when something needs attention:</p>
${bullets(['<i>"its N pins (…) do not match this op-amp: Simulate may wire it wrongly. Place it from the library to get its own pins."</i>', '<i>"encrypted: Simulate cannot run it"</i>, for models no engine can read.', 'For a model with a working stand-in, the stand-in is assigned and the message says so.'])}
<p>When nothing fits, the list says <i>"No compatible model … Use the Quick model tab to build one from datasheet values."</i></p>
<h3>Quick model tab</h3>
${fig('model-quick', 'Quick model: datasheet numbers on the left, fitted parameters on the right.')}
<p><i>Type the basics from the datasheet. The model is fitted as you type. Nothing changes on the part until you press Apply.</i> The right side lists the fitted parameters and any notes. The fit is the same one the command line and the AI tools use.</p>
${tbl(['Part', 'Datasheet fields (default)', 'Keys for bspice parts quick'], [
  ['Diode, Schottky', 'Forward voltage V_F (1.0 V) at forward current I_F (1 A), breakdown voltage V_BR (1000 V), reverse current I_R (5 µA), junction capacitance C_J (15 pF), reverse recovery t_rr (2 µs)', '<code>vf, if, vbr, ir, trr, cj</code> (Schottky: <code>vf, if, vbr, cj</code>)'],
  ['Zener', 'Zener voltage V_Z (5.1 V) at test current I_Z (49 mA), dynamic impedance Z_Z (7 Ω)', '<code>vz, iz, zz</code>'],
  ['LED', 'Forward voltage V_F (2.0 V) at I_F (20 mA), series resistance (2 Ω)', '<code>vf, if, color</code>'],
  ['NPN, PNP', 'Current gain h_FE (200), V_BE(on) (0.65 V) at I_C (10 mA), V_CE(sat) (0.2 V), transition frequency f_T (300 MHz)', '<code>hfe, ic, vbe, vaf, cob, cib, ft</code>'],
  ['N, P MOSFET', 'Threshold V_GS(th) (2 V), R_DS(on) (20 mΩ) at V_GS (10 V), I_D max (30 A), input capacitance C_iss (1.5 nF), body diode V_SD (0.9 V)', '<code>vth, rds_on, vgs, ciss, crss</code> or <code>qg</code>, <code>id_max</code>'],
  ['Op-amp, comparator', 'Gain-bandwidth (1 MHz), slew rate (0.5 V/µs, typed as <code>500k</code>), offset voltage (2 mV), output headroom to the rails (1.5 V, 0 for rail-to-rail), supply current (0.5 mA)', '<code>gbw, slew, vos, rail, iq, avol_db, rout</code> (comparator: <code>tpd, hyst, opendrain</code>)'],
  ['Relay', 'Coil voltage (5 V), coil resistance (125 Ω), pick-up voltage (3.75 V), drop-out voltage (0.5 V), contact resistance (0.1 Ω)', '<code>v_coil, r_coil, v_pick, v_drop, r_contact</code>'],
  ['Inductor', 'Inductance (10 µH), DC resistance (50 mΩ), saturation current (3 A)', '<code>l, dcr, isat</code>'],
  ['Switch', 'On resistance (10 mΩ), off resistance (1 GΩ)', '<code>ron, roff</code>'],
  ['TVS, varactor, JFET', 'Command line and AI tools only', '<code>vbr, vc, ipp, cj</code>, <code>cj, vbr</code>, <code>vgs_off, idss</code>'],
])}
<p>Resistors and capacitors have no Quick model tab: type their value in the inspector. The fields start from the part's present part file where it has one. <b>Apply to <i>part</i></b> sets the fitted values. A part that had a vendor model is renamed <i>model</i> (fitted) and no longer loads the vendor file. <b>Save as .bspart</b> writes the result as a part file (<code>mpn-quick.bspart</code>).</p>
${example('Model a MOSFET from its datasheet', ['Place an N-channel MOSFET (' + k('M') + ') and select it.', 'Press ' + k('Ctrl+Shift+M') + '. Type V_GS(th) <code>1.8</code>, R_DS(on) <code>8m</code> at V_GS <code>4.5</code>, C_iss <code>2.2n</code>.', 'Press <b>Apply</b>.'], 'The fitted vto and kp appear on the right and in the inspector. The part now switches at about 1.8 V and conducts with 8 mΩ at 4.5 V of gate drive.')}
<h3>All parameters tab</h3>
${fig('model-advanced', 'All parameters: every parameter of the part, in groups, with search.')}
<p>Every parameter the part\u2019s model reads, with the value the simulation uses. The list starts with a sticky <b>search</b> box that matches the name, the key, the unit and the group (Esc clears it) and a <b>Changed from default</b> filter with its count.</p>
${tbl(['Group', 'Holds'], [
  ['<b>Main</b>', 'The fields the inspector shows.'],
  ['<b>Model</b>', 'The rest of the type\u2019s documented parameters. A diode shows saturation current, ideality, series resistance, breakdown, capacitances and transit time. A MOSFET its level-1, 2 or 3 or VDMOS fields. An op-amp, a regulator, a logic gate and the mixed-signal blocks show every key the engine reads, with a label and a unit.'],
  ['<b>Vendor model file</b>', 'The lib, libSource, modelId and modelLine of an assigned card.'],
  ['<b>Other</b>', 'Keys the part carries that no field describes.'],
])}
${tbl(['In each row', 'What it does'], [
  ['Name and key', 'The name in bold, the key under it. Drag the name sideways to scrub the value.'],
  ['The value', 'The same field as in the inspector: short form while you type, ' + k('Up') + ' / ' + k('Down') + ' and ' + k('PageUp') + ' / ' + k('PageDown') + ', the standard values list, a red line for a refused value. Choices read <b>No</b> and <b>Yes</b> or by name, not 0 and 1.'],
  ['<i>in Ω · 0.1 Ω … 10 MΩ · default 1 kΩ</i>', 'The unit, the allowed range and the default the engine uses for this part. Some defaults depend on other fields: an LED\u2019s colour, a fuse\u2019s rating, a depletion MOSFET\u2019s threshold.'],
  ['<b>Reset</b>', 'Shown when the value differs from the default. It removes the key, so the engine uses its own default again. An orange bar marks a changed row.'],
])}
<p>Edits apply live and are normal undo steps. Esc in a field cancels that edit, not the dialog. In a window narrower than 900 px the table has two columns. When a vendor card has a different name for a key, such as <code>cjo</code> for <code>cj0</code>, the row edits the key the part carries. The key is what a parameter step uses (<code>Q1.bf</code>) and what an AI agent sets.</p>
<h3>Cards, variants and quick models</h3>
${bullets([
  '<b>Assigning a vendor card replaces the model.</b> For a diode, LED, BJT, MOSFET or JFET card, the part\u2019s own model values that the card does not set are cleared, so the part simulates as the card says. Instance settings (colour, temperature, area, multiplier) stay. Power MOSFET cards (VDMOS) are placed as the <i>power</i> variant, with their gate-drain capacitance, gate resistance and body diode.',
  '<b>Changing the variant brings the variant\u2019s physics.</b> A rectifier switched to Zener gets a 5 V breakdown, and back again loses it. Only values still at the old variant\u2019s preset change. Values you set, or that a card set, are kept.',
  '<b>Quick models fit what the part reads.</b> A comparator gets a delay, a hysteresis and an open-collector choice, a P-channel MOSFET a negative threshold, a relay its coil and contact values, and a BJT its transit time from fT.',
])}
<h3>How models run</h3>
${tbl(['Model type', 'Live simulation', 'Simulate'], [
  ['Built-in parts', 'Exact device equations', 'The same engine with an adaptive timestep'],
  ['Discrete vendor models (.model D, NPN, PNP, NMOS, PMOS, NJF, PJF)', 'ngspice\'s equations for that model, in the live engine', 'The same, or ngspice when the circuit also has subcircuits'],
  ['Vendor subcircuits (.subckt: op-amps, regulators, current-sense amplifiers, references)', 'A fitted behavioural model where one exists, typical values otherwise', 'The vendor\'s subcircuit in ngspice (desktop)'],
  ['Cadence-encrypted vendor models', 'Parameters fitted in PSpice', 'The vendor model in PSpice for TI (desktop with PSpice)'],
  ['BetterSPICE part files', 'Behavioural model from the datasheet values', 'The part\'s SPICE model when the file names one, else the behavioural model'],
])}
`;

// ------------------------------------------------------------------ the Part Wizard
export const wizard = () => `
<p>${m('Tools', 'Part Wizard…')} (${k('Ctrl+Shift+N')}), or <b>New part…</b> in My parts, turns a datasheet into a BetterSPICE part file (<code>.bspart</code>) in seven steps. Every value takes a minimum, typical and maximum, with the datasheet page it came from. The file holds the part number, the values, the pins and package, an optional custom symbol and an optional reference to the vendor's SPICE model. ${ref('files#Part files (.bspart)')} describes the file.</p>
<p>Progress is saved as you type. Close the wizard and open it again, and it continues where you left it. The right side always shows the file as it is being written and a <b>Checks</b> card. Fields marked * are required for simulation. Everything else improves accuracy.</p>
${tbl(['Button', 'What it does'], [
  ['The step bar', 'Click any step once a template is chosen. Finished steps show a tick.'],
  ['Back / Next', 'Moves one step. Next is disabled until a part type is chosen.'],
  ['Skip optional', 'On steps 3 to 6, jumps one step ahead.'],
  ['Save <i>file</i>', 'On the last step, saves the file.'],
])}
<h3>Step 1: Part type</h3>
${fig('wizard-0', 'Step 1, Part type.')}
<p>Choose a template. Search by name, kind or device, or browse the templates grouped by library family. Each tile shows the symbol, the name, the number of fields, how many are required and the device type. Choosing one fills the pin table with the pins the simulation needs. There are ${TEMPLATES.length} templates. ${ref('templates')} lists every one with its fields.</p>
<p>You can also type a part number in the search box, for example <code>TL431</code>. When the library knows it, a line reads <i>TL431 is a Voltage reference in the library</i> with a <b>Start from it</b> button, which fills in the template, the part number, the maker and the description for you. The cards read like <i>10 settings, 1 needed</i>.</p>
<h3>Step 2: Identity</h3>
${fig('wizard-1', 'Step 2, Identity.')}
${fields([
  ['Part number (MPN) *', 'text', '', 'The full orderable part number, with the voltage option and package suffix, from the ordering table. It names the file: lower case, unsafe characters replaced by dashes.'],
  ['Manufacturer', 'text', '', 'The company on the datasheet cover.'],
  ['Family', 'text', '', 'The series name shared by all options, for example AP2112.'],
  ['Description', 'text', '', 'One line: what it is, the key ratings, the package.'],
  ['Datasheet URL', 'text', '', 'Stored in the file\'s provenance.'],
  ['Datasheet file', 'a PDF', '', '<b>Browse…</b> picks it (desktop). Only the file name is recorded. Keep the PDF next to the part file.'],
])}
<h3>Step 3: Electrical</h3>
${fig('wizard-2', 'Step 3, Electrical: min, typ, max and page.')}
<p>A table per group of the template, such as Electrical characteristics and Noise and ripple. Each row has the parameter with its symbol and test conditions, the <b>Min</b>, <b>Typ</b> and <b>Max</b> columns the template allows, the unit, and <b>Where to find it in the datasheet</b> with a box for the page number. Values take SI prefixes: <code>250m</code>, <code>55u</code>. A bar above the table names the attached datasheet and counts how many fields are filled.</p>
<h3>Step 4: Pins and package</h3>
${fig('wizard-3', 'Step 4, Pins and package.')}
${bullets([
  '<b>Package</b>: the package name, for example SOT-23-5, and the mounting: surface mount, through hole or other.',
  '<b>Pins</b>: one row per package pin with its number, its name on the datasheet and its function. <b>+ Add pin</b> adds a row. The function list has the template\'s simulation pins and a generic list (anode, cathode, in+, in-, out, v+, v-, gnd, en, nc and more). The heading says which simulation pins still need a package pin.',
  '<b>Symbol</b>: the built-in symbol of the device type, or <b>Edit symbol…</b> to draw a custom one in the symbol editor with the package pins. <b>Use built-in</b> discards the custom one.',
])}
<h3>Step 5: Thermal</h3>
${fig('wizard-4', 'Step 5, Thermal.')}
<p>The template's thermal fields, such as θJA, θJC and the maximum junction temperature, in the same table layout as step 3.</p>
<h3>Step 6: Model and verify</h3>
${fig('wizard-5', 'Step 6, Model and verify.')}
${bullets([
  '<b>Live model</b>: generated from your fields, nothing to enter. The text names the device type it becomes.',
  '<b>SPICE model</b> (optional, used by Simulate): the model file path relative to the part file (<b>Browse…</b> picks it on the desktop), the subcircuit name after <code>.SUBCKT</code>, the dialect (spice3, pspice, ltspice, hspice) and whether it is encrypted.',
  '<b>Curves</b> (optional): points read from the datasheet graphs, written <code>x y; x y</code>, for example <code>100 68; 1k 65; 10k 52</code> for PSRR against frequency.',
])}
<h3>Step 7: Save</h3>
${fig('wizard-6', 'Step 7, Save.')}
${tbl(['Button', 'What it does'], [
  ['Save <i>file</i>', 'Desktop: a Save dialog. Browser: a download.'],
  ['Save to My parts', 'Stores the part in My parts so it appears in the library at once. The message has <b>Place now</b>, which starts placing it.'],
  ['Copy JSON', 'Copies the file text to the clipboard.'],
  ['Start over', 'Press twice. Clears every field and the saved progress.'],
])}
<p>A part with failing checks can be saved as a draft. It does not validate until the checks pass.</p>
<h3>The checks</h3>
${tbl(['Kind', 'Check'], [
  ['Error', 'Part number missing. A required field empty. A value that is not a number. Min, typ and max not in order. A pin number used twice. A simulation pin with no package pin.'],
  ['Warning', 'A value outside the usual range for that field. Package pins without a function. No package pins yet. For an LDO: the minimum input voltage minus the output voltage is below the dropout.'],
  ['OK', 'Typ inside min and max for every field. Every value inside its range. Dropout below V_IN min minus V_OUT.'],
])}
<p>Click a check to jump to its step. An LDO also shows a dropout preview: the output voltage against the input voltage.</p>
<h3>What placing a part file does</h3>
<p>Placing a part from My parts turns its kind into a device type, for example <code>regulator.ldo</code> into a power block of kind LDO, and sets the live parameters from the datasheet values: the typical value, or the middle of min and max. A custom symbol replaces the built-in one. Extra package pins, such as several ground pins or an exposed pad, are tied to their device pin for simulation. A broken file shows its error on the library row.</p>
${example('An LDO part from a datasheet', ['Press ' + k('Ctrl+Shift+N') + ' and choose <b>Regulator · LDO</b>.', 'Part number <code>AP2112K-3.3TRG1</code>, manufacturer Diodes Incorporated.', 'Output voltage min <code>3.234</code>, typ <code>3.3</code>, max <code>3.366</code>, page <code>4</code>. Dropout typ <code>250m</code> at 600 mA. Maximum output current <code>600m</code>.', 'Map pins 1 VIN to in, 2 GND to gnd, 3 EN to en, 5 VOUT to out.', 'Press <b>Save to My parts</b>.'], 'The part appears in My parts. Placed in a circuit, it regulates to 3.3 V and drops out 250 mV below its input at full load.')}
<p>Command line: <code>bspice parts new --template ldo -o my.bspart</code> writes a template with TODO markers, and <code>bspice parts validate my.bspart</code> lists what is still missing (${ref('cli')}).</p>
`;

// ------------------------------------------------------------------ symbol editor and My parts
export const symbols = () => `
<p>${m('Tools', 'Symbol editor…')} (${k('Ctrl+Alt+B')}) draws a schematic symbol: pins, lines, rectangles, circles, arcs, polylines and text. It also opens from <b>New symbol…</b> and <b>Edit symbol</b> in My parts and from <b>Edit symbol…</b> in the Part Wizard. While it is open every other shortcut is off except Esc.</p>
${fig('symbol-editor', 'The symbol editor with the IC-box generator.')}
<h3>What Save does</h3>
${tbl(['Opened from', 'Title', 'Main button', 'Result'], [
  ['Tools or New symbol…', 'New symbol', 'Save to My parts', 'A <code>.bssym</code> file in My parts'],
  ['Edit symbol on a symbol', 'Edit symbol <i>id</i>', 'Save to My parts', 'Replaces that symbol'],
  ['Edit symbol on a part', 'Symbol of <i>MPN</i>', 'Save part to My parts', 'The part file with its new symbol'],
  ['The Part Wizard', 'Symbol for <i>MPN</i>', 'Use in part', 'The symbol goes into the part being made'],
])}
<p><b>Download .bssym</b> saves the symbol as a file. Saving is disabled while the audit lists errors.</p>
<h3>The layout</h3>
<p>The header has the symbol's <b>Id</b> (lower case, cleaned as you type), its <b>Title</b> (text drawn in the body), the pin count and the audit state. The tools are on the left, the canvas in the middle on a 20 px grid, and on the right the Properties, Audit, Orientations and Pin list cards.</p>
<h3>Start from an existing symbol</h3>
<p>The <b>Start from</b> card has a search field. Type a name and pick a library symbol: its body, pins and drawing are copied into the editor, while the id and the title you gave stay. It is one undo step. <b>Import .kicad_sym…</b> reads a KiCad symbol library: the pins of unit 1 with their side, role and shape, and the rectangles, polylines and circles, at 1.27 mm to one grid step. The editor opens on the first symbol of the file, and the others are offered in the same search as <i>kicad: NAME</i>. A new symbol's audit reads <b>to do</b> until the first Save.</p>
<h3>Tools</h3>
${tbl(['Tool', 'Key', 'How it works'], [
  ['Select', k('V'), 'Click a pin or drawing. Drag to move. Pins snap to whole grid steps and take the side they are on. Drawings snap to half steps, with Alt to tenths. Drag empty space to pan.'],
  ['Pin', k('P'), 'Click a grid point outside the body. The pin gets the next name and number and the side it is on.'],
  ['Line, Rectangle, Circle, Arc', k('L') + ', ' + k('R') + ', ' + k('C') + ', ' + k('A'), 'Drag to draw. Alt for fine steps. The radius is the drag distance.'],
  ['Polyline', k('Y'), 'Click points. Double-click, Enter or clicking the last point again finishes.'],
  ['Text', k('T'), 'Click to drop a text and return to Select.'],
  ['IC box', '', 'Lays the pins out as an IC: supplies on top, grounds at the bottom, outputs right, inputs left.'],
  ['Fit body', '', 'Fits the body rectangle around the pins.'],
  ['Zoom fit', k('F'), 'Fits the view.'],
  ['Delete', k('Del'), 'Removes the selected pin or drawing.'],
  ['Undo / redo', k('Ctrl+Z') + ' / ' + k('Ctrl+Y') + ' or ' + k('Ctrl+Shift+Z'), '200 steps. Each has a button in the tool column, Redo under Undo.'],
])}
<p>The wheel zooms, right or middle drag pans. Esc cancels a drawing in progress, then returns to Select, then closes the editor. With unsaved edits, Esc or a click outside first shows a line saying so; press again within 4 seconds to discard them. <b>Cancel</b> discards at once.</p>
<h3>Properties</h3>
${tbl(['Selected', 'Fields'], [
  ['A pin', '<b>Name</b>, <b>Number</b>, <b>X</b>, <b>Y</b>, <b>Side</b> (left, right, top, bottom), <b>Role</b> (in, out, bidir, tristate, passive, power in, power out, open collector, open emitter, nc, unspecified), <b>Shape</b> (line, inverted, clock, inverted clock) and <b>Length</b> of the lead.'],
  ['A drawing', 'Position, end point, radius, start and end angle for arcs, text and size, <b>Closed</b> for polylines, line width 0.5 to 4 px.'],
  ['Nothing (the body)', 'The body corners, the name shown in the library, <b>Pin names</b> inside or hidden, <b>Pin numbers</b> outside or hidden.'],
])}
<h3>Pin list</h3>
<p>Type one pin per line as <code>number name function</code>, for example <code>1 VIN in</code>, and press <b>Auto-place pins</b> to lay them out as an IC box. A suffix <code>:l</code>, <code>:r</code>, <code>:t</code> or <code>:b</code> on the name forces a side, such as <code>VIN:t</code>. A line with only a name uses its line number. Lines starting with <code>#</code> are comments.</p>
${code(`# LDO, SOT-23-5
1 VIN in
2 GND gnd
3 EN in
4 NC nc
5 VOUT out`)}
${fig('symbol-pins', 'Auto-place pins: the pin list on the right laid out as an IC box.')}
<h3>Audit</h3>
<p>The audit runs as you edit.</p>
${tbl(['Kind', 'Checks'], [
  ['Errors (block saving)', 'An id that is not lower-case letters, digits, dots, dashes and underscores. A body with no area. No pins. A pin with no name or number. A pin number used twice, or not on the part\'s package. A pin off the grid, two pins on one point, a pin not on its stated side. A polyline with one point. A circle or arc with no radius. Empty text. A filled shape (symbols are outlines). A line width outside 0 to 4.'],
  ['Warnings', 'A pin on the body edge with no lead. A drawing outside the body. A name or text that does not fit in the body. Overlapping names or numbers.'],
])}
<p>Problem pins turn red or amber on the canvas. The <b>Orientations</b> card shows the symbol at 0°, 90°, 180° and 270°, mirrored and not, with text kept upright as on the schematic.</p>
<h3>My parts</h3>
${fig('my-parts', 'My parts in the library.')}
${bullets([
  'My parts is the first family in the library. It lists what you saved from the Part Wizard and the symbol editor, what AI agents made, and files you added.',
  'Desktop: the files are in <code>%APPDATA%\\BetterSPICE\\parts</code> as <code>.bspart</code> and <code>.bssym</code>. Files you copy there appear at the next start. Browser: they are kept in the browser\'s storage.',
  'Saving a part with the same part number replaces it.',
  'Click a row to place it. <b>Edit symbol</b> opens the symbol editor on it. <b>Remove</b> deletes your own items after <b>Confirm</b>.',
  '<b>Part library</b> below lists the parts shipped with BetterSPICE. They are read only.',
  'A damaged file shows its error on its row and cannot be placed.',
])}
`;

// ------------------------------------------------------------------ the template reference (Part VI)
const FAMILY = { analog: 'Analog ICs', audio: 'Audio', connectors: 'Connectors and mechanical', controller: 'Power management', converter: 'Data converters', digital: 'Logic and digital', logic: 'Logic and digital', diode: 'Diodes and thyristors', diodes: 'Diodes and thyristors', displays: 'Displays', driver: 'Power management', electromech: 'Electromechanical', interface: 'Interface', mcu: 'Microcontrollers and programmable', mixed: 'Mixed-signal', motors: 'Motors and actuators', opto: 'Optoelectronics', passive: 'Passives', passives: 'Passives', power: 'Power management', regulator: 'Power management', protection: 'Protection', rf: 'RF', sensors: 'Sensors', sources: 'Sources', timing: 'Timing', transistor: 'Transistors', transistors: 'Transistors' };
export const templates = () => {
  const groups = {};
  for (const t of TEMPLATES) { const f = t.kind.split('.')[0]; const fam = FAMILY[f] ?? f[0].toUpperCase() + f.slice(1); (groups[fam] ??= []).push(t); }
  const cols = c => (c ?? []).join(', ');
  return `
<p>Every Part Wizard template, with every field it asks for, where in the datasheet to find it, and the live-model parameter it sets. <b>Columns</b> says which of min, typ and max the field takes. Required fields are marked *. <b>Sets</b> names the simulation parameter the value feeds, where it feeds one directly. The others are kept in the part file and used by checks, reports and the datasheet limits.</p>
<p>The template files are in <code>parts/templates</code>. A template's <b>kind</b> becomes the device type shown after the arrow when the part is placed.</p>
${Object.entries(groups).sort((a, b) => a[0].localeCompare(b[0])).map(([fam, ts]) => `<h3>${esc(fam)}</h3>` + ts.sort((a, b) => a.label.localeCompare(b.label)).map(t => `
<h4>${esc(t.label.replace(/·/g, '·'))} <span class="dim small">(<code>${esc(t.kind)}</code> → device <code>${esc(t.device)}${t.reg_kind ? ' ' + esc(t.reg_kind) : ''}</code>)</span></h4>
<p class="small">Simulation pins: ${(t.pins ?? []).map(p => `<code>${esc(p)}</code>`).join(', ') || 'none'}.${t.variants?.length ? ` Symbol variants: ${t.variants.map(v => esc(typeof v === 'string' ? v : v.name ?? v.id ?? '')).filter(Boolean).join(', ')}.` : ''}${t.curves?.length ? ` Curves: ${t.curves.map(c => esc(c.label)).join(', ')}.` : ''}</p>
${tbl(['Field', 'Symbol', 'Unit', 'Columns', 'Sets', 'Where to find it in the datasheet'], (t.fields ?? []).map(f => [`<b>${esc(f.label)}</b>${f.required ? ' *' : ''}`, esc(f.symbol ?? ''), esc(f.unit ?? ''), cols(f.columns), f.param ? `<code>${esc(f.param)}</code>` : '', prose(f.datasheet_hint)]), 'tpl')}`).join('')).join('')}`;
};
export const TEMPLATE_COUNT = TEMPLATES.length;
