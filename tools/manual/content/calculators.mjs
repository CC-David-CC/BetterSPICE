// Calculators (Tools > Calculators, Ctrl+Shift+C): the 17 calculators, the picker and the window. 0.7.0.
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
<p>The left card holds the inputs. A field that can be worked out has a small <b>SOLVE</b> label above its box (a tooltip says <i>Work this value out from the others</i>). Press it on the value you want to find, the label then reads <b>SOLVED</b>, and the other fields stay as you typed them. A field that can read a selected part or a measured value of the running circuit has a second small label beside it that says what it reads, and a click copies that value in. Values take SI prefixes and units. <b>Reset to the defaults</b> clears the card.</p>
<p>The right side shows the formulas, the result tiles, warnings in amber when a value is outside the range of the method, plain notes, and drawings of the circuit, the board or the curve. <b>Copy values</b> puts the inputs and results on the clipboard as text. The method and its source are named at the bottom.</p>
${fig('calc-window', 'The calculator window: the list of calculators, the inputs with SOLVE, the formulas, the result tiles, the circuit and the response.')}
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
  '<b>Via current and parasitics</b>: resistance, inductance, capacitance, thermal resistance, current and the number of vias a current needs. It can add the via2019s R and L in series.',
  '<b>Trace impedance</b>: microstrip, buried microstrip, stripline and the differential pairs, with the delay per length and the width for a target impedance. The differential figures are the IPC-2141A estimates, not a field solver, and the window says so. It can place a transmission-line test circuit, or apply Z0 and delay to a selected line part.',
  '<b>Wire gauge and fusing</b>: AWG or mm², resistance, voltage drop, ampacity tables, and the Onderdonk and Preece fusing limits.',
])}
${note('Estimates and checks', 'A calculator gives a design estimate. The placed circuit and its analysis are the check: where the simulator and the calculator disagree, trust the simulator.')}
`;
