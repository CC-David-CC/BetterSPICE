// Calculators (Tools > Calculators, Ctrl+Shift+C): the 17 calculators, the picker and the window. 0.7.0, the divider's Solve mode 0.8.0.
import { tbl, k, m, bullets, ref, note, fig } from '../lib.mjs';

export const calculators = () => `
<p>${m('Tools', 'Calculators…')} (${k('Ctrl+Shift+C')}, from anywhere in the app) opens a picker with a search box. Type a word such as <code>filter</code>, <code>led</code>, <code>via</code> or <code>dB</code> and press ${k('Enter')} to open that calculator. The last three you used are listed under <i>Recent</i>, and ${k('1')}, ${k('2')} and ${k('3')} open them from an empty box. With parts selected, the picker lists the calculators that fit them first, with their values filled in. ${m('Tools', 'Calculator window')} opens the window with every calculator in a list on the left, a search box and an overview. A part's right-click menu has <b>Calculate…</b>, and ${k('Ctrl+K')} lists each calculator as <i>Calculator: name</i>.</p>
${fig('calc-picker', 'The calculator picker after typing fil.', 'narrow', { crop: false })}
<h3>The calculators</h3>
${tbl(['Group', 'Calculators'], [
  ['Circuit', 'Voltage divider, Low pass / high pass filter, LC resonance and Q, Reactance, Time constant, Attenuator pads'],
  ['Parts', 'LED resistor, Op-amp gain, 555 timer, Buck and boost stage, Crystal load capacitors, Heatsink and junction'],
  ['PCB', 'Trace current and width, Via current and parasitics, Trace impedance, Wire gauge and fusing'],
  ['Units', 'dB and unit converter'],
])}
<h3>One calculator</h3>
<p>The left card holds the inputs. A field that can be worked out has a small <b>SOLVE</b> label above its box (a tooltip says <i>Work this value out from the others</i>). Press it on the value you want to find, the label then reads <b>SOLVED</b>, and the other fields stay as you typed them. A field that can read a selected part or a measured value of the running circuit has a second small label beside it that says what it reads, and a click copies that value in. <b>Reset to the defaults</b> clears the card.</p>
<p>Values take SI prefixes and units, and the engineering forms <code>4k7</code>, <code>10k</code>, <code>1.5M</code> and <code>4R7</code>, with the unit letter as the decimal point (<code>3V3</code> is 3.3 V):</p>
${bullets([
  'A number with no unit is in the unit the field\'s menu shows.',
  'A number written with its prefix or its base unit is that value whatever the menu shows: <code>4k7</code> or <code>470Ω</code> in a field shown in kΩ is 4.7 kΩ or 470 Ω.',
  'A number written with one of the menu\'s units is in that unit, and the menu switches to it: <code>10mil</code>, <code>1in</code>, <code>3cm</code>, <code>1oz</code>.',
  'Text that is not a number (<code>1,5</code>, or <code>3V3</code> in a resistor field), an emptied field or a field left as it was puts back the value it had before.',
])}
<p>The right side shows the formulas, the result tiles, warnings in amber when a value is outside the range of the method, plain notes, and drawings of the circuit, the board or the curve. <b>Copy values</b> puts the inputs and results on the clipboard as text. The method and its source are named at the bottom.</p>
${fig('calc-window', 'The calculator window: the list of calculators, the inputs with SOLVE, the formulas, the result tiles, the circuit and the response.')}
<h3>The voltage divider</h3>
<p><b>Mode</b> at the top of the card picks one of two ways to work:</p>
${bullets([
  '<b>Solve for any value</b>, the default. The fields are Vs, R1, R2 and Vout, each with a <b>SOLVE</b> label: press it on the unknown and fill in the other three. The results are Vout, the ratio Vout / Vs, the divider current, the power in R1 and in R2, the output (Thevenin) resistance R1 ∥ R2 and the total power. A solved R1 or R2 names the nearest E24 and E96 values. A plot shows the output against R2.',
  '<b>Pick from a series</b>, the mode of earlier versions: the best E12, E24 or E96 pairs for an output, ranked by the error they really give.',
  '<b>Load on the output</b> set to <b>Resistor</b> adds a load across R2 in either mode. It counts in every result, the output with no load and the power in the load are shown beside them, and a heavy load gets a warning.',
  'Impossible inputs, such as Vout at or above Vs, a negative value, a zero resistor or a load that makes the output unreachable, give a plain message and no results.',
  'Both modes have <b>Place and run live</b>, <b>Place and check the operating point</b> and <b>Apply to selected resistors</b>. With two resistors selected the calculator opens in Solve mode, R1 from the first and R2 from the second.',
])}
${fig('calc-divider', 'The voltage divider solving R1: 5 V, R2 10 kΩ and Vout 3.3 V give R1 5.1515 kΩ, with the nearest E24 and E96 values, the formulas, the circuit and the output against R2.', '', { crop: [320, 90, 960, 900] })}
<h3>Placing the circuit and applying values</h3>
${bullets([
  'The main button places the circuit the calculator worked out, drawn with library symbols and wires, with a source and probes, at a free spot in the view. It then runs the analysis that checks it: AC, transient, DC or the live view. The chip <i>Results checked by the simulator</i> marks such a calculator.',
  'The placed circuit is one undo step. Its part names and net names change (V1 to V2, OUT to OUT2) when the open circuit already uses them.',
  '<b>Apply to the selected …</b> writes the result into the parts you have selected, also as one undo step.',
])}
<h3>The PCB calculators</h3>
${fig('calc-pcb', 'Trace current and width: 3 A on 1 oz outer copper with a 10 K rise needs a trace 1.37 mm wide.')}
${bullets([
  '<b>Trace current and width</b>: IPC-2221 or IPC-2152, outer or inner layer, copper weight and temperature rise. It solves the width or the current and gives resistance, voltage drop, loss and trace temperature. It can add the trace as a resistor in series with the selected wire.',
  '<b>Via current and parasitics</b>: resistance, inductance, capacitance, thermal resistance, current and the number of vias a current needs. It can add the via’s R and L in series.',
  '<b>Trace impedance</b>: microstrip, buried microstrip, stripline and the differential pairs, with the delay per length and the width for a target impedance. The differential figures are the IPC-2141A estimates, not a field solver, and the window says so. It can place a transmission-line test circuit, or apply Z0 and delay to a selected line part.',
  '<b>Wire gauge and fusing</b>: AWG or mm², resistance, voltage drop, ampacity tables, and the Onderdonk and Preece fusing limits.',
])}
${note('Estimates and checks', 'A calculator gives a design estimate. The placed circuit and its analysis are the check: where the simulator and the calculator disagree, trust the simulator.')}
`;
