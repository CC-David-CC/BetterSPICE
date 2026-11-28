# Parts and part templates (`parts/`)

Data in the `.bspart` format ([BSPART.md](../docs/BSPART.md)), read by the `bs-parts` crate.

| Folder | What it holds |
|---|---|
| `library/` | Real components as `.bspart` files (diodes, transistors, regulators, fuses, capacitors and others), each with maker, package, pins, datasheet numbers and a model. `library/_src/build_library.py` writes them. |
| `templates/` | One JSON template per part kind (`resistor.json`, `zener.json`, `timer555.json` and the rest) that says which fields a part of that kind needs. `crates/bs-parts/build.rs` embeds them in the crate, and `bs_parts::validate` checks a part against its template. `templates/ext/` holds the templates of the extended device types. The generators are in `templates/_src/` and `templates/ext/_src/`, each with its README. |

Test the templates and the parts with `cargo test -p bs-parts`.
