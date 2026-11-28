# Unzip tool source (`crates/bs-unzip/src/`)

The source of the `bs-unzip` program. See [the crate README](../README.md).

## Files

| File | What it does |
|---|---|
| `main.rs` | Parses `<zip> <dest> [--strip N]`, writes each zip entry under its own Unicode name through a long-path prefix, and reports how many entries failed. |
