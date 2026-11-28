# Calculator definitions (`ui/src/calc/defs/`)

One file per calculator. Each file builds a `CalcDef` (see `../types.ts`) and calls `register()`, so the calculator appears in the window and the picker. `index.ts` loads every `./*.ts` of the folder with `import.meta.glob`, so a new file needs no other edit. Most files give the simple view directly (solve functions, formulas, visuals, circuit buttons) and point `advanced` at the matching view in `../adv/<name>/view` and its defaults. Shared math lives in `../lib/`.

## Files

| File | What it does |
|---|---|
| `atten.ts` | Attenuator pads: resistive Pi and T pads matched to Z for a given dB. |
| `buck.ts` | Buck and boost power stage: duty, inductance, output capacitance, peak current, CCM and DCM boundary. |
| `crystal.ts` | Crystal load capacitors, pullability and critical transconductance. |
| `db.ts` | dB and unit converter (dBm, dBW, dBV, dBu, volts, watts, ratios). |
| `divider.ts` | Voltage divider: solve any of Vs, R1, R2 and Vout, best standard pairs. |
| `filter.ts` | Low and high pass filters: RC, RL and doubly terminated LC ladders. |
| `impedance.ts` | Trace impedance: microstrip, embedded microstrip, stripline, differential pairs. |
| `index.ts` | Loads every definition file in the folder and re-exports `CALCS`. |
| `lc.ts` | LC resonance and Q, series and parallel. |
| `led.ts` | LED series resistor for a supply, an LED string and a target current. |
| `opamp.ts` | Op-amp gain: inverting, non-inverting, difference and summing stages. |
| `reactance.ts` | Reactance XL and XC, part value for a reactance, frequency for a reactance. |
| `tau.ts` | Time constant of RC and L over R, step response, rise and settling time. |
| `thermal.ts` | Heatsink and junction temperature from the thermal resistance ladder. |
| `timer555.ts` | 555 timer, astable and monostable. |
| `trace.ts` | PCB trace current and width after IPC-2221 and IPC-2152. |
| `via.ts` | Via current, resistance, inductance, capacitance and thermal resistance. |
| `wire.ts` | Wire gauge and fusing: AWG or mm2, resistance, drop, ampacity, fusing current. |
