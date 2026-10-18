//! Shared headless pieces of BetterSPICE: engine adapter, examples, document ops,
//! schematic renderer, agent hub (control API) and MCP server.
//! Used by the `bspice` binary and by the desktop app (`src-tauri`).

pub mod diag;
pub mod examples;
pub mod sim;
