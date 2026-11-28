# Extended template and catalog generators (`parts/templates/ext/_src/`)

Generators for the extended part types of [DEVICES_EXT.md](../../../../docs/DEVICES_EXT.md) and for the files that describe how types, pins and categories relate. Run each from the repository root. Edit the data in these scripts, not in their outputs.

## Files

| File | What it does |
|---|---|
| `build_ext_templates.py` | Writes `parts/templates/ext/<type>.json`, the part wizard templates for every extended type, with the quick-fit parameter and the tier of each field. Reads pin names from `ext_pins.json`. |
| `build_pinouts.py` | Writes `docs/PINOUTS.md` and `ui/public/catalog/pinouts.json`, the pin knowledge the KiCad, EasyEDA and LCSC importers use to map package pins to our pin names. |
| `build_taxonomy.py` | Writes `ui/public/catalog/taxonomy.json`, `docs/CATEGORIES.md` and `docs/PART_COVERAGE.md` from one data source. |
| `ext_pins.json` | Variants, default parameters and pin names of each extended type, dumped from the editor's `ext-pins.ts`. |
