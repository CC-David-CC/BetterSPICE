# Import table generators (`tools/import/`)

This folder holds the script that builds the table of LTspice standard symbols used by the importer in `crates/bs-import`. `ltspice_std_table.py` reads the symbols of an installed LTspice and writes `crates/bs-import/src/ltspice_std_table.rs`. It takes only the pin positions, the SPICE order, the pin names, the prefix and the default Value, Value2, SpiceModel and ModelFile. No drawing and no description text is copied. Run `python tools/import/ltspice_std_table.py` on a PC with LTspice installed.

## Files

| File | What it does |
|---|---|
| `ltspice_std_table.py` | Reads the installed LTspice symbol library and writes the Rust table of standard symbols. |
