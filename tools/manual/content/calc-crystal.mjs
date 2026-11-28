// Crystal load capacitors and Reactance calculators (ui/src/calc/defs/crystal.ts, reactance.ts, adv/crystal/, adv/reactance/). Numbers from the model code (0.8.1).
import { k, ref, fig, example } from '../lib.mjs';
import { fieldT, choiceT, resT, msgT, btnT, tabT, checkT, verT, linkT, back } from './calc-kit.mjs';

export const calcCrystal = () => `
<p>The two load capacitors of a Pierce crystal oscillator, as on a microcontroller’s XIN and XOUT pins: the values that make the crystal run at its marked frequency, the frequency error they give, and whether the oscillator has gain enough to start. The Advanced view adds the negative resistance, the drive level, the start-up time and the whole frequency budget for UART, USB, Ethernet, BLE or an RTC, with presets for a 16 MHz AT-cut crystal and a 32.768 kHz tuning fork. Group Parts. Search words include crystal, xtal, load capacitor, oscillator, pierce, ppm, cl and quartz.</p>
${back()}
<h3>Simple: C1 = C2 for a CL</h3>
${fieldT([
  ['Crystal load capacitance CL', 'pF', '18', 'From the crystal datasheet. Reads a selected crystal’s cl.'],
  ['Stray capacitance', 'pF', '3', 'Pins, traces and the amplifier input. 2 to 5 pF is typical.'],
  ['C1 = C2', 'pF', '30 (solved)', 'The load capacitors, always the solved field.'],
  ['Frequency', 'kHz, MHz', '16 MHz', 'Reads a selected crystal’s freq.'],
  ['Tolerance', 'ppm', '20', 'Plus and minus, with the stability if the datasheet adds it.'],
  ['Shunt capacitance C0', 'pF', '3', ''],
  ['Motional capacitance C1 of the crystal', 'fF', '7', ''],
  ['ESR', 'Ω', '40', ''],
  ['Amplifier gm', 'µA/V, mA/V', '5 mA/V', 'From the MCU datasheet. The gain margin is gm over gm critical and must be 5 or more.'],
])}
<p>C1 = C2 = 2 (CL − Cstray), from CL = C1 C2 / (C1 + C2) + Cstray. The tolerance in hertz is f × ppm / 10⁶. The pulling is Cm / (2 (C0 + CL)²) per pF, and the critical transconductance gm<sub>crit</sub> = 4 ESR (2πf)² (C0 + CL)². With the nearest E12 capacitor, the frequency error is Cm/2 (1/(C0 + CL′) − 1/(C0 + CL)): a larger CL pulls the crystal below its marked frequency.</p>
${resT([
  ['C1 = C2', 'Exact (orange).'],
  ['Nearest E12, CL with it, Error with it', 'The standard value, the CL it gives, and the frequency error in ppm.'],
  ['Tolerance', '± Hz.'],
  ['Pulling', 'ppm per pF.'],
  ['gm critical, Gain margin, gm for margin 5', 'The margin is gm / gm<sub>crit</sub>.'],
])}
${msgT([
  ['The standard E12 capacitor puts the crystal 11.1 ppm below its marked frequency. Use two capacitors in parallel or tune on the board.', 'Error over 10 ppm.'],
  ['The stray capacitance is as large as the load capacitance, so no positive capacitor gives the wanted CL. Check the crystal CL and the board stray value (2 to 5 pF is usual).', 'C1 at or under 0.'],
  ['Load capacitors under about 5 pF are dominated by the pin and trace capacitance. Treat the result as a starting point and measure the stray capacitance.', 'C1 under 5 pF.'],
  ['Crystals with a CL under 6 pF are very sensitive to stray capacitance.', 'CL under 6 pF.'],
  ['The amplifier gm of 0.5 mA/V gives a gain margin of 1.5, below the 5 that AN2867 asks for. Use a crystal with a lower ESR or CL, or an amplifier with at least 1.64 mA/V.', 'Margin under 5.'],
  ['A CL above 32 pF is unusual and makes start-up harder because the amplifier needs more gain.', 'CL over 32 pF.'],
])}
<p>The drawing shows the crystal with C1 and C2 to ground and the CL formula. There is no placed circuit: the oscillator’s amplifier (a gate or transistor, its bias and drive resistor) is your choice. <b>Apply to the selected crystal and capacitors</b> (or <b>Apply to the selected load capacitors</b>) writes the nearest E12 value into each selected capacitor and CL into a selected crystal.</p>
${example('An 18 pF, 16 MHz crystal', ['Open the crystal calculator (type <code>crystal</code>): CL 18 pF, 3 pF stray, 16 MHz, ESR 40 Ω, gm 5 mA/V.'], 'C1 = C2 = 30 pF. The nearest E12 is 33 pF, which gives CL 19.5 pF and −11.1 ppm, so the amber warning suggests two capacitors in parallel. ±20 ppm is ±320 Hz, the pulling 7.94 ppm/pF, gm<sub>crit</sub> 0.713 mA/V and the gain margin 7.0 ×.')}
<h3>Advanced: margin, drive and budget</h3>
${fig('calc-adv-crystal', 'The crystal’s Advanced view in full screen: a 16 MHz AT-cut crystal with E12 load capacitors, the frequency error against the capacitors, the parts, the checks, the negative resistance against gm, the frequency against temperature, the budget, the Pierce oscillator and the standard values.')}
${choiceT([
  ['Crystal', '<b>MHz (AT-cut)</b>, 32.768 kHz', 'Loads a preset: 16 MHz, CL 18 pF, ESR 40 Ω, or a tuning fork with CL 12.5 pF, ESR 50 kΩ, C0 1.2 pF, 2.5 fF, 1 µW, gm 10 µA/V, an RTC target of 20 ppm.'],
  ['Load caps', '<b>Suggested</b>, Typed', 'Suggested: the nearest value of the series to 2 (CL − Cs), SOLVED.'],
])}
${tabT([
  ['Load capacitors', 'The load and stray checks.', 'Result, Frequency error vs load capacitors, Standard values.'],
  ['Oscillator margin and drive', 'The margin, negative resistance and drive checks.', 'Negative resistance vs amplifier gm, Pierce oscillator, Checks.'],
  ['Frequency budget', 'The budget check.', 'Frequency budget, Frequency vs temperature, Parts.'],
  ['Verify in simulation', 'None.', 'Calculator vs simulation.'],
])}
${fieldT([
  ['Frequency, CL, ESR max, C0, C1 motional, Drive max', 'MHz, pF, Ω, pF, fF, µW', 'from the preset', 'Group <i>Crystal (datasheet)</i>.'],
  ['Tolerance, Stability, Aging 1st yr, Life', '±ppm, ±ppm, ±ppm, years', '20, 20, 3, 10', 'The fork has no stability figure: its temperature parabola is used.'],
  ['Stray, Stray unsure, Cap tol.', 'pF, ±pF, ±%', '3, 1, 5', 'Group <i>Board and load capacitors</i>.'],
  ['C1, C2, Series', 'pF', 'SOLVED, <b>E12</b> or E24', ''],
  ['Amplifier gm, Rext, Vpp at XIN', 'mA/V, Ω, V', '5, 0, 1', 'Group <i>Oscillator</i>. gm from the MCU datasheet (or 5 × its Gm_crit_max). Vpp measured at XIN with a low-capacitance probe.'],
  ['Accuracy target', '', 'UART 2 %, USB FS, <b>Ethernet</b>, BLE, RTC 20 ppm', 'Sets the target: 20 000, 2500, 100, 50 or 20 ppm.'],
  ['T min, T max', '°C', '−20, 70', ''],
])}
<p><b>How it is worked out.</b> f(CL) = fs (1 + Cm / (2 (C0 + CL))), the relation of the engine’s crystal part. gm<sub>crit</sub> = 4 (ESR + Rext) (2πf)² (C0 + CL)², margin ≥ 5 (ST AN2867). The negative resistance follows Vittoz, Degrauwe and Bitz (IEEE JSSC 1988) with C0 and the pin capacitance, and equals AN2867 at small gm. The start-up time is the growth from noise to full amplitude at the net negative resistance. The drive is I = 2πf Vpp Ctot / 2√2 at XIN and DL = ESR I² (AN2867). The budget adds tolerance, stability (for the fork its parabola, −0.034 ppm/K² typical), aging × (1 + log<sub>10</sub> years), and the worst load error over the capacitor and stray tolerances.</p>
${resT([
  ['C1 = C2', 'The series value and the exact one.'],
  ['CL with them', 'Against what the crystal wants.'],
  ['Load error', 'ppm, and its range with the tolerances.'],
  ['Pulling', 'ppm/pF, negative: a larger CL lowers f.'],
  ['Gain margin', 'With gm<sub>crit</sub>. Amber under 5.'],
  ['Neg. resistance', 'In multiples of the ESR.'],
  ['Drive level', 'Against the maximum. Red over it.'],
  ['Start-up', 'Noise to full amplitude, an estimate, or <i>never</i>.'],
])}
<p>The <b>Parts</b> card gives the ESR the crystal may have for a margin of 5, the tolerance and stability it may have for the target (or <i>no crystal fits: TCXO</i>), the drive rating, C1 and C2 (C0G), Rext when the drive is too high, and the layout (short traces, ground guard, no signals under the crystal). <b>Standard values</b> lists the series values around the exact one with their CL, error and margin.</p>
${checkT([
  ['Gain margin gm / gm_crit', 'margin', '5 or more', '3 or more', 'Less: low'],
  ['Negative resistance vs ESR', '|Rn| · ESR + Rext', '5 × or more', '3 × or more', 'Less'],
  ['Best |Rn| any gm can give', 'the peak · ESR', '5 × or more', '3 × or more', 'Less'],
  ['Drive level', 'DL · crystal max', '1.25 × margin', 'Within it', 'Over'],
  ['Load capacitors vs stray', 'smaller of C1, C2', '6 pF or more', 'Less: the stray rules', ''],
  ['Load error (all tolerances)', 'ppm', 'Under a quarter of the target', 'Under half', 'More'],
  ['Frequency budget vs target', '± ppm · target', 'Within it', 'Up to 1.25 × it', 'Over'],
])}
${msgT([
  ['Gain margin 1.4 is below 5, so start-up over temperature and aging is uncertain. Use a crystal with ESR ≤ 40.9 Ω or a lower CL (4 pF gives margin 5), or a stronger drive setting.', 'Margin under 5.'],
  ['Drive level 437 µW is over the crystal’s 50 µW. It ages fast and can crack. Add Rext ≈ 995 Ω (the reactance of C2, AN2867), which gives a margin of 0.2, or lower the drive setting.', 'Over the drive limit.'],
  ['Worst-case budget ±138 ppm against the ±20 ppm target (the 32.768 kHz tuning fork loses up to 100 ppm at the temperature ends). 8.6 s/day. Calibrate in firmware or use a TCXO or a compensated RTC.', 'Over the target (an AT-cut crystal: use ±10 ppm / ±10 ppm or a TCXO).'],
  ['The E12 capacitors give CL 19.5 pF against 18 pF, −11.1 ppm. 30 pF is the exact value. Two capacitors in parallel or the next series get closer.', 'Load error over 5 ppm.'],
  ['gm_crit passes but the negative resistance with C0 and the pin capacitance is below 3 × ESR. Use a smaller CL.', 'The fuller model disagrees.'],
])}
${verT([
  ['Load error (loop resonance)', 'AC around the loaded frequency: the loop phase of the crystal with C1 and C2 (each with 2 Cs) and the AC source in the loop', '±6° at the calculated frequency'],
  ['Negative resistance, Start-up, Frequency spread', 'Calculator only', ''],
])}
${btnT([
  ['Place load circuit and run AC', 'V1 at the loaded frequency, X1 (freq, cl, esr, c0, cm), C1 and C2 with the stray, a 1 Ω sense resistor and 1 GΩ DC paths, IN and OUT, an AC sweep of ±300 ppm. <i>Loop phase at the loaded frequency</i> within ±6°. The amplifier, start-up and drive are not simulated.'],
  ['Apply to crystal and caps', 'C1 into the selected capacitors, CL into a selected crystal.'],
])}
${linkT([['CL, Stray capacitance, Frequency, ESR, C0, motional C1, Amplifier gm, Tolerance', 'The same fields of the Crystal, Board and Oscillator groups']])}
${example('A 16 MHz crystal for Ethernet', ['Open the crystal calculator and press <b>Advanced</b> (16 MHz preset, E12, Ethernet ±100 ppm).', 'Look at <b>Frequency budget</b>, then set <b>Crystal</b> to <b>32.768 kHz</b>.'], '33 pF gives CL 19.5 pF: −11.1 ppm (−23 to +3 ppm with the tolerances), margin 6.1 ×, |Rn| 243 Ω, drive 76.9 µW of 100 µW, start-up 1.93 ms. The budget is ±68.8 ppm (tolerance 20, stability 20, aging 6.0, load 22.8) against ±100: all checks pass. The tuning fork gets 22 pF, but its temperature parabola makes the budget ±138 ppm against the 20 ppm RTC target, 8.6 s/day: the budget check fails.')}
<p><b>Sources.</b> ST AN2867, NXP and Abracon application notes, Epson for the tuning fork, and Vittoz, Degrauwe and Bitz, IEEE JSSC 23(3) 1988. The tests check gm<sub>crit</sub> 713.1 µA/V for 16 MHz, 40 Ω, 3 pF and 18 pF, the exact load error (33 pF: −11.1 ppm), the Vittoz curve, the fork’s parabola and 0.0864 s/day per ppm, Rext, and the placed load circuit’s zero loop phase.</p>
`;

export const calcReactance = () => `
<p>The reactance of an inductor or a capacitor at a frequency, the part for a reactance, or the frequency where a part has it. The Advanced view uses the real part: a capacitor’s ESR, ESL and mounting inductance, its DC bias, parallel parts and their anti-resonance against a target impedance, or an inductor’s winding capacitance and loss. Group Circuit. Search words include reactance, xl, xc, impedance and admittance.</p>
${back()}
<h3>Simple: XL and XC</h3>
${choiceT([['Part', '<b>Inductor</b>, Capacitor', '']])}
${fieldT([
  ['Frequency', 'Hz, kHz, MHz', '1 MHz', 'SOLVE.'],
  ['Inductance', 'nH, µH, mH', '10 µH', 'SOLVE. Reads a selected inductor.'],
  ['Capacitance', 'pF, nF, µF', '100 nF', 'SOLVE. Reads a selected capacitor.'],
  ['Reactance', 'Ω, kΩ, MΩ', '62.83 Ω (solved)', 'SOLVE, solved when the calculator opens.'],
])}
<p>XL = 2πfL, XC = 1 / 2πfC, and their inverses for the part and the frequency.</p>
${resT([['Reactance XL (or XC)', 'Orange.'], ['Frequency, Inductance (or Capacitance)', ''], ['Admittance', '1/X in siemens.']])}
<p>A note says that an inductor’s reactance doubles each time the frequency doubles, and a capacitor’s halves. The plot <b>Reactance against frequency</b> runs two decades each way, and the sketch shows the check circuit: a resistor equal to X in front of the part.</p>
${btnT([
  ['Place the check and run AC analysis', 'V1, R1 = X in series, L1 or C1 to ground, an AC sweep. Where the reactance equals R the output is 3.01 dB down: <i>Reactance check gain</i> within ±0.05 dB of −3.01 dB and <i>Reactance check phase</i> within ±0.5° of +45° (inductor) or −45° (capacitor).'],
  ['Apply to selected part', 'L or C into the selected part.'],
])}
${example('10 µH and 100 nF at 1 MHz', ['Open Reactance (type <code>reactance</code>): inductor, 1 MHz, 10 µH.', 'Switch Part to Capacitor, 100 nF.'], 'XL 62.8 Ω (15.9 mS). XC 1.59 Ω (628 mS). The placed check reads −3.01 dB and ±45° at 1 MHz.')}
<h3>Advanced: the real part</h3>
${fig('calc-adv-reactance', 'Reactance, Advanced, in full screen: a 10 µH inductor at 1 MHz with its self-resonance, the impedance against frequency, the apparent value, Q, the checks, the table at each decade and the inductor model.')}
${choiceT([
  ['Part', 'Capacitor, <b>Inductor</b>', ''],
  ['Find', '<b>Reactance at f</b>, C (L) for a reactance, f for a reactance', 'The found value is SOLVED.'],
])}
${tabT([
  ['Impedance', 'The SRF and real-vs-ideal checks.', 'Result, Impedance vs frequency, Part behaviour.'],
  ['Real part: value and Q', 'The apparent value, DC bias and Q checks.', 'Apparent value vs frequency, Q vs frequency, Checks, At each decade.'],
  ['Parallel parts', 'The target and anti-resonance checks.', 'Parallel capacitors and the target, ESL by case (inductor: Inductor model).'],
  ['Verify in simulation', 'None.', 'Calculator vs simulation.'],
])}
${fieldT([
  ['Frequency, C or L, Reactance', 'MHz, nF or µH, Ω', '1, 100 or 10, 1.5915', 'Group <i>Part and frequency</i>.'],
  ['Case (sets the ESL)', '', '0402, <b>0603</b>, 0805, 1206, Radial', 'Group <i>Real capacitor</i>. Typical ESL from vendor impedance data: 0402 0.4 nH, 0603 0.6 nH, 0805 0.8 nH, 1206 1.1 nH, radial 5 nH.'],
  ['ESR, ESL, Mounting L', 'mΩ, nH, nH', '20, 0.6, 0.5', 'The mounting (pads, vias, trace) is often larger than the part’s ESL.'],
  ['In parallel, Rated, DC bias', '×, V, V', '1, 16, 3.3', ''],
  ['Dielectric', '', 'C0G, <b>X7R</b>', 'X7R loses capacitance with DC bias.'],
  ['DCR, SRF, Rp at SRF', 'Ω, MHz, kΩ', '0.1, 30, 20', 'Group <i>Real inductor</i>. Rp sets the height of the peak at the SRF.'],
  ['Second capacitor', '', 'None, <b>Add a second value</b>', 'Group <i>Second capacitor and target</i>: C2 1 nF, ESR 150 mΩ, ESL 0.4 nH, Target |Z| 2 Ω.'],
])}
<p><b>How it is worked out.</b> A real capacitor is ESR + jω(ESL + mounting) + 1/(jωC<sub>eff</sub>), with C<sub>eff</sub> after the DC bias and n parts in parallel (ESL/n, ESR/n), SRF = 1 / 2π√(ESL C). A real inductor is (DCR + jωL) ∥ 1/(jωCp) ∥ Rp, Cp = 1 / (L (2π SRF)²). The apparent value is what a meter at f reads: C = −1/(ω Im Z), L = Im Z / ω. Two capacitors in parallel make an anti-resonance between their SRFs, where the larger one is already inductive.</p>
${resT([
  ['Ideal XC or XL', 'At f.'],
  ['Real |Z|', 'With its phase.'],
  ['Self-resonance', 'With the ESL (with mounting) or Cp.'],
  ['Apparent C or L', 'As % of one part’s marked value, or <i>turned</i> past the SRF.'],
  ['C or L, Frequency', 'Solved, or as entered (with C after DC bias).'],
  ['Usable to', 'Where the apparent value is 10 % off.'],
  ['Q at f', '|Im Z| / Re Z.'],
])}
${checkT([
  ['Frequency vs the part’s SRF', 'f · SRF', 'Under 0.3 × SRF', 'Under the SRF', 'Past it: inductive or capacitive'],
  ['Apparent value at f', '% of marked', 'Within ±10 %', 'Within ±30 %', 'More'],
  ['|Z| real vs ideal at f', '%', 'Within 10 %', 'Within 33 %', 'More'],
  ['C left at the DC bias', 'X7R: %', '80 % or more', '50 % or more', 'Less'],
  ['|Z| at f vs target', 'capacitor', 'Within the target', 'Up to 1.43 × it', 'More'],
  ['Anti-resonance peak', 'peak · target', 'Within it', 'Up to 2 × it', 'More'],
  ['Q at f', '(information)', '', '', ''],
])}
${msgT([
  ['At 100 MHz the capacitor is above its self-resonance (24.9 MHz) and acts as an inductor of 1.1 nH. A smaller case, a smaller value or more parts in parallel (ESL / n) raise the SRF.', 'f past the SRF (an inductor: <i>acts as a capacitor of 2.81 pF. Use a part with a higher SRF</i>).'],
  ['At … the part is … off its marked value because the ESL cancels part of the reactance near the SRF (…). The ideal formula holds below ….', 'Between 0.3 × and 1 × the SRF.'],
  ['12 V DC bias leaves 37 % of the 100 nF (0603 X7R 16 V), 37.2 nF effective. Use a higher voltage rating or a larger case.', 'Less than 80 % left.'],
  ['Anti-resonance at 113 MHz: 3.53 Ω, 1.8 × the target. Between the two SRFs the large capacitor is inductive and the small one capacitive. Add a middle value (10 nF), more of the same value or lower-ESL parts. Some ESR damps the peak.', 'The peak is over the target.'],
])}
${verT([
  ['|Z| at f (dB re 1 Ω)', 'AC: a 1 A AC current into the part, so the gain in dB is 20 log |Z|', '±0.3 dB'],
  ['Phase of Z at f', 'AC, the same', '±3°'],
  ['Self-resonance, Anti-resonance peak', 'Read from the AC plot', ''],
])}
${btnT([
  ['Place circuit and run AC', 'I1 (1 A AC) into each part: a capacitor with its mounting inductor LM1, C1 with C<sub>eff</sub>, esr and esl, the second capacitor beside it, or L1 with dcr, srf and rp, a 1 GΩ DC path, OUT probed, 200 points per decade.'],
  ['Apply to selected part', 'C or L into the selected part.'],
])}
${linkT([['Part, Frequency, Inductance or Capacitance, Reactance', 'Part, Frequency, L or C, Reactance']])}
${example('A 100 nF decoupling capacitor and a 1 nF beside it', ['Press <b>Advanced</b>, set Part to <b>Capacitor</b>: 100 nF 0603 X7R 16 V at 3.3 V, with a 1 nF second capacitor and a 2 Ω target.'], 'C after DC bias is 87.5 nF. At 1 MHz |Z| is 1.81 Ω (ideal 1.59 Ω), and the part self-resonates at 16.2 MHz with 1.1 nH including mounting, so it reads 87.8 nF (−12 %, amber). The pair anti-resonates at 113 MHz with 3.53 Ω, 1.8 × the target: the warning suggests a 10 nF middle value. At 100 MHz with 12 V on it the capacitor is an inductor and holds 37 % of its value: both checks fail.')}
<p><b>Sources.</b> Ideal reactance. Murata, KEMET and TDK impedance data (SimSurfing, K-SIM, SEAT) for the ESL by case and the anti-resonance, and Novak on power distribution networks. The tests check XL, XC, a 100 nF 0603 X7R at 3.3 V self-resonating at 16.2 MHz, the 112.5 MHz anti-resonance of 100 nF and 1 nF, and the placed parts’ |Z| and phase against bspice.</p>
`;
