// Device reference, extended library part A: relays, switches, optocouplers, thermal parts, frequency parts, motors,
// actuators and audio. Facts from crates/bs-engine/src/devices/ext/*.rs (engine defaults; a part placed from the
// library may start with its own values, given in the text).
import { fig, tbl, k, note, bullets, example, params, esc, ref } from '../lib.mjs';

const D = 'Default, inspector, part file';
const F = 'File or All parameters';
const L = 'Live slider';
export const facts = (type, prefix, pins, variants, cls) => tbl(['Type', 'Pins', 'Variants', 'Class'], [[`<code>${esc(type)}</code> <span class="dim">(${prefix})</span>`, pins, variants ?? '<span class="dim">none</span>', cls]], 'facts4');

export const relays = () => `
<h3>Relays</h3>
${facts('relay', 'K', 'spdt: coil+, coil-, com, no, nc. spst_no and reed: coil+, coil-, com, no. spst_nc: coil+, coil-, com, nc. dpst_no: 6 pins. dpdt: coil+, coil-, com1, no1, nc1, com2, no2, nc2. 4pdt: 14 pins.', 'spdt, spst_no, spst_nc, dpst_no, dpdt, 4pdt, reed', 'approximate, coil exact (verified ±0.01 %)')}
<p>A real relay: the coil is a resistance in series with an inductance that grows as the armature closes, and the armature picks up when the coil current reaches vpick / rcoil and drops out below vdrop / rcoil, so pick-up and drop-out are found to the exact instant. t_op and t_rel are the datasheet operate and release times: a step to the rated coil voltage closes the NO contact t_op later, the rise of the coil current to pick-up included, and removing the coil power closes the NC contact t_rel later. A lower coil voltage, a hot coil or a flyback diode makes the relay slower, as on the bench. Normally closed contacts open when the armature is 40 % of the way, so a changeover contact breaks before it makes. A pulse shorter than the travel time never closes the NO contact. Placed from the library (${k('K')}): 5 V coil, 70 Ω, 50 mΩ contacts, 5 ms operate, 3 ms release.</p>
${params([
  ['Nominal coil voltage', 'vcoil', 'V', '5', '> 0', D, 'Sets the default pick-up and drop-out. A coil voltage above 1.5 x vcoil warns.'],
  ['Coil resistance', 'rcoil', 'Ω', '70 (reed 500)', '> 0', D, 'Datasheet coil resistance, or V² / P.'],
  ['Must-operate voltage', 'vpick', 'V', '0.75 x vcoil', '> 0', D, ''],
  ['Must-release voltage', 'vdrop', 'V', '0.1 x vcoil', '≥ 0, below vpick', D, ''],
  ['Operate time', 't_op', 's', '5 ms (reed 0.5 ms)', '≥ 0', D, 'Datasheet operate time: from the rated coil voltage applied to the NO contact closed.'],
  ['Release time', 't_rel', 's', '3 ms (reed 0.1 ms)', '≥ 0', D, 'Datasheet release time without a diode: from the coil power removed to the NC contact closed.'],
  ['Contact resistance', 'ron', 'Ω', '0.05 (reed 0.15)', '> 0, below roff', D, ''],
  ['Open resistance', 'roff', 'Ω', '1 GΩ', '> 0', F, ''],
  ['Coil inductance, open', 'lcoil', 'H', '50 mH (reed 5 mH)', '≥ 0', F, ''],
  ['Coil inductance, closed', 'lcoil_closed', 'H', '1.5 x lcoil', '≥ 0', F, ''],
  ['Contact bounce', 'bounce', 's', '0', '≥ 0', D, 'Each closing bounces open three times inside this window.'],
  ['Rated contact current', 'imax', 'A', '10 (reed 0.5)', '> 0', D, 'Warns when a contact carries more.'],
  ['Max switching voltage', 'vmax', 'V', '250', '> 0', D, 'Warns when an open contact sees more.'],
  ['Coil diode', 'diode', '0 / 1', '0', '', D, 'A suppression diode across the coil. It also makes the coil polarised.'],
  ['Polarised coil', 'polar', '0 / 1', '0', '', F, 'Only positive coil current operates it.'],
  ['Initial state', 'state', '0 / 1', '0', '', F, '1 starts operated.'],
])}
<p>Readouts: state, armature position and coil current. The logic analyzer shows <b>coil</b> and <b>state</b>.</p>
${example('Hear the flyback spike', ['Place a 5 V source, a switch, the relay coil and ground in series. Probe the coil+ pin.', 'Run, click the switch closed, then open.'], 'Opening the switch makes a large negative spike on the coil, the stored energy of its inductance. Set the relay\'s diode to 1 and the spike is clamped to about -0.7 V, and the release gets slower.')}
<h3>Latching relays</h3>
${facts('relay_latch', 'K', 'single_coil: coil+, coil-, com, no, nc. single_coil_2p: 8 pins. dual_coil: set+, set-, reset+, reset-, com, no, nc. dual_coil_2p: 10 pins.', 'single_coil, single_coil_2p, dual_coil, dual_coil_2p', 'approximate')}
<p>A single-coil latch sets on a positive coil pulse and resets on a negative one. A dual-coil latch has separate set and reset coils. With no coil current it holds its state, and part way through a move the magnet pulls it to the nearer end. Clicking the part toggles it like the test lever. Placed (${k('Shift+K')}): 5 V, 125 Ω, 3 ms, 10 ms minimum pulse.</p>
${params([
  ['Nominal coil voltage', 'vcoil', 'V', '5', '> 0', D, ''], ['Coil resistance', 'rcoil', 'Ω', '125', '> 0', D, ''],
  ['Set / reset voltage', 'vpick', 'V', '0.75 x vcoil', '> 0', D, ''], ['Set time', 't_op', 's', '3 ms', '≥ 0', D, 'Also the reset time.'],
  ['Minimum pulse width', 'pulse_min', 's', '10 ms', '≥ 0', D, 'A switch on a shorter pulse warns <code>W_LATCH_MARGIN</code>.'],
  ['Contact resistance', 'ron', 'Ω', '0.05', '> 0', D, ''], ['Rated contact current', 'imax', 'A', '2', '> 0', D, ''],
  ['State', 'state', '0 / 1', '0', '', 'Click it on the canvas', 'Set or reset.'],
])}
<p>Energising both coils of a dual-coil latch at once doesn’t move it and warns <code>W_LATCH_BOTH</code>.</p>
<h3>Solid-state relays</h3>
${facts('ssr', 'K', 'in+, in-, out1, out2', 'dc (MOSFET output), ac (triac, zero cross), photomos (AC and DC)', 'approximate, LED exact')}
<p>An LED input that turns the output on above if_on and off below if_off, after t_on or t_off. The dc output is a MOSFET with a body diode from out2 to out1. The photomos output conducts both ways. The ac output is a triac: it fires only when the output voltage is below vzc and stays on until its current falls below ih, so a DC load never turns it off.</p>
${params([
  ['Input operate current', 'if_on', 'A', '5 mA', '> 0', D, ''], ['Input release current', 'if_off', 'A', '0.4 x if_on', '> 0, below if_on', F, ''],
  ['LED forward voltage', 'vf', 'V', '1.2', '> 0', D, 'At 10 mA.'], ['Turn-on time', 't_on', 's', '100 µs', '≥ 0', D, ''], ['Turn-off time', 't_off', 's', '100 µs', '≥ 0', D, ''],
  ['On resistance', 'ron', 'Ω', '0.1', '> 0', D, ''], ['Off resistance', 'roff', 'Ω', '10 MΩ (ac 1 MΩ)', '> 0', F, ''],
  ['On-state voltage', 'vtm', 'V', '1.0', '≥ 0', D, 'ac only.'], ['Holding current', 'ih', 'A', '50 mA', '> 0', D, 'ac only.'],
  ['Zero-cross window', 'vzc', 'V', '15', '≥ 0', D, 'ac only.'], ['Rated load current', 'imax', 'A', '2', '> 0', D, 'Warns when exceeded.'],
])}
`;

export const switches = () => `
<h3>Switches and buttons</h3>
${facts('sw', 'SW', 'spst, push_no, push_nc, reed: com, a. spdt, toggle, slide: com, a, b. dpst: com1, a1, com2, a2. dpdt: com1, a1, b1, com2, a2, b2. tact4: a1, a2, b1, b2. micro: com, nc, no. dip1 … dip10: two pins per switch. rotary: com, p1 … p8.', 'spst, spdt, toggle, slide, dpst, dpdt, push_no, push_nc, tact4, micro, reed, dip1 … dip10, rotary', 'approximate')}
<p>Real switch contacts with resistance, bounce and break-before-make. Click a switch while the circuit runs: a toggle changes position, a push button is pressed while you hold the mouse button, a rotary switch steps to its next position. A tactile switch joins a1 to a2 and b1 to b2 permanently, and a1 to b1 while pressed. A reed switch closes when <code>state</code> is 1 or the applied field reaches b_close, and opens below 60 % of it. A DIP switch's <code>state</code> is a bit mask: bit k closes switch k + 1. Click a DIP switch on the canvas and the one under the pointer flips (the row from its <b>com</b> pin to its <b>a</b> pin that is nearest), so one click on switch 3 and then one on switch 1 gives a mask of 5. The Activity tab records it, for example <i>SW1: switch 3 on</i>. The core switch (key ${k('S')}, ${ref('dev-passive')}) is a simpler two-pin version.</p>
${params([
  ['Position', 'state', '', '0', '0 to 1023, a whole number below the number of positions', 'Click it on the canvas, part file', 'Lever position, pressed state, DIP bit mask or rotary position.'],
  ['Contact resistance', 'ron', 'Ω', '0.02', '> 0, below roff', D, 'Can change while running.'],
  ['Open resistance', 'roff', 'Ω', '1 GΩ', '> 0', F, ''],
  ['Bounce time', 'bounce', 's', '0', '≥ 0', D, 'Three bounces on every closing. 2 ms is realistic for a tactile switch.'],
  ['Break-before-make gap', 't_break', 's', '1 ms for changeover types, 0 otherwise', '≥ 0', F, ''],
  ['Rotary positions', 'positions', '', '8', '2 to 8', D, ''],
  ['Reed closing field', 'b_close', 'T', '1 mT', '> 0', F, ''],
  ['Applied field', 'b_field', 'T', '0', '≥ 0', L, 'Reed only.'],
  ['Rated current', 'imax', 'A', '50 mA for buttons and DIP, 3 A otherwise', '> 0', D, 'Warns when exceeded.'],
])}
${example('See contact bounce on a button', ['Place a 5 V source, a 10 kΩ pull-up, a push button (sw, push_no) to ground, and probe the node.', 'Set the button\'s bounce to <code>2m</code> and the timebase to 10 ms per second.', 'Click and hold the button.'], 'The node falls to 0 V with three short bounces back up inside the first 2 ms. A logic input on that node would count several presses.')}
`;

export const opto = () => `
<h3>Optocouplers and opto sensors</h3>
${facts('opto', 'U', 'transistor, darlington, slot, reflective: anode, cathode, collector, emitter. transistor_b: plus base. triac, triac_zc: anode, cathode, mt1, mt2. logic: anode, cathode, vcc, out, gnd, en.', 'transistor (PC817), transistor_b (4N25), darlington, triac (MOC3021), triac_zc (MOC3041), logic (6N137), slot (photo-interrupter), reflective (TCRT5000)', 'approximate, verified ±0.33 % (PC817 class)')}
<p>An input LED whose current, filtered with the rise time, drives a photocurrent into the base of an output transistor. Saturation emerges from the transistor model. The triac outputs fire above ift and hold above ih, the zero-cross version only while the output voltage is below vinh. The logic output is an open collector that pulls low while the LED is above if_th and en is high, after tp. The slot interrupter has <b>blocked</b> and the reflective sensor <b>reflect</b>, both live sliders.</p>
${params([
  ['Current transfer ratio', 'ctr', 'A/A (1 = 100 %)', '1 (darlington 5, slot 0.2, reflective 0.05)', '> 0', D, 'At if_test.'],
  ['LED forward voltage', 'vf', 'V', '1.2', '> 0', D, 'At if_test.'], ['Test current', 'if_test', 'A', '10 mA', '> 0', D, ''],
  ['CTR exponent', 'ctr_exp', '', '0', '-1 to 2', D, 'CTR · (I_F / if_test)<sup>ctr_exp</sup>. 0 is constant.'],
  ['Output transistor gain', 'bf', '', '300', '> 0', D, ''], ['Rise / fall time', 'tr', 's', '4 µs (darlington 60 µs)', '> 0', D, ''],
  ['Dark current', 'iceo', 'A', '10 nA', '≥ 0', D, ''], ['Max collector-emitter voltage', 'bvceo', 'V', '70', '> 0', D, 'Warns when exceeded.'],
  ['Slot interrupted', 'blocked', '0 to 1', '0', '', L, 'Slot only.'], ['Reflectance', 'reflect', '0 to 1', '1', '', L, 'Reflective only.'],
  ['Triac trigger current', 'ift', 'A', '10 mA', '> 0', D, ''], ['Triac holding current', 'ih', 'A', '100 µA', '> 0', D, ''],
  ['Triac on-state voltage', 'vtm', 'V', '1.8', '> 0', D, 'At 100 mA.'], ['Zero-cross inhibit voltage', 'vinh', 'V', '20', '> 0', D, 'triac_zc only.'],
  ['Logic LED threshold', 'if_th', 'A', '5 mA', '> 0', D, ''], ['Logic propagation delay', 'tp', 's', '50 ns', '≥ 0', D, ''],
])}
`;

export const thermal = () => `
<h3>Fuses and circuit breakers</h3>
${facts('fuse', 'F', 'a, b', 'very fast (FF), fast (F), slow (T), breaker, thermal, thermostat (none: instant trip)', 'approximate, checked against datasheet curves')}
<p>A fuse heats with I²t and blows when the melting energy reaches i2t: dW/dt = i² - W / τ with τ = i2t / itrip². It never blows below itrip and blows after about i2t / I² on a heavy overload. Its resistance rises towards r_hot · r as it heats. Each family has defaults of its own, taken from the published opening-time limits (IEC 60127-2 sheets 2 and 3, Schurter SA, Littelfuse 0217 and 0218, IEC 60898-1): a very fast fuse has itrip 1.6 and i2t 0.15, a fast fuse 1.9 and 0.7, a slow fuse 1.9 and 6.5, a breaker 1.3 and 20 (itrip times irated, i2t times irated²). A slow fuse has a second thermal node, its body, which holds it for minutes just above itrip while a large overload still melts the element at its I²t. A breaker adds an instant magnetic trip at imag. A thermal cut-off opens when the ambient reaches t_open. A thermostat opens above t_open and recloses at t_close. A UL 248-14 fuse opens at 135 % within an hour: set itrip to about 1.25 times irated. The rating label shows the speed, for example "1 A T". The library has fuse parts with their datasheet values and time-current points to start from: Littelfuse 0217 (fast) and 0218 (time-lag), Bel 5HF and Schurter SA 5x20 (very fast).</p>
${params([
  ['Rated current', 'irated', 'A', '1', '> 0', D, 'Scales the defaults of r, itrip, i2t and imag.'],
  ['Cold resistance', 'r', 'Ω', '0.1 / irated<sup>1.3</sup> (instant type 0.01)', '> 0', D, ''],
  ['Minimum fusing current', 'itrip', 'A', 'very fast 1.6, fast 1.9, slow 1.9, breaker 1.3 x irated (instant type 1)', '> 0', D, 'Steady-state melting current. The instant type opens above it.'],
  ['Melting I²t', 'i2t', 'A²s', 'very fast 0.15, fast 0.7, slow 6.5, breaker 20 x irated²', '> 0', D, 'Enter the datasheet value to follow its curve.'],
  ['Body share, body time constant', 'k_body, tau_body', '-, s', 'slow 0.3 and 200 s, others 0', '0 to 1, > 0', F, 'The second thermal node of a slow fuse. 0 is the one-node law.'],
  ['Hot / cold resistance ratio', 'r_hot', '', '4', '1 to 1000', D, ''],
  ['Voltage rating', 'vrated', 'V rms', '250', '> 0', D, 'An AC rms rating: warns when the peak across the open fuse is above vrated x 1.414.'],
  ['Breaking capacity', 'ibreak', 'A', 'none', '> 0', F, 'Warns W_RATING when the current at the blow is higher.'],
  ['Arcing time', 't_arc', 's', '0 (1 µs)', '>= 0', F, 'The conductance falls over this time. The readout i2t_arc is the clearing I²t.'],
  ['Magnetic trip current', 'imag', 'A', '10 x irated', '> 0', D, 'Breaker only.'],
  ['Opening temperature', 't_open', '°C', '98 (thermostat 70)', 'any', D, ''], ['Reclose temperature', 't_close', '°C', 't_open - 15', 'any', D, 'Thermostat.'],
  ['Ambient temperature', 't_amb', '°C', '25', 'any', L, ''], ['Self-heating, time constant', 'rth, tau_th', 'K/W, s', '50, 10', '', F, 'Thermostat.'],
  ['Blown resistance', 'roff', 'Ω', '1 GΩ', '> 0', F, ''], ['Starts blown', 'blown', '0 / 1', '0', '', 'Inspector', ''],
  ['Replaced', 'replaced', 'count', '0', '', 'Replace fuse', 'Counts up each time you replace a fuse or reset a breaker. A blown fuse then closes again, cold.'],
])}
<p>A blown fuse warns <code>W_FUSE_BLOWN</code> with the time, the current and the I²t. On the schematic a blown fuse or tripped breaker pops: the element is drawn broken with sparks and a glow for 0.7 s, and BLOWN (TRIPPED for a breaker) stays under its value. A fuse that only a Simulate run blew has a dashed outline and the time. Click the part, press <b>Replace fuse</b> (<b>Reset breaker</b>) at the top of its Inspector, or use the same item in its right-click menu to close it again, as one undo step. Thermostats and PPTCs reset by themselves. The ngspice export writes a fuse as the resistance it starts with, and ngspice does not blow it.</p>
${fig('fuse-pop', 'A fast fuse that has just blown on a short circuit: the element is drawn broken, BLOWN stays under its value, and the Inspector offers Replace fuse.')}
<h3>Resettable fuse (PPTC)</h3>
${facts('pptc', 'F', 'a, b', 'none', 'approximate, checked against a datasheet')}
<p>A polymer fuse whose resistance rises five decades over about 10 K around its switching temperature, heated by its own current, and cools back to reset. It holds ihold and trips at itrip at 25 °C, and both derate with the ambient temperature. After the first trip it does not return to its initial resistance within a simulation. The symbol shows TRIPPED while it is open. The model follows the Bourns MF-R050 datasheet, which is also in the library as a part, at the fault current you enter in t_trip and i_ttrip, and trips later than the typical curve far above that current.</p>
${params([['Hold current', 'ihold', 'A', '0.5', '> 0, below itrip', D, ''], ['Trip current', 'itrip', 'A', '1', '> 0', D, ''], ['Initial resistance, minimum', 'r_min', 'Ω', '0.15', '> 0', D, ''], ['Initial resistance, maximum', 'rmax', 'Ω', '1.8 x r_min', '> 0', F, 'The untripped resistance is the mean of r_min and rmax.'], ['Resistance 1 h after trip', 'r1max', 'Ω', '0.6', '> 0', D, ''],
  ['Time to trip', 't_trip', 's', '0.1', '> 0', D, 'At i_ttrip.'], ['Fault current for t_trip', 'i_ttrip', 'A', '8 x itrip', '> 0', D, ''], ['Max voltage', 'vmax', 'V', '15', '> 0', D, ''], ['Switching temperature', 't_sw', '°C', '125', 'any', D, ''], ['Resistance rise below the switch', 'r_rise', '', '2.2', '> 1', F, 'Set by pd when pd is given.'], ['Tripped dissipation', 'pd', 'W', 'none', '> 0', F, 'The datasheet figure. It sets r_rise.'], ['Ambient', 't_amb', '°C', '25', 'any', L, '']])}
<h3>Thermistors and RTDs</h3>
${facts('ntc, ptc, rtd', 'RT', 'a, b', 'ntc: sensor, icl (inrush limiter). ptc: switching (ceramic), linear (KTY). rtd: pt100, pt1000, ni1000', 'approximate, R(T) exact')}
<p>Each has a resistance law and a single thermal node, so it heats with its own power: P = V² / R into a thermal resistance 1 / dissipation with time constant tau. The ambient <b>t_amb</b> is a live slider: drag it to heat or cool the sensor while the circuit runs.</p>
${tbl(['Part', 'Law'], [
  ['NTC', 'R = r25 · exp(beta · (1/T - 1/T_ref)), T in kelvin. With sh_b set, the Steinhart-Hart law 1/T = A + B ln R + C (ln R)³ replaces beta.'],
  ['PTC switching', 'Falls slowly up to the Curie temperature t_c, then rises with slope per kelvin up to r_max_ratio x r25.'],
  ['PTC linear (KTY)', 'R = r25 · (1 + alpha ΔT + beta2 ΔT²), ΔT = T - 25 °C.'],
  ['RTD', 'Callendar-Van Dusen: R = r0 · (1 + A T + B T² + C (T - 100) T³), the C term only below 0 °C.'],
])}
${params([
  ['R at reference temperature', 'r25', 'Ω', 'NTC 10 kΩ (icl 5 Ω), PTC 100 Ω (linear 1 kΩ)', '> 0', D, ''],
  ['B constant', 'beta', 'K', '3950 (icl 2800)', '> 0', D, 'NTC.'], ['Reference temperature', 't_ref', '°C', '25', '', D, 'NTC.'],
  ['Steinhart-Hart', 'sh_a, sh_b, sh_c', '', '0', 'any', D, 'NTC.'], ['Curie temperature', 't_c', '°C', '80', 'any', D, 'PTC switching.'],
  ['Slope above t_c', 'slope', '1/K', '0.15', '> 0', D, ''], ['Ceiling', 'r_max_ratio', '', '10<sup>4</sup>', '> 0', D, ''],
  ['KTY coefficients', 'alpha, beta2', '1/K, 1/K²', '7.88 x 10<sup>-3</sup>, 1.937 x 10<sup>-5</sup>', '', D, ''],
  ['R at 0 °C', 'r0', 'Ω', '100 (pt1000, ni1000: 1000)', '> 0', D, 'RTD.'],
  ['CVD coefficients', 'cvd_a, cvd_b, cvd_c', '', 'Pt: 3.9083 x 10<sup>-3</sup>, -5.775 x 10<sup>-7</sup>, -4.183 x 10<sup>-12</sup>', '', D, 'RTD.'],
  ['Dissipation constant', 'dissipation', 'W/K', 'NTC 2 mW/K (icl 12), PTC 5, RTD 2', '> 0', D, ''], ['Thermal time constant', 'tau', 's', 'NTC 10 (icl 60), PTC 20, RTD 3', '> 0', D, ''],
  ['Max power', 'pmax', 'W', 'NTC 0.2 (icl 2.5)', '> 0', D, 'Warns when exceeded.'], ['Ambient temperature', 't_amb', '°C', '25', '-273 to 10 000', L, ''],
])}
${example('An NTC in a divider', ['Place a 3.3 V source, a 10 kΩ resistor and an NTC (10 kΩ, B 3950) to ground. Probe the middle.', 'Drag the NTC\'s ambient slider from 25 to 50 °C.'], 'The NTC drops to about 3.6 kΩ and the middle falls from 1.65 V to about 0.86 V.')}
<h3>Thermocouple</h3>
${facts('tcouple', 'TC', '+, -', 'K, J, T, E, N', 'approximate, NIST polynomials exact')}
<p>The EMF E(t_hot) - E(t_cold) from the NIST ITS-90 reference polynomials for each type, behind the loop resistance. Type K gives about 41 µV/K near room temperature.</p>
${params([['Hot junction', 't_hot', '°C', '100', '-273 to 2000', L, ''], ['Cold junction', 't_cold', '°C', '25', '-273 to 2000', L, ''], ['Loop resistance', 'r', 'Ω', '10', '> 0', D, '']])}
`;

export const freq = () => `
<h3>Crystals and ceramic resonators</h3>
${facts('xtal, resonator', 'Y', 'xtal 2pin: x1, x2. 4pin: x1, x2, case1, case2. resonator 3pin: in, gnd, out. 2pin: a, b.', 'xtal: 2pin, 4pin. resonator: 3pin (built-in capacitors), 2pin', 'approximate, BVD network exact')}
<p>The Butterworth-Van Dyke equivalent: a shunt capacitance c0 across a motional branch of esr, Lm and cm. Lm is set so the series resonance lands on freq at the load capacitance cl. A small start-up kick starts the oscillation, which then grows at the rate the amplifier allows, as on a real board. The readouts show the measured oscillation frequency and the drive power. The timestep is limited to a fortieth of a period, so simulate short times.</p>
${params([
  ['Nominal frequency', 'freq', 'Hz', 'xtal 16 MHz, resonator 8 MHz', '> 0', D, 'At the load capacitance.'],
  ['Load capacitance', 'cl', 'F', '18 pF', '≥ 0', D, 'xtal.'], ['ESR', 'esr', 'Ω', '40', '> 0', D, 'xtal motional resistance.'], ['Motional resistance', 'rm', 'Ω', '10', '> 0', D, 'resonator.'],
  ['Shunt capacitance', 'c0', 'F', 'xtal 3 pF, resonator 20 pF', '≥ 0', D, ''], ['Motional capacitance', 'cm', 'F', 'xtal 7 fF, resonator 2 pF', '> 0', D, ''],
  ['Frequency offset', 'ppm', 'ppm', '0', 'any', D, 'xtal.'], ['Max drive level', 'drive_max', 'W', '100 µW', '> 0', D, 'Warns when exceeded.'],
  ['Start-up kick', 'i0', 'A', '1 µA', '≥ 0', F, ''], ['Pin-to-case capacitance', 'ccase', 'F', '0.5 pF', '≥ 0', D, 'xtal 4pin.'], ['Built-in load capacitors', 'cl_int', 'F', '15 pF', '≥ 0', D, 'resonator 3pin, each side.'],
])}
<h3>Oscillator modules</h3>
${facts('xo', 'X', 'EN (VC for vcxo), GND, OUT, VDD', 'xo (CMOS), tcxo (sine), vcxo, mems', 'approximate')}
<p>A clock source powered from its own pins: a square wave with duty and edge time, or for the TCXO a sine of vpp centred at VDD/2. It starts startup seconds after enable and is off below vdd_min. The VCXO pulls its frequency by ± pull ppm across VC = 0 to VDD. Period jitter can be added.</p>
${params([['Output frequency', 'freq', 'Hz', '25 MHz', '> 0', D, ''], ['Offset', 'ppm', 'ppm', '0', 'any', D, ''], ['Minimum supply', 'vdd_min', 'V', '1.6', '≥ 0', D, 'Warns below.'], ['Supply current', 'idd', 'A', '5 mA', '≥ 0', D, ''],
  ['Duty cycle', 'duty', '', '0.5', '0.01 to 0.99', D, ''], ['Edge time', 'tr', 's', '2 ns', '> 0', D, ''], ['Output resistance', 'rout', 'Ω', '30', '> 0', D, ''], ['Start-up time', 'startup', 's', '2 ms', '≥ 0', D, ''],
  ['EN mode', 'en_mode', '0 / 1', '1', '', D, '1: EN high enables, low tri-states. 0: EN ignored.'], ['Sine amplitude', 'vpp', 'V', '0.8', '≥ 0', D, 'tcxo.'], ['Pull range', 'pull', 'ppm', '100', '≥ 0', D, 'vcxo.'], ['Period jitter', 'jitter', 's rms', '0', '≥ 0', D, '']])}
`;

export const motors = () => `
<h3>DC motors</h3>
${facts('dcmotor', 'M', '+, -', 'brushed, fan, vibration, gear', 'approximate, verified ±0 % at no load')}
<p>An armature resistance and inductance with a back-EMF ke · ω, and a rotor with inertia, viscous friction and a load torque: J dω/dt = kt · i - b ω - T_load, with kt = ke. All of it comes from datasheet numbers: R = v_rated / i_stall, ke from the no-load speed and current, J from the mechanical time constant. A fan adds an aerodynamic load that rises with speed squared. Reversing the voltage reverses it, and driving it from outside makes it a generator. Readouts: rpm (of the output shaft), torque, mechanical power and efficiency.</p>
<p>The <b>gear</b> variant places a yellow TT gear motor: 6 V, a motor of 10 000 rpm at no load, a 1:48 gear (so about 208 rpm at the output), 1.5 A stall and 0.15 A no load. The two shafts differ: <b>No-load speed</b> belongs to the motor shaft, while the <b>rpm</b> readout and the <b>Load torque</b> belong to the output shaft after the gear.</p>
${params([['Rated voltage', 'v_rated', 'V', '12', '> 0', D, ''], ['No-load speed', 'rpm_noload', 'rpm', '3000', '> 0', D, 'At v_rated, of the <b>motor shaft</b>, before any gear. The <b>rpm</b> live value is the output shaft: this number divided by the gear ratio.'], ['Stall current', 'i_stall', 'A', '1', '> 0', D, 'Sets R = v_rated / i_stall.'], ['No-load current', 'i_noload', 'A', '0.05', '≥ 0, below i_stall', D, ''],
  ['Armature inductance', 'l', 'H', '1 mH', '≥ 0', D, ''], ['Mechanical time constant', 'tau_mech', 's', '50 ms', '> 0', D, 'Start-up to 63 %.'], ['Load torque', 't_load', 'N·m', '0', '≥ 0', L, ''], ['Gear ratio', 'gear', '', '1', '> 0', D, 'Gear variant: output speed = motor speed / gear. The load torque acts on the output shaft.'],
  ['Commutation ripple', 'ripple, segments', '', '0, 3', '0 to 0.3, 1 to 64', D, 'Adds current ripple at segments x 2 per revolution.'], ['Max current', 'i_max', 'A', '2 x i_stall', '> 0', D, 'Warns when exceeded, and when stalled above 80 % of i_stall for 2 s.']])}
${example('Load a motor', ['Place a 12 V source and a DC motor. Probe the motor current.', 'Run, then drag the motor\'s load torque slider up.'], 'The current starts high, falls to the no-load 50 mA as the motor reaches 3000 rpm, then rises as you add load while the rpm readout falls.')}
<h3>Stepper motors</h3>
${facts('stepper', 'M', 'bipolar: a+, a-, b+, b-. unipolar6: a1, acom, a2, b1, bcom, b2. unipolar5 (28BYJ-48): com, a1, b1, a2, b2.', 'bipolar, unipolar6, unipolar5', 'approximate, windings exact')}
<p>Two phases with resistance, inductance and a back-EMF that depends on the rotor angle, a detent torque, inertia and damping. Full, half and micro stepping, resonance, missed steps and the fall of current at speed all come out of the equations. Readouts: shaft angle, rpm and step.</p>
${params([['Steps per revolution', 'steps', '', '200', '> 0', D, ''], ['Phase resistance', 'r_phase', 'Ω', '2.8', '> 0', D, 'Per half winding for unipolar.'], ['Rated phase current', 'i_rated', 'A', '1', '> 0', D, ''], ['Holding torque', 't_hold', 'N·m', '0.4', '> 0', D, 'Two phases at i_rated.'],
  ['Phase inductance', 'l_phase', 'H', '3 mH', '≥ 0', D, ''], ['Rotor inertia', 'j', 'kg·m²', '5.4 x 10<sup>-6</sup>', '> 0', D, ''], ['Detent torque', 't_detent', 'N·m', '0.02', '≥ 0', D, ''], ['Viscous damping', 'b', 'N·m·s', '10<sup>-4</sup>', '≥ 0', D, ''], ['Load torque', 't_load', 'N·m', '0', '≥ 0', L, ''], ['Gear ratio', 'gear', '', '1', '> 0', D, '']])}
<h3>BLDC motors</h3>
${facts('bldc', 'M', 'sensorless: u, v, w. hall: u, v, w, ha, hb, hc, hvcc, hgnd', 'sensorless, hall', 'approximate')}
<p>Three star-connected phases with a trapezoidal (or sine) back-EMF. The Hall variant has three open-drain sensor outputs that need pull-ups.</p>
${params([['Velocity constant', 'kv', 'rpm/V', '1000', '> 0', D, ''], ['Phase resistance', 'r_phase', 'Ω', '0.1', '> 0', D, ''], ['Magnet poles', 'poles', '', '14', '2 to 100', D, ''], ['Phase inductance', 'l_phase', 'H', '20 µH', '≥ 0', D, ''], ['Rotor inertia', 'j', 'kg·m²', '2 x 10<sup>-6</sup>', '> 0', D, ''], ['Load torque', 't_load', 'N·m', '0', '≥ 0', L, ''], ['Back-EMF shape', 'emf', '', 'trap', 'trap, sine', D, '']])}
<h3>Solenoids, servos and encoders</h3>
${facts('solenoid', 'L', '+, -', 'pull, push, valve, lock (same physics)', 'approximate, coil exact')}
<p>A coil whose inductance grows as the plunger moves in, with the plunger's mass, a return spring and end stops, so the current dips at pull-in as on a real solenoid.</p>
${params([['Rated voltage', 'v_rated', 'V', '12', '> 0', D, ''], ['Coil resistance', 'r', 'Ω', '24', '> 0', D, ''], ['Travel', 'stroke', 'm', '5 mm', '> 0', D, ''], ['Inductance out / in', 'l_out, l_in', 'H', '20 mH, 60 mH', '> 0, l_out < l_in', D, ''], ['Pull-in time', 't_move', 's', '10 ms', '> 0', D, ''], ['Pull-in current', 'i_pull', 'A', '0.7 x v_rated / r', '> 0', D, ''], ['Drop-out current', 'i_release', 'A', '0.3 x v_rated / r', '≥ 0, below i_pull', D, '']])}
${facts('servo', 'M', 'sig, vcc, gnd', 'analog, digital, continuous', 'approximate')}
<p>Measures each pulse on sig and moves the horn towards the matching angle at its slew rate, which scales with the supply. Analog and continuous servos stop holding 25 ms after the last pulse, digital servos keep holding. A continuous servo turns at a speed set by the pulse width.</p>
${params([['Travel', 'range', '°', '180', '> 0', D, ''], ['Slew rate', 'speed', '°/s', '600', '> 0', D, 'At 5 V.'], ['Pulse at 0° / full range', 'pw_min, pw_max', 's', '1 ms, 2 ms', '> 0, pw_min < pw_max', D, ''], ['Minimum supply', 'v_min', 'V', '4', '≥ 0', D, ''],
  ['Idle / stall current', 'i_idle, i_stall', 'A', '6 mA, 0.8 A', '≥ 0', D, ''], ['Initial angle', 'angle', '°', '90', 'any', D, ''], ['Signal threshold', 'vth', 'V', '1.5', '> 0', D, ''], ['Deadband', 'deadband', 's', '4 µs', '≥ 0', D, '']])}
${facts('encoder', 'SW', '3pin: A, C, B. 5pin: plus S1, S2 (push switch)', '3pin, 5pin', 'approximate')}
<p>A mechanical quadrature encoder: contacts A and B close in quadrature as the shaft turns, A leading B for increasing position, both open at a detent. Change <b>pos</b> to turn it one detent per 20 ms, or set <b>rpm</b> to turn it continuously.</p>
${params([['Pulses per revolution', 'ppr', '', '20', '1 to 1000', D, ''], ['Detents per revolution', 'detents', '', '20', '1 to 1000', D, ''], ['Shaft position', 'pos', 'detents', '0', 'any', L, ''], ['Continuous speed', 'rpm', 'rpm', '0', '±100 000', L, ''], ['Contact resistance', 'ron', 'Ω', '2', '> 0', D, ''], ['Bounce', 'bounce', 's', '0', '≥ 0', L, ''], ['Push switch', 'push', '0 / 1', '0', '', L, '5pin.']])}
`;

export const audio = () => `
<h3>Buzzers and speakers</h3>
${facts('buzzer', 'BZ', '+, -', 'magnetic, piezo (passive), active, active_piezo (self-oscillating)', 'approximate')}
<p>A passive magnetic buzzer is its coil plus a tuned motional network. A passive piezo is a capacitance with a motional branch. An active buzzer draws v_rated / i_rated above v_min with a small ripple at its tone. The <b>spl</b> readout is the relative sound level, 0 to 1.</p>
${params([['Frequency', 'f0', 'Hz', '2700 (piezo 4000)', '> 0', D, ''], ['Rated voltage', 'v_rated', 'V', '5', '> 0', D, ''], ['Rated current', 'i_rated', 'A', '30 mA', '> 0', D, ''], ['Coil resistance', 'r', 'Ω', '16', '> 0', D, 'Magnetic.'], ['Coil inductance', 'l', 'H', '1.5 mH', '> 0', D, 'Magnetic.'], ['Capacitance', 'c', 'F', '20 nF', '> 0', D, 'Piezo.'], ['Mechanical Q', 'q', '', '8', '> 0', D, ''], ['Minimum voltage', 'v_min', 'V', '3', '≥ 0', D, 'Active.']])}
${facts('speaker', 'LS', '+, -', 'none', 'approximate')}
<p>The Thiele-Small electrical equivalent: voice-coil resistance and inductance, then the motional resonance at fs set by qms and qes. Warns above its rated power.</p>
${params([['Nominal impedance', 'z', 'Ω', '8', '> 0', D, 'Sets re.'], ['Voice-coil resistance', 're', 'Ω', '0.8 x z', '> 0', D, ''], ['Voice-coil inductance', 'le', 'H', '0.1 mH', '≥ 0', D, ''], ['Resonance frequency', 'fs', 'Hz', '150', '> 0', D, ''], ['Mechanical / electrical Q', 'qms, qes', '', '3, 0.8', '> 0', D, ''], ['Rated power', 'p_rated', 'W', '1', '> 0', D, '']])}
`;
