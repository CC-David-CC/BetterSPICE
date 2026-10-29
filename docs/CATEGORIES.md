# Part categories (shared taxonomy)

One taxonomy for the library tree, examples, `.bspart` templates, the LCSC mapping and the importers. Generated with `docs/PART_COVERAGE.md` and `ui/public/catalog/taxonomy.json` by `python parts/templates/ext/_src/build_taxonomy.py`; edit the script, not this file.

- **Order** follows what a designer reaches for: passives and sources first, then semiconductors, ICs by function, electromechanical, then board items.
- Every subcategory names the device **type** and **variant** (`type:variant`, see `docs/DEVICES.md` / `docs/DEVICES_EXT.md`) its parts use. The first entry is the subcategory's **draft part**: the one placed by the hotkey or by clicking the subcategory, simulating with Basic-tier defaults.
- **Hotkey**: draft-part keys already in `docs/HOTKEYS.md` are shown plain; *italic* keys are only suggestions (AG3 owns the global key map and assigns the final keys).
- **Models** lists the model-catalog kinds (`ui/public/catalog/categories.json`) shown under the subcategory; **Templates** the `parts/templates` wizard templates.
- Families with ids: `passives`, `sources`, `diodes`, `transistors`, `analog`, `power`, `electromech`, `protection`, `opto`, `sensors`, `logic`, `interface`, `timing`, `mixed`, `mcu`, `connectors`, `rf`, `tlines`, `audio`, `motors`, `displays`, `measure`. The `family` field of `EXT_BASE` in `ui/src/editor/symbols/ext-pins.ts` uses these ids.

## 1. Passives (`passives`)

Resistors, capacitors, inductors, transformers, ferrites.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Resistors (0 Ω links: res with r = 0 or jumper:link0) | `passives.resistor` | `res` | `R` | resistor, passive, tpl:resistor |
| Resistor networks and arrays | `passives.rnet` | `rnet:iso4`, `rnet:iso2`, `rnet:iso8`, `rnet:bus4`, `rnet:bus8` |  |  |
| Potentiometers and trimmers | `passives.pot` | `pot`, `pot:log`, `pot:trimmer`, `pot:slide`, `pot:rheostat`, `pot_dual` | *Shift+P* |  |
| Capacitors | `passives.capacitor` | `cap`, `cap:ceramic`, `cap:polarized`, `cap:tantalum`, `cap:polymer`, `cap:film`, `cap:safety_x`, `cap:safety_y` | `C` | capacitor, passive, tpl:capacitor |
| Supercapacitors | `passives.supercap` | `cap:supercap` |  |  |
| Variable and trimmer capacitors | `passives.trimcap` | `cap:trimmer` |  |  |
| Feed-through capacitors and EMI filters | `passives.feedthrough` | `cap3` |  |  |
| Inductors | `passives.inductor` | `ind`, `ind:power`, `ind:rf`, `ind:adjustable` | `L` | inductor, tpl:inductor |
| Ferrite beads | `passives.ferrite` | `ferrite` |  |  |
| Common-mode chokes | `passives.cmc` | `cmc` |  |  |
| Wires and cables (a plain length of wire: resistance and self-inductance from length, size (mm², AWG or diameter), material and temperature) | `passives.wire` | `wireseg` |  |  |
| Transformers | `passives.transformer` | `xfmr`, `xfmr_multi:ct`, `xfmr_multi:ct_pri`, `xfmr_multi:dual`, `xfmr_multi:flyback`, `xfmr_multi:current` | *Alt+T* | transformer, tpl:transformer |

## 2. Sources (`sources`)

Voltage and current sources, batteries, solar cells, ground.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Voltage sources (pulse source: Alt+A) | `sources.vsrc` | `vdc`, `vsin`, `vpulse`, `vpwl` | `V` | source |
| AC source | `sources.acsrc` | `vsin` | `A` |  |
| Current sources | `sources.isrc` | `idc`, `isin` | `I` |  |
| Controlled sources | `sources.controlled` | `vcvs`, `vccs`, `ccvs`, `cccs` |  |  |
| Batteries | `sources.battery` | `battery`, `battery:liion`, `battery:lifepo4`, `battery:nimh`, `battery:alkaline`, `battery:coin`, `battery:leadacid` |  | battery |
| Solar cells | `sources.solar` | `solar` |  |  |
| Ground and power flags (an isolated ground has its own name (ISO1, ...) and is a separate ground domain) | `sources.ground` | `gnd`, `gnd:iso` | `G` |  |

## 3. Diodes and thyristors (`diodes`)

Rectifier, signal, Schottky, Zener, varactor, bridges, thyristors.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Rectifier diodes | `diodes.rectifier` | `diode:rectifier`, `diode:fast` | `D` | diode, tpl:diode |
| Switching and signal diodes | `diodes.signal` | `diode:signal`, `diode:switching`, `diode2:cc`, `diode2:ca`, `diode2:series`, `diode2:dual` |  | diode |
| Schottky diodes | `diodes.schottky` | `diode:schottky` |  | schottky, tpl:schottky |
| Zener diodes | `diodes.zener` | `diode:zener` | *Shift+D* | zener, tpl:zener |
| Varactors | `diodes.varactor` | `diode:varactor` |  |  |
| Bridge rectifiers | `diodes.bridge` | `bridge` |  |  |
| Current-regulating diodes | `diodes.crd` | `crd` |  |  |
| Thyristors (SCR, TRIAC, DIAC, SIDAC) | `diodes.thyristor` | `scr`, `triac`, `diac:diac`, `diac:sidac` |  |  |

## 4. Transistors (`transistors`)

BJT, MOSFET, JFET, IGBT, arrays.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Bipolar transistors (PNP: Shift+Q) | `transistors.bjt` | `npn`, `pnp`, `npn:darlington`, `npn:prebias` | `Q` | npn, pnp, bjt, tpl:npn, tpl:pnp |
| MOSFETs (P-channel: Shift+M) | `transistors.mosfet` | `nmos:enh`, `pmos:enh`, `nmos:power`, `pmos:power`, `nmos:dep`, `nmos:4pin`, `nmos:gan`, `nmos:sic` | `M` | nmos, pmos, mosfet, tpl:nmos, tpl:pmos |
| JFETs | `transistors.jfet` | `njf`, `pjf` | `J` | jfet, tpl:jfet |
| IGBTs and power modules | `transistors.igbt` | `igbt` |  | igbt, tpl:igbt |
| Transistor and Darlington arrays | `transistors.darr` | `darr:uln2003`, `darr:uln2803` |  |  |

## 5. Analog ICs (`analog`)

Op-amps, comparators, instrumentation and current-sense amps, references.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Op-amps | `analog.opamp` | `opamp:3pin`, `opamp:5pin`, `opamp:8pin`, `opamp:sd` | `U` | opamp, tpl:opamp |
| Comparators | `analog.comparator` | `comparator` | *Shift+U* | comparator, tpl:comparator |
| Instrumentation and difference amps | `analog.inamp` | `inamp:rg`, `inamp:fixed`, `inamp:diff` |  |  |
| Current-sense amplifiers | `analog.csa` | `csa:uni`, `csa:bidir`, `csa:hs` |  |  |
| Multipliers and OTAs | `analog.mult` | `mult`, `ota` |  |  |
| Voltage references | `analog.vref` | `vref`, `vref:shunt` |  | reference, tpl:vref |
| Active filters and sample/hold | `analog.filter` | `opamp:5pin`, `sh`, `filter` |  |  |
| Video amplifiers (video amps are op-amps with high GBW) | `analog.video` | `opamp:5pin` |  |  |

## 6. Power management (`power`)

Regulators, converters, chargers, protection and power switches.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Power blocks (fast behavioural) | `power.block` | `reg:ldo`, `reg:buck`, `reg:boost`, `reg:buckboost`, `reg:chargepump`, `reg:iso`, `reg:ref` | `B` | tpl:buck, tpl:boost, tpl:chargepump |
| Linear regulators (LDO) | `power.ldo` | `ldo:fixed3`, `ldo:adj3`, `ldo:en5`, `ldo:en_pg`, `ldo:neg3`, `ldo:ams1117`, `ldo:adj5`, `reg:ldo` | *Shift+B* | regulator, ldo, tpl:ldo |
| DC/DC converters and controllers | `power.dcdc` | `buckic:async`, `buckic:sync`, `buckic:module`, `boostic:async`, `boostic:sync`, `pwmctl:vmode`, `pwmctl:cmode`, `pwmctl:hyst`, `pwmctl:cot` |  | switcher, tpl:buck, tpl:boost |
| AC/DC, off-line and PFC | `power.acdc` | `offline:buck`, `offline:flyback`, `pwmctl:qr`, `pwmctl:llc`, `pwmctl:pfc_tm` |  |  |
| Gate drivers | `power.gatedrv` | `gatedrv:low`, `gatedrv:high_boot`, `gatedrv:half_bridge`, `gatedrv:isolated` |  | driver |
| LED drivers and current regulators | `power.led` | `ledctl:buck_cc`, `ledctl:boost_cc`, `crd` |  |  |
| Battery chargers | `power.charger` | `charger:tp4056`, `charger:mcp73831`, `chgctl:cccv`, `chgctl:float` |  |  |
| Battery protection and management | `power.batmgmt` | `batprot` |  |  |
| Load switches, eFuses, ideal diodes | `power.loadsw` | `loadsw:loadsw`, `loadsw:efuse`, `loadsw:ideal_diode`, `loadsw:hiside` |  |  |
| Supervisors and monitors | `power.supervisor` | `supervisor:reset`, `supervisor:uvlo`, `supervisor:window`, `uvlo`, `softstart`, `ocp` |  |  |
| Power supply modules | `power.modules` | `psu_module:dcdc`, `psu_module:dcdc_iso`, `psu_module:acdc`, `reg:iso` |  |  |
| Special-purpose power ICs (energy metering, PoE, RMS-to-DC, fan / thermal controllers: placeholder) | `power.special` | `chip:generic` |  |  |

## 7. Electromechanical (`electromech`)

Relays, switches, buttons, encoders.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Relays | `electromech.relay` | `relay:spdt`, `relay:spst_no`, `relay:spst_nc`, `relay:dpst_no`, `relay:dpdt`, `relay:4pdt` | `K` | relay, tpl:relay |
| Latching relays | `electromech.relay_latch` | `relay_latch:single_coil`, `relay_latch:single_coil_2p`, `relay_latch:dual_coil`, `relay_latch:dual_coil_2p` | *Shift+K* |  |
| Reed relays | `electromech.reed_relay` | `relay:reed` |  |  |
| Solid-state relays | `electromech.ssr` | `ssr:dc`, `ssr:ac`, `ssr:photomos` |  |  |
| Toggle, slide and rocker switches | `electromech.switch` | `sw:spst`, `sw:spdt`, `sw:dpst`, `sw:dpdt`, `sw:toggle`, `sw:slide`, `switch` | `S` |  |
| Push buttons and tactile switches | `electromech.pushbutton` | `sw:push_no`, `sw:push_nc`, `sw:tact4` | *Shift+S* |  |
| DIP switches | `electromech.dip` | `sw:dip1`, `sw:dip2`, `sw:dip3`, `sw:dip4`, `sw:dip5`, `sw:dip6`, `sw:dip8`, `sw:dip10` |  |  |
| Rotary and selector switches | `electromech.rotary` | `sw:rotary` |  |  |
| Micro and limit switches | `electromech.micro` | `sw:micro` |  |  |
| Reed switches | `electromech.reed` | `sw:reed` |  |  |
| Rotary encoders | `electromech.encoder` | `encoder:3pin`, `encoder:5pin` |  |  |
| Ideal controlled switch | `electromech.vswitch` | `vswitch` |  |  |

## 8. Protection (`protection`)

Fuses, resettable fuses, TVS, varistors, GDT, ESD arrays.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Fuses | `protection.fuse` | `fuse:fast`, `fuse:slow`, `fuse` | *Shift+F* | tpl:fuse |
| Resettable fuses (PPTC) | `protection.pptc` | `pptc` |  |  |
| Circuit breakers | `protection.breaker` | `fuse:breaker` |  |  |
| Thermal cut-offs and thermostats | `protection.thermal` | `fuse:thermal`, `fuse:thermostat` |  |  |
| TVS diodes and surge protection | `protection.tvs` | `diode:tvs`, `diode:tvs_bi` |  | tvs, tpl:tvs |
| ESD protection arrays | `protection.esd` | `esd:1ch`, `esd:2ch`, `esd:4ch`, `esd:2ch_vbus`, `esd:4ch_vbus`, `esd:usblc6` |  |  |
| Varistors (MOV) | `protection.mov` | `mov` |  |  |
| Gas discharge tubes | `protection.gdt` | `gdt:2pin`, `gdt:3pin` |  |  |
| Thyristor surge suppressors | `protection.tss` | `diac:tss` |  |  |
| Inrush current limiters | `protection.icl` | `ntc:icl` |  |  |

## 9. Optoelectronics (`opto`)

LEDs, optocouplers, photodetectors, lamps.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| LEDs | `opto.led` | `led`, `led:laser` | `Alt+D` | led, tpl:led |
| RGB LEDs | `opto.led_rgb` | `led_rgb:cc`, `led_rgb:ca` |  |  |
| Addressable LEDs | `opto.addressable` | `ws2812:ws2812b`, `ws2812:sk6812_rgbw` |  |  |
| LED arrays and bar graphs | `opto.ledarray` | `led_bar:10`, `led_bar:8`, `led_bar:4` |  |  |
| Laser diodes | `opto.laser` | `led:laser` |  |  |
| Lamps and indicators | `opto.lamp` | `lamp:lamp`, `lamp:neon` |  |  |
| Optocouplers | `opto.optocoupler` | `opto:transistor`, `opto:transistor_b`, `opto:darlington`, `opto:triac`, `opto:triac_zc`, `opto:logic` | *Shift+O* |  |
| Photodiodes and phototransistors | `opto.photodetector` | `photodiode:pin`, `photodiode:ir`, `photodiode:uv`, `phototr:2pin`, `phototr:3pin` |  |  |
| Photo-interrupters and reflective sensors | `opto.interrupter` | `opto:slot`, `opto:reflective` |  |  |
| IR receiver modules | `opto.irrx` | `irrx` |  |  |
| Fiber-optic transmitters and receivers (placeholder; discrete emitters use led) | `opto.fiber` | `chip:generic`, `led:laser` |  |  |

## 10. Sensors (`sensors`)

Temperature, light, magnetic, current, pressure, motion, gas.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Temperature sensors | `sensors.temperature` | `ntc:sensor`, `ptc:switching`, `ptc:linear`, `rtd:pt100`, `rtd:pt1000`, `tcouple:K`, `asensor:temp`, `chip:i2c_dev` | *Shift+T* |  |
| Light sensors | `sensors.light` | `ldr`, `photodiode:pin`, `asensor:light` |  |  |
| Magnetic and Hall sensors | `sensors.magnetic` | `hall:switch`, `hall:latch`, `hall:omni`, `hall:linear` | *Shift+Z* |  |
| Current sensors | `sensors.current` | `isense_hall`, `csa:uni` |  |  |
| Pressure, force and strain | `sensors.pressure` | `bridge_sensor:loadcell`, `bridge_sensor:pressure`, `asensor:pressure`, `strain` |  |  |
| Motion, tilt and vibration | `sensors.motion` | `asensor:accel`, `chip:i2c_dev`, `sw:spst` |  |  |
| Humidity and moisture | `sensors.humidity` | `asensor:humidity`, `chip:i2c_dev` |  |  |
| Gas and particle sensors | `sensors.gas` | `gas:mq2`, `gas:mq135`, `gas:mq7`, `chip:generic` |  |  |
| Proximity, distance and level | `sensors.proximity` | `pir`, `ultrasonic`, `sw:reed` |  |  |
| Touch sensors | `sensors.touch` | `touch` |  |  |
| Position and angle sensors | `sensors.position` | `pot`, `encoder`, `chip:i2c_dev` |  |  |
| Generic analog sensor | `sensors.generic` | `asensor:generic` | *Z* |  |
| Other sensors (modules, cameras, flow) | `sensors.other` | `chip:generic` |  |  |

## 11. Logic and digital (`logic`)

Gates, flip-flops, counters, shift registers, translators.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Gates and inverters | `logic.gates` | `gate:nand2`, `gate:and2`, `gate:or2`, `gate:nor2`, `gate:xor2`, `gate:xnor2`, `gate:inv`, `gate:buf`, `gate:inv_st`, `not`, `and`, `or`, `nand`, `nor`, `xor` | *Alt+G* | logic, tpl:logic |
| Buffers and bus transceivers | `logic.buffers` | `gate:buf`, `gate:tri_buf`, `logic:125`, `logic:244`, `logic:245` |  |  |
| Flip-flops and latches | `logic.flipflops` | `dff`, `logic:74`, `logic:573`, `logic:574` |  |  |
| Counters and dividers | `logic.counters` | `counter4`, `logic:161`, `logic:4017`, `logic:4040`, `logic:4060` |  |  |
| Shift registers | `logic.shift` | `logic:595`, `logic:164`, `logic:165` |  |  |
| Decoders and multiplexers | `logic.mux` | `logic:138`, `logic:151`, `logic:157`, `logic:4511` |  |  |
| Monostables (multivibrators) | `logic.monostable` | `logic:123` |  |  |
| Single-gate logic (1G) | `logic.single` | `logic:1g00`, `logic:1g04`, `logic:1g08`, `logic:1g14`, `logic:1g32`, `logic:1g86`, `logic:1g125` |  |  |
| Level translators | `logic.translators` | `lvlshift:txs2`, `lvlshift:txs8`, `lvlshift:1t45`, `lvlshift:2t45` |  |  |
| Classic 74xx / 4000 packages | `logic.packages` | `logic:00`, `logic:02`, `logic:04`, `logic:08`, `logic:14`, `logic:32`, `logic:86` | *Alt+L* |  |
| Other logic (FIFO, parity, comparators) | `logic.other` | `chip:generic` |  |  |

## 12. Interface (`interface`)

Analog switches and muxes, transceivers, isolators, bridges.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Analog switches and multiplexers | `interface.amux` | `amux:1x8`, `amux:1x4`, `amux:1x16`, `amux:2x4`, `amux:3x2`, `amux:spst_quad`, `amux:spst`, `amux:spdt`, `amux:dual_spdt` | *Shift+A* |  |
| Line transceivers (RS-485, CAN, RS-232) | `interface.transceiver` | `rs485`, `can:5v`, `can:3v3`, `rs232:max232`, `rs232:max3232` |  |  |
| Digital isolators | `interface.isolator` | `isolator:2ch`, `isolator:4ch`, `isolator:i2c` |  |  |
| Interface controllers and bridges | `interface.controllers` | `chip:usb_uart`, `chip:i2c_dev`, `chip:spi_dev`, `chip:generic` | *Shift+X* |  |

## 13. Timing (`timing`)

Crystals, resonators, oscillators, timers, RTCs, clock ICs.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Crystals | `timing.crystal` | `xtal:2pin`, `xtal:4pin` | *Y* | tpl:crystal |
| Ceramic resonators | `timing.resonator` | `resonator:3pin`, `resonator:2pin` |  |  |
| Oscillator modules (XO, TCXO, VCXO, MEMS) | `timing.oscillator` | `xo:xo`, `xo:tcxo`, `xo:vcxo`, `xo:mems` | *Shift+Y* |  |
| Timers (555 / 556) | `timing.timer` | `timer555`, `timer556` |  | timer, tpl:timer555 |
| Real-time clocks | `timing.rtc` | `chip:rtc` |  |  |
| Clock generators, buffers, PLLs, DDS | `timing.clockgen` | `vco`, `pfd`, `divider`, `chip:generic` |  |  |

## 14. Mixed-signal (`mixed`)

ADC, DAC, digital pots, PLL and control blocks.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| ADCs and analog front ends | `mixed.adc` | `adc`, `chip:i2c_dev` |  |  |
| DACs | `mixed.dac` | `dac` |  |  |
| Digital potentiometers | `mixed.digipot` | `digipot:updown`, `digipot:spi`, `digipot:i2c` |  |  |
| PLL building blocks | `mixed.pll` | `vco`, `pfd`, `divider` |  |  |
| Control blocks | `mixed.blocks` | `pid`, `filter`, `fsm`, `lut`, `deadtime`, `sh`, `pwmgen` |  |  |

## 15. Microcontrollers and programmable (`mcu`)

Code-driven controller, MCUs, FPGAs, memories.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Controller (code) | `mcu.controller` | `ctrl` |  |  |
| Microcontrollers and processors | `mcu.mcu` | `mcu:generic`, `mcu:atmega328p_tqfp32`, `mcu:attiny85_dip8`, `mcu:stm32f103c8_lqfp48` |  |  |
| FPGAs, CPLDs, PLDs | `mcu.fpga` | `chip:generic` |  |  |
| Memories (EEPROM, flash, RAM) | `mcu.memory` | `chip:eeprom`, `chip:spi_flash`, `chip:generic` |  |  |
| Subcircuit / unknown IC | `mcu.subckt` | `subckt`, `chip:generic` | `X` |  |

## 16. Connectors and mechanical (`connectors`)

Headers, terminals, USB, jacks, test points, mounting holes.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Headers, terminals and board connectors | `connectors.header` | `conn:1xN`, `conn:2xN` | *H* |  |
| USB and video connectors | `connectors.usb` | `conn:usb_c`, `conn:usb_micro`, `conn:usb_a` |  |  |
| DC power jacks | `connectors.power_jack` | `conn:barrel` |  |  |
| Power and mains connectors | `connectors.power` | `conn:1xN` |  |  |
| Audio jacks | `connectors.audio` | `conn:trs`, `conn:trs_sw` |  |  |
| RF connectors | `connectors.rf` | `conn:sma` |  |  |
| Modular / Ethernet jacks | `connectors.modular` | `conn:rj45` |  |  |
| Card and memory sockets | `connectors.card` | `conn:microsd`, `conn:1xN` |  |  |
| Battery holders | `connectors.battery_holder` | `conn:bat_holder` |  |  |
| Banana and test jacks | `connectors.test_jack` | `conn:banana` |  |  |
| Jumpers, solder jumpers, net ties | `connectors.jumper` | `jumper:open`, `jumper:closed`, `jumper:3way`, `jumper:link0`, `net_tie:2`, `net_tie:3` |  |  |
| Test points | `connectors.testpoint` | `tp:pad`, `tp:loop` | *Shift+H* |  |
| Mounting holes, fiducials, shields | `connectors.mounting` | `mhole:pad`, `mhole:np`, `fiducial:global`, `fiducial:local` |  |  |

## 17. RF (`rf`)

Antennas, RF filters, baluns, amplifiers, RF switches.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Antennas | `rf.antenna` | `antenna:mono`, `antenna:dipole`, `antenna:chip`, `antenna:pcb` |  |  |
| RF, SAW and ceramic filters | `rf.filter` | `saw` |  |  |
| Baluns and RF transformers | `rf.balun` | `balun:1:1`, `balun:1:2`, `balun:1:4` |  |  |
| RF amplifiers and front ends | `rf.amp` | `rfamp` |  |  |
| Attenuators | `rf.attenuator` | `attenuator` |  |  |
| RF switches | `rf.switch` | `amux:spdt` |  |  |
| Couplers, splitters, circulators | `rf.passive` | `chip:generic`, `xfmr_multi:ct` |  |  |
| RF transceivers, modules, RFID | `rf.ics` | `chip:generic`, `mcu:generic` |  |  |

## 18. Transmission lines (`tlines`)

Controlled-impedance lines: PCB traces, wires, cables, differential pairs.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Plain wire (no ground plane or return path: the wire's own R and L) | `tlines.wires` | `wireseg` |  |  |
| Lines, traces and cables (Z0, delay and losses from the length and cross section; the inspector shows the computed impedance) | `tlines.lines` | `tline:ideal`, `tline:microstrip`, `tline:stripline`, `tline:cpwg`, `tline:wire`, `tline:pair`, `tline:coax`, `tline:twisted` |  |  |
| Differential pairs (even / odd modes: Zdiff = 2 Zodd, Zcm = Zeven / 2) | `tlines.diffpairs` | `tline_diff:microstrip`, `tline_diff:stripline`, `tline_diff:twisted`, `tline_diff:wires`, `tline_diff:ideal` |  |  |

## 19. Audio (`audio`)

Buzzers, speakers, microphones, audio amplifiers.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Buzzers and piezo elements | `audio.buzzer` | `buzzer:magnetic`, `buzzer:piezo`, `buzzer:active`, `buzzer:active_piezo` | *Shift+E* |  |
| Speakers | `audio.speaker` | `speaker` |  |  |
| Microphones | `audio.mic` | `mic:electret`, `mic:mems_analog`, `mic:mems_pdm` |  |  |
| Audio amplifiers | `audio.amp` | `audioamp:btl`, `audioamp:se`, `audioamp:lm386` |  |  |
| Codecs and voice ICs | `audio.codec` | `chip:generic` |  |  |

## 20. Motors and actuators (`motors`)

DC, stepper, servo, BLDC motors, solenoids, motor drivers.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| DC motors, fans, vibration motors | `motors.dc` | `dcmotor:brushed`, `dcmotor:fan`, `dcmotor:vibration`, `dcmotor:gear` | *Alt+M* |  |
| Stepper motors | `motors.stepper` | `stepper:bipolar`, `stepper:unipolar6`, `stepper:unipolar5` |  |  |
| RC servos | `motors.servo` | `servo:analog`, `servo:digital`, `servo:continuous` |  |  |
| BLDC motors | `motors.bldc` | `bldc:sensorless`, `bldc:hall` |  |  |
| Solenoids and valves | `motors.solenoid` | `solenoid:pull`, `solenoid:push`, `solenoid:valve`, `solenoid:lock` |  |  |
| Motor drivers | `motors.drivers` | `hbridge:pwm_dir`, `hbridge:in1_in2`, `hbridge2:in_in`, `hbridge2:pwm_dir`, `stepdrv:a4988`, `stepdrv:drv8825` |  |  |
| Peltier modules | `motors.thermal` | `peltier` |  |  |

## 21. Displays (`displays`)

7-segment, LED matrix, character and graphic displays.

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| 7-segment displays | `displays.seg7` | `seg7:cc`, `seg7:ca`, `seg7x4:cc`, `seg7x4:ca` |  |  |
| LED dot matrix | `displays.matrix` | `ledmatrix:row_anode`, `ledmatrix:row_cathode` |  |  |
| Character LCD / OLED | `displays.lcd` | `display:hd44780` |  |  |
| Graphic displays (OLED, TFT, e-paper) | `displays.graphic` | `display:oled_i2c`, `display:oled_spi`, `display:tft_spi`, `display:epaper` |  |  |
| Display drivers | `displays.drivers` | `logic:4511`, `chip:generic` |  |  |

## 22. Measurement (`measure`)

Probes and net labels (no physics).

| subcategory | id | parts (draft first) | hotkey | models / templates |
|---|---|---|---|---|
| Probes | `measure.probe` | `probe:v`, `probe:i`, `probe:vd` | `P` |  |
| Net labels | `measure.label` | `label` | `N` |  |

## Importer and LCSC mapping

Every LCSC category that appears on schematics maps to exactly one subcategory id above; the full list is in `docs/PART_COVERAGE.md` and in `taxonomy.json` (`lcsc` object: LCSC path → category id). Importers (AG8) use it to pick a draft type for a part from its LCSC / EasyEDA category, then refine with `docs/PINOUTS.md` (pin-name based detection).

