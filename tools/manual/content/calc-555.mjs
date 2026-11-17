// 555 timer calculator (ui/src/calc/defs/timer555.ts, adv/timer555/). Numbers from the model code (0.8.1).
import { k, ref, fig, example } from '../lib.mjs';
import { fieldT, choiceT, resT, msgT, btnT, tabT, checkT, verT, linkT, back } from './calc-kit.mjs';

export const calc555 = () => `
<p>The 555 as an astable oscillator or a monostable one-shot. The Simple view uses the datasheet formulas. The Advanced view works the timing out exactly for four real chips (NE555, TLC555, LMC555, ICM7555), designs the parts from a target, and checks the tolerance, the drift, the chip’s limits and its output. Group Parts. Search words include 555, ne555, timer, astable, monostable, oscillator, pulse, duty and one shot.</p>
${back()}
<h3>Simple: the datasheet formulas</h3>
${choiceT([
  ['Mode', '<b>Astable</b>, Monostable', ''],
  ['Duty', '<b>RA + RB (over 50 %)</b>, Diode across RB', 'Astable. A diode across RB gives a duty under 50 %.'],
])}
${fieldT([
  ['Supply', 'V', '5', '4.5 to 18 V. Only sets the plotted levels and the placed source: the timing does not depend on it, except with the diode.'],
  ['RA', 'Ω, kΩ, MΩ', '1 kΩ', 'Astable. SOLVE, solved when the calculator opens: RA and RB are designed for the frequency and duty.'],
  ['Diode forward voltage', 'V', '0.7', 'Diode across RB. 0 gives the datasheet 0.693 RC.'],
  ['RB', 'Ω, kΩ, MΩ', '10 kΩ', 'Astable, shown while RA is not solved.'],
  ['Frequency, Duty cycle', 'Hz, kHz, %', '1000 Hz, 60 %', 'The target, while RA is solved.'],
  ['R', 'Ω, kΩ, MΩ', '10 kΩ', 'Monostable. SOLVE, solved when the mode opens.'],
  ['Pulse width', 'µs, ms, s', '1.1 ms', 'Monostable, the target while R is solved.'],
  ['Timing capacitor C', 'pF, nF, µF', '100 nF', 'Reads a selected capacitor.'],
])}
<p>Astable: f = 1.44 / ((RA + 2 RB) C), t<sub>high</sub> = 0.693 (RA + RB) C, t<sub>low</sub> = 0.693 RB C, duty = (RA + RB) / (RA + 2 RB). With the diode C charges through RA alone toward the supply less the diode drop: t<sub>high</sub> = ln((⅔ Vcc − Vd) / (⅓ Vcc − Vd)) RA C, and duty = RA / (RA + RB) when Vd is 0. Monostable: t = 1.1 R C: the output goes high at the trigger and low again when the capacitor reaches ⅔ of the supply. In this view RA (or R) is the solved field, so the 555 is designed from the frequency and duty (or the width).</p>
${resT([
  ['Frequency', 'Orange.'],
  ['RA, RB', 'The designed resistors.'],
  ['Duty cycle, Period, Output high time, Output low time', ''],
  ['Pulse width, Resistor, Capacitor', 'Monostable.'],
  ['Trigger must stay low for less than', 'Monostable: the pulse width.'],
])}
<p>The plot shows the output and the capacitor for two periods, with ⅓ and ⅔ of the supply marked (monostable: the trigger, the capacitor and the output).</p>
${msgT([
  ['Without the diode the duty is always above 50 %. Add the diode across RB, or invert the output.', 'A duty at or under 50 % asked without the diode.'],
  ['The duty is close to 50 %. Make RB much larger than RA for a square wave, or add the diode across RB for 50 % with RA = RB.', 'Duty under 55 % without the diode.'],
  ['RA below 1 kΩ lets the discharge pin pass 10 mA while it shorts RA. Keep RA at 1 kΩ or more.', 'RA under 1 kΩ.'],
  ['RB below 1 kΩ is outside the datasheet range of 1 kΩ to 10 MΩ.', 'RB under 1 kΩ.'],
  ['RA + RB above 10 MΩ is limited by the threshold input current.', 'Over 10 MΩ.'],
  ['Above about 500 kHz a bipolar 555 drifts from these equations. Use a CMOS 555 and a smaller capacitor.', 'Over 500 kHz.'],
  ['A phase shorter than a few microseconds is limited by the 555 propagation delays, so the real frequency is lower.', 'A phase under 10 µs.'],
  ['R below 1 kΩ draws too much from the supply while the capacitor charges. The datasheet range for R is 1 kΩ to 10 MΩ.', 'Monostable R under 1 kΩ (over 10 MΩ: limited by the threshold current).'],
  ['A timing capacitor under 100 pF is dominated by stray capacitance, so the pulse is not 1.1 R C.', 'C under 100 pF.'],
])}
${btnT([
  ['Place and run a transient', 'U_555 with V_555 at the supply, 10 nF on CONT, a 10 kΩ load on OUT, RA_555, RB_555 and CT_555 (and D_555 across RB), or R_555, CT_555 and a trigger source for the monostable. Probes <i>V out</i>, <i>V C</i> (and <i>V trig</i>). A transient of 12 periods: <i>Output frequency</i> within ±5 % and <i>Output duty</i> within ±3 points.'],
  ['Apply to the selected timing parts', 'The first selected resistor gets RA (or R), the second RB, the first capacitor C.'],
])}
${example('A 1 kHz astable', ['Open the 555 timer (type <code>555</code>): astable, 1 kHz, 60 %, 100 nF, 5 V.', 'Press <b>Place and run a transient</b>.'], 'RA 2.89 kΩ and RB 5.77 kΩ: 1 kHz, 60 %, high 600 µs, low 400 µs. The run measures the frequency and duty and both pass. With the diode at 50 % the design is RA 4.99 kΩ and RB 7.21 kΩ.')}
<h3>Advanced: four chips, exact timing</h3>
${fig('calc-adv-timer555', 'The 555’s Advanced view in full screen: an NE555 designed for 1 kHz and 60 %, with the corners table, the waveforms, the parts, the checks, the spread, the frequency against supply, the error budget, against temperature and the formula error.')}
${choiceT([
  ['Mode', '<b>Astable</b>, Monostable', 'Monostable sets C to 100 nF and the chip’s monostable figures.'],
  ['Chip', '<b>NE555</b>, TLC555, LMC555, ICM7555', 'Loads that chip’s datasheet values into the Chip group.'],
  ['Duty network', '<b>RA + RB</b>, Diode across RB', 'Astable.'],
])}
${tabT([
  ['Design', 'Amber when there is a warning. Red when the circuit cannot oscillate.', 'Result (tiles, warnings and the corners table), V(C) and output, Parts.'],
  ['Tolerance and drift', 'The state of <i>Worst case vs accuracy</i>.', 'Error budget, Frequency spread, Frequency vs temperature, Frequency vs supply.'],
  ['Chip limits and output', 'The worst of the chip checks.', 'Checks, Output and chip power, Formula error.'],
  ['Verify in simulation', 'None.', 'Calculator vs simulation.'],
])}
${fieldT([
  ['Design, Check parts', '', '<b>Design</b>', 'Group <i>Target</i>. Design works the parts out from the target. Check parts takes the typed parts.'],
  ['Frequency, Duty, Accuracy', 'Hz, %, ±%', '1000, 60, 10', 'Astable target. Monostable: Pulse width (10 ms) and Accuracy.'],
  ['Timing capacitor', '', '<b>Auto (E6)</b>, Manual', 'Auto picks the E6 value that brings the main resistor near 10 kΩ (bipolar) or 100 kΩ (CMOS).'],
  ['RA, RB (R), C', 'kΩ, nF', 'SOLVED in Design mode', 'Group <i>Timing parts</i>. Typed in Check parts mode.'],
  ['R tol., R tempco, C tol.', '±%, ppm/°C, ±%', '1, 100, 5', ''],
  ['Resistor series', '', 'E24, <b>E96</b>', ''],
  ['Capacitor', '', 'C0G, <b>Film</b>, X7R, Electrolytic', 'Sets the C tolerance (X7R 10 %, electrolytic 20 %). Electrolytic adds <b>Leakage (spec max)</b> in µA.'],
  ['Diode drop, Drop tempco', 'V, mV/°C', '0.65, −2', 'With the diode.'],
  ['Vcc min / Nominal / Max', 'V', '4.5 / 5 / 5.5', 'Group <i>Supply and temperature</i>.'],
  ['T min / Nominal / T max', '°C', '−20 / 25 / 70', ''],
  ['Threshold current max, Discharge Ron, Propagation delay, Timing error, Drift, Supply sens., Max frequency, θJA', 'nA, Ω, ns, ±%, ppm/°C, %/V, kHz, °C/W', 'from the chip', 'Group <i>Chip</i>, editable. A * after a label marks a value the datasheet does not give (assumed).'],
  ['Load current (high), VOH min', 'mA, V', '10, 3.5', 'Group <i>Output and load</i>. Monostable adds Trigger pulse (100 µs) and Trigger period (50 ms). CMOS chips add Output R (high).'],
])}
${tbl_chips()}
<p><b>The exact model.</b> The thresholds are ⅔ and ⅓ of Vcc. C charges toward Vcc (Vcc − Vd with the diode) less the pin and leakage current times the charging resistance, and discharges toward the Thevenin voltage of RA against the discharge switch Ron. The propagation delay lets C overshoot both thresholds before the output turns. With Ron, the delay and the pin current at zero this is the datasheet 0.693 RC exactly (TI SLFS022K), and TI’s TLC555 datasheet (SLFS043K, eq. 8) makes the same corrections. Design inverts this model and rounds the resistors to the series. The worst case takes every corner of the resistors, C, temperature, supply, the chip’s error and the capacitor class at once. The Monte Carlo draws 2500 boards at nominal supply and temperature.</p>
${resT([
  ['Frequency (Pulse width)', 'Exact, with the delays and Ron (and the diode drop).'],
  ['Duty', 'With the high and low times.'],
  ['0.693 R C (1.1 R C)', 'The textbook value, and how far it is from the exact one.'],
  ['Worst case', 'All corners at once: −% / +%, and the frequency range.'],
  ['Spread, 99.7 %', '±3σ of the Monte Carlo.'],
  ['Duty range, Supply I, RA + RB max', 'The duty over all corners, the supply current, and the largest RA + RB the threshold current allows.'],
  ['Recovery, Max trigger rate', 'Monostable: 4.6 Ron C to discharge C, and 1 / (width + recovery).'],
])}
<p>The corners table gives f and duty (or the width) at Vcc min, nominal and max and at T min, nominal and T max. The <b>Parts</b> card names the timer (amber <i>use a CMOS part</i> when a bipolar one is out of its range), RA and RB with series, tolerance and tempco, the power while discharging, the timing C with its dielectric and voltage rating, the diode, 10 nF on CONT and the decoupling, and in Design mode a table of target against result. The <b>Error budget</b> moves one item at a time to its limit: resistor and capacitor tolerance, the chip’s initial error, the parts over temperature, the chip’s drift and supply sensitivity, the supply through the circuit, and the threshold pin current, with their sum and root-sum-square.</p>
${checkT([
  ['Supply vs chip range', 'Vcc range · the chip’s range', 'Inside', '', 'Outside'],
  ['RA + RB vs the threshold current', 'sum · max at Vcc min', '2 × margin', 'Within it', 'Over'],
  ['Discharge current, RA', 'Vmax/RA · the chip’s maximum', 'Within it', 'Up to 1.25 × it', 'More'],
  ['Frequency vs chip limit', 'f · max frequency', '2 × margin', 'Within it', 'Over'],
  ['Shortest phase vs delay', 'phase · delay', '100 × or more', '20 × or more', 'Less'],
  ['Textbook formula error', 'textbook · exact', 'Under 1 %', 'Under 5 %', 'More'],
  ['Threshold pin current (with leakage)', 'timing shift', 'Under 0.5 %', 'Under 2 %', 'More'],
  ['Timing capacitor dielectric', 'its tempco', 'C0G or film', 'X7R or electrolytic', ''],
  ['Worst case vs accuracy', '−a % / +b % · accuracy', 'Inside', 'Up to 1.43 × it', 'More: too wide'],
  ['Output high at load', 'VOH · load and VOH min', '5 % above the minimum', 'At the minimum', 'Below: low'],
  ['Chip temperature', 'Tj · power at T max', 'Under 104 °C', 'Under 125 °C', 'More'],
  ['Trigger width vs pulse (monostable)', 'trigger · pulse', 'Half the pulse or less', 'Up to the pulse', 'Longer: stretches'],
  ['Trigger period vs pulse + recovery', 'period · width + recovery', '1.2 × or more', 'Equal or more', 'Less: missed'],
])}
${msgT([
  ['Duty 40 % is below the 50 % minimum of RA + RB: C charges through both resistors while the output is high. Select Diode across RB, or design for 60 % and invert the output. The parts below are the typed RA and RB.', 'Design with a duty under 50 % and no diode.'],
  ['The target needs phases shorter than a few propagation delays (100 ns). Lower the frequency or use a faster CMOS part. The parts below are the typed values.', 'A phase too short to design.'],
  ['C settles at 1.7 V and never reaches the 3.33 V threshold: threshold-pin current plus capacitor leakage drop too much across the timing resistor. Use a smaller resistor with a larger capacitor, a CMOS 555 or a film capacitor.', 'It cannot oscillate (only this card shows).'],
  ['C never falls to the trigger level: RA is too small against the discharge switch resistance. Raise RA.', 'RA far too small.'],
  ['RA + RB = 10 MΩ is above the 3 MΩ limit set by the NE555 threshold current (up to 250 nA). Use a larger C with smaller resistors, or a CMOS 555 (pA pin currents).', 'Over the threshold-current limit.'],
  ['2 MHz is above the NE555 limit of 100 kHz. The delays add to every phase. Use the LMC555 (3 MHz).', 'Over the chip’s frequency.'],
  ['0.693 R C is +123.9 % off here (delays 100 ns, discharge switch 19 Ω). The results above include these.', 'The textbook formula is more than 2 % off.'],
  ['With the diode across RB, f moves −2.3 % over the supply range and drifts with the diode drop (−2 mV/°C), because C charges toward Vcc − Vd. …', 'Diode with a supply effect over 0.5 %.'],
  ['C = 100 pF is close to the pin and board capacitance (about 5 pF), which adds about 5 % to C. Use 1 nF or more with larger resistors.', 'C under 1 nF.'],
  ['X7R drifts up to ±15 % over temperature and loses capacitance with DC bias, and the timing follows it. Use C0G up to about 100 nF and PP film above.', 'X7R chosen.'],
  ['Aluminium electrolytics leak (spec …, doubling every 10 °C) and age. …', 'Electrolytic chosen.'],
  ['Tj … °C with this load. Drive the load through a transistor.', 'Chip over 105 °C.'],
])}
${verT([
  ['Frequency', 'Transient, freq of V(OUT) from the third period', '±1.5 %'],
  ['Duty', 'Transient, duty of V(OUT)', '±1 point'],
  ['Capacitor peak and valley', 'Not measured (the overshoot of the thresholds)', ''],
  ['Pulse width (monostable)', 'The duty of a period of five widths', '19.7 to 20.3 %'],
  ['Spread, Monte Carlo 99.7 %', 'Tolerance analysis: 100 Monte Carlo runs of R and C', 'The yield within the accuracy'],
])}
${btnT([
  ['Place circuit and run transient', 'The Simple circuit with the chip’s keys on U_555: <code>rdis</code> = Ron, <code>iq</code>, <code>tdelay</code> = the propagation delay, <code>ithr</code>, and for a CMOS chip <code>family: cmos</code> and its output resistance (' + ref('dev-ics#555 timer') + '). An electrolytic gets its leakage as <code>rleak</code>.'],
  ['Run tolerance analysis', 'The same with tol on RA, RB and C, the transient saved, and a Monte Carlo of 100 runs (seed 1). <i>Output frequency</i> within the accuracy: the Tolerance tab shows the yield. The chip’s own error and drift are not parts, and stay in the budget.'],
  ['Apply to selected R and C', 'Resistor 1 = RA (R), resistor 2 = RB, capacitor 1 = C.'],
])}
${linkT([['Frequency, Duty cycle, Pulse width', 'Frequency, Duty, Pulse width'], ['RA, RB, R, Timing capacitor C', 'RA, RB, R, C'], ['Mode, Duty (diode)', 'Mode, Duty network'], ['Supply', 'Vcc nominal']])}
${example('An NE555 at 1 kHz, and why it is marginal', ['Open the 555 timer and press <b>Advanced</b>: NE555, Design, 1 kHz, 60 %, ±10 %, E96, film C.', 'Open <b>Tolerance and drift</b>.'], 'Auto C is 68 nF, RA 4.32 kΩ and RB 8.45 kΩ: 995 Hz, duty 59.9 %, and 0.693 RC is 0.51 % off the exact value. The worst case is −9.2 % / +10.4 % (904 Hz to 1.1 kHz), just outside ±10 %, so <i>Worst case vs accuracy</i> is amber. The budget shows why: the capacitor’s 5 % is +5.26 %, the chip’s initial error +2.25 %, the resistors +1.01 %. The Monte Carlo spread is ±8.5 %. <b>Place circuit and run transient</b> passes at 979.8 to 1009.7 Hz.')}
${example('Past the chip’s limit', ['Type Frequency <code>2000000</code>.'], 'Auto C 100 pF, RA 1.02 kΩ, RB 1.1 kΩ. Three checks fail: 2 MHz against the NE555’s 100 kHz, a 201 ns phase against the 100 ns delay, and the textbook formula 123.9 % off. The warning names the LMC555 (3 MHz).')}
<p><b>Sources.</b> TI NE555 (SLFS022K), TLC555 (SLFS043K), LMC555 (SNAS558) and ICM7555 datasheets. The tests check the exact model against 0.693 RC and 1.1 RC, the threshold-current limit against TI’s 3.4 MΩ at 5 V and 10 MΩ at 15 V, design from a target, the diode’s supply effect, and the placed circuits against bspice within 1.5 to 2 %, including the 0.8.1 <code>tdelay</code>.</p>
`;

// the four chips' datasheet figures (adv/timer555/data.ts); * = assumed, not in the datasheet
const tbl_chips = () => `<table class="small"><thead><tr><th scope="col"></th><th scope="col">NE555</th><th scope="col">TLC555</th><th scope="col">LMC555</th><th scope="col">ICM7555</th></tr></thead><tbody>
<tr><td>Technology</td><td>bipolar</td><td>CMOS</td><td>CMOS</td><td>CMOS</td></tr>
<tr><td>Supply</td><td>4.5 to 16 V</td><td>2 to 15 V</td><td>1.5 to 15 V</td><td>2 to 18 V</td></tr>
<tr><td>Threshold current (max / typical)</td><td>250 nA / 30 nA</td><td>75 pA / 10 pA</td><td>10 pA</td><td>10 nA</td></tr>
<tr><td>Discharge Ron</td><td>19 Ω</td><td>6 Ω</td><td>30 Ω *</td><td>20 Ω *</td></tr>
<tr><td>Propagation delay</td><td>100 ns *</td><td>100 ns *</td><td>100 ns</td><td>100 ns *</td></tr>
<tr><td>Timing error (astable)</td><td>2.25 % typ *</td><td>1 % typ *</td><td>9 % max</td><td>2 % typ *</td></tr>
<tr><td>Drift</td><td>150 ppm/°C</td><td>75 ppm/°C *</td><td>75 ppm/°C</td><td>150 ppm/°C *</td></tr>
<tr><td>Supply sensitivity</td><td>0.3 %/V</td><td>0.1 %/V</td><td>0.3 %/V</td><td>0.3 %/V *</td></tr>
<tr><td>Max frequency</td><td>100 kHz</td><td>1.2 MHz</td><td>3 MHz</td><td>500 kHz</td></tr>
<tr><td>Supply current</td><td>3 mA</td><td>180 µA</td><td>150 µA</td><td>40 µA</td></tr>
<tr><td>Output resistance (high)</td><td>(bipolar drop)</td><td>200 Ω</td><td>150 Ω *</td><td>150 Ω *</td></tr>
<tr><td>Max discharge current</td><td>8 mA</td><td>10 mA</td><td>10 mA</td><td>10 mA</td></tr>
</tbody></table><p class="small">The chip presets. * marks a value the datasheet does not give: assumed. θJA is 125 °C/W for all four.</p>`;
