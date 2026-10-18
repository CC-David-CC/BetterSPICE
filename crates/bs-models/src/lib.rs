//! bs-models: the vendor SPICE model pipeline (docs/MODELS.md).
//!
//! - [`parse`]: tolerant parser for every SPICE dialect (encodings, continuations, comments,
//!   `.lib` sections, `.include`, `.model`, `.subckt`, encrypted blocks) with file:line diags.
//! - [`deck`]: self-contained extraction of one model / subcircuit and its dependencies.

pub mod catalog;
pub mod deck;
pub mod parse;
pub mod text;

pub use parse::{Diag, Library, Severity};
