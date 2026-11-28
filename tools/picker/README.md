# Library picker data builders (`tools/picker/`)

These scripts build the picker data that the calculators read from `ui/public/catalog/picker/`: `inductors.json`, `opamps.json` and `regulators.json`, one row per catalog id. The `build_*.py` scripts join stored model figures, bench results measured with `bspice` and ngspice, and figures parsed from datasheets and product pages. The fetch scripts keep to polite request rates and never work around a refusal. They cache what they fetch outside the repository. The parse scripts accept a document only when its own text names the part. There is no single test command. `rebuild_w.sh` re-runs the parse and build steps in order and checks that the written JSON loads.

## Files

| File | What it does |
|---|---|
| `adi_match.py` | Matches ADI, Linear and Maxim op-amp rows to archived copies of the official datasheet PDFs by part number in the file name. |
| `build_inductors.py` | Builds `inductors.json` from the Vishay and Wuerth models and datasheet figures. |
| `build_opamps.py` | Builds `opamps.json` from model figures, bench results and product page ratings. |
| `build_regulators.py` | Builds `regulators.json` for switching regulators from model headers, pin lists and product pages. |
| `fix_switcher_fits.py` | Applies the rule that a switching regulator never gets a linear-regulator live fit, marking such parts accurate-only in the stored catalog. |
| `merge_equiv.py` | Merges freshly measured equivalence records into the catalog's `model-equiv` shards, replacing only those ids. |
| `octo_fetch.py` | Datasheet fetch through an aggregator's copies. Kept for the record and not run, because that host blocks the machine. |
| `opamp_bench.py` | Measures op-amp figures (offset, bias, CMRR, input range, supply current and more) on each runnable vendor model with ngspice. |
| `parse_opamp_ds.py` | Reads supply range and rail-to-rail from archived ADI, Linear and Maxim datasheet PDFs. |
| `parse_tdk.py` | Reads saturation current, rated current and maximum resistance from TDK Electronics inductor datasheets. |
| `parse_wurth.py` | Reads Wuerth power inductor figures from the first page of the order-code PDF and checks them. |
| `rebuild_w.sh` | Re-reads everything fetched so far and rebuilds the inductor and op-amp picker files. |
| `switching.py` | The switching-regulator classifier of `bs-models` (`switching_pins`, `switching_part`) in Python, and the TI WEBENCH part-number base. |
| `ti_fetch.py` | Fetches and caches the ti.com product pages of the catalog's switching regulators at about one request per second. |
| `ti_retry.py` | Retries ti.com product pages for op-amp rows without a rating, asking for shorter part names in turn. |
| `wb_fetch.py` | Fetches manufacturer datasheets from the Internet Archive's copies, accepted only after the reader checks them. |
| `wb_run.py` | One polite archive worker for the Wuerth and ADI datasheets: one request every few seconds, backoff, resumable. |
