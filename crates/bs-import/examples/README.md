# Importer developer programs (`crates/bs-import/examples/`)

Small programs for checking the readers against real files. Run one with `cargo run -p bs-import --example <name> -- <arguments>`. They are not part of the shipped app.

## Files

| File | What it does |
|---|---|
| `altium_dump.rs` | Prints the streams and records of an Altium file, optionally only the record kinds you name. |
| `altium_oracle.rs` | Compares an Altium schematic import with the pad nets of the matching `.PcbDoc`. |
| `easyeda_oracle.rs` | Compares the EasyEDA schematic netlist with the pad nets of the PCB in the same `.epro`. |
| `geo_stats.rs` | Reports wire endpoints and pins that touch nothing after a read. |
| `import_all.rs` | Imports every schematic or project given (files or folders) and prints one summary line each. |
| `kicad_dump.rs` | Prints the placement and nets of the KiCad symbols whose references you name. |
| `kicad_oracle.rs` | Compares our KiCad netlist with the one `kicad-cli` exports for every root schematic in the folders given. |
| `kicad_stats.rs` | Counts the symbols of KiCad files by reference prefix. |
| `match_stats.rs` | Counts the device types the matcher picks and the symbols it leaves unmatched. |
| `ms_dump.rs` | Unpacks a Multisim `.msNN` file to its XML. |
| `ms_parts.rs` | Prints the parts a Multisim design or SPICE netlist maps to, before drawing. |
| `net_of.rs` | Prints the net of each `REF.PIN` you name in a schematic. |
