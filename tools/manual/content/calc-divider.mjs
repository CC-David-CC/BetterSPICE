// Voltage divider calculator (ui/src/calc/defs/divider.ts, adv/divider/). Numbers from the model code (0.8.1).
import { k, m, bullets, ref, fig, example, note } from '../lib.mjs';
import { fieldT, choiceT, resT, msgT, btnT, tabT, checkT, verT, linkT, back } from './calc-kit.mjs';

export const calcDivider = () => `
<p>Two resistors that give a fraction of a voltage: a feedback divider, a reference, a battery or mains monitor into an ADC. The Simple view works out any one of the supply, R1, R2 and the output from the other three, or picks the best standard pair. The Advanced view designs the divider for an ADC input over tolerance, tempco and temperature, with its ratings and a surge. Group Circuit. Search words include divider, ratio, feedback, e24, e96, vout, r1 and r2.</p>
${back()}
<h3>The voltage divider</h3>
${fig('calc-divider', 'The voltage divider solving R1: 5 V, R2 10 kΩ and Vout 3.3 V give R1 5.1515 kΩ, with the nearest E24 and E96 values, the formulas, the circuit and the output against R2.', '', { crop: [320, 90, 960, 900] })}
${choiceT([
  ['Mode', '<b>Solve for any value</b> (default), Pick from a series', 'Solve: fill in three of Vs, R1, R2 and Vout and press SOLVE on the fourth. Pick: the best pairs of a series for an output, ranked by the error they give.'],
  ['Series', 'E12, <b>E24</b>, E96', 'Pick mode only.'],
  ['Load on the output', '<b>None</b>, Resistor', 'Resistor adds a load across R2 (R2′ = R2 ∥ RL) in either mode. It counts in every result.'],
])}
${fieldT([
  ['Supply voltage (Vs)', 'V', '5', 'SOLVE. Type 5, 3V3 or 3.3.'],
  ['R1 (top)', 'Ω, kΩ, MΩ', '4.7 kΩ', 'SOLVE. Reads the first selected resistor.'],
  ['R2 (bottom)', 'Ω, kΩ, MΩ', '9.1 kΩ', 'SOLVE. Reads the second selected resistor.'],
  ['Output voltage (Vout)', 'V', '3.2971 (solved)', 'SOLVE, solved when the calculator opens.'],
  ['Input voltage, Output voltage', 'V', '5, 3.3', 'Pick mode.'],
  ['Total resistance, about', 'Ω, kΩ, MΩ', '10 kΩ', 'Pick mode. Sets the current: pairs within half a decade of it are listed.'],
  ['Load', 'Ω, kΩ, MΩ', '100 kΩ', 'With Load on the output = Resistor.'],
])}
<p>The formulas: Vout = Vs R2′ / (R1 + R2′), I = Vs / (R1 + R2′), Rout = R1 R2 / (R1 + R2). With a load, R2′ = R2 RL / (R2 + RL). When Vs, R1 or R2 is solved, its own formula is shown: Vs = Vout (R1 + R2′) / R2′, R1 = R2′ (Vs − Vout) / Vout, R2′ = R1 Vout / (Vs − Vout), and with a load R2 = R2′ RL / (RL − R2′).</p>
${resT([
  ['Input (Vs), R1 (top) or R2 (bottom)', 'The solved value, five digits, first and in orange.'],
  ['Output (Vout)', 'With the load, if any.'],
  ['Ratio Vout / Vs', ''],
  ['Divider current', 'Vs / (R1 + R2′).'],
  ['Power in R1, Power in R2', 'I² R1 and Vout² / R2.'],
  ['Output resistance', 'R1 ∥ R2, the resistance a load on the output sees (without the load).'],
  ['Power in the load, Output with no load', 'With a load: Vout² / RL, and Vs R2 / (R1 + R2).'],
  ['Total power', 'Vs × I.'],
  ['Pick mode', 'R1 (top) and R2 (bottom) of the best pair, Output, Error (signed, %), Divider current, Divider power, and a table <b>Best E24 pairs</b> (R1, R2, Output, Error, Current, Power) with the best row marked.'],
])}
<p>A solved R1 or R2 that is not a standard value gets a note: <i>"The R1 worked out is not a standard value. The nearest E24 values are 5.1 kΩ and 5.6 kΩ, the nearest E96 5.11 kΩ and 5.23 kΩ. Pick from a series finds the best pair."</i> The plot <b>Output against R2</b> (log R2, two decades around it) marks the working point. Pick mode searches every R2 of the series from a hundredth of the total to 3.2 times it, takes the two standard values around the exact R1, keeps pairs within half a decade of the total, works out each with the load, and lists the ten with the smallest error (equal errors: the total nearer the one asked first).</p>
${msgT([
  ['The load of 10 kΩ is close to the divider resistance (13.7 kΩ), so the output moves with it. A lower total resistance or a buffer keeps it steady.', 'A load under 10 × (R1 + R2).'],
  ['The input voltage (Vs) cannot be negative. Keep the supply positive and swap the resistors if the polarity is the other way.', 'A negative value. Also for R1, R2 and Vout.'],
  ['R1 cannot be zero: a resistor of zero ohms is a wire.', 'R1 or R2 is 0.'],
  ['Vout (6 V) is above Vs (5 V). A divider only gives an output below its input.', 'Vout above Vs.'],
  ['Vout equals Vs. That needs R1 at zero ohms (a wire) or R2 open, so there is no divider to size.', 'Vout equal to Vs.'],
  ['The output voltage has to be above zero to work a resistor out from it. At zero volts R2 would have to be a short.', 'Vout at 0 while solving a resistor.'],
  ['With R1 = 4.7 kΩ and a load of 1 kΩ the output cannot reach 3.3 V. The most it gives is … with R2 open. Raise the load, lower R1 or ask for a lower output.', 'Solving R2 with a load that cannot give the output.'],
  ['The … is not a number. / The load has to be above zero ohms. / The input voltage has to be above zero.', 'The other impossible inputs.'],
])}
<p>An impossible input shows one message and no tiles, and no buttons.</p>
${btnT([
  ['Place and run live', 'V1 at Vs, R1, R2 and the load if any, OUT probed, in the live view. <i>The live view shows 3.2971 V on OUT.</i>'],
  ['Place and check the operating point', 'The same circuit and an operating point. Measurement <i>Divider output</i>, V(OUT), within ±0.1 % of the calculator.'],
  ['Apply to selected resistors (R3 top, R4 bottom)', 'With two resistors selected: R1 into the first, R2 into the second.'],
])}
<p>With two resistors selected, the picker offers the divider with their ratio, and it opens in Solve mode with R1 from the first and R2 from the second. Standard values are from IEC 60063.</p>
${example('The textbook divider and a 3.3 V output', ['Open the voltage divider (' + k('Ctrl+Shift+C') + ', type <code>divider</code>) and press <b>Reset to the defaults</b>.', 'Read the tiles: Vs 5 V, R1 4.7 kΩ, R2 9.1 kΩ.', 'Press <b>SOLVE</b> on R1, then type Vs <code>5</code>, R2 <code>10k</code> and Vout <code>3V3</code>.'], 'First: Output (Vout) 3.2971 V, ratio 0.65942, current 362 µA, 617 µW in R1, 1.19 mW in R2, output resistance 3.1 kΩ, 1.81 mW in all. Then: R1 5.1515 kΩ, 330 µA, and the note naming 5.1 kΩ and 5.6 kΩ (E24) and 5.11 kΩ and 5.23 kΩ (E96).')}
${example('Pick a pair, then load it', ['Set <b>Mode</b> to <b>Pick from a series</b>: 5 V to 3.3 V, about 10 kΩ, E24.', 'Set <b>Load on the output</b> to <b>Resistor</b> and type <code>10k</code>.'], 'The best E24 pair is 4.7 kΩ over 9.1 kΩ: 3.2971 V, −0.088 %. With the 10 kΩ load it becomes 2.7 kΩ over 11 kΩ (3.2993 V, −0.020 %, 630 µA) and the amber warning says the load is close to the divider resistance.')}
<h3>Advanced: a divider into an ADC</h3>
${fig('calc-adv-divider', 'The voltage divider’s Advanced view in full screen: 12 V to 2.5 V into a 12-bit ADC, the best E96 pairs, the parts, the worst case, the ratio error against temperature, the Monte Carlo, the ADC sampling and the checks.')}
${choiceT([
  ['Resistors', '<b>Series search</b>, Typed values', 'Series search sets R1 and R2 from the best pair (marked SOLVED). Typing in R1 or R2 switches to Typed values.'],
  ['Load', 'None, Resistor, <b>ADC input</b>', 'What the output drives. None: an ideal voltmeter. ADC input: pin leakage, the sampling capacitor and the clamp diode.'],
  ['Tempco', '<b>Two discrete</b>, Network', 'Two resistors with their own tolerance and TCR, or a matched network with a ratio tolerance and tracking.'],
])}
${tabT([
  ['Design', 'The worst check.', 'Result, Best E96 pairs, Parts, Checks.'],
  ['Accuracy', 'Green when the worst error is within the error allowed, else amber.', 'Worst case, Ratio error vs temperature, Tolerance spread (Monte Carlo).'],
  ['ADC input', 'With an ADC load: green when the sampling and the leakage error are each within ½ LSB, else amber.', 'ADC sampling, Error vs divider resistance, Checks.'],
  ['Verify in simulation', 'None.', 'Calculator vs simulation and the buttons.'],
])}
${fieldT([
  ['Input voltage Min / Nominal / Max', 'V', '10.8 / 12 / 13.2', 'Group <i>Input and target</i>. The output corners are worked out at all three.'],
  ['Vout at nominal', 'V', '2.5', ''],
  ['Total about', 'kΩ', '50', 'The R1 + R2 the series search aims for.'],
  ['Surge', 'V', '36', 'A transient on the input, for the clamp and R1 checks.'],
  ['R1, R2', 'kΩ', '39.2, 10.2 typed (SOLVED from the search)', ''],
  ['Error allowed', '±%', '1', 'Of the output.'],
  ['Series', '', 'E24, <b>E96</b>', 'Group <i>Resistors</i>.'],
  ['Tolerance (Ratio tol for a network)', '±%', '0.1', ''],
  ['TCR (Tracking for a network)', 'ppm/°C', '25 (5)', ''],
  ['Current max', 'µA', '300', 'The current budget.'],
  ['T min, T max', '°C', '−40, 85', ''],
  ['Package', '', '0402, <b>0603</b>, 0805, 1206, 2512', 'Rating at 70 °C and working voltage: 0402 63 mW 50 V, 0603 100 mW 75 V, 0805 125 mW 150 V, 1206 250 mW 200 V, 2512 1 W 500 V. Derated linearly to 0 at 155 °C.'],
  ['Monte Carlo distribution', '', '<b>Normal</b>, Uniform', ''],
  ['Bits, Full scale', ', V', '12, 3.3', 'Group <i>ADC input</i>. Its badge is the sampling error in LSB, green at ½ LSB or less.'],
  ['Pin leakage', 'µA', '0.1', ''],
  ['Sample C, Switch R', 'pF, kΩ', '5, 1', 'The ADC’s sampling capacitor Cs and switch Rsw.'],
  ['Sample time, Sample rate', 'µs, kHz', '1.5, 10', 'tacq and fs.'],
  ['Cf at pin', 'nF', '100', 'A capacitor at the pin. 0 for none.'],
  ['Clamp at, Clamp max', 'V, mA', '3.6, 5', 'The pin’s clamp diode and its injection limit.'],
  ['Cs initial state', '', '<b>0 V (muxed or reset)</b>, Last sample', 'A multiplexed or reset input starts each sample from 0 V.'],
  ['Load', 'kΩ', '1000', 'Group <i>Load resistor</i>, with Load = Resistor.'],
])}
<p><b>How it is worked out.</b> The series search tries every R2 of the series from a fortieth of the total to 1.2 times it with the two standard R1 around the exact value, keeps pairs within half a decade of the total, includes a resistor load (not the ADC), and lists the eight with the smallest error. Click a row to use the pair. The ratio is k = R2′ / (R1 + R2′), the source resistance Rth = R1 ∥ R2 ∥ RL, and 1 LSB = full scale / 2<sup>bits</sup>.</p>
${bullets([
  '<b>Worst case</b>: two discrete resistors at all 2⁴ corners of their tolerance and TCR, a network with R2 at its ratio tolerance and tracking, at 25 °C, T min and T max. The output corners at Vin min, nominal and max add the leakage drop (Ileak × Rth) and the sampling error, and give the ADC codes.',
  '<b>Worst error</b> is the sum of the tolerance, tempco, leakage and sampling errors, each at its worst. It is not a root-sum-square.',
  '<b>Sampling</b>: with no Cf, Cs charges through Rth + Rsw for tacq, and the error is V e<sup>−tacq / ((Rth + Rsw) Cs)</sup>. With Cf, each sample takes charge from Cf and the divider tops it up: the steady state of charge sharing at the sample rate (when Rth Cf is much longer than 1/fs the error is Rth Cs fs V, and a larger Cf does not lower it). The largest Rth for direct sampling is tacq / (Cs (bits + 1) ln 2) − Rsw.',
  '<b>Monte Carlo</b>: 3000 seeded draws at 25 °C (tolerance) and at T max (tolerance and TCR), shown as two histograms in LSB.',
  '<b>Ratings</b>: the power in R1 at Vin max and at the surge against the package rating at T max, the surge voltage against its working voltage, and the clamp current at the surge (Vsurge × k − Vclamp) / Rth. The smallest package that covers both is named.',
])}
${resT([
  ['R1, R2', 'The pair, with series, tolerance and TCR (or tracking).'],
  ['Output', 'At the nominal input, and how far from the target.'],
  ['Worst error', '% of the output and in LSB. Amber above the error allowed.'],
  ['Rth', 'The resistance the ADC pin sees.'],
  ['Current', 'With the total power. Amber above the budget.'],
  ['Step to ½ LSB, or Sample settles', 'ADC with Cf: τ = Rth Cf and the time to settle to ½ LSB after a step. Without Cf: the time Cs needs. Other loads: R1 power and its rating.'],
  ['Surge 36 V', 'The clamp current (red above the pin limit), or the pin voltage.'],
])}
<p>The <b>Parts</b> card lists R1 and R2 with series, tolerance and TCR, the R1 package with its power and surge rating, Cf (C0G or X7R, at least twice the full scale), the ADC sampling time to set, the network ratio to five decimals, the worst error and the clamp current, with <b>Copy</b>. The plots: <b>Ratio error vs temperature</b> (worst high, worst low, tolerance alone at 25 °C, the allowed error in red), <b>Tolerance spread</b>, <b>ADC sampling</b> (the charge error against time, or the pin voltage over three samples with Cf) and <b>Error vs divider resistance</b> (each error against R1 + R2 at the same ratio from 1 kΩ to 10 MΩ, with the current budget as a red band and the present total marked).</p>
${checkT([
  ['Output at Vin max, worst', 'The highest output · ADC full scale', 'At least 2 % of full scale spare', '0 to 2 % spare', 'Clips'],
  ['Error at Vin nominal, worst', '% · allowed, with LSB', 'Within the allowed error', 'Up to 1.25 × it', 'More'],
  ['Divider current', 'A · budget', 'Within the budget', 'Up to 1.1 × it', 'More'],
  ['R1 power at Vin max', 'W · package rating at T max', 'Half the rating or less', 'Up to the rating', 'Over'],
  ['R1 power at the surge', 'W · rating', 'Within the rating', 'Up to 2 × it', 'More'],
  ['R1 voltage, surge', 'V · working voltage', 'Rating ≥ 1.25 × it', 'Up to the rating', 'Over'],
  ['Clamp current, surge (ADC)', 'A · pin limit', 'No clamping, or half the limit', 'Up to the limit', 'Over'],
  ['Sampling error (ADC)', 'LSB', '½ LSB or less', 'Up to 2 LSB', 'More'],
  ['Leakage error (ADC)', 'LSB · Ileak × Rth', '½ LSB or less', 'Up to 2 LSB', 'More'],
  ['Cs settling through Rsw (with Cf)', 'time · tacq', 'tacq ≥ 1.2 × it', 'tacq ≥ it', 'Shorter'],
  ['Rth, direct sampling (no Cf)', 'Rth · its maximum', 'Within it', 'Up to 2 × it', 'More: add Cf'],
  ['Load vs divider (resistor load)', 'RL · R1 ∥ R2', '10 × or more', '3 × to 10 ×', 'Less'],
])}
${msgT([
  ['Worst-case output at Vin max is 3.54 V, above the 3.3 V full scale. Lower the target to 2.92 V.', 'The highest output clips.'],
  ['Sampling error 1.8 LSB. Each sample takes Cs·V from Cf, and the divider replaces it at an average 125 nA. With Rth·Cf ≫ 1/fs the error is Rth·Cs·fs·V and a larger Cf does not reduce it. Use Rth ≤ 3.23 kΩ, a lower sample rate or a buffer.', 'Sampling error above ½ LSB with Cf.'],
  ['Without Cf, Rth 84.3 kΩ does not settle Cs 5 pF within 1.5 µs. Rth ≤ 32.3 kΩ is required. Add Cf (10 nF to 100 nF) or lengthen the sampling time.', 'The same without Cf.'],
  ['Pin leakage 100 nA through 10.9 kΩ shifts the reading by 1.3 LSB. Lower the divider resistance or add a buffer.', 'Leakage above ½ LSB.'],
  ['A 36 V surge drives … into the pin clamp diode, limit 5 mA. Raise R1, or add a series resistor and an external clamp.', 'Clamp current above the limit.'],
  ['R1 dissipates … at …, above the 0603 rating of … at 85 °C. Use a larger package or check the pulse rating.', 'R1 over its rating.'],
  ['Divider current … exceeds the 300 µA budget. Use R1 + R2 ≥ …. Leakage and sampling error rise with it.', 'Over the current budget.'],
  ['No pair for … from …. The output must be below the input. Typed values shown.', 'The series search finds nothing.'],
])}
<p><b>Verify in simulation</b> checks <i>Output at Vin nominal</i> (operating point, V(OUT), with the pin leakage placed, ±0.1 %), <i>Worst high at T max</i> (a worst-case tolerance run of the operating point with tol and tc1 on R1 and R2 in the direction that raises the output, at T max: every corner inside), and for an ADC the <i>Sampled value</i> (a transient with the ADC’s switch and Cs at the sample rate, V(CS) at the end of the last sample, ±10 % of the dip). <i>Output over Vin</i> is calculator only: the operating point checks the ratio.</p>
${btnT([
  ['Place and run operating point', 'V1 at the nominal input, R1, R2, the load or Cf, and for an ADC a current source for the pin leakage. Measurement <i>Divider output</i> within ±0.1 % of the nominal output minus the leakage drop.'],
  ['Place and run worst case', 'The same with tol and tc1 on R1 and R2 (network: R2 carries the ratio tolerance and tracking), temp at T max, then a worst-case tolerance run of 200 runs (seed 1). Measurement <i>Divider output at 85 °C, worst case</i> between the lowest and highest corners.'],
  ['Place and run sampling', 'ADC only: the sampling switch SW_S (Rsw), Cs, a switch that empties Cs between samples and a pulse source at the sample rate, run until the steady state (up to 400 samples). Measurement <i>Sampled value (on Cs)</i>.'],
  ['Place circuit', 'The divider with its source and load, OUT probed, no analysis.'],
  ['Apply to selection', 'With two resistors selected: R1 to the first, R2 to the second.'],
])}
<p>The Monte Carlo histograms stay calculator only: the worst case bounds them.</p>
${linkT([['Supply voltage (Vs), or Input voltage', 'Input voltage Nominal (Min and Max follow at ±10 % until you type them)'], ['Output voltage (Vout)', 'Vout at nominal'], ['R1, R2, Load, Total resistance', 'R1, R2, load R, Total about'], ['Mode Pick from a series', 'Resistors Series search']])}
${example('12 V into a 12-bit ADC', ['Open the voltage divider and press <b>Advanced</b>. The defaults: 10.8 to 13.2 V in, 2.5 V out, E96, 0.1 %, 25 ppm/°C, a 12-bit 3.3 V ADC with 100 nF at the pin.', 'Read the <b>Best E96 pairs</b> and the tiles, then the <b>Checks</b>.'], 'The best pair is 52.3 kΩ over 13.7 kΩ: 2.4909 V, −0.364 %, 182 µA. Worst error 0.52 % (16.0 LSB), Rth 10.9 kΩ, step to ½ LSB 9.78 ms (τ 1.09 ms), and 360 µA into the clamp at the 36 V surge. Two checks are amber: <i>Sampling error 1.8 LSB</i> and <i>Leakage error 1.3 LSB</i>, with the warnings that say to use Rth ≤ 3.23 kΩ or a buffer. <b>Place and run operating point</b> passes with OUT at 2.4898 V.')}
${example('A divider that clips', ['Type Vout at nominal <code>3.2</code>, Total about <code>200</code>, Current max <code>50</code>, Surge <code>60</code>, and Cf at pin <code>0</code>.'], 'Five checks fail: the output at Vin max reaches 3.54 V and clips, the error is 3.62 % (143.8 LSB), the sampling error is 118 LSB, the leakage 10.5 LSB, and Rth 84.3 kΩ is over the 32.3 kΩ for direct sampling. The warnings say to lower the target to 2.92 V and to add Cf.')}
<p><b>Sources.</b> IEC 60063 values. The ADC sampling follows Microchip’s ADC application notes, and the charge-sharing steady state reduces to Rth Cs fs V. The tests check the best E96 pair against a search of every E96 pair, the worst case against the 2⁴-corner closed form, and the placed circuits against bspice’s operating point, worst case and sampling runs.</p>
`;
