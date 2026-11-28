# Part template generators (`parts/templates/_src/`)

The source of the template files in `parts/templates/`. A template lists the fields and curves of one part kind, and the part wizard and `bs-parts` (`crates/bs-parts/build.rs` embeds them) use it. The JSON files are committed, so edit these scripts and run them again instead of editing the JSON by hand. The format is in [BSPART.md](../../../docs/BSPART.md), section 12.

## Files

| File | What it does |
|---|---|
| `build_templates.py` | Generates `parts/templates/<name>.json`, the field definitions of each part kind. Run `python parts/templates/_src/build_templates.py`. |
| `extend_templates.py` | Adds extra datasheet fields and curves to the template tables. Both `build_templates.py` and `ext/_src/build_ext_templates.py` call its `apply` before writing, and it never replaces a key that is already there. |
