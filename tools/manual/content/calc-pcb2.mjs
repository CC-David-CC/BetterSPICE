// Via, trace impedance and wire calculators (ui/src/calc/defs/via.ts, impedance.ts, wire.ts, adv/via|impedance|wire/). Numbers from the model code (0.8.1).
import { k, fig, example } from '../lib.mjs';
import { fieldT, choiceT, resT, msgT, btnT, tabT, checkT, verT, linkT, back } from './calc-kit.mjs';
import { insertInWire } from './calc-pcb.mjs';

export const calcVia = () => `
<p>A plated via: its resistance, inductance and capacitance, the current it carries, its thermal resistance, and how many a current needs. The Advanced view adds through, blind and microvias with their fill, the IPC fabrication rules (land, plating, aspect ratio), a thermal-via array under a power pad, the stub resonance against a data rate with back-drilling, and inserts the via into a wire of your circuit. Group PCB. Search words include via, plated, hole, barrel, parasitic, inductance, capacitance and thermal.</p>
${back()}
<h3>Simple: one via or n</h3>
${choiceT([['IPC-6012 class', '<b>Class 2</b>, Class 3', 'The plating the class asks for: 20 µm or 25 µm average.']])}
${fieldT([
  ['Hole diameter (finished)', 'mm, mil', '0.3 mm', ''],
  ['Plating thickness', 'µm, mil', '25 µm', ''],
  ['Via length (board thickness)', 'mm, mil', '1.6 mm', ''],
  ['Pad diameter, Antipad diameter', 'mm, mil', '0.6, 1.0 mm', ''],
  ['Board εr', '', '4.5', ''],
  ['Current', 'A, mA', '2 A', 'Reads the measured RMS current of a selected wire or part.'],
  ['Temperature rise, Ambient', '°C', '10, 25', ''],
  ['Vias in parallel', '', '1 (solved)', 'SOLVE, solved when the calculator opens: the number the current needs.'],
])}
<p>Barrel area A = πt(d + t), R = ρ(T) h / A, L = 5.08 h [ln(4h/d) + 1] nH and C = 1.41 εr T D1 / (D2 − D1) pF (Johnson and Graham, lengths in inches), Rθ = h / (kA) with k = 385 W/mK, and the current per via from IPC-2221 on the barrel section. n vias divide R, L and Rθ and add their C. Z = √(L/C).</p>
${resT([['Resistance', 'Of n in parallel (orange).'], ['Inductance, Capacitance', 'Of n vias.'], ['Current per via, Vias needed', ''], ['Voltage drop, Thermal resistance', ''], ['Via Z', '√(L/C) of one via.']])}
${msgT([
  ['The antipad must be larger than the pad, or the capacitance has no meaning.', 'Antipad at or under the pad: the capacitance then reads negative and Via Z reads –.'],
  ['The pad is smaller than the plated hole.', ''],
  ['Aspect ratio over 10 to 1. Plating in a hole this deep is hard to make, so ask the fabricator or use a larger hole.', ''],
  ['The inductance formula assumes a via longer than it is wide.', ''],
  ['… A per via is more than one via carries for +10 °C. Use … or more.', 'Too few vias typed.'],
  ['Plating 10 µm is under the IPC-6012 class 3 average of 25 µm. Specify at least 25 µm in the hole.', ''],
])}
<p>Drawings: the via from above (antipad, pad, plating, hole) and the barrel in cross section. <b>Add the via R and L in series and run</b> (with a straight wire of 8 grid units selected) puts R_VIA and L_VIA into it, in the live view, with no measurements.</p>
${example('2 A through 0.3 mm vias', ['Open Via current and parasitics (type <code>via</code>): 0.3 mm hole, 25 µm, 1.6 mm, 2 A, +10 °C.'], 'One via carries 1.9 A, so 2 are needed: 572 µΩ, 1.14 mV, 650 pH (1.3 nH for one), 1.2 pF, 81.4 K/W, Via Z 46.6 Ω.')}
<h3>Advanced: through, blind and micro</h3>
${fig('calc-adv-via', 'Via current and parasitics, Advanced, in full screen: two through vias for 4 A, with the fab spec, the thermal pad, the cross section, the land size, the stub response and the checks.')}
${choiceT([
  ['Via', '<b>Through</b>, Blind, Microvia', 'Loads typical geometry: through 0.3 mm, 25 µm, 1.6 mm, pad 0.6, antipad 1.0, drill allowance 0.1 mm. Blind 0.2 mm, 20 µm, 0.4 mm. Microvia 0.1 mm, 15 µm, 0.08 mm.'],
  ['Fill', '<b>Open</b> (or tented), Epoxy (plugged), Paste (conductive), Copper (filled)', 'Thermal k 0, 0.5, 3.5, 385 W/mK.'],
])}
${tabT([
  ['Current', 'Current, and vias against the trace.', 'Result, Temperature rise vs current, Fab spec.'],
  ['Thermal pad', 'Pad rise, fill, hole spacing.', 'Thermal pad, θ vs pitch, Checks.'],
  ['Fabrication', 'Aspect ratio, plating, land, antipad.', 'Cross section, Fabrication checks, Land size (IPC-2221).'],
  ['Stub', 'Stub resonance.', '|S21| with stub, Signal.'],
  ['Verify in simulation', 'None.', 'Calculator vs simulation.'],
])}
${fieldT([
  ['Hole (finished), Plating, Length, Pad, Antipad, εr', 'mm, µm, mm, mm, mm', '0.3, 25, 1.6, 0.6, 1.0, 4.3', 'Group <i>Via</i>.'],
  ['Current, Rise allowed, Ambient', 'A, °C, °C', '4, 20, 50', 'Group <i>Current</i>, badge the vias needed.'],
  ['Trace width, Trace copper', 'mm, µm', '2.5, 47.9', 'The trace the vias feed: they should carry what it carries.'],
  ['Pad length, Pad width, Pitch, Power, Laminate k', 'mm, mm, mm, W, W/mK', '3, 3, 1, 1.5, 0.3', 'Group <i>Thermal pad</i>.'],
  ['Drill over hole, Hole tol. ±, Ring min', 'mm', '0.1, 0.05, 0.05', 'Group <i>Fabrication</i>.'],
  ['IPC-6012 class, IPC-2221 fabrication allowance', '', '<b>Class 2</b> or 3, A 0.4, B 0.25, <b>C 0.2 mm</b>', ''],
  ['Data rate, Layer depth, tan δ', 'Gb/s, mm', '25, 0.2, 0.02', 'Group <i>Signal</i>.'],
  ['Back-drill, Stub left, Line Z0', ', mm, Ω', 'No, 0.2, 50', ''],
])}
<p><b>How it is worked out.</b> The current per via uses the IPC-2152 fit on the barrel unrolled as an outer trace of width π(d + t), on the safe side (vias run cooler), and the vias needed is the current over that, rounded up. The trace match is the number of vias that carry what the entered trace carries at the same rise. The barrel impedance is 60/√εr ln(antipad / (d + 2t)), a coax in the antipad. The stub is the barrel below the signal layer (or what back-drilling leaves), with its notch at c / (4 l √εr) against the Nyquist frequency, half the data rate. The thermal array fits as many vias as the pitch allows in the pad, each a barrel and its fill, in parallel with the laminate between them. The minimum land is a + 2b + c: hole and tolerance, twice the ring, and the fab allowance.</p>
${resT([
  ['Vias needed', 'With the current each (orange).'],
  ['Resistance, Drop', 'Of n vias at their temperature.'],
  ['IPC-2221 current', 'Per via, the older chart.'],
  ['Inductance, Pad C, Barrel Z', ''],
  ['Stub notch', 'Amber under 3 × the Nyquist frequency.'],
  ['Vias in pad, Board θ, Rise', 'On the Thermal pad card.'],
])}
${checkT([
  ['Current, 2 vias', 'I · per via × n', 'Within it', 'Up to 1.11 × it', 'More'],
  ['Vias vs trace', 'n · the trace’s match', 'n ≥ match', 'Fewer: use the match', ''],
  ['Aspect ratio (drill)', 'x : 1', '8 or less (microvia 0.75)', '10 or less: advanced (microvia 1)', 'More: too deep'],
  ['Plating thickness', 'plating · class average', 'At or over', '90 % or more', 'Thin'],
  ['Pad (IPC-2221 land)', 'pad · minimum land', 'At or over', '95 % or more', 'Breakout'],
  ['Antipad clearance', '(antipad − pad)/2 · 0.15 mm', 'At or over', '80 % or more', 'Tight'],
  ['Stub resonance', 'notch · Nyquist', '3 × or more', '2 × or more', 'Less'],
  ['Thermal pad rise', 'rise · n vias, power', '20 °C or less', 'Up to 28.6 °C', 'More'],
  ['Via fill in pad', 'fill', 'Filled or tented', 'Open: solder wicking', ''],
  ['Hole spacing', 'wall to wall · 0.2 mm', 'At or over', '90 % or more', 'Too close'],
])}
${msgT([
  ['… needs … vias of this size for +20 °C.', 'Too few.'],
  ['The 2.5 mm trace carries 5.86 A at the same rise. Use 3 vias to match it.', 'Fewer than the trace match.'],
  ['1.4 mm stub resonates at 25.8 GHz, 2.1× the 12.5 GHz Nyquist frequency of 25 Gb/s. Back-drill to 0.2 mm (181 GHz), route on a layer near the bottom, or use a blind via.', 'Notch under 3 × Nyquist.'],
  ['Aspect ratio 8.0 : 1 exceeds 8 : 1. Plating thins in the middle of the hole. Use a hole of 0.3 mm or larger.', ''],
  ['Pad 0.6 mm is under the IPC-2221 minimum of 0.65 mm (hole + tolerance + 2 × ring + level C allowance). Drill wander can break out. Use a 0.65 mm pad.', ''],
  ['IPC-6012 class 2 requires 20 µm average plating in the hole.', ''],
  ['Open vias in a thermal pad wick solder from the joint. Tent, plug, or fill and cap them (IPC-4761 type VII), or place them at the pad edge.', 'Fill Open.'],
])}
${verT([
  ['Drop at 4 A', 'Operating point of R_VIA and L_VIA in the selected wire', 'Equal'],
  ['Spike for 1 A/ns', 'L/n × 1 A/ns, a transient with a fast current step', ''],
  ['Stub notch', 'AC of a 50 Ω line with an open ideal line as the stub (barrel Z, delay from the stub length)', 'At the quarter wave'],
  ['Thermal pad rise', 'Not simulated: set rth_ja on the part to the K/W for self-heating', ''],
])}
${btnT([
  ['Insert in wire and run', 'R_VIA (n in parallel, at temperature) and L_VIA (L/n) in the selected wire. See below.'],
  ['Place stub test and run AC', 'A 50 Ω source and load with the stub as an open ideal line, swept past the notch. <i>Via stub loss</i> at half the notch within ±0.1 dB, and <i>Via stub notch</i> under −15 dB. Greyed when there is no stub.'],
  ['Apply θ to part', 'The thermal pad’s K/W as rth_ja on the selected parts.'],
])}
${insertInWire('R_VIA', 'via')}
${linkT([['Hole, Plating, Via length, Pad, Antipad, Board εr', 'Hole, Plating, Length, Pad, Antipad, εr'], ['Current, Temperature rise, Ambient, IPC-6012 class', 'Current, Rise allowed, Ambient, IPC-6012 class']])}
${example('4 A, a thermal pad and a 25 Gb/s stub', ['Open Via current and parasitics, press <b>Advanced</b>: through, open, 4 A, +20 °C, a 3 × 3 mm pad with 1 mm pitch and 1.5 W, 25 Gb/s on a layer 0.2 mm deep.'], '2 vias (2.53 A each): 0.631 mΩ, 2.52 mV, 1.30 nH each, 573 fF, barrel Z 30.4 Ω. Four rows are amber and one red: the 2.5 mm trace would need 3 vias, the 1.4 mm stub notches at 25.8 GHz (2.1 × the 12.5 GHz Nyquist, back-drill to 0.2 mm), the 9-via pad rises 26.4 °C, the open vias wick solder, and the 0.6 mm pad is under the 0.65 mm minimum land.')}
<p><b>Sources.</b> Johnson and Graham, <i>High-Speed Digital Design</i> (vias), IPC-2221 (current and land), IPC-2152 (the barrel as a trace), IPC-6012 (plating), IPC-4761 (via fill), IPC-2226 (microvia capture pad), the quarter-wave stub. The tests check the barrel R and θ, Johnson’s 1.18 nH for a 0.062 × 0.016 inch via, IPC-2221 and the unrolled IPC-2152 within 3 %, the land, plating, aspect ratio and pad array, the notch, and the placed R_VIA and stub test against bspice.</p>
`;

export const calcImpedance = () => `
<p>The characteristic impedance of a PCB trace over a plane: microstrip, buried microstrip, stripline and edge-coupled differential pairs, with the width for a target and the delay. The Advanced view adds a coplanar waveguide with ground, solder mask and etch, the laminate’s εr and loss against frequency, copper roughness, the line’s loss, a Monte Carlo of the fab tolerances, a fab note to send, and a TDR check in the simulator. Group PCB. Search words include impedance, microstrip, stripline, differential, z0, delay, transmission line and controlled impedance.</p>
${back()}
<h3>Simple: Z0 and the width</h3>
${choiceT([['Structure', '<b>Microstrip</b>, Buried microstrip, Stripline, Diff microstrip, Diff stripline', 'Sets the target: 100 Ω for the pairs, 50 Ω otherwise.']])}
${fieldT([
  ['Trace width', 'mm, mil', '0.35 mm (solved)', 'SOLVE, solved when the calculator opens: the width for the target.'],
  ['Dielectric height (to the plane)', 'mm, mil', '0.2 mm', 'Stripline: from the trace to each plane.'],
  ['Copper thickness', 'µm, mil, oz', '35 µm', ''],
  ['Dielectric εr', '', '4.3', ''],
  ['Spacing between the pair (edge to edge)', 'mm, mil', '0.2 mm', 'Pairs.'],
  ['Cover above the trace', 'mm, mil', '0.2 mm', 'Buried microstrip.'],
  ['Target impedance', 'Ω', '50', 'The differential impedance for pairs, 90 or 100 Ω usually.'],
  ['Line length', 'mm, in, cm', '100 mm', ''],
])}
<p>Microstrip: Hammerstad and Jensen (1980) with the thickness correction (Wadell 3.2). Buried microstrip: the IPC-2141 cover blend exp(−1.55 h2/h). Stripline: Cohn’s thick-strip formula, Wheeler’s round-wire form for narrow strips. Pairs: the Kirschning-Jansen coupled microstrip and Cohn coupled stripline of the engine’s <code>tline_diff</code> part, so a placed pair agrees with the calculator.</p>
${resT([
  ['Z0, or Single-ended Z0, Differential Zdiff, Odd mode Zodd', 'Zdiff in orange for a pair.'],
  ['Effective εr, Delay per mm, Delay per inch, Delay of 100 mm', ''],
  ['L per length, C per length', ''],
  ['Width for target', 'Orange when solved, <i>not reachable</i> when no width gives it.'],
])}
<p>The cross section is drawn with its dimensions, and a table gives Z0 at 0.5 to 2 × the width.</p>
${msgT([
  ['Width over height is outside 0.01 to 100, where the Hammerstad-Jensen formula is documented.', 'Microstrip types.'],
  ['The copper is thick against the dielectric (t / h over 0.2), the thickness correction loses accuracy.', ''],
  ['t / b over 0.25 is outside the stripline formula.', 'Also: a very narrow stripline (w / (b − t) under 0.1).'],
  ['The pair is so far apart that it is nearly two single lines, the coupling formula is least reliable there.', 's/h over 4.'],
  ['Estimate within a few percent: the pair uses the Kirschning-Jansen (microstrip) and Cohn (stripline) coupled-line model of the engine tline_diff part. Check a tight design with a field solver.', 'Always for a pair.'],
  ['Estimate: the buried microstrip cover correction blends the surface value into the fully covered one with an exponential in the cover thickness (IPC-2141 form), it is not a closed-form solution.', 'Always for buried. A cover under 0.2 h adds: <i>solder mask is not a full dielectric cover.</i>'],
  ['No width gives that impedance with these dimensions. Change the height or the spacing.', ''],
])}
${btnT([
  ['Place line test and run', 'A pulse through an ideal line of this Z0 and delay, source and load matched, in the live view: V out follows V in after the delay.'],
  ['Put the line in series with the selected wire', 'With a horizontal wire of 6 grid units selected: an ideal line TL1 with its return to ground.'],
  ['Apply Z0 and delay to the selected line', 'With a line part selected: variant ideal, z0 and td.'],
])}
${example('50 Ω on 0.2 mm FR-4', ['Open Trace impedance (type <code>impedance</code>): microstrip, 0.2 mm, 35 µm, εr 4.3, 50 Ω.', 'Switch to <b>Diff microstrip</b> with 0.1 mm height and 0.2 mm spacing.'], '0.359 mm wide, εeff 3.17, 5.94 ps/mm (594 ps over 100 mm), 0.297 nH/mm and 0.119 pF/mm. The 100 Ω pair needs 0.146 mm: 53.9 Ω single-ended, 50 Ω odd mode, 5.8 ps/mm.')}
<h3>Advanced: the line as built</h3>
${fig('calc-adv-impedance', 'Trace impedance, Advanced, in full screen: a 50 Ω microstrip with mask and etch, the width against impedance, the fab note, the loss against frequency, εr against frequency, the Monte Carlo, the sensitivity and the checks.')}
${choiceT([
  ['Structure', '<b>Microstrip</b>, Buried, Stripline, CPW + ground, Diff micro, Diff strip', 'Loads typical geometry and target.'],
  ['Solve', '<b>Width</b>, Check', ''],
])}
${tabT([
  ['Design', 'Nominal vs target, width, formula range.', 'Result, Cross section, Z0 vs width, Fab note, Checks.'],
  ['Loss', 'Loss and roughness.', 'Loss vs frequency, Loss at 5 GHz.'],
  ['Material', 'None.', 'εr and tan δ vs f, Dispersion.'],
  ['Tolerance', 'Yield.', 'Monte Carlo, Sensitivity, Checks.'],
  ['Verify in simulation', 'None.', 'Calculator vs simulation.'],
])}
${fieldT([
  ['Z0 (Zdiff), Tolerance ±, Fab min', 'Ω, %, mm', '50, 10, 0.1', 'Group <i>Target</i>.'],
  ['Width, Gap, Height, Copper', 'mm, mm, mm, µm', 'SOLVED, 0.2, 0.2, 40', 'Group <i>Geometry</i>. Gap for pairs and CPW.'],
  ['Etch (top), Cover, Mask, Mask εr', 'mm, mm, µm', '0.02, 0.15, 20, 3.6', 'The etch makes a trapezoid. Cover for buried. Mask on the surface types.'],
  ['εr, tan δ, Ref. freq.', ', , GHz', '4.3, 0.018, 1', 'Group <i>Laminate</i>.'],
  ['Copper foil, Roughness Rq, Roughness model', ', µm', '<b>Standard</b> (1.8 µm), RTF (0.8), VLP (0.5), HVLP (0.25), <b>Hammerstad</b> or Groiss', ''],
  ['Length, Frequency, Loss budget, Skew budget', 'mm, GHz, dB, ps', '150, 5, 3, 5', 'Group <i>Line</i>. Skew for pairs.'],
  ['Width ±, Height ±, εr ±, Copper ±, Mask ±', 'mm, %, , %, µm', '0.025, 10, 0.2, 15, 10', 'Group <i>Fab spread, 3 sigma</i>, badge the yield.'],
])}
<p><b>How it is worked out.</b> The engine’s own line formulas, the same code as the line parts: Hammerstad-Jensen microstrip, Wheeler stripline, a conductor-backed CPW by conformal mapping, Kirschning-Jansen and Cohn coupled lines. The calculator adds the mask or cover as a blend of the field’s air share (an estimate), the etch as the mean width, Djordjevic-Sarkar εr(f) and tan δ(f) from the pair at the reference frequency, Kirschning-Jansen dispersion of εeff, Hammerstad or Groiss roughness (saturating at 2 ×), and the loss 8.686 (α<sub>c</sub> rough + α<sub>d</sub>). The Monte Carlo draws 1500 boards with each ± entry as a 3σ limit, and the two lines of a pair etch together.</p>
${resT([
  ['Z0 or Zdiff', 'Against the target, with Zodd and Zcm for a pair (orange).'],
  ['Width', 'mm and mil (orange in Width mode).'],
  ['εeff, Delay, Loss', 'Static and at the frequency, ps/mm and over the length, dB and dB/inch.'],
  ['Spread', '±3σ in Ω, and the yield.'],
  ['Mask effect or Cover effect, εr at 5 GHz', 'The impedance drop, and the laminate at the frequency.'],
])}
<p>The <b>Fab note</b> card writes what to send the fabricator: controlled impedance with its tolerance, the structure, the start width and gap, the dielectric, copper and mask, the width adjustment allowed, and an IPC-2141 coupon with a TDR report, with <b>Copy fab note</b>. <b>Sensitivity</b> moves each spread to its 3σ limit alone.</p>
${checkT([
  ['Nominal vs target', '%', 'Within 2 %', 'Within 5 %', 'More'],
  ['Yield inside ±10 %', '% of boards', '99.7 % or more', '95 % or more', 'Less: tighten'],
  ['Loss at 5 GHz', 'dB · budget', 'Within it', 'Up to 1.25 × it', 'More'],
  ['Width vs fab minimum', 'width', 'At or over', '', 'Too thin'],
  ['Formula range', 'w/h (and s/h)', '0.1 to 20 (pairs 0.1 to 10)', 'Outside: fitted', ''],
  ['Copper roughness factor', 'K', '1.6 or less', 'More: smoother foil', ''],
  ['Coupling, Skew budget (pairs)', 'k and Zcm, the length mismatch allowed', '(information)', '', ''],
  ['Copper vs gap (CPW)', 'copper · 0.3 × gap', 'Under', 'Over: Z0 high', ''],
])}
${msgT([
  ['No width reaches … Ω with this height and εr. Use a thinner dielectric.', 'No width between 2 % and 40 × the height gives the target.'],
  ['86.1 % of boards inside ±5 %. Largest share: width (±0.025 mm, −7.8 Ω). Tighten the width tolerance or widen the impedance tolerance.', 'Yield under 99.7 %.'],
  ['3.61 dB at 5 GHz over 150 mm, budget 3 dB. Dielectric loss dominates (tan δ 0.018). A laminate with tan δ 0.004 to 0.009 halves it.', 'Over the loss budget (or: <i>Copper loss dominates. Use a wider line or a smoother foil.</i>).'],
  ['The 20 µm solder mask lowers Z by 1.1 Ω (estimate). Field solvers give 1 to 3 Ω on a 50 Ω line. Ask the fab for a model with their mask.', 'Mask on a surface line.'],
  ['The … cover lowers Z0 by … Ω against the bare microstrip. Estimate from the IPC-2141 cover blend. Confirm with the fab field solver.', 'Buried.'],
  ['Pair model: Kirschning-Jansen and Cohn coupled lines, as in the engine tline_diff. Within a few % of a field solver for 0.1 ≤ w/h and s/h ≤ 10.', 'Pairs.'],
])}
${verT([
  ['Z0 (TDR step), Zdiff for a pair', 'Transient: a step from 50 Ω into the line, open at the end. The input plateau reads Z/(50 + Z)', '±1.5 % of Z. The engine has no mask or etch'],
  ['Delay over the length', 'The far end rises after the delay', 'Within 3 %'],
  ['Loss at 5 GHz (S21)', 'AC of the matched line. The engine has no roughness or εr(f), so it reads lower', 'Between the calculator’s and the engine’s loss'],
])}
${btnT([
  ['Place TDR test and run', 'A pulse behind 50 Ω into the line (the engine’s microstrip, stripline or CPW variant, or an ideal line for a buried line or a pair’s odd mode), open at the far end, a transient of 6 delays. <i>Z0 plateau at the input</i>, <i>Far end before the delay</i> and <i>Far end after the delay</i>.'],
  ['Place line and run AC', 'The line matched at its own Z0 and an AC sweep. <i>Line loss at 5 GHz</i>.'],
  ['Apply to tline', 'The structure and geometry into the selected line parts.'],
])}
${linkT([['Trace width, Dielectric height, Copper thickness, Dielectric εr, Spacing, Cover, Target impedance, Line length', 'Width, Height, Copper, εr, Gap, Cover, Z0, Length'], ['Structure', 'Structure (Advanced adds CPW + ground)']])}
${example('A 50 Ω microstrip as built', ['Open Trace impedance, press <b>Advanced</b>: 50 Ω ±10 %, 0.2 mm, 40 µm copper with 0.02 mm etch, 20 µm mask, εr 4.3 and tan δ 0.018 at 1 GHz, standard foil, 150 mm at 5 GHz with a 3 dB budget.', 'Press <b>Place TDR test and run</b>.'], 'Width 0.3521 mm for 49.998 Ω (51.08 Ω without the mask), εeff 3.233, 5.958 ps/mm. The loss is 3.61 dB against 3 dB: amber, dielectric loss dominates. Roughness 1.88 ×: amber. The Monte Carlo gives ±3σ 46.3 to 53.8 Ω, 100 % inside ±10 %. The TDR plateau reads 0.500 V for 50 Ω and the far end rises after 894 ps: both pass.')}
<p><b>Sources.</b> Hammerstad and Jensen (IEEE MTT-S 1980), Wadell, <i>Transmission Line Design Handbook</i> (1991), Cohn (1955), Wheeler (1978), Kirschning and Jansen (1982, 1984), IPC-2141, Djordjevic-Sarkar, Hammerstad and Groiss roughness. The tests check microstrip, stripline, CPW and pairs against <code>bspice tline-calc</code> to four digits, the roughness factor, the mask effect, the Monte Carlo, and the TDR and AC runs against bspice.</p>
`;

export const calcWire = () => `
<p>A copper wire or cable: its resistance and drop, the current it carries in air before its insulation is too hot, and the current and time that melt it. The Advanced view adds stranded wire, bundles, a round trip, the skin effect, a fault with its clearing time and the fuse that protects the wire, the smallest size that works, and inserts the wire into your circuit. Group PCB. Search words include wire, awg, gauge, mm2, ampacity, fusing, onderdonk, preece and cable.</p>
${back()}
<h3>Simple: size, drop and fusing</h3>
${choiceT([
  ['Size in', '<b>AWG</b>, mm²', 'Solid wire.'],
  ['Insulation', 'PVC 70 °C, <b>PVC 105 °C</b>, XLPE 125 °C, Silicone 180 °C, PTFE 200 °C', 'The temperature the ampacity is taken at.'],
  ['Conductor', '<b>Solid</b>, Stranded', ''],
])}
${fieldT([
  ['AWG (0000 = −3, 000 = −2, 00 = −1)', '', '22', 'Solid, AWG.'],
  ['Cross section', 'mm²', '0.5', 'Solid, mm².'],
  ['Strands, AWG of one strand', '', '7, 30', 'Stranded.'],
  ['Length', 'm, ft, cm, mm', '1 m', ''],
  ['Wire temperature', '°C', '20', 'For the resistance.'],
  ['Operating current', 'A, mA', '0.5 A', 'Reads the measured RMS current of a selected wire or part.'],
  ['Fault current', 'A', '100', 'SOLVE.'],
  ['Time to fuse', 's, ms', '0.1 s (solved)', 'SOLVE, solved when the calculator opens.'],
  ['Ambient, Insulation wall', '°C, mm', '25, 0.4', ''],
])}
<p>The AWG diameter is 0.127 mm × 92<sup>(36 − n)/39</sup> (ASTM B258). Stranded wire is the strands’ area, with 2 % more resistance for the lay. ρ = 1.7241 × 10<sup>−8</sup> Ω m at 20 °C, +0.393 %/K. The ampacity is a heat balance of the insulated wire in still air (Churchill and Chu convection, radiation, the wall as a thermal resistance) at the insulation’s rating, within 8 % of NEC Table 310.17 for a single conductor in free air. Fusing: Onderdonk, I = A √(log<sub>10</sub>(1 + (1083 − Ta)/(234 + Ta)) / 33t) with A in circular mils, and Preece’s steady melting current I = 10244 d<sup>1.5</sup> (d in inches).</p>
${resT([
  ['R per length', 'Ω/km (orange).'],
  ['Total resistance, Voltage drop, Power loss, Cross section', ''],
  ['Ampacity, Conductor temp', 'The current at the insulation rating, and the conductor’s temperature at the operating current.'],
  ['Fusing current, Fusing time', 'Orange for the solved one.'],
  ['Melting current (Preece)', ''],
])}
${msgT([
  ['10 A is above the ampacity of 3.19 A for PVC 105 °C at 60 °C. Use a larger size or a higher insulation class.', ''],
  ['Under 5 ms the heating is not adiabatic for thick wire and Onderdonk is optimistic at the short end. Check the fuse maker curves.', ''],
  ['Onderdonk assumes no heat leaves the wire, which fails for long times. Beyond about 10 s use Preece, the steady melting current.', ''],
  ['The size is outside the AWG 0000 to 40 range.', ''],
  ['Above 105 °C most insulation is past its rating.', 'Wire temperature over 105 °C.'],
  ['The fault current is below the operating current.', ''],
])}
<p>The plot <b>Fusing current against time (Onderdonk)</b> runs from 1 ms to 10 s, and the table <b>Neighbouring sizes</b> gives three sizes each way. <b>Add the wire as a resistor in series and run</b> (with a straight wire of 4 grid units selected) puts R_WIRE into it, with no measurements.</p>
${example('22 AWG', ['Open Wire gauge and fusing (type <code>awg</code>): 22 AWG solid, PVC 105 °C, 1 m, 0.5 A, 100 A fault.', 'Press <b>SOLVE</b> on Fault current with Time to fuse 0.1 s.'], '52.96 Ω/km, 53 mΩ, 26.5 mV, 0.3255 mm², ampacity 12.1 A, 25.2 °C. 100 A melts it in 883 ms, 297 A in 0.1 s, and Preece’s steady melting current is 41.3 A.')}
<h3>Advanced: cables, faults and fuses</h3>
${fig('calc-adv-wire', 'Wire gauge and fusing, Advanced, in full screen: a 16 × 30 AWG stranded wire at 8 A in a bundle of four, with the parts, the checks, the conductor temperature against current, the sizes, the drop against length, the skin effect and the fault times.')}
${choiceT([
  ['Conductor', 'Solid, <b>Stranded</b>', ''],
  ['Size in', '<b>AWG</b>, mm²', 'Solid.'],
  ['Return wire', '<b>Same length</b>, None', 'Same length counts the run there and back.'],
])}
${tabT([
  ['Design', 'Temperature, ampacity, drop.', 'Result, Parts, Checks.'],
  ['Ampacity', 'Temperature, ampacity, ambient.', 'Conductor temperature vs current, Sizes.'],
  ['Voltage drop', 'Drop.', 'Voltage drop vs length, Sizes.'],
  ['Skin effect', 'Skin effect.', 'Skin effect, Skin depth.'],
  ['Faults', 'Insulation limit and melting.', 'Fault time vs current, Fault checks.'],
  ['Verify in simulation', 'None.', 'Calculator vs simulation.'],
])}
${fieldT([
  ['Strands, Strand AWG (or AWG, Section)', '', '16, 30 (18, 1.0 mm²)', 'Group <i>Wire</i>.'],
  ['Insulation (wall), Emissivity', 'mm', '0.4, 0.9', ''],
  ['Insulation', '', 'PVC 70 °C, <b>PVC 105 °C</b>, XLPE 125 °C, Silicone 180 °C, PTFE 200 °C', ''],
  ['Current, Ambient, In bundle', 'A, °C, ×', '8, 40, 4', 'Group <i>Load</i>, badge the conductor temperature.'],
  ['Length, Supply, Drop max', 'm, V, %', '1, 12, 5', 'Group <i>Run</i>.'],
  ['Frequency', 'kHz', '100', 'Group <i>AC</i>.'],
  ['Fault current, Clearing time', 'A, ms', '150, 100', 'Group <i>Fault</i>.'],
])}
<p><b>How it is worked out.</b> The heat balance I²R′(Tc) = (Tc − Ts)/R′<sub>ins</sub> = hπD(Ts − Ta), with h from Churchill-Chu convection and radiation. A bundle derates the ampacity by the NEC 310.15(C)(1) factors (0.8 for 4 to 6 wires, 0.7 for 7 to 9, 0.5 for 10 to 20 and so on). The skin effect is the exact Bessel solution for a round wire, per strand for stranded wire. A fault uses IEC 60949, I²t = k²S², to the insulation’s short-circuit limit (160 °C for PVC, 250 °C for XLPE, 350 °C for silicone, 300 °C for PTFE), and to 1083 °C for melting. The fuse suggested is the first standard rating at or above the load / 0.75, and a fast fuse opens in 0.7 × rated² / fault² (the engine’s fuse). The minimum size is the smallest AWG and IEC 60228 size that meet the ampacity and the drop.</p>
${resT([
  ['Size', 'mm² and its AWG.'],
  ['Ampacity', 'With the bundle factor (orange).'],
  ['Conductor', 'Its temperature. Red over the rating.'],
  ['Drop, Resistance, Loss', 'Red over the drop limit.'],
  ['Minimum size', 'AWG and metric (orange).'],
  ['Fault 150 A', 'The time to the insulation limit, and when it melts.'],
])}
${checkT([
  ['Conductor temperature', 'Tc · rating, bundle', '10 % room', 'Within it', 'Too hot'],
  ['Current vs ampacity', 'ampacity / I', '1.25 × or more', '1 × or more', 'Less'],
  ['Voltage drop', '% · max', 'Within it', 'Up to 1.18 × it', 'More'],
  ['Fault: insulation limit', 'time · clearing', '2 × or more', '1 × or more', 'Less'],
  ['Fault: melting', 'time · clearing', '5 × or more', '1 × or more', 'Less'],
  ['Skin effect at 100 kHz', 'Rac/Rdc', '1.2 or less', 'More: use litz', ''],
  ['Ambient vs rating', 'rating − Ta · 20 °C', '20 °C room or more', '10 °C or more', 'Less'],
])}
${msgT([
  ['Conductor at 161 °C at 6 A, rating 105 °C (PVC 105 °C, bundle ×0.8). Use 13 AWG or a higher insulation class.', 'Too hot.'],
  ['Drop 103.98 % over 10 m of wire, limit 5 %. 13 AWG (2.62 mm²) or 2.5 mm² meets it.', 'Over the drop.'],
  ['At 300 A the insulation reaches its 160 °C limit after 0 s, before the 500 ms clearing time. The suggested 8 A fast fuse opens in about 498 µs.', 'The fault damages the insulation.'],
  ['Skin depth 29.6 µm at 5 MHz: Rac is 3.69× Rdc. Use litz with strands under 59.1 µm.', 'Rac over 1.2 × Rdc.'],
  ['Skin effect counted per strand only. The proximity effect between plain strands adds AC loss. Litz wire avoids it.', 'Stranded.'],
  ['Bundle of 4 loaded wires: NEC adjustment ×0.8. Temperature shown for one wire at 10 A in free air.', 'More than 3 in the bundle.'],
])}
<p>The <b>Parts</b> card gives the wire (AWG and IEC 60228), the insulation and wall, whether the entered size is enough, the fuse and its clearing time, and litz when needed, with <b>Copy</b>.</p>
${verT([
  ['Drop at 8 A', 'Operating point of R_WIRE at the conductor temperature', 'Equal'],
  ['R at 100 kHz / Rdc', 'AC of a wire transmission line of this gauge far above its plane. The engine blends Rdc and the skin term, so it reads high at 1 to 3 skin depths', 'Within 5 %'],
  ['Protection opens', 'The fuse’s opening time', 'Before the insulation limit'],
  ['Conductor temperature', 'Not simulated', ''],
])}
${btnT([
  ['Insert in wire and run', 'R_WIRE, the whole run (both ways with a return wire). See below.'],
  ['Place fault test', 'A 12 V source, the suggested fast fuse F1 and a resistor that sets the fault current, a transient past the fuse’s opening. <i>Fault current</i>, <i>Fuse still closed</i>, <i>Fuse open</i> and <i>Open before the insulation limit</i>.'],
])}
${insertInWire('R_WIRE', 'wire')}
${linkT([['Length, Operating current, Ambient, Fault current, Insulation wall', 'Length, Current, Ambient, Fault current, Insulation'], ['AWG, Cross section, Strands, AWG of one strand', 'AWG, Section, Strands, Strand AWG'], ['Conductor, Size in, Insulation', 'Conductor, Size in, Insulation']])}
${example('A 16 × 30 AWG lead at 8 A in a bundle', ['Open Wire gauge and fusing and press <b>Advanced</b>: 16 × 30 AWG, PVC 105 °C, 8 A at 40 °C in a bundle of four, 1 m there and back on 12 V, a 150 A fault cleared in 100 ms.', 'Press <b>Place fault test</b>.'], '0.815 mm² (about 18 AWG), ampacity 15.1 A (18.9 A alone × 0.8), 58.9 °C, 49.8 mΩ over 2 m, 398 mV (3.32 %). 19 AWG or 0.75 mm² would do. A 12.5 A fast fuse opens the 150 A fault in 4.86 ms, long before the insulation reaches 160 °C (446 ms). All checks pass, and the fault test passes its four measurements.')}
<p><b>Sources.</b> ASTM B258 (AWG, copper), NEC Table 310.17 and 310.15(C)(1), IEC 60228 sizes, IEC 60949 (adiabatic short circuit), Onderdonk and Preece (fusing), Churchill and Chu (convection), the exact skin effect of a round wire. The tests check NEC 310.17 within 8 % for 12, 14 and 10 AWG, the bundle factors, k, Preece, the skin effect, the round-trip drop, the smallest size, R_WIRE, and the fuse opening time against bspice.</p>
`;
