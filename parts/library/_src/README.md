# Part library generator (`parts/library/_src/`)

The source of the `.bspart` files in `parts/library/`. `build_library.py` holds the datasheet values and writes one file per part, following the templates in `parts/templates/` (the format is in [BSPART.md](../../../docs/BSPART.md)). Run `python parts/library/_src/build_library.py`. Values are in SI units. A value that comes from memory of a typical datasheet, from reading a curve by eye or from an estimate is marked `"unverified": true`. Edit the script and run it again instead of editing the generated parts by hand.

## Files

| File | What it does |
|---|---|
| `build_library.py` | Generates every `parts/library/*.bspart` from the datasheet values it holds, with provenance and the unverified marks. |
