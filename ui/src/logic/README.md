# Logic analyzer (`ui/src/logic/`)

The Logic dock tab. `LogicAnalyzer.tsx` shows one row per digital trace (device channels, probed nets and user buses), buses as value segments, and protocol decoders drawn over the waveforms. `digital.ts` gets the edge recordings (the engine's digital outputs and the probed nets), `buses.ts` groups channels into a bus, `decoders.ts` has the pure decoders and the trigger matcher, `setup.ts` holds channel names, colours, buses and the decoder runner, and `saved.ts` is how decoders are stored in the `.bsc` (`logic.decoders`). `view.ts` has the time window maths shared with the live scope. `index.ts` exports the component for the dock. Tests: `ui/tests/logic-saved.test.mjs` and `logic-view.test.mjs`, run with `node --test`.

## Files

| File | What it does |
|---|---|
| `LogicAnalyzer.tsx` | The panel: trace rows, bus segments in hex, decimal, binary or ASCII, decoder overlays and list, trigger. |
| `buses.ts` | Groups 1-bit channels into one number: bit edges in, bus edges out. |
| `decoders.ts` | Decoders for UART, I2C, SPI, CAN, 1-Wire, PWM and Manchester, channel timing measurements and the trigger matcher. |
| `digital.ts` | Digital edge recordings from device channels and probed nets. |
| `index.ts` | Exports `LogicAnalyzer` for the dock tab. |
| `saved.ts` | Decoder settings type and their form in the circuit file. |
| `setup.ts` | Channel names and colours, buses, decoders and the decoder runner. |
| `view.ts` | Time window maths: wheel zoom, pan, follow the newest sample, Fit, scrub track. |
