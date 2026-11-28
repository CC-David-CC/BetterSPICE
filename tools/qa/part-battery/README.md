# Part battery (`tools/qa/part-battery/`)

The part battery builds one small circuit per part type and checks each against a value worked out by hand or taken from a datasheet or standard table. Every case names its outside reference in its `note`. `run.py` writes the cases (`core.write`), runs them through the live engine (`live.mjs` in headless Chrome on a served UI) and through Simulate (the `bspice tran` command), and `evaluate.py` compares both with the checks and with ngspice results kept in `ngst.json`. The exit code is 1 when any check fails. Run `python tools/qa/part-battery/run.py --url http://localhost:4390/ [--only REGEX] [--no-live]` with the UI running as described in [tools/qa](../README.md).

## Files

| File | What it does |
|---|---|
| `cases1.py` | First cases: sources, RC and RL, controlled sources, switches, diodes, bipolar, MOS and JFET parts, SCR and diac. Also the helpers `near`, `fin`, `chk`. |
| `cases2.py` | Logic gate truth tables with four gate copies per type. |
| `cases3.py` | A 74xx hex inverter and quad AND, NTC at two temperatures, TL431, a Zener load and a diode bridge. |
| `cases4.py` | Part types the first cases did not cover (LDR, MOV, switches, solar cell), each against a hand law or a published table. |
| `cases5.py` | Functional cases for analog, power, passive, sensor, RF, protection and source part types. |
| `cases6.py` | Cases for wire segments, jumpers, test points, LED arrays, drivers, timers, relays, servos, encoders and state machines. |
| `core.py` | Case framework: `case()` builds the `.bsc`, helpers `interp`, `window`, `crossings`, `freq`, and `run_cli` for the bspice command line. |
| `evaluate.py` | Runs the cases through the CLI and the live traces, applies the checks and prints a PASS, FAIL or n/a table. |
| `live.mjs` | Runs every written case through the live engine in the page and saves the recorded traces to `live/<case>.json`. |
| `ngst.json` | Stored ngspice status per part type: which cases are compared with ngspice and which are skipped with a reason. |
| `run.py` | The entry point: writes the cases, runs the CLI and live passes, evaluates and reports. |
