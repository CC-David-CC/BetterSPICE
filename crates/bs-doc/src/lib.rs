//! The headless document layer: the editor's `.bsc` document operations, its wire rerouting and its
//! symbol pin table, used by `bspice mcp` and `bspice app`. `bs-cli` re-exports `doc`, `reroute` and
//! `symbols`, so `crate::doc` and `bs_cli::doc` are the same modules there.

pub mod doc;
pub mod reroute;
pub mod symbols;
