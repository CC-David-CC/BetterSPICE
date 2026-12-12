# workspace-hack (`crates/workspace-hack/`)

A generated crate that unifies the feature sets of the shared dependencies, so a build compiles each one once. Do not edit it by hand.

| File | What it does |
|---|---|
| `.gitattributes` | Marks the generated files. |
| `Cargo.toml` | The unified dependency list. |
| `build.rs` | Build script of the generated crate. |

## Folders

| Folder | What it holds |
|---|---|
| `src/` | The empty library file. |
