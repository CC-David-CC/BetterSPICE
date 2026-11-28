// Filter and attenuator pad calculators (ui/src/calc/defs/filter.ts, atten.ts, adv/filter/, adv/atten/). Numbers from the model code (0.8.1).
import { k, bullets, ref, fig, example } from '../lib.mjs';
import { fieldT, choiceT, resT, msgT, btnT, tabT, checkT, verT, linkT, back } from './calc-kit.mjs';

export const calcFilter = () => `
<p>The Simple view designs passive filters: an RC or RL section, or an LC ladder (Pi or T) of order 2 to 7 between a source and a load of the line impedance. The Advanced view designs active filters: unity-gain Sallen-Key or multiple-feedback (MFB) sections of order 1 to 8, Butterworth, Bessel or Chebyshev, with standard parts, a real op-amp, the step, the group delay and the tolerance. Group Circuit. Search words include filter, low pass, high pass, rc, rl, lc, butterworth, chebyshev, cutoff, bode, pi, t and ladder.</p>
${back()}
<h3>Simple: passive filters</h3>
<p>The picture of the window in ${ref('calculators#The window')} shows this view with the RC low pass.</p>
${choiceT([
  ['Pass', '<b>Low pass</b>, High pass', ''],
  ['Configuration', '<b>RC</b>, RL, LC Pi, LC T', 'RC low pass is R in series, C to ground (high pass: C in series, R to ground). RL low pass is L in series, R to ground (high pass: R in series, L to ground). A Pi ladder starts with a shunt part, a T ladder with a series part.'],
  ['Response', '<b>Butterworth</b>, Chebyshev 0.5 dB', 'Ladders only.'],
  ['Order', '2 to 7, <b>3</b>', 'Ladders only.'],
  ['Part values', '<b>Exact</b>, Nearest E12, Nearest E24', 'Ladders only. Each part rounded to the nearest of the series.'],
])}
${fieldT([
  ['Resistance', 'Ω, kΩ, MΩ', '22 Ω', 'RC and RL. SOLVE. Reads a selected resistor.'],
  ['Capacitance', 'pF, nF, µF', '10 nF', 'RC. SOLVE. Reads a selected capacitor.'],
  ['Inductance', 'nH, µH, mH', '10 µH', 'RL. SOLVE. Reads a selected inductor.'],
  ['−3 dB cutoff frequency', 'Hz, kHz, MHz', '723.4 kHz (solved)', 'RC and RL. SOLVE, solved when the calculator opens.'],
  ['Cutoff frequency', 'Hz, kHz, MHz', '10 MHz', 'Ladders.'],
  ['Line impedance', 'Ω', '50', 'Ladders: the source and load resistance.'],
])}
<p>The formulas: RC fc = 1 / (2πRC), RL fc = R / (2πL), and their inverses for the solved part. A ladder uses the prototype values g<sub>k</sub> (shown under the formula, <i>g = 1.0000, 2.0000, 1.0000</i>): low pass C<sub>k</sub> = g<sub>k</sub> / (2π fc Z0) and L<sub>k</sub> = g<sub>k</sub> Z0 / (2π fc), high pass C<sub>k</sub> = 1 / (2π fc Z0 g<sub>k</sub>) and L<sub>k</sub> = Z0 / (2π fc g<sub>k</sub>). The load is Z0 g<sub>n+1</sub> after a shunt part and Z0 / g<sub>n+1</sub> after a series one.</p>
${resT([
  ['Cutoff (design)', 'The cutoff of the fields (orange).'],
  ['−3 dB measured', 'The −3 dB point of the parts as shown, found on the AC response the way the AC analysis works it out (a two-port product of the parts, bisected from a passband point at fc/100 for a low pass or 100 fc for a high pass). With E12 or E24 values it moves from the design.'],
  ['Time constant, Rolloff', 'RC and RL: RC or L/R, and 20 dB/dec.'],
  ['Rolloff, Load', 'Ladders: 20 dB/dec per part, and the load resistance.'],
])}
<p>Ladders also show the table <b>Part values</b> (Part, Where, Value: RS, each part as shunt or series, RL). The <b>Response</b> plot runs from fc/100 to 100 fc (floor −50 dB, or −80 dB for more than two parts), normalised to the passband, with markers at fc and at the measured −3 dB point when they differ by more than 1 %.</p>
${msgT([
  ['The cutoff of a Chebyshev filter is the edge of its 0.5 dB ripple band. The gain is 3 dB down at 11.3 MHz.', 'A Chebyshev ladder (a note).'],
  ['An even-order Chebyshev filter needs a load of 99.2 Ω for the response shown.', 'Even order (a note).'],
  ['With E12 values the −3 dB point moves 1.8 % from the exact design.', 'E12 or E24 values (a note).'],
  ['Enter positive values to get a cutoff.', 'A zero or negative part.'],
])}
${btnT([
  ['Place as circuit', 'V1 (sine, 1 V at fc), the filter with RS and RL for a ladder, probes IN and OUT.'],
  ['Place and run AC analysis', 'The same and an AC sweep of V1 at 100 points per decade (200 above three parts) from the passband point to where the response is about 100 dB down. Measurements: a low pass gets <i>Filter -3 dB</i> (bw3db of V(OUT)) within ±1 % of the measured −3 dB point, a high pass <i>Filter gain at -3 dB point</i>, and both <i>Filter passband gain</i> within ±0.1 dB.'],
  ['Apply to selected parts', 'With one selected part of each kind the filter needs: their r, l and c.'],
])}
${example('An RC low pass and a third-order ladder', ['Open the filter calculator: RC low pass, 22 Ω, 10 nF.', 'Set <b>Configuration</b> to <b>LC Pi</b>: Butterworth, order 3, 10 MHz, 50 Ω, Exact.'], 'RC: cutoff 723 kHz (−3 dB measured 724 kHz), time constant 220 ns. Pi: g = 1, 2, 1, so RS 50 Ω, C1 318 pF to ground, L1 1.59 µH in series, C2 318 pF to ground, RL 50 Ω, 60 dB/dec. <b>Place and run AC analysis</b> passes: the passband sits at −6.02 dB because the matched source halves the voltage.')}
<h3>Advanced: active filters</h3>
${fig('calc-adv-filter', 'The filter’s Advanced view in full screen: a fourth-order Butterworth low pass at 1 kHz in two Sallen-Key sections, with the response, the bill of materials, the sections, the group delay, the step response, the tolerance and the order each family needs.')}
${choiceT([
  ['Pass', '<b>Low pass</b>, High pass', 'Also moves Stop at: at or below fc/3 for a high pass, at or above 3 fc for a low pass.'],
  ['Build', '<b>Sallen-Key</b>, MFB', 'Unity-gain Sallen-Key, or multiple feedback (inverting, with gain).'],
  ['Response', '<b>Butterworth</b>, Bessel, Chebyshev', 'Bessel normalised to −3 dB at the cutoff. Chebyshev with any ripple.'],
])}
${tabT([
  ['Design', 'The worst check.', 'Result (tiles and the section blocks), Response, Bill of materials, Checks.'],
  ['Sections', 'Green when the op-amp’s GBW covers the worst section, else amber.', 'Sections, Tolerance per section, Order vs stopband.'],
  ['Delay and step', 'None.', 'Group delay, Step response.'],
  ['Tolerance', 'Green when the −3 dB spread is under 3 %, else amber.', 'Tolerance, passband edge, Tolerance per section.'],
  ['Verify in simulation', 'None.', 'Calculator vs simulation.'],
])}
${fieldT([
  ['Order', '', '1 to 8, <b>4</b>', 'Group <i>Specification</i>. Its badge says <i>Met</i> (green) or <i>Not met</i> (red) for the stopband.'],
  ['Cutoff', 'kHz', '1', ''],
  ['Stop at, Attenuation', 'kHz, dB', '3, 30', 'The attenuation needed at the stop frequency.'],
  ['Ripple, Cutoff at', 'dB', '0.5, <b>Ripple edge</b> or −3 dB', 'Chebyshev only.'],
  ['Gain', 'V/V', '1', 'MFB only: the passband gain, put on the first second-order section.'],
  ['Input peak', 'V', '1', 'For the slew rate and the internal peak.'],
  ['R about', 'kΩ', '10', 'Group <i>Parts</i>: the impedance level the capacitors are scaled to.'],
  ['R tol, C tol', '±%', '1, 5', ''],
  ['Resistor series, Capacitor series', '', '<b>E96</b> (or E24), <b>E12</b> (or E6, E24)', ''],
  ['Monte Carlo distribution', '', '<b>Normal</b>, Uniform', ''],
  ['GBW, Aol, Slew rate, Ro open loop', 'MHz, dB, V/µs, Ω', '1, 100, 0.5, 50', 'Group <i>Op-amp</i>. Its badge says the GBW needed, green when the part has it.'],
])}
<p><b>How it is worked out.</b> The prototype poles come from Williams and Taylor (Bessel from the reverse Bessel polynomial). The sections run in rising Q, first-order first. The capacitors are picked first from their series, then the resistors from the section equations of TI SLOA024 and SLOA049 and rounded to theirs, and f0, Q and gain are worked out again from the rounded parts. The section types: Sallen-Key LP, MFB LP, Sallen-Key HP, MFB HP, and for a first-order section RC + buffer, CR + buffer, Inverting RC or Inverting CR. With the real op-amp (GBW, Aol, Ro) the whole chain is solved by nodal analysis, so each section loads the one before it. The GBW a section needs is the lowest that keeps it within 0.2 dB of its ideal response from f0/10 to 2 f0. The step is integrated with fourth-order Runge-Kutta on ideal sections. The Monte Carlo runs 160 builds for the band and the histograms.</p>
${resT([
  ['Op-amps', 'How many, with the order and the build.'],
  ['−3 dB, parts', 'The cutoff of the rounded parts and how far from the design.'],
  ['At 3 kHz', 'The attenuation at the stop frequency against the need. Red when not met.'],
  ['GBW needed', 'For the worst section, and what the op-amp has. Amber when it is short.'],
  ['Delay, DC (low pass) or Ripple (high pass)', 'The group delay at DC, or the rise above unity.'],
  ['Overshoot', 'Of the step, and the time to settle to 1 %.'],
  ['−3 dB spread', 'From the Monte Carlo of the part tolerances. Amber above 8 %.'],
  ['Passband gain', 'The product of the section gains.'],
])}
<p>Under the tiles a block per section shows its order, f0 and Q (amber when its GBW is short). The <b>Bill of materials</b> lists each section’s R and C values, the resistor and capacitor kind (thin film, C0G or film), and the op-amps with the GBW and slew rate to look for, with <b>Copy BOM</b>. <b>Sections</b> is a table of f0, Q and K designed and as built with the GBW each needs and its peak. <b>Tolerance per section</b> gives the f0 and Q spread and the sensitivities (S(Q, x) = (ΔQ/Q) / (Δx/x)). <b>Order vs stopband</b> gives the order each family needs for the attenuation and what the present order gives.</p>
${checkT([
  ['Stopband at 3 kHz', 'dB · need', 'Reached', 'Within 10 %', 'Less: the order needed is named'],
  ['−3 dB, standard parts', 'frequency · design', 'Within 2 %', 'Within 5 %', 'More'],
  ['Op-amp GBW, worst section', 'GBW · need', 'GBW ≥ need', 'Half the need or more', 'Less'],
  ['−3 dB, real op-amp', 'nodal, real GBW', 'Within 2 % of the parts', 'Within 5 %', 'More'],
  ['Slew rate', 'SR · 2π f0 Vpk × peak gain', '1.5 × or more', '1 × to 1.5 ×', 'Less'],
  ['Internal peak', 'dB above the passband', 'Under 3 dB', 'Under 6 dB', 'More'],
  ['Resistor range', 'min … max · 1 kΩ to 1 MΩ', 'Inside', 'Outside', ''],
  ['Capacitor range', 'min … max · C0G up to about 100 nF', '100 pF to 100 nF', 'Outside', ''],
  ['−3 dB spread', '± % · R and C tolerance, 160 runs', 'Under 3 %', 'Under 8 %', 'More'],
  ['Highest section Q', 'Q', 'Under 3', 'Under 8', 'More'],
])}
${msgT([
  ['28.4 dB at 3 kHz, 30 dB required. Order needed: Bessel 6, Butterworth 4, Chebyshev 0.5 dB 3.', 'The stopband is not met.'],
  ['Section 2 (f0 4.68 kHz, Q 1.71) needs GBW ≥ 837 kHz to stay within 0.2 dB. With 100 kHz its response shifts. Use a faster op-amp.', 'A section’s GBW is short.'],
  ['Above about 50 kHz the op-amp roll-off cuts the high pass. The response is a band pass.', 'A Sallen-Key high pass with GBW under 100 × fc.'],
  ['Sallen-Key sections are unity gain (lowest sensitivity). For gain, add a stage or use MFB.', 'Gain other than 1 with Sallen-Key.'],
  ['Even-order Chebyshev with unity DC gain: the passband rises to +0.5 dB.', 'An even-order Chebyshev.'],
  ['A section output peaks … dB above the passband. A 1 V input reaches … inside the chain. Check it against the op-amp swing.', 'An internal peak over 3 dB.'],
])}
${verT([
  ['−3 dB point', 'AC: bw3db of V(OUT) (low pass), or the gain at the −3 dB frequency (high pass)', '±1 %, or ±0.15 dB'],
  ['Passband gain', 'AC: gain at fc/100 (low pass) or 100 fc', '±0.1 dB'],
  ['Stopband', 'AC: gain at the stop frequency', '±0.5 dB'],
  ['Step overshoot, Settling to 1 %', 'Transient with a 1 V step (low pass)', '±1 point, ±5 %'],
  ['Step undershoot', 'Transient, the extreme of V(OUT) after the edge (high pass)', '±3 % of the gain'],
  ['−3 dB spread', 'Monte Carlo: 200 AC runs with tol on every R and C', 'Inside the calculator’s band'],
])}
${btnT([
  ['Place and run AC', 'Source V_FL, each section an op-amp with the typed GBW, Aol and Ro and its R and C (R1_1, C2_2, U_1 …), IN and OUT probed, and an AC sweep at 100 points per decade.'],
  ['Place and run step', 'The same chain with a 1 V step and a transient.'],
  ['Place and run Monte Carlo', 'tol and the distribution on every R and C, then a Monte Carlo of 200 AC runs (seed 1).'],
  ['Place circuit', 'The chain only.'],
])}
<p>The group delay and the sensitivities stay calculator only. The simulated chain uses the typed op-amp, the calculator’s step uses ideal ones.</p>
${linkT([['−3 dB cutoff frequency, or Cutoff frequency', 'Cutoff'], ['Pass', 'Pass'], ['Response (Butterworth, Chebyshev)', 'Response']])}
${example('A fourth-order Butterworth low pass', ['Open the filter calculator and press <b>Advanced</b>: low pass, Sallen-Key, Butterworth, order 4, 1 kHz, stop 3 kHz at 30 dB, GBW 1 MHz.', 'Look at the <b>Sections</b> tab.'], 'Two sections at 1 kHz: Q 0.541 with 11.3 kΩ, 8.25 kΩ, 18 nF, 15 nF (needs 35 kHz GBW), and Q 1.307 with 15.4 kΩ, 6.19 kΩ, 47 nF, 5.6 nF (needs 214 kHz). The tiles: −3 dB at 1.01 kHz (+0.5 %), −38.0 dB at 3 kHz, delay 415 µs, overshoot 10.8 % (1 % in 1.65 ms), spread ±4.6 % (amber: C at 5 %). Bessel would need order 6 for the 30 dB, Chebyshev 0.5 dB order 3.')}
${example('An op-amp that is too slow', ['Set high pass, Chebyshev, order 3, cutoff 5 kHz, stop 1 kHz, GBW 0.1 MHz and Gain 2.'], 'The check <i>Op-amp GBW, worst section</i> fails at 0.1 ×: section 2 needs 837 kHz. The warnings say the high pass becomes a band pass above about 50 kHz, and that Sallen-Key sections are unity gain.')}
<p><b>Sources.</b> Matthaei, Young and Jones, <i>Microwave Filters</i> (1964), for the ladder prototypes. Williams and Taylor and TI SLOA024 and SLOA049 for the active sections. The tests check the Q and frequency factors against the SLOA049 tables, the order for 30 dB against the closed forms, the GBW need against about 100 Q³ f0, and the placed chains against bspice’s AC, step and Monte Carlo runs.</p>
`;

export const calcAtten = () => `
<p>Resistive pads that lose a set number of decibels while matching the impedance on both sides: to tame a hot signal, isolate a mixer or a cable, or match 75 Ω to 50 Ω. The Simple view gives symmetric Pi and T pads. The Advanced view adds the bridged T and the minimum-loss L pad, unequal ports, the power in each resistor, the tolerance and the package parasitics. Group Circuit. Search words include attenuator, pad, pi pad, t pad, db, matched and 50 ohm.</p>
${back()}
<h3>Simple: Pi and T pads</h3>
${choiceT([
  ['Pad', '<b>Pi pad</b>, T pad', ''],
  ['Part values', 'Exact, Nearest E12, <b>Nearest E24</b>, Nearest E96', 'Rounded to the nearest of the series.'],
])}
${fieldT([['Attenuation', 'dB', '10', ''], ['Impedance', 'Ω, kΩ', '50', 'Source and load.']])}
<p>With K = 10<sup>dB/20</sup>: Pi R1 = R3 = Z (K + 1) / (K − 1) to ground and R2 = Z (K² − 1) / 2K in series. T R1 = R3 = Z (K − 1) / (K + 1) in series and R2 = 2ZK / (K² − 1) to ground.</p>
${resT([
  ['R1, R3 and R2', 'Rounded to the series (orange).'],
  ['Attenuation', 'What the rounded pad gives between Z and Z.'],
  ['Error', 'Attenuation given minus asked.'],
  ['Input impedance', 'Of the rounded pad with Z at the other end.'],
])}
<p>A table <b>By series</b> compares Exact, E12, E24 and E96 (values, attenuation, error, input Z). <i>"Enter an attenuation above 0 dB."</i> shows at 0 dB or less.</p>
${btnT([
  ['Place and run AC analysis', 'V1 (1 V, 1 kHz), RS = Z, the pad, RL = Z, IN and OUT probed, an AC sweep 10 Hz to 1 MHz. Measurement <i>Pad gain at 1 kHz</i> within ±0.02 dB of −(attenuation + 6.02 dB): the matched source halves the voltage.'],
  ['Place as circuit', 'The same with no analysis.'],
  ['Apply to selected resistors', 'With three resistors selected: R1, R2, R3.'],
])}
${example('A 10 dB, 50 Ω Pi pad', ['Open the attenuator pads: Pi, 10 dB, 50 Ω, E24.', 'Press <b>Place and run AC analysis</b>.'], 'R1 = R3 = 100 Ω and R2 = 68 Ω (exact 96.2 Ω and 71.2 Ω). They give 9.63 dB, an error of −0.37 dB, and 50.33 Ω in. OUT reads 15.65 dB below the source and the measurement passes.')}
<h3>Advanced: four pads and their limits</h3>
${fig('calc-adv-atten', 'The attenuator pads’ Advanced view in full screen: a 10 dB Pi pad in E24 values with its match, the power per resistor, the spread, the response with parasitics and the checks.')}
${choiceT([['Pad', '<b>Pi</b>, T, Bridged T, Minimum-loss L', 'The L pad matches two impedances with the least loss: with equal ports it sets 75 Ω and 50 Ω.']])}
${tabT([
  ['Design', 'The worst check.', 'Result, Circuit, Parts, Values by series.'],
  ['Power', 'Green when every resistor’s need fits its package, else amber.', 'Power per resistor, Checks.'],
  ['Match and tolerance', 'Green when the worst return loss of the Monte Carlo is 20 dB or more.', 'Input match vs load match, Attenuation spread, Values by series, Error across settings.'],
  ['Frequency', 'Amber when the response drifts below the top frequency.', 'Response with parasitics.'],
  ['Verify in simulation', 'None.', 'Calculator vs simulation.'],
])}
<p>When the pad cannot be built only Design shows, with a red dot and the reason.</p>
${fieldT([
  ['Attenuation (Loss for the L pad, SOLVED)', 'dB', '10', 'Group <i>Pad</i>. Its badge says <i>OK</i> or <i>Cannot be built</i>.'],
  ['Port 1 Z, Port 2 Z', 'Ω', '50, 50', 'The bridged T uses port 1 for both.'],
  ['Values', '', 'Exact, E12, <b>E24</b>, E96', ''],
  ['Tolerance', '±%', '1', ''],
  ['Input power', 'dBm', '17', 'Group <i>Power</i>: the source’s available power into a matched pad.'],
  ['Margin', '×', '2', 'On each resistor’s worst power.'],
  ['Package', '', '0402, <b>0603</b>, 0805, 1206, 2010, 2512', 'Rating at 70 °C, ESL and Cp: 0402 63 mW, 0.4 nH, 0.03 pF … 2512 1 W, 1.5 nH, 0.2 pF.'],
  ['Up to', 'GHz', '6', 'Group <i>Frequency</i>: the top frequency.'],
  ['ESL each, Cp each', 'nH, pF', '0.5, 0.05', 'Typical package values. Enter datasheet values where known.'],
  ['Monte Carlo distribution', '', '<b>Normal</b>, Uniform', ''],
])}
<p><b>How it is worked out.</b> Exact values from the pad’s Z-parameters (Z11 = Z1 (1 + A²) / (1 − A²), Z22 likewise, Z21 = 2A √(Z1 Z2) / (1 − A²), A = 1/K): T R1 = Z11 − Z21, R2 = Z21, R3 = Z22 − Z21, and Pi from their dual. Bridged T: R1 = R2 = Z, R3 = Z / (K − 1), R4 = Z (K − 1). Minimum-loss L: Rseries = √(Zh (Zh − Zl)) on the high side, Rshunt = Zl √(Zh / (Zh − Zl)), loss 20 log(√ρ + √(ρ − 1)) with ρ = Zh/Zl. The rounded pad is then solved by nodal analysis for the attenuation, the return loss at both ports, the power in each resistor for a matched, open, shorted and reversed load, the response with ESL and Cp, and a Monte Carlo of 2000 draws.</p>
${resT([
  ['Attenuation', 'Of the standard-value pad, and the difference from what was asked.'],
  ['Return loss', 'Port 1 and port 2 (capped at 99 dB).'],
  ['Zin', 'And Zout.'],
  ['Spread', 'The worst attenuation change of the Monte Carlo, and the worst return loss.'],
  ['Power in, Out, matched', 'dBm and W.'],
  ['Hottest R', 'The worst-case power of the hottest resistor. Amber when one needs more than its package.'],
  ['Flat to', 'The frequency where the attenuation moves 0.5 dB or the return loss drops below 20 dB, or <i>> 6 GHz</i>.'],
])}
<p>Under the tiles: the exact pad values, the voltage ratio, the isolation (a 10 dB return-loss load shows 10 dB plus twice the pad’s loss at port 1) and the noise figure (equal to the loss at 290 K). <b>Power per resistor</b> is a table of the four load cases with the hottest marked and the package each needs.</p>
${checkT([
  ['Realisable', 'yes or no · the minimum loss', 'Yes', '', 'Negative resistors'],
  ['Attenuation, standard parts', 'dB · asked', 'Within 0.1 dB', 'Within 0.5 dB', 'More'],
  ['Return loss, port 1 and port 2', 'dB, with VSWR', '30 dB or more', '20 dB or more', 'Less'],
  ['Return loss, tolerance', 'worst of 2000 runs', '26 dB or more', '20 dB or more', 'Less'],
  ['Attenuation spread', '± dB', 'Under 0.1 dB', 'Under 0.3 dB', 'More'],
  ['R1 shunt (in) power, and each resistor', 'worst W · rating × margin', 'Within the rating with the margin', 'Within the rating', 'Over: the package needed'],
  ['Flat to', 'frequency · ESL, Cp', 'Flat to the top', 'Breaks above a third of it', 'Lower'],
])}
${msgT([
  ['Minimum loss between 50 Ω and 200 Ω is 11.44 dB. 3 dB needs negative resistors. Set 11.44 dB or more, or use the minimum-loss L pad.', 'Unequal ports and too little loss.'],
  ['A minimum-loss L pad needs unequal port impedances. Use Pi, T or bridged T.', 'L pad with equal ports.'],
  ['R1, R2, R3 exceed the 0402 rating: 619 mW (> 2512 with ×2 margin), … Worst case: load open.', 'A resistor over its package.'],
  ['Above 4.36 GHz the 0603 ESL and Cp shift the attenuation and the match. Use a smaller package or thin-film RF resistors.', 'Not flat to the top frequency.'],
  ['Bridged T is symmetric. Both ports use the port 1 impedance.', 'Bridged T with unequal ports.'],
])}
${verT([
  ['Gain of V(OUT) at 1 kHz', 'AC with a Z1 source and a Z2 load', '±0.02 dB'],
  ['Input match', 'AC, gain of V(IN) = 20 log |Zin / (Z1 + Zin)|', '±0.05 dB'],
  ['Gain of V(OUT) at the top frequency', 'AC to the top frequency with esl and cp on each pad resistor', '±0.05 dB'],
  ['Gain of V(OUT), worst case', 'Worst-case AC with tol on each pad resistor', 'Every corner inside'],
  ['Power per resistor', 'Calculator only (V²/R of the node voltages the AC run checks)', ''],
])}
${btnT([
  ['Place and run AC', 'V_PAD behind RS = Z1, the pad, RL = Z2, IN and OUT probed, 10 Hz to 1 MHz. Measurements <i>Pad gain at 1 kHz</i> and <i>Pad input match</i>.'],
  ['Place and run with parasitics', 'esl and cp on each pad resistor, AC from 1 MHz to the top frequency.'],
  ['Place and run worst case', 'tol on the pad resistors, a worst-case AC of 200 runs. <i>Pad gain at 1 kHz, worst case</i> between the 2ⁿ tolerance corners.'],
  ['Place circuit', 'The circuit only.'],
])}
${linkT([['Attenuation', 'Attenuation'], ['Impedance', 'Port 1 Z and Port 2 Z'], ['Pad (Pi, T)', 'Pad'], ['Part values', 'Values']])}
${example('Where the power goes', ['Open the attenuator pads, press <b>Advanced</b>, and look at the <b>Power</b> tab: Pi, 10 dB, E24, 17 dBm, 0603.', 'Set Input power to <code>30</code> and Package to <b>0402</b>.'], 'At 17 dBm the hottest resistor is R1 with 31 mW when the load is open (25.2 mW matched). At 30 dBm every resistor fails: R1 needs 619 mW, and the warning names a 2512 as the package each needs with the ×2 margin.')}
<p><b>Sources.</b> Reference Data for Radio Engineers (ITT) for the Pi, T and bridged T, and the minimum-loss L pad formula. The tests check the published 50 Ω tables, the L pad 75 to 50 Ω (43.30 Ω and 86.60 Ω, 5.72 dB), the power per resistor by hand, and the placed pads against bspice’s AC within 0.02 dB.</p>
`;
