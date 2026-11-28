# JS engine ports, group J2 (`ui/src/engine/js/j2/`)

Part types ported to the JS engine from the Rust devices: the MCU and its language, displays, the `ctrl` block, the state machine, the DAC and LUT, the WS2812 LED and the differential transmission line. `index.ts` exports the registry that `../JsEngine.ts` reads (`J2_DEVICES`, `J2_DISCRETE`, `J2_OVERRIDE`, `j2DcGroups`). The MCU language is compiled by `mcu-lang.ts` after `mcu-syntax.ts` lowers the Arduino-style surface, and `mcu.ts` runs it.

## Files

| File | What it does |
|---|---|
| `ctrl.ts` | The `ctrl` block: `step` and `init` on the Rhai subset, plus its MCU-style peripherals. |
| `dac.ts` | The `dac` and `lut` blocks. |
| `digital.ts` | Logic analyzer channels of the JS engine, same names as the WASM engine gives. |
| `display.ts` | Display modules as behavioural controllers on real pins. |
| `fsm.ts` | The state machine block `fsm`. |
| `index.ts` | Registers the J2 part types. |
| `mcu-gpio.ts` | The `mcu` with no program: a powered GPIO block. |
| `mcu-lang.ts` | The MCU language compiler: tokenizer, parser, instruction lists per thread. |
| `mcu-pins.ts` | Pin classes and electrical behaviour of the MCU and display chips. |
| `mcu-syntax.ts` | The Arduino-style surface of the MCU language, lowered to the core language. |
| `mcu.ts` | An `mcu` running a program: interprets the compiled threads against the pins. |
| `tlinediff.ts` | `tline_diff`: the coupled transmission-line pair. |
| `ws2812.ts` | The WS2812 addressable RGB LED. |
