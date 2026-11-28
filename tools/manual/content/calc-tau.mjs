// Time constant and LC resonance calculators (ui/src/calc/defs/tau.ts, lc.ts, adv/tau/, adv/lc/). Numbers from the model code (0.8.1).
import { k, ref, fig, example } from '../lib.mjs';
import { fieldT, choiceT, resT, msgT, btnT, tabT, checkT, verT, linkT, back } from './calc-kit.mjs';

export const calcTau = () => `
<p>How fast a first-order circuit follows a step: an RC charging or discharging, or a coil’s current through its resistance. The Simple view gives the time constant and the time to any level. The Advanced view uses the real capacitor (DC bias of an X7R, leakage, the source resistance), settling to N bits, the delay to a logic threshold, and for a relay or solenoid coil the release time with a diode, zener or resistor clamp. Group Circuit. Search words include time constant, tau, rc, rl, charge, rise time, settling and delay.</p>
${back()}
<h3>Simple: τ = RC or L/R</h3>
${choiceT([['Circuit', '<b>RC</b>, L / R', '']])}
${fieldT([
  ['Resistance', 'Ω, kΩ, MΩ', '10 kΩ', 'SOLVE. Reads a selected resistor.'],
  ['Capacitance', 'pF, nF, µF', '100 nF', 'RC. SOLVE. Reads a selected capacitor.'],
  ['Inductance', 'µH, mH, H', '10 mH', 'L / R. SOLVE. Reads a selected inductor.'],
  ['Time constant', 'ns, µs, ms, s', '1 ms (solved)', 'SOLVE, solved when the calculator opens.'],
  ['Time to reach', '%', '90', '0 to 100.'],
  ['Step', 'V', '5', 'Only for the drawing and the placed source.'],
])}
<p>τ = RC or τ = L/R, v(t) = V (1 − e<sup>−t/τ</sup>), the time to a level t<sub>p</sub> = −τ ln(1 − p), the 10 to 90 % rise τ ln 9 and the 2 % settling τ ln 50.</p>
${resT([
  ['Time constant', 'Orange.'],
  ['Time to 90 %', 'For the level typed.'],
  ['Rise time 10 to 90 %, Settling to 2 %', ''],
])}
<p>A note says that after one τ the capacitor voltage (or the current) is at 63.2 % of the step, and after 5 τ at 99.3 %. The plot <b>Charge curve, % of the step</b> (or <b>Current, % of the final value</b>) runs from 0 to 6 τ with τ and the level marked.</p>
${btnT([
  ['Place and run transient', 'A pulse source V1 (0 to the step, edges of τ/10000), R1 and C1 (or L1 and R1), IN and OUT probed, a transient of 10 τ. <i>Rise time 10 to 90 %</i> and <i>Settling to 2 %</i> within ±1 % of τ ln 9 and τ ln 50.'],
  ['Place as circuit', 'The same with no analysis.'],
  ['Apply to selected parts', 'With a resistor and a capacitor (or inductor) selected: their values.'],
])}
${example('10 kΩ and 100 nF', ['Open the time constant (type <code>tau</code>): RC, 10 kΩ, 100 nF.', 'Press <b>Place and run transient</b>.'], 'τ = 1 ms, 90 % at 2.3 ms, rise 2.2 ms, settling to 2 % 3.91 ms. Both measurements pass. A selected resistor and capacitor in the picker open it with their τ.')}
<h3>Advanced: the real step</h3>
${fig('calc-adv-tau', 'The time constant’s Advanced view in full screen: 10 kΩ into a 1 µF 0603 X7R, with the real charge curve against the ideal one, the times table, the settling error, the delay to the threshold, the parts and the checks.')}
${choiceT([
  ['Circuit', '<b>R C</b>, L / R (coil)', ''],
  ['Event', '<b>Charge</b>, Discharge', 'R C.'],
  ['Turn-off clamp', '<b>Diode</b>, Diode + zener, Resistor', 'L / R: what takes the coil current when the switch opens.'],
])}
${tabT([
  ['Step response', 'R C: amber with a warning.', 'Result, Charge curve (or Discharge curve), Times (coil: Coil current on and off, Clamps compared).'],
  ['Settling and thresholds', 'The settling and threshold checks (coil: release and pick-up).', 'Settling error, Delay to the threshold, Checks (coil: Current after switch-off for each clamp, Coil current vs temperature).'],
  ['Parts and stress', 'The stress checks.', 'Parts, Current and energy in R, Capacitance vs voltage (coil: Parts, Switch voltage at turn-off, Times).'],
  ['Verify in simulation', 'None.', 'Calculator vs simulation.'],
])}
${fieldT([
  ['R, C, Source R', 'kΩ, µF, Ω', '10, 1, 50', 'Group <i>Parts</i> (R C).'],
  ['R tol., C tol., R tempco', '±%, ±%, ppm', '1, 10, 100', ''],
  ['Capacitor', '', 'C0G, Film, <b>X7R</b>, Electrolytic', 'X7R adds Case (0402, <b>0603</b>, 0805, 1206) for its DC bias. C0G 0 ± 30 ppm/°C, PP film −200 ppm/°C, X7R ±15 % over temperature, electrolytic −20 / +10 %.'],
  ['C rated, Leakage R', 'V, MΩ', '16, 100', ''],
  ['From, To, Time to', 'V, V, %', '0, 5, 90', 'Group <i>Step</i>.'],
  ['Driver max, R rating', 'mA, W', '20, 0.1', ''],
  ['Threshold Min / Typ / Max', 'V', '2 / 2.5 / 3', 'Group <i>Threshold and settling</i>: a Schmitt or comparator input.'],
  ['Settle to, Time available', 'bits, ms', '12, 100', ''],
  ['T min, T max', '°C', '−20, 70', ''],
  ['Inductance, L tolerance, Coil resistance, Series R', 'mH, ±%, Ω, Ω', '500, 15, 400, 0', 'Group <i>Coil</i> (L / R).'],
  ['Supply, Diode drop, Zener, Clamp resistor', 'V, V, V, Ω', '12, 0.8, 24, 1000', 'Group <i>Drive and clamp</i>.'],
  ['Pick-up current, Release current, Release time max, Switch rating', '%, %, ms, V', '75, 10, 5, 40', 'Group <i>Target</i>.'],
])}
<p><b>How it is worked out.</b> The RC step is integrated (fourth-order Runge-Kutta, 2400 steps over 12 τ) with the capacitor’s C(v), its leakage and the source resistance, against the ideal 1 − e<sup>−t/τ</sup>. An X7R keeps 1 − f (V/Vr)<sup>1.25</sup> of its value (f is 0.95 for 0402, 0.9 for 0603, 0.8 for 0805, 0.65 for 1206), a smooth stand-in for vendor curves. Settling to N bits is |error| ≤ ½ LSB, ideally τ ln 2<sup>N+1</sup>. The energy lost in R is ½ C ΔV² for a linear C whatever R is. For a coil τ = L / (R + DCR), and at turn-off the clamp forces L di/dt = −(iR + Vc), so the switch sees the supply plus the clamp voltage. The τ range takes the corners of tolerance and temperature.</p>
${resT([
  ['τ = R C', '(R + source R) C.'],
  ['63.2 % real', 'When the real capacitor reaches 63.2 %, and how far from RC.'],
  ['90 %', 'Real, and ideal.'],
  ['Threshold delay', 'At the typical threshold, and from the lowest threshold on the fastest curve to the highest on the slowest.'],
  ['Settle 12 bits', 'Real time to ½ LSB, in τ.'],
  ['Peak current, Energy, τ range', 'The current at t = 0 and its power in R, the energy lost and stored, the τ spread.'],
  ['Coil: τ, Final current, Release time, Switch peak, Stored energy, Pick-up time, Coil hot, τ range', 'The coil current hot uses copper’s +0.393 %/°C.'],
])}
${checkT([
  ['Peak current vs the driver', 'I · driver max', '1.2 × margin', 'Within it', 'Over'],
  ['Resistor peak power', 'I²R · rating', 'Within it', 'Over: read its pulse curve', ''],
  ['Capacitor voltage rating', 'V · rated', '1.5 × margin', 'Within it', 'Over'],
  ['C left at the end voltage (DC bias)', 'X7R: % left', '90 % or more', '70 % or more', 'Less'],
  ['Final value with the leakage', '% short of the step', 'Under 0.1 %', 'Under 1 %', 'More'],
  ['Settled to 12 bits in 100 ms', 'bits · time needed', 'All the bits', '85 % of them', 'Fewer: short'],
  ['Source resistance in τ', '% of R', 'Under 5 %', 'Under 12.5 %', 'More'],
  ['Threshold delay window', 'min to max', 'Ratio 1.67:1 or less', 'Up to 2.86:1', 'More'],
  ['Switch voltage at turn-off (coil)', 'V · rating', '1.25 × margin', 'Within it', 'Over'],
  ['Release time (coil)', 'time · the need', 'Within it', 'Up to 1.25 × it', 'Slow'],
  ['Coil current hot vs pick-up', 'I hot · pick-up', '1.1 × margin', 'Equal', 'Less'],
  ['Energy into the clamp, Inductance tolerance on τ', '(information)', '', '', ''],
])}
${msgT([
  ['The 0603 X7R keeps 79 % of its capacitance at 5 V, so the charge runs 6 % faster than R C. A 35 V 0603 keeps 90 %. For timing use a larger case, C0G or film.', 'An X7R losing more than 10 %.'],
  ['Peak current 133 mA at t = 0 is above the 20 mA driver limit, so the start of the curve is current-limited. Raise R to 1 kΩ or more.', 'Over the driver.'],
  ['11.7 bits in 100 ms. 12 bits need 108 ms (10.7 τ). Lower R or C, or lengthen the acquisition time.', 'Not settled in time. When the curve never settles within 12 τ the time reads –.'],
  ['R and the leakage resistance form a divider and the charge ends … % short of the step. Use a capacitor with a higher insulation resistance.', 'Leakage over 0.1 %.'],
  ['Electrolytics leak and drift with temperature and age. A time constant on one is ±20 % at best.', 'Electrolytic chosen.'],
  ['Diode clamp: switch at 12.8 V, release 2.32 ms. A slow release makes the contacts arc longer. A 24 V zener in series cuts the release to 434 µs with 36.8 V on the switch.', 'Coil with a diode clamp.'],
  ['At 70 °C the copper coil resistance is … % higher and the current drops to …, close to the pick-up current. Use a lower-voltage coil or a higher supply.', 'Coil hot near pick-up.'],
  ['Switch peak 42 V at turn-off is above the 40 V rating. Use a lower clamp voltage or a higher-rated transistor.', 'Over the switch rating.'],
])}
${verT([
  ['Rise 10 to 90 % (Fall 90 to 10 %)', 'Transient of 12 τ with the real capacitor (cbias curve, rleak, tol)', '±3 %'],
  ['Settling to 12 bits, Final value', 'Not measured', ''],
  ['Threshold crossing', 'Calculator only (the threshold spread is the receiving chip’s)', ''],
  ['Spread over tolerance', 'Tolerance analysis of the rise time', 'Inside the τ band'],
  ['Switch peak at turn-off (coil)', 'Transient: max of V(SW) after the switch opens', '±3 %'],
])}
${btnT([
  ['Place circuit and run transient', 'R C: a pulse source, RS, R1 and C1 with rleak and, for an X7R, its DC-bias curve <code>cbias</code>. Coil: the supply, L1 with dcr and dcr_tc, the clamp (D1, D1 and Z1, or RC1), a switch S1 driven to open at 6 τ, SW probed.'],
  ['Run tolerance analysis', 'R C: tol on R and C, a Monte Carlo of 100 runs. <i>Rise time against the tau band</i> within the calculator’s band.'],
  ['Apply to selected R and C (R and L)', 'Their values.'],
])}
${linkT([['Resistance, Capacitance, Inductance', 'R, C, Inductance'], ['Circuit', 'Circuit'], ['Time to reach', 'Time to']])}
${example('An RC into a logic input, on an X7R', ['Open the time constant, press <b>Advanced</b>: 10 kΩ, 1 µF 0603 X7R 16 V, 50 Ω source, 0 to 5 V, a 2 to 3 V threshold, 12 bits in 100 ms.'], 'RC is 10 ms, but the real capacitor reaches 63.2 % at 9.42 ms (−6.3 %) and 90 % at 20.4 ms against 23.1 ms ideal: the X7R keeps only 79 % of its capacitance at 5 V. The threshold is crossed at 6.66 ms, anywhere from 4.3 to 9.64 ms over the tolerances and threshold spread. 12 bits settle in 87.7 ms. Switch the capacitor to C0G and 12 bits need 108 ms: the check turns amber.')}
${example('A relay coil and its clamp', ['Set <b>Circuit</b> to <b>L / R (coil)</b>: 0.5 H, 400 Ω, 12 V, diode clamp.', 'Compare the rows of <b>Clamps compared</b>.'], 'τ 1.25 ms, 30 mA, pick-up at 75 % after 1.73 ms. The diode releases in 2.32 ms with 12.8 V on the switch. A 24 V zener releases in 434 µs at 36.8 V. A 1 kΩ resistor takes 822 µs but puts 42 V on a 40 V switch: that check fails.')}
<p><b>Sources.</b> First-order step response (any circuit theory text), TI’s Analog Engineer’s Pocket Reference for settling to N bits, and TE Connectivity’s note on relay coil suppression for the clamps. The tests check 63.2 %, ln 10, settling, the ½ CV² loss, an 0603 X7R at 5 V (79 %), the leakage divider, the coil turn-off against an independent integration, and the placed circuits against bspice.</p>
`;

export const calcLc = () => `
<p>Resonance of an inductor and a capacitor: a tank in an oscillator or a filter, a series trap, a matching network. The Simple view gives f0, the characteristic impedance, Q and the bandwidth. The Advanced view uses real parts (the inductor’s Q, DCR and self-resonance, the capacitor’s loss and ESL, the board stray), the source and load, the tolerance and temperature, and the stress at resonance. Group Circuit. Search words include lc, resonance, tank, q, bandwidth, characteristic impedance and f0.</p>
${back()}
<h3>Simple: f0, Z0 and Q</h3>
${choiceT([['Circuit', '<b>Series</b>, Parallel tank', 'Series: the output is taken across R, a band pass that peaks at f0. Parallel tank: fed through R, which sets its Q.']])}
${fieldT([
  ['Inductance', 'nH, µH, mH', '10 µH', 'SOLVE. Reads a selected inductor.'],
  ['Capacitance', 'pF, nF, µF', '100 pF', 'SOLVE. Reads a selected capacitor.'],
  ['Resonant frequency', 'Hz, kHz, MHz', '5.033 MHz (solved)', 'SOLVE, solved when the calculator opens.'],
  ['Resistance', 'Ω, kΩ', '10 Ω', 'In series with L and C, or feeding the tank. Reads a selected resistor.'],
])}
<p>f0 = 1 / 2π√(LC), Z0 = √(L/C), Q = Z0/R (series) or R/Z0 (tank), BW = f0/Q, and L or C from f0 and the other.</p>
${resT([['Resonance f0', 'Orange.'], ['Characteristic Z0', ''], ['Q', ''], ['Bandwidth (−3 dB)', '']])}
<p><i>"Q is 0.032, below 0.5: the circuit is overdamped and shows no peak."</i> warns when Q is under 0.5. The <b>Response</b> plot is the circuit’s own transfer around f0 with f0 and the −3 dB edges marked.</p>
${btnT([
  ['Place as circuit', 'V1 (1 V at f0), L1, C1 and R1 as series or tank, IN and OUT probed.'],
  ['Place and run AC analysis', 'The same and an AC sweep at 200 points per decade. <i>Resonance gain at f0</i> within ±0.05 dB of 0 dB and <i>Resonance phase at f0</i> within ±1°.'],
  ['Apply to selected parts', 'With an inductor and a capacitor selected: l and c.'],
])}
${example('10 µH and 100 pF', ['Open LC resonance and Q (type <code>lc</code>): series, 10 µH, 100 pF, 10 Ω.', 'Press <b>Place and run AC analysis</b>.'], 'f0 5.03 MHz, Z0 316 Ω, Q 31.6, bandwidth 159 kHz. The AC run reads 0 dB and 0° at f0 and both pass.')}
<h3>Advanced: real parts</h3>
${fig('calc-adv-lc', 'LC resonance and Q, Advanced, in full screen: the series circuit with real parts, the response with the part tolerances, the parts, the checks, the impedance with the self-resonance, the Q budget, the stress and f0 against temperature.')}
${choiceT([
  ['Circuit', 'Parallel tank, <b>Series</b>', 'Loads that circuit’s source, load and band: series 50 Ω and 50 Ω for 1.5 MHz, parallel 10 kΩ and 10 kΩ for 300 kHz.'],
  ['Solve', '<b>f0 from L, C</b>, C for f0, L for f0', 'C or L is then SOLVED, worked out with the strays subtracted and rounded to E24 (C) or E12 (L).'],
])}
${tabT([
  ['Design', 'Amber with a warning.', 'Result, Response with part tolerances, Parts.'],
  ['Q and bandwidth', 'The insertion loss, bandwidth and spread checks.', 'Q budget, f0 vs temperature, Checks.'],
  ['Parts and stress', 'The SRF, voltage, current and dielectric checks.', 'Impedance of the tank, Stress at resonance, Formulas.'],
  ['Verify in simulation', 'None.', 'Calculator vs simulation.'],
])}
${fieldT([
  ['L, C, f0, Board stray', 'µH, pF, MHz, pF', '10, 100, 5, 2', 'Group <i>Resonator</i>.'],
  ['Tolerance, Q at f0, DCR, SRF, Tempco, I rating', '±%, , Ω, MHz, ppm, A', '5, 50, 0.3, 60, 100, 0.5', 'Group <i>Inductor (datasheet)</i>.'],
  ['Tolerance, DF (tan δ), ESL, Rated, Dielectric', '±%, %, nH, V', '2, 0.1, 0.6, 50, <b>C0G</b>', 'Group <i>Capacitor</i>. Film and X7R too.'],
  ['Source R, Load R, Drive, BW target', 'Ω (kΩ for a tank), V pk, kHz', '50, 50, 1, 1500', 'Group <i>Source, load and range</i>.'],
  ['T min, T max', '°C', '−20, 70', ''],
])}
<p><b>How it is worked out.</b> The inductor is (R<sub>ac</sub> + jωL) in parallel with its self-capacitance Cp = 1 / (L (2π SRF)²), with R<sub>ac</sub> = X / Q at f0, growing as √f and never below the DCR. The capacitor is DF/(ωC) + jωESL + 1/(jωC). The stray sits across the tank. The resonance of the real tank is the peak (tank) or minimum (series) of |Z|, found numerically, and so are the −3 dB edges. Unloaded Q = X0 / (R<sub>L</sub> + R<sub>C</sub>), Rp = Q X0, loaded Q from Rp, the source and the load, insertion loss −20 log(1 − Q<sub>L</sub>/Q<sub>u</sub>) (Zverev).</p>
${resT([
  ['Resonance', 'Of the real parts, and the ideal 1/2π√LC.'],
  ['Bandwidth', 'With its edges.'],
  ['Loaded Q', 'And the unloaded Q.'],
  ['Insertion loss', '−20 log(1 − Q<sub>L</sub>/Q<sub>u</sub>).'],
  ['Z0 = √(L/C), R or Rp at f0', ''],
  ['f0 range', 'Over tolerance and temperature. Amber above a quarter of the bandwidth.'],
  ['Peak stress', 'The capacitor voltage and the current in L.'],
])}
<p>The <b>Parts</b> card asks for the inductor’s Q for under 1 dB loss, an SRF of at least 10 × f0, a current rating of 1.5 × the RMS, a C0G capacitor and twice the peak voltage, and a trimmer when the spread is wide. When C or L is solved, a table shows the standard values around it with their f0 and error. <b>Q budget</b> shows each loss’s share of 1/Q (inductor, capacitor, source, load).</p>
${checkT([
  ['Inductor SRF vs f0', 'SRF · f0', '10 × or more', '3 × or more', 'Less'],
  ['Capacitor SRF vs f0', '1/2π√(ESL C) · f0', '10 × or more', '3 × or more', 'Less'],
  ['f0 spread vs half the bandwidth', '±spread · BW/2', 'Under BW/4', 'Under BW/2', 'More'],
  ['Insertion loss (Q_L / Q_u)', 'dB', '1 dB or less', '3 dB or less', 'More'],
  ['Bandwidth vs target', '%', 'Within ±20 %', 'Within ±50 %', 'More'],
  ['Capacitor voltage at resonance', 'V pk · rated', '2 × margin', '1.2 × margin', 'Less'],
  ['Inductor current at resonance', 'I rms · rated', '1.5 × margin', 'Within it', 'Over'],
  ['Capacitor dielectric', 'C0G, film, X7R', 'C0G or film', '', 'X7R: not for tanks'],
])}
${msgT([
  ['Resonance at 4.97 MHz, −1.3 % from 1/(2π√LC). The 2 pF stray adds to C, and the inductor self-capacitance (704 fF, SRF 60 MHz) raises the apparent L near the SRF. Select C for f0 to subtract them.', 'The real f0 is more than 1 % from the ideal.'],
  ['Tolerance and temperature move f0 by ±…, … % of half the bandwidth. Use ±1 % C0G and a ±2 % inductor, add a ±… trimmer or widen the band.', 'Spread over a quarter of the band.'],
  ['Loaded Q … is … % of the unloaded Q …, so … dB is lost in the parts. An inductor with Q ≥ … at f0 brings the loss under 1 dB.', 'Insertion loss over 1 dB.'],
  ['Inductor SRF 6 MHz is close to f0, where L and Q differ from the datasheet table. Use a part with SRF ≥ 10 × f0.', 'SRF under 3 × f0.'],
  ['Capacitor voltage at resonance is … peak (Q times the drive). Use a … V part.', 'Over the rating with margin.'],
  ['The inductor self-capacitance and the stray resonate with L below this frequency. Use a smaller L.', 'Solving C finds none.'],
  ['The target is above the inductor self-resonance, so no L value fits. Use a part with a higher SRF.', 'Solving L finds none.'],
])}
${verT([
  ['Gain at f0', 'AC around f0 with the real parts (L1 dcr and srf, C1 esr and esl)', '±0.3 dB'],
  ['Resonance, −3 dB bandwidth', 'Read from the AC plot', ''],
  ['f0 spread', 'Tolerance analysis: 100 Monte Carlo runs of L and C, gain at the nominal f0 inside the −3 dB band', 'The yield'],
])}
${btnT([
  ['Place circuit and run AC', 'V1 at the drive, RS, the tank or series L1 and C1 with their losses (and a separate stray for a tank), RL, and an AC sweep at 200 points per decade.'],
  ['Run tolerance analysis', 'tol on L and C and a Monte Carlo of 100 AC runs.'],
  ['Apply to selected L and C', 'Their values.'],
])}
${linkT([['Inductance, Capacitance, Resonant frequency', 'L, C, f0'], ['Circuit', 'Circuit']])}
${example('The real 10 µH and 100 pF', ['Open LC resonance and Q, press <b>Advanced</b>: series, inductor Q 50, SRF 60 MHz, C0G, 2 pF stray, 50 Ω source and load.'], 'The resonance is at 4.97 MHz, 1.3 % under the ideal 5.03 MHz, and the warning says the stray and the inductor’s self-capacitance pull it. Bandwidth 1.67 MHz (4.19 to 5.87 MHz), loaded Q 2.9 against 47 unloaded, 0.56 dB insertion loss, f0 range ±195 kHz. All eight checks pass. Set Solve to <b>C for f0</b> at 5 MHz: exact 99.32 pF, E24 100 pF (−0.68 %).')}
<p><b>Sources.</b> Textbook second-order resonance (Hayt and Kemmerly), and Zverev, <i>Handbook of Filter Synthesis</i>, for the insertion loss. The tests check f0, the series and tank bandwidths, the pull of the self-capacitance and stray (−1.3 %), the insertion loss, and the placed circuits’ gain and tolerance yield against bspice.</p>
`;
