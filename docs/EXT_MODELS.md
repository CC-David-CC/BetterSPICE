# Extended device models: class, validation and known approximations

This covers every type implemented in `crates/bs-engine/src/devices/ext` (the DEVICES_EXT.md set). It is written for verification (AG6). For each type it gives:

- **class**: exact (ngspice-equivalent R/L/C/diode networks), behavioural, averaged, or placeholder;
- the test file whose hand calculations it already passes;
- what to measure against a reference, and the approximations that will show up as deviations.

All ext devices obey KCL at their pins (`tests/ext_kcl.rs`, live). Every editor type and variant loads and solves a DC operating point (`tests/ext_pins.rs`). Readouts are listed per type in the source (`fn readouts`).

## Switching and electromechanical

| type | class | tests | compare against | approximations |
|---|---|---|---|---|
| relay | behavioural, exact coil R+L(a) | ext_relay | coil i(t) vs RL step; contact times = pick + 0.4/0.95 t_op | armature moves linearly at 1/t_op, so NO closes at 0.95 t_op after pick (DEVICES_EXT rate rule); contacts log-linear over 1 µs |
| relay_latch | behavioural | ext_relay | set/reset times; pulse_min margin warning | the magnet completes the travel at the drive rate |
| sw, encoder, jumper | behavioural contacts | ext_switch, ext_mech, ext_board | — | bounce pattern is fixed (10–25 %, 45–55 %, 75–80 % of the window) |
| ssr | behavioural (LED exact) | ext_ssr | LED V–I; zero-cross turn-on; turn-off at the current zero | triac on-state is a smooth knee (vtm) + ron |
| opto | exact LED + Ebers–Moll NPN, filtered photocurrent | ext_opto | CTR vs IF, Vce(sat), rise time τ = tr/2.2 | NPN without Early effect or charge storage; triac/logic outputs behavioural |
| amux | behavioural switches, exact caps and clamps | ext_amux | Ron(V, VDD), ton, charge injection | ron(v) uses V(common); one qinj event per change |
| fuse | behavioural I²t | ext_thermal | blow time −τ ln(1 − i2t/(i²τ)) | heating term is i² (the hot resistance changes R only) |
| pptc, ntc, ptc, rtd | exact R(T) + thermal node | ext_thermal | R(T) tables; self-heating steady state | single-node thermal model |
| tcouple | exact (NIST ITS-90 polynomials) | ext_thermal | NIST tables | type E and N below 0 °C use the positive-range polynomial |
| xtal, resonator | exact BVD | ext_osc | AC series resonance; fs formula | start-up kick 1 µA unless i0 is set |
| xo | behavioural square / clipped sine | ext_osc | frequency, edges | no jitter |
| dcmotor, stepper, bldc | exact windings + rotor ODE nodes | ext_motors | no-load speed, stall current, τ_mech, back-EMF | unipolar steppers: half windings uncoupled; BLDC EMF is a smoothed trapezoid |
| solenoid | exact coil with L(x), explicit mechanics | ext_mech | current dip at pull-in, hold/release | inelastic end stops; spring per DEVICES_EXT (negative stiffness) |
| servo | behavioural | ext_mech | angle vs pulse width, slew | P-loop speed profile |
| buzzer, speaker | exact equivalent networks | ext_audio | impedance curves | spl readout is relative |

## Semiconductors, protection, LEDs

| type | class | tests | compare against | approximations |
|---|---|---|---|---|
| bridge, diode2, esd, diode tvs_bi | exact diodes (n, is fitted to vf) + smooth breakdown | ext_prot | V–I curves | breakdown is a softplus clamp with rdyn |
| crd | behavioural | ext_prot | I–V | tanh knee |
| scr, triac, diac, gdt | behavioural latch (triac core) | ext_prot | trigger, hold, breakover | on-state = knee + ron; gdt has no glow region |
| mov | behavioural power law + c | ext_prot | V at 1 mA / 10 mA | — |
| led_rgb, led_bar, seg7, seg7x4, ledmatrix | exact LEDs (n 2, no rs) | ext_leds | VF at IF | no series resistance |
| lamp | exact R(T) tungsten + radiative node; neon behavioural | ext_leds | inrush, steady current | R ∝ T^1.215 |
| photodiode, phototr, ldr, solar | exact diode / NPN + photocurrent; LDR behavioural | ext_sensors | Isc/Voc, light current, R(lux) | `link` coupling not implemented |
| hall | behavioural | ext_sensors | thresholds, linear output | — |

## ICs

| type | class | tests | compare against | approximations |
|---|---|---|---|---|
| gate, logic (74xx/4000) | behavioural din/dout on own supply pins | ext_logic | truth tables, VOH/VOL into loads, tpd | one tpd per chip; no input current except clamps; 123 uses the real RC |
| lvlshift, rs485, can, rs232, isolator | behavioural drivers on supply pins | ext_iface | levels into termination | no slew-rate limits beyond tpd / edge time |
| ldo | behavioural (smooth reg/dropout/ilim) | ext_power, ext_ic | line/load regulation, dropout | no PSRR or noise |
| buckic | averaged current-mode | ext_power | Vout via divider, soft start, power balance | no ripple, no switching losses beyond I²R |
| boostic | switching (fixed fsw, PI duty, peak ilim) | ext_power2 | Vout, ripple | voltage-mode PI, not true current mode |
| loadsw, charger, batprot, psu_module, offline | behavioural / averaged | ext_power, ext_power2 | turn-on slew, CC/CV, thresholds and delays | psu acdc uses resistive emulation; offline is averaged |
| hbridge2, stepdrv | behavioural switches / averaged current drive | ext_power2 | truth table, phase currents | stepdrv forces the chopper average (no ripple) |
| darr | exact Darlington pairs (Ebers–Moll) + resistors + clamp | ext_analog | Vce(sat) at 200 mA, input current | bf 150, no Early effect |
| timer556 | two core timer555 | ext_analog | astable frequency | as core 555 |
| inamp, isense_hall, mult, audioamp, asensor, csa, ota, rfamp | behavioural amplifiers (target → pole → output stage on supply pins) | ext_analog, ext_ic, ext_modules | gain, rails, bandwidth | single pole; no slew limit; lm386 gain from the real gain-pin network |
| digipot | exact resistors, behavioural interface | ext_analog | wiper ratio, step decode | i2c variant: code param only |
| chip, display | placeholder (+ exact backlight LED) | ext_ic, ext_analog | supply current | no function |
| mcu | ctrl engine on mapped pins + placeholder pins | ext_mcu | program behaviour | outputs return current through GND, not VDD |
| ws2812 | behavioural protocol | ext_power | decoded colour, supply current | DOUT repeats DIN (no reshaping) |
| pir, ultrasonic, touch, irrx, mic | behavioural modules | ext_modules | timing | irrx only replays `code` (no link) |
| antenna, attenuator, balun, saw, cap3, cmc, ferrite, xfmr_multi, pot_dual, rnet, strain, bridge_sensor, supercap, battery chemistries | exact networks (battery: OCV table + R1C1) | ext_modules, ext_board, ext_analog | S21 / impedance / OCV | battery OCV tables are typical curves |
| peltier, gas | behavioural thermal | ext_modules | dT, Rs(ppm) | single thermal node, fixed cth |
| conn, tp, mhole, fiducial, net_tie | pass-through | ext_board | — | mating and net merging are done by the netlister |
