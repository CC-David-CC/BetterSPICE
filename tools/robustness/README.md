# Simulator comparison table (`tools/robustness/`)

These scripts run the same circuits through BetterSPICE, ngspice and LTspice and compare what each simulator does: whether it ran to the end, the failure class and whether the result is within tolerance per pair. `robust.py` has the sub-commands `decks`, `run`, `report` and `ltreuse`. `summarize.py` makes the tables and `results.json`, and `gen_doc.py` writes `docs/ROBUSTNESS.md` from `results.json` so every number in the text is the measured one. LTspice is never started unless `ROBUST_RUN_LTSPICE=1` is set. The method is in the [method document](../../docs/ROBUSTNESS.md).

## Files

| File | What it does |
|---|---|
| `determinism.py` | Runs the same circuits through the simulators twice and checks that everything except wall time is identical. |
| `gen_doc.py` | Writes `docs/ROBUSTNESS.md` and the README snippet from `results.json`. |
| `results.json` | The stored measured results that the document is generated from. |
| `robust.py` | The main tool: writes decks, runs every analysis through the three simulators, compares and reports. |
| `spotcheck.py` | Hand check of the comparison: reads an LTspice `.raw` with a second reader and prints three values side by side. |
| `summarize.py` | Turns `robust.py` reports into the tables and the machine-readable `results.json`. |
