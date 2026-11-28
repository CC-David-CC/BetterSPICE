# JS engine ports, group J4 (`ui/src/engine/js/j4/`)

Part types ported to the JS engine from the Rust devices: switches, LED arrays and displays, oscillators, Darlington arrays, bridges, gate drivers, sensor modules, CAN, placeholder chips and memory chips, servo, stepper, H-bridges and the buck IC. `index.ts` exports the registry (`J4_DEVICES`, `J4_DISCRETE`, `j4DcGroups`) that `../JsEngine.ts` reads. The four `reg-*.ts` files list the modules of each group. `bcommon.ts` and `common-d.ts` hold shared pieces.

## Files

| File | What it does |
|---|---|
| `bcommon.ts` | Shared pieces of group B: transistor, drive and rating helpers, clamps. |
| `buckic.ts` | The buck converter IC in averaged current mode. |
| `can.ts` | The CAN transceiver. |
| `chip.ts` | The placeholder IC and its bus variants (eeprom, spi_flash, rtc). |
| `common-d.ts` | Shared pieces of group D: parameter reads and the engine's text of an infinite value. |
| `darr.ts` | ULN2003 and ULN2803 Darlington arrays. |
| `gatedrv.ts` | Gate drivers: low side and high side with bootstrap. |
| `hbridge.ts` | The single full bridge (DRV8871 style). |
| `hbridge2.ts` | `hbridge2` and `stepdrv` bridges and stepper drivers. |
| `index.ts` | Registers the J4 part types. |
| `leds.ts` | LED assemblies: RGB, bar, seven-segment and matrix. |
| `module.ts` | Digital sensor modules: PIR, ultrasonic, touch. |
| `network.ts` | Junction networks: `bridge`, `diode2` and `esd`. |
| `pll.ts` | The `pfd` and `divider` PLL blocks. |
| `reg-a.ts` | Module list of group A. |
| `reg-b.ts` | Module list of group B. |
| `reg-c.ts` | Module list of group C (can, chip, buckic). |
| `reg-d.ts` | Module list of group D (servo, stepper, hbridge2, stepdrv). |
| `servo.ts` | The hobby servo. |
| `stepper.ts` | The stepper motor with windings and rotor. |
| `sw.ts` | Mechanical switches. |
| `xo.ts` | Oscillator modules (xo, mems, tcxo, vcxo). |
